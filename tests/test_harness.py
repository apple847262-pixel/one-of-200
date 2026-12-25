"""Offline integration checks. Never use live credentials or open a socket."""
import json
import string
import unittest
from unittest.mock import patch

import harness as h
from codec200 import option_key


def response(vocab, piece):
    # Deliberately reorder the wire map. Only the keys identify the pieces.
    probabilities = {option_key(t): 0.0 for t in reversed(vocab)}
    probabilities[option_key(piece)] = 0.9
    probabilities[option_key(vocab[(vocab.index(piece) + 1) % 200])] = 0.1
    answer = dict(type="choice", choice=option_key(piece), confidence=0.9,
                  probabilities=probabilities)
    return {"answers": {"next": answer},
            "usage": {"total_input_tokens": 1150, "total_output_tokens": 0}}


class HarnessTests(unittest.TestCase):
    def setUp(self):
        self.settings = {"GEMINI_DEV_API_KEY": "offline-example"}
        self.enterContext(patch("harness.read_setting",
                                side_effect=lambda k: self.settings.get(k, "")))
        self.network = self.enterContext(patch("harness.http.client.HTTPSConnection",
                                               side_effect=AssertionError("No network")))
        self.engine = h.Engine(provider="developer")
        self.addCleanup(self.engine.close)
        self.en = self.engine.vocabs["en"]

    def test_english_alphabet_and_symbols(self):
        self.assertEqual(len(set(self.en)), 200)
        self.assertTrue(set(string.ascii_lowercase + string.digits) <= set(self.en))
        self.assertTrue({" ", "\n", "<EOS>", ".", "?"} <= set(self.en))

    def test_choice_and_prefix_round_trip(self):
        prompt = '  "prompt"\\\n<SPACE>  '
        lang, vocab = "en", self.en
        indices = []
        pieces = ["h", "e", "l", "l", "o", " ", " ", "\n", vocab[0], "<EOS>"]
        prefix = ""
        with patch.object(self.engine, "_post",
                          side_effect=[response(vocab, t) for t in pieces]) as post:
            for step, piece in enumerate(pieces, 1):
                frame = self.engine.step(prompt, lang, indices)
                self.assertEqual(post.call_count, step)
                body = post.call_args.args[0]
                self.assertEqual(body["model"], "gemini-decision-2")
                ctx = json.loads(body["input"])
                self.assertEqual((ctx["task"], ctx["answer_so_far"]), (prompt, prefix))
                self.assertEqual(list(body["questions"]), ["next"])
                q = body["questions"]["next"]
                self.assertEqual(q["type"], "choice")
                self.assertTrue(q["instructions"])
                self.assertEqual(len(q["criteria"]), 200)
                self.assertEqual(set(q["criteria"]), set(map(option_key, vocab)))
                for key in ("<SPACE>", "<NL>", "<EOS>"):
                    self.assertTrue(q["criteria"][key])
                idx = vocab.index(piece)
                self.assertEqual(frame["index"], idx)
                self.assertEqual(frame["probs"][idx], 0.9)
                self.assertEqual(frame["usage"], 1150)
                self.assertEqual(frame["output"], 0)
                self.assertEqual(frame["stop"], "eos" if piece == "<EOS>" else None)
                self.assertGreaterEqual(frame["ms"], 0)
                self.assertEqual(len(indices), step - 1)
                indices.append(idx)
                prefix += piece
            with self.assertRaises(ValueError):
                self.engine.step(prompt, lang, indices)
            self.assertEqual(post.call_count, len(pieces))

    def test_reject_invalid_state_before_request(self):
        with patch.object(self.engine, "_post") as post:
            for indices in ([-1], [True], ["1"], [1.0], [200], None, [0] * h.MAX_STEPS,
                            [self.en.index("<EOS>"), 0]):
                with self.subTest(indices=indices), self.assertRaises(ValueError):
                    self.engine.step("ok", "en", indices)
            for prompt, lang, guard in [(" ", "en", False), ("x", "de", False), ("x", [], False),
                                        ("x", "en", 1), ("x" * (h.MAX_PROMPT + 1), "en", True)]:
                with self.assertRaises(ValueError):
                    self.engine.step(prompt, lang, [], guard)
            post.assert_not_called()

    def test_loop_signal_is_optional_and_never_substitutes_a_piece(self):
        index = self.en.index("the")
        with patch.object(self.engine, "_post", return_value=response(self.en, "the")):
            unguarded = self.engine.step("test", "en", [index] * 4)
            guarded = self.engine.step("test", "en", [index] * 4, guard=True)
            self.assertIsNone(unguarded["stop"])
            self.assertEqual(guarded["stop"], "repetition")
            self.assertEqual(guarded["index"], index)
            self.assertEqual(unguarded["probs"], guarded["probs"])

    def test_accept_camel_case_usage_and_ties(self):
        data = response(self.en, self.en[1])
        data["usage"] = {"totalInputTokens": 321, "totalOutputTokens": 0}
        probs = data["answers"]["next"]["probabilities"]
        probs[self.en[1]] = probs[self.en[2]] = 0.5
        data["answers"]["next"]["confidence"] = 0.5
        frame = h.parse_response(data, self.en)
        self.assertEqual((frame["usage"], frame["index"]), (321, 1))

    def test_reject_inconsistent_provider_data(self):
        def malformed():
            yield None
            yield {"answers": {}}
            for bad in [None, {}, {"total_input_tokens": 1, "total_output_tokens": False},
                        {"total_input_tokens": 1, "total_output_tokens": 2},
                        {"total_input_tokens": True, "total_output_tokens": 0}]:
                yield {**response(self.en, "a"), "usage": bad}
            for k, v in [("type", "score"), ("choice", "unknown"), ("choice", "b"),
                         ("confidence", True), ("confidence", -0.01), ("probabilities", [])]:
                obj = response(self.en, "a")
                obj["answers"]["next"][k] = v
                yield obj
            for k, v in [("bad", 0), ("a", -0.1), ("a", float("nan")), ("b", "0.1"),
                         ("b", 0.22), ("z", False), ("z", None)]:
                obj = response(self.en, "a")
                probs = obj["answers"]["next"]["probabilities"]
                if v is None:
                    del probs[k]
                else:
                    probs[k] = v
                yield obj

        for n, obj in enumerate(malformed()):
            with self.subTest(case=n), self.assertRaises(h.DecisionError):
                h.parse_response(obj, self.en)

    def test_provider_is_explicit(self):
        self.assertEqual(h.endpoint("auto")[:3],
                         ("developer", "generativelanguage.googleapis.com", "/v1beta/decisions"))
        with self.assertRaises(h.DecisionError):
            h.endpoint("vertex")
        self.settings.update(GOOGLE_CLOUD_PROJECT="sample-project", VERTEX_ACCESS_TOKEN="fake")
        provider, host, path, headers = h.endpoint("vertex")
        self.assertEqual((provider, host), ("vertex", "aiplatform.googleapis.com"))
        self.assertTrue(path.endswith("/projects/sample-project/locations/global/decisions"))
        self.assertEqual(headers["Authorization"], "Bearer fake")
        self.assertEqual(h.endpoint("developer")[0], "developer")
        self.settings.clear()
        with self.assertRaises(h.DecisionError):
            h.endpoint("auto")

    def test_retry_hints_and_public_errors(self):
        for raw, header, wait in [(b"PerDay", "20", 0), (b"daily", "", 0),
                                  (b'{"retryDelay":"3.2s"}', None, 4),
                                  (b"busy", "NaN", 12), (b"busy", "1e999", 12),
                                  (b"busy", "0", 2), (b"busy", "999", 0)]:
            exc = h.api_error(429, raw, header)
            self.assertEqual((exc.status, exc.retry_after), (429, wait))
        for code in [400, 401, 403, 404, 408, 500, 502, 503, 504]:
            exc = h.api_error(code, b"private-provider-detail", None)
            self.assertNotIn("private-provider-detail", str(exc))
            self.assertEqual(exc.retry_after > 0, code == 408 or code >= 500)

    @patch("harness.time.time", return_value=0.25)
    def test_retry_after(self, _clock):
        for code in (408, 429, 500, 502, 503, 504):
            for header in ("120", "Thu, 01 Jan 1970 00:02:00 GMT"):
                self.assertEqual(h.api_error(code, b"", header).retry_after, 120)
            for header in ("121", "Thu, 01 Jan 1970 00:02:01 GMT"):
                exc = h.api_error(code, b"", header)
                self.assertEqual(exc.retry_after, 0)
                self.assertIn("try again later", str(exc))
            for header in ("NaN", "Infinity", "1e999"):
                self.assertEqual(h.api_error(code, b"", header).retry_after, 12 if code == 429 else 3)

    def test_transport_body_and_retry_keep_the_same_prefix(self):
        self.network.side_effect = None
        conn = self.network.return_value
        res = conn.getresponse.return_value
        res.status = 429
        res.read.return_value = b'{"error":"busy"}'
        res.getheader.return_value = "3"
        history = [self.en.index("the")]
        with self.assertRaises(h.DecisionError) as cm:
            self.engine.step("hello", "en", history)
        self.assertEqual(cm.exception.retry_after, 3)
        res.status = 200
        res.read.return_value = json.dumps(response(self.en, "a")).encode()
        self.assertEqual(self.engine.step("hello", "en", history)["index"], self.en.index("a"))
        self.assertEqual(len(history), 1)
        self.assertEqual(conn.request.call_count, 2)
        first, second = conn.request.call_args_list
        self.assertEqual(first, second)
        self.assertEqual(first.args, ("POST", "/v1beta/decisions"))
        body = json.loads(first.kwargs["body"])
        self.assertEqual(body["model"], "gemini-decision-2")
        self.assertEqual(json.loads(body["input"])["answer_so_far"], "the")
        self.assertNotIn(b"offline-example", first.kwargs["body"])

    def test_transport_failure_closes_connection(self):
        self.network.side_effect = None
        conn = self.network.return_value
        conn.getresponse.side_effect = TimeoutError("private-message")
        with self.assertRaises(h.DecisionError) as cm:
            self.engine.step("ok", "en", [])
        self.assertNotIn("private-message", str(cm.exception))
        self.assertGreater(cm.exception.retry_after, 0)
        conn.close.assert_called_once()


if __name__ == "__main__":
    unittest.main()
