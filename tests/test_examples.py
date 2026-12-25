"""Verify recorded Decisions responses offline, without importing the live client."""

import json
import math
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class ExampleReplayTests(unittest.TestCase):
    def test_recorded_runs(self):
        examples = sorted((ROOT / "examples").glob("*.json"))
        self.assertGreaterEqual(len(examples), 2, "Expected at least two recordings")
        for path in examples:
            with self.subTest(recording=path.name):
                self.check_recording(json.loads(path.read_text(encoding="utf-8-sig")))

    def check_recording(self, run):
        self.assertEqual(run["model"], "gemini-decision-2")
        self.assertIn(run["provider"], ("developer", "vertex"))
        self.assertIn(run["lang"], ("en",))
        self.assertIsInstance(run["prompt"], str)
        self.assertTrue(run["prompt"].strip())
        vocab_path = ROOT / "vocab" / (run["lang"] + ".json")
        tokens = json.loads(vocab_path.read_text(encoding="utf-8-sig"))
        self.assertEqual(run["tokens"], tokens)
        self.assertEqual(len(tokens), 200)
        self.assertEqual(len(set(tokens)), 200)
        self.assertIn("<EOS>", tokens)

        frames = run["frames"]
        self.assertIsInstance(frames, list)
        self.assertTrue(frames, "An empty recording cannot demonstrate a decision")
        self.assertIn(run["reason"], ("eos", "limit", "repetition", "stopped", "error"))
        pieces = []
        for step, frame in enumerate(frames, 1):
            self.check_frame(frame, step)
            piece = tokens[frame["index"]]
            expected_stop = None
            if step == len(frames) and run["reason"] in ("eos", "repetition"):
                expected_stop = run["reason"]
            self.assertEqual(frame["stop"], expected_stop, f"Step {step}: stop marker")
            self.assertEqual(piece == "<EOS>", expected_stop == "eos",
                             f"Step {step}: EOS must end the recording immediately")
            if piece != "<EOS>":
                pieces.append(piece)
        # Preserve whitespace and repeated characters, including a final newline.
        self.assertEqual("".join(pieces), run["text"])

    def check_frame(self, frame, step):
        label = f"Step {step}"
        index, probs = frame["index"], frame["probs"]
        self.assertIs(type(index), int, label)
        self.assertIn(index, range(200), label)
        self.assertIsInstance(probs, list, label)
        self.assertEqual(len(probs), 200, label)
        for value in [*probs, frame["confidence"]]:
            self.assertIn(type(value), (float, int), label)
            self.assertTrue(0 <= value <= 1, label)
        # At six decimal places rounding 200 entries can lose up to 0.0001.
        self.assertAlmostEqual(math.fsum(probs), 1, delta=0.000101, msg=label)
        self.assertLessEqual(max(probs) - probs[index], 0.0000011,
                             f"{label}: selected token was not a highest probability option")
        self.assertIs(type(frame["usage"]), int, label)
        self.assertGreater(frame["usage"], 0, label)
        self.assertIn(type(frame["ms"]), (float, int), label)
        self.assertTrue(math.isfinite(frame["ms"]) and frame["ms"] >= 0, label)
        self.assertIsInstance(frame["detail"], str, label)


if __name__ == "__main__":
    unittest.main()
