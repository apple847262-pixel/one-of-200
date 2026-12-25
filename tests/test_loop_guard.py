import unittest

from loop_guard import detect_loop


class LoopGuardTests(unittest.TestCase):
    def test_word(self):
        for word in ("we", "world", "the", " hello", "coffee"):
            with self.subTest(word=word):
                self.assertIsNone(detect_loop([word] * 4))
                self.assertEqual(detect_loop([word] * 5),
                                 "The same 1-token sequence repeated 5 times.")

    def test_phrase(self):
        for phrase in (["i", " am"], ["the", " ", "end", "."],
                       list("hello"), ["water", ".", "\n"]):
            with self.subTest(phrase=phrase):
                self.assertIsNone(detect_loop(["start"] + phrase * 3))
                signal = detect_loop(["start"] + phrase * 4)
                self.assertIn(f"{len(phrase)}-token", signal)
                self.assertIn("4 times", signal)

    def test_quiet_on_natural_repeats(self):
        for parts in ([], list("hello world"), list("bookkeeper"),
                      list("hahahahahahahaha!"), ["ha", " "] * 10,
                      list("la" * 10), ["lol"] * 12, list("ooooooooh"),
                      list("0.33333333333333333333"), ["123"] * 100,
                      ["3", "2", "1", "!"] * 12,
                      ["\n"] * 12, [" "] * 16, ["?", "!"] * 10,
                      ["\U0001f600"] * 6, ["e\u0301"] * 5):
            with self.subTest(parts=parts):
                for i in range(len(parts) + 1):
                    self.assertIsNone(detect_loop(parts[:i]))

    def test_persistent_low_signal(self):
        self.assertIsNotNone(detect_loop(["ha"] * 16))
        self.assertIsNotNone(detect_loop(["x"] * 12))
        self.assertIsNotNone(detect_loop(["\n"] * 32))

    def test_only_suffix_and_no_mutation(self):
        parts = ["we"] * 10 + ["stop"]
        before = parts.copy()
        self.assertIsNone(detect_loop(parts))
        self.assertEqual(before, parts)
        self.assertIsNone(detect_loop(["we", "w", "e", "we", "w", "e"]))

    def test_boundaries(self):
        self.assertIsNone(detect_loop([""] * 99))
        self.assertIsNone(detect_loop(["x" * 10000] * 100))
        block = [f"word{i}" for i in range(32)]
        self.assertIsNotNone(detect_loop(["old"] * 100000 + block * 4))


if __name__ == "__main__":
    unittest.main()
