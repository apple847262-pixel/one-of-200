"""Offline command-line tests. Load cli.py with a stubbed harness."""

import importlib.util
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


class SimulatedError(Exception):
    def __init__(self, delay=0):
        super().__init__("Too busy")
        self.retry_after = delay


class FakeEngine:
    vocabs = {"en": ["a", " ", "b", "<EOS>", "\n", "ab"] + [f"word{i}" for i in range(194)]}
    closed = False

    def __init__(self, provider):
        self.provider = provider
        self.calls = []

    def step(self, prompt, lang, indices, guard=False):
        self.calls.append((prompt, lang, list(indices), guard))
        token = self.sequence.pop(0)
        if isinstance(token, BaseException):
            raise token
        return {"index": token, "usage": 1234, "ms": 77, "confidence": 1.0,
                "probs": [float(token == i) for i in range(200)],
                "detail": "", "output": 0,
                "stop": "eos" if token == 3 else "repetition" if guard else None}

    def close(self):
        self.closed = True


def stub_cli(engine):
    base = Path(__file__).resolve().parent
    source = next(p / "cli.py" for p in (base, base.parent) if (p / "cli.py").is_file())
    spec = importlib.util.spec_from_file_location("offline_cli", source)
    module = importlib.util.module_from_spec(spec)
    stub = SimpleNamespace(MODEL="gemini-decision-2", DecisionError=SimulatedError,
                           Engine=lambda provider: engine)
    with patch.dict(sys.modules, {"harness": stub}):
        spec.loader.exec_module(module)
    module.load_vocab = lambda path: FakeEngine.vocabs["en"]
    return module


