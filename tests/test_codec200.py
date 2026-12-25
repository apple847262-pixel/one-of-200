import json
import random
import string
import tempfile
import unittest
from pathlib import Path

from codec200 import decode, encode, load_vocab, option_key, validate_vocab


def example_vocab():
    tokens = [
        *string.ascii_lowercase, " ", "\n", "<EOS>", "é", "ï", "ñ", "café",
        "he", "hello", " hello", ".", "!", "👍", "a b",
    ]
    return tokens + [f"word{i}" for i in range(200 - len(tokens))]


class CodecTests(unittest.TestCase):
    def setUp(self):
        self.v = example_vocab()

    def test_load_json(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "vocab.json"
            for encoding in ("utf-8", "utf-8-sig"):
                path.write_text(json.dumps(self.v, ensure_ascii=False), encoding=encoding)
                self.assertEqual(load_vocab(path), self.v)
            for data in ("{}", "[]", "not json", "null", json.dumps("a" * 200)):
                path.write_text(data, encoding="utf-8")
                with self.assertRaises(ValueError):
                    load_vocab(path)

    def test_unique_option_keys(self):
        self.assertIsNone(validate_vocab(self.v))
        self.assertEqual(len(set(map(option_key, self.v))), 200)
        for token, key in [
            (" ", "<SPACE>"), ("\n", "<NL>"), ("<EOS>", "<EOS>"),
            (" hello", "␣hello"), ("a b", "a b"), ("é", "é"),
        ]:
            self.assertEqual(option_key(token), key)

    def test_edge_spaces(self):
        tokens = ["  ", "hello ", "  hello", " hello  ", " we go "]
        vocab = self.v[:-len(tokens)] + tokens
        keys = ["␣␣", "hello␣", "␣␣hello", "␣hello␣␣", "␣we go␣"]
        self.assertEqual(list(map(option_key, tokens)), keys)
        for token in tokens:
            self.assertEqual(encode(token, vocab), [vocab.index(token)])
            self.assertEqual(decode([vocab.index(token)], vocab), token)

    def test_missing_or_duplicate_required(self):
        for required in (*string.ascii_lowercase, " ", "\n", "<EOS>"):
            with self.subTest(token=required):
                v = self.v.copy()
                v[v.index(required)] = "replacement"
                with self.assertRaises(ValueError):
                    validate_vocab(v)
                with self.assertRaises(ValueError):
                    validate_vocab(self.v[:-1] + [required])
        for invalid in (self.v[:-1], self.v + ["more"], "a" * 200, None):
            with self.assertRaises(ValueError):
                validate_vocab(invalid)

    def test_reject_ambiguous_invisible_and_oversize(self):
        for bad in ("", "a\n", "a\t", "\r", "\x00",
                    "\u200b", "\ud800", "a\u00a0b", "␣hello", "<SPACE>", "<NL>",
                    "b<EOS>", "x" * 129, True, 2, None, {}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                validate_vocab(self.v[:-1] + [bad])
        with self.assertRaises(ValueError):
            validate_vocab(self.v[:-1] + ["e\u0301"])
        validate_vocab(self.v[:-1] + ["👍" * 128])

    def test_longest_match_no_auto_spacing(self):
        text = "café hello\nhello!éñ.a b "
        expected = ["café", " hello", "\n", "hello", "!", "é", "ñ", ".", "a b", " "]
        indices = encode(text, self.v)
        self.assertEqual(indices, [self.v.index(token) for token in expected])
        self.assertEqual(decode(indices, self.v), text)
        self.assertEqual(encode("az", self.v), [0, 25])
        self.assertEqual(encode("", self.v), [])
        self.assertEqual(decode([], self.v), "")

    def test_eos_and_unencodable_offsets(self):
        with self.assertRaisesRegex(ValueError, "offset 3"):
            encode("éñ👍?", self.v)
        with self.assertRaisesRegex(ValueError, "offset 2"):
            encode("ab<EOS>", self.v)

        def words():
            yield 0
            yield self.v.index("<EOS>")
            self.fail("read past EOS")

        self.assertEqual(decode(words(), self.v), "a")
        self.assertEqual(decode([self.v.index("<EOS>")], self.v), "")

    def test_invalid_indices(self):
        for bad in (-1, 200, 1.0, "1", True, None):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, "position 1"):
                decode([0, bad], self.v)
        self.assertEqual(decode([199], self.v), self.v[199])

    def test_deterministic_roundtrip(self):
        rng = random.Random(200)
        atoms = [*string.ascii_lowercase, " ", "\n", "é", "ï", "ñ", "👍", "!", "."]
        for _ in range(50):
            text = "".join(rng.choices(atoms, k=rng.randrange(150)))
            rng.shuffle(self.v)
            self.assertEqual(decode(encode(text, self.v), self.v), text)


if __name__ == "__main__":
    unittest.main()
