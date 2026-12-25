"""Offline resume validation, including exact selection boundaries."""
from copy import deepcopy
import json
from pathlib import Path
import string
from tempfile import TemporaryDirectory
import unittest

from resume import load_partial


class PartialTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "partial.json"
        self.vocab = [*string.ascii_lowercase, " ", "\n", "hi",
                      *(f"word{n}" for n in range(170)), "<EOS>"]
        pieces = ["h", "i", " ", " ", "hi", "\n"]
        self.run = dict(model="gemini-decision-2", lang="en", provider="developer",
                        prompt="Say hi twice.", text="".join(pieces), tokens=list(self.vocab),
                        frames=[self.frame(t) for t in pieces], reason="limit")

    def frame(self, token):
        i = self.vocab.index(token)
        p = [0.0] * 200
        p[i], p[(i + 1) % 200] = 0.9, 0.1
        return dict(probs=p, index=i, confidence=0.9, usage=1213, output=0,
                    stop=None, detail="", ms=342)

    def load(self, obj):
        self.path.write_text(json.dumps(obj), encoding="utf-8-sig")
        return load_partial(self.path, self.vocab)

    def test_round_trip(self):
        for reason in ("stopped", "error", "limit"):
            for provider in ("developer", "vertex"):
                sample = dict(self.run, reason=reason, provider=provider)
                self.assertEqual(self.load(sample), sample)

    def test_header(self):
        for key, value in [
            ("reason", "eos"), ("reason", "repetition"), ("reason", None),
            ("provider", "offline"), ("model", "other"), ("lang", "fr"),
            ("turns", []), ("tokens", self.vocab[::-1]), ("frames", []),
            ("frames", {}), ("frames", self.run["frames"][:1] * 512),
            ("prompt", " \n"), ("prompt", "\ud800"), ("prompt", "x" * 8001),
            ("text", "hi hi\n"), ("text", "hi  hi")
        ]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.load({**self.run, key: value})

    def test_frames(self):
        for key, value in [
            ("index", True), ("index", -1), ("index", 200), ("stop", "eos"),
            ("stop", False), ("detail", "unexpected"), ("confidence", False),
            ("confidence", float("nan")), ("confidence", 1.2), ("usage", 0),
            ("usage", True), ("output", False), ("output", 1), ("ms", -1),
            ("ms", float("inf")), ("probs", {}), ("probs", [0] * 200),
            ("probs", [0] * 199), ("probs", [1] + [0] * 199),
            ("probs", [float("nan")] * 200), ("probs", [True] + [0] * 199)
        ]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                sample = deepcopy(self.run)
                sample["frames"][1][key] = value
                self.load(sample)
        for key in self.run["frames"][0]:
            with self.subTest(missing=key), self.assertRaises(ValueError):
                sample = deepcopy(self.run)
                del sample["frames"][0][key]
                self.load(sample)

    def test_hidden_eos(self):
        self.run["frames"].append(self.frame("<EOS>"))
        with self.assertRaises(ValueError):
            self.load(self.run)

    def test_bounded_file(self):
        for raw in (b"\xff", b"[", b"[" * 5000, b'{"x":1,"x":1}', b"0" * (8 * 1024**2 + 1)):
            self.path.write_bytes(raw)
            with self.assertRaises(ValueError):
                load_partial(self.path, self.vocab)
        with self.assertRaises(ValueError):
            load_partial(self.path.parent, self.vocab)


if __name__ == "__main__":
    unittest.main()