class TestTerminal(unittest.TestCase):
    def invoke(self, args, sequence, stdin="line one\nline two\n"):
        engine = FakeEngine("developer")
        engine.sequence = list(sequence)
        cli = stub_cli(engine)
        stream = io.StringIO()
        with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent) as root:
            out = Path(root) / "test" / "run.json"
            with redirect_stdout(stream), redirect_stderr(io.StringIO()), \
                    patch.object(sys, "stdin", io.StringIO(stdin)), \
                    patch.object(cli.time, "sleep") as waits:
                code = cli.main(args + ["--json", str(out)])
            saved = json.loads(out.read_text(encoding="utf-8"))
        expected = ("".join(t["text"] + "\n" for t in saved["turns"])
                    if "--chat" in args else saved["text"])
        self.assertEqual(expected, stream.getvalue())
        self.assertEqual(saved["lang"], "en")
        self.assertTrue(all(call[1] == "en" for call in engine.calls))
        self.assertTrue(engine.closed)
        return code, engine.calls, saved, [c.args[0] for c in waits.call_args_list]

    def test_stdin_including_newlines_and_eos(self):
        code, calls, saved, waits = self.invoke(["--delay", "50"], [0, 4, 2, 3])
        self.assertEqual((code, saved["text"], saved["reason"]), (0, "a\nb", "eos"))
        self.assertEqual(saved["model"], "gemini-decision-2")
        self.assertEqual(len(saved["frames"]), 4)
        self.assertEqual(calls[-1], ("line one\nline two", "en", [0, 4, 2], False))
        self.assertEqual(waits, [0.05, 0.05, 0.05])

    def test_limit(self):
        code, calls, saved, _ = self.invoke(["x", "--max-steps", "2"], [0, 1, 2])
        self.assertEqual((code, len(calls), saved["text"], saved["reason"]), (0, 2, "a ", "limit"))

    def test_early_stop(self):
        code, calls, saved, _ = self.invoke(["--guard", "x"], [0, 3])
        self.assertEqual((code, calls, saved["reason"]), (0, [("x", "en", [], True)], "repetition"))

    def test_retry_exact_prefix(self):
        code, calls, saved, waits = self.invoke([], [0, SimulatedError(3), 2, 3])
        self.assertEqual((code, waits, saved["text"]), (0, [3], "ab"))
        self.assertEqual(calls[1], calls[2])

    def test_bounded_retries(self):
        code, calls, saved, waits = self.invoke([], [SimulatedError(5)] * 4)
        self.assertEqual((code, len(calls), saved["reason"], waits), (1, 3, "error", [5, 5]))

    def test_partial_trace(self):
        for exc, expected, reason in [(KeyboardInterrupt(), 130, "stopped"),
                                      (SimulatedError(), 1, "error")]:
            code, _, saved, waits = self.invoke([], [0, exc])
            self.assertEqual((code, saved["text"], saved["reason"], waits), (expected, "a", reason, []))

    def test_interrupt_after_frame_commit_before_print(self):
        class InterruptOnce(dict):
            interrupted = False

            def __getitem__(self, key):
                if key == "index" and not self.interrupted:
                    self.interrupted = True
                    raise KeyboardInterrupt
                return super().__getitem__(key)

        for token, guard, expected, reason in [(0, False, "a", "stopped"),
                                               (3, False, "", "eos"),
                                               (2, True, "b", "repetition")]:
            engine = FakeEngine("developer")
            engine.sequence = [token]
            frame = InterruptOnce(engine.step("x", "en", [], guard))
            cli = stub_cli(engine)
            with tempfile.TemporaryDirectory() as folder, redirect_stderr(io.StringIO()), \
                    patch.object(engine, "step", return_value=frame):
                path = Path(folder) / "run.json"
                self.assertEqual(cli.main(["x", "--json", str(path)]), 130)
                saved = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual((saved["text"], saved["reason"]), (expected, reason))
                self.assertEqual(saved["frames"], [frame])
                if reason == "stopped":
                    _, calls, resumed, _ = self.invoke(["--resume", str(path)], [3])
                    self.assertEqual(calls[0][2], [token])
                    self.assertEqual(resumed["text"], expected)

    def test_resume_keeps_token_boundaries_and_counts_saved_decisions(self):
        _, _, prior, _ = self.invoke(["first question", "--max-steps", "2"], [0, 2])
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "initial.json"
            original = json.dumps(prior).encode("utf-8")
            path.write_bytes(original)
            args = ["--resume", str(path), "--max-steps", "3"]
            code, calls, result, _ = self.invoke(args, [1, 3], stdin="ignore me")
            self.assertEqual(calls, [("first question", "en", [0, 2], False)])
            self.assertEqual((code, result["text"], result["reason"]), (0, "ab ", "limit"))
            self.assertEqual(result["frames"][:2], prior["frames"])
            self.assertEqual(path.read_bytes(), original)
            for sequence, reason in [([3], "eos"), ([KeyboardInterrupt()], "stopped"),
                                     ([SimulatedError()], "error")]:
                _, calls, result, _ = self.invoke(args, sequence)
                self.assertEqual(result["reason"], reason)
                self.assertEqual(result["frames"][:2], prior["frames"])
                self.assertEqual(result["text"], "ab")
                self.assertEqual(calls[0][2], [0, 2])

    def test_resume_rejects_invalid_inputs_before_engine_setup(self):
        _, _, prior, _ = self.invoke(["question", "--max-steps", "2"], [0, 2])
        cli = stub_cli(None)
        with tempfile.TemporaryDirectory() as folder, redirect_stderr(io.StringIO()), \
                patch.object(cli, "Engine") as factory:
            path = Path(folder) / "initial.json"
            path.write_text(json.dumps(prior), encoding="utf-8")
            args = ["--resume", str(path)]
            for conflicts in [["--chat"], ["second question"], ["--json", str(path)]]:
                with self.assertRaises(SystemExit):
                    cli.main(args + conflicts)
            for invalid in [["--max-steps", "2"], ["--max-steps", "1"], ["--provider", "vertex"]]:
                self.assertEqual(cli.main(args + invalid), 1)
            self.assertEqual(json.loads(path.read_text(encoding="utf-8")), prior)
            path.write_text("invalid", encoding="utf-8")
            self.assertEqual(cli.main(args), 1)
            factory.assert_not_called()

    def test_chat_and_clear(self):
        code, calls, saved, _ = self.invoke(
            ["--chat", "first"], [0, 1, 2, 3, 2, 3, 0, 3],
            'say "yes"\n:clear\n\nthird\n:quit\nnever sent\n')
        self.assertEqual((code, len(calls), len(saved["turns"])), (0, 8, 3))
        self.assertEqual(calls[0][0], "first")
        self.assertEqual(calls[4][2], [])
        self.assertEqual(calls[4][0], calls[5][0])
        self.assertEqual(json.loads(calls[4][0].split("\n", 1)[1]), {
            "history": [{"user": "first", "assistant": "a b"}],
            "question": 'say "yes"'})
        self.assertEqual(calls[6][0], "third")
        self.assertEqual(saved["turns"][1]["prompt"], calls[4][0])
        self.assertEqual(saved["turns"][2]["question"], "third")

    def test_chat_overflow_preserves_whole_recent_turns(self):
        old, recent, too_long = "x" * 7900, "y" * 256, "z" * 8001
        code, calls, saved, _ = self.invoke(
            ["--chat"], [0, 3] * 4,
            "\n".join([old, recent, too_long, "check", "q" * 8000]))
        self.assertEqual((code, len(calls), len(saved["turns"])), (0, 8, 4))
        self.assertTrue(all(len(call[0]) <= 8000 for call in calls))
        self.assertEqual(calls[2][0], recent)
        self.assertEqual(json.loads(calls[4][0].split("\n", 1)[1])["history"],
                         [{"user": recent, "assistant": "a"}])
        self.assertEqual(calls[6][0], "q" * 8000)

    def test_chat_interrupt_saves_current_turn(self):
        code, calls, saved, _ = self.invoke(
            ["--chat"], [0, 3, 2, KeyboardInterrupt()], "a\nb\nc\n")
        self.assertEqual((code, len(calls)), (130, 4))
        self.assertEqual([t["reason"] for t in saved["turns"]], ["eos", "stopped"])
        self.assertEqual(saved["turns"][-1]["text"], "b")

    def test_invalid_arguments(self):
        cli = stub_cli(None)
        for args in [[" "], ["x", "--max-steps", "513"], ["x", "--max-steps", "0"],
                     ["x", "--delay", "-1"], ["x", "--lang", "en"], ["x" * 8001]]:
            with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as interrupted:
                cli.main(args)
            self.assertEqual(interrupted.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
