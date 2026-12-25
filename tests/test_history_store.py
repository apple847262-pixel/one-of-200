"""The history tests are confined to an isolated temporary directory."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from uuid import uuid4

from history_store import HistoryStore, MAX_BYTES


class HistoryTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name) / "History"
        self.store = HistoryStore(self.folder)
        self.chat = dict(id=str(uuid4()), title="Hello 👋", updatedAt=1000,
                         runs=[json.loads(path.read_text("utf8")) for path in sorted(
                             (Path(__file__).resolve().parents[1] / "examples").glob("*.json"))])
        self.assertTrue(self.chat["runs"])
        self.file = self.folder / (self.chat["id"] + ".json")

    def op(self, action, **payload):
        return self.store.execute(dict(action=action, **payload))

    def test_directory_created_only_on_save(self):
        self.assertEqual(self.op("list"), [])
        self.assertIsNone(self.op("get", id=self.chat["id"]))
        self.assertFalse(self.op("remove", id=self.chat["id"]))
        self.assertFalse(self.folder.exists())
        self.assertTrue(self.op("put", chat=self.chat))
        self.assertEqual(self.op("get", id=self.chat["id"]), self.chat)
        self.assertTrue(self.op("remove", id=self.chat["id"]))
        self.assertFalse(self.file.exists())
        self.assertEqual(self.op("list"), [])

    def test_updated_title_sort_and_reopen(self):
        second = dict(self.chat, id=str(uuid4()), title="Next", updatedAt=1001)
        for chat in (self.chat, second):
            self.op("put", chat=chat)
        self.store = HistoryStore(self.folder)
        self.assertEqual(self.op("list"), [
            {k: c[k] for k in ("id", "title", "updatedAt")} for c in (second, self.chat)])
        self.chat.update(title="Updated", updatedAt=1003)
        self.op("put", chat=self.chat)
        self.assertEqual(self.op("list")[0]["title"], "Updated")
        self.assertEqual(len(list(self.folder.glob("*.json"))), 2)

    def test_partial_checkpoint_preserves_prefix(self):
        turn = self.chat["runs"][-1]
        turn["frames"] = turn["frames"][:-2]
        turn["text"] = "".join(turn["tokens"][f["index"]] for f in turn["frames"])
        turn["reason"] = ""
        self.op("put", chat=self.chat)
        saved = self.op("get", id=self.chat["id"])
        self.assertEqual(turn["reason"], "")
        self.assertEqual(saved["runs"][-1], dict(turn, reason="stopped"))
        turn.update(frames=[], text="")
        self.assertTrue(self.op("put", chat=self.chat))

    def test_invalid_operations_and_paths(self):
        for key in ["", "../escape", self.chat["id"] + "/test", "CON", "c:\\out",
                    self.chat["id"].upper(), 7, [], None]:
            with self.subTest(key=key):
                for action in ("put", "get", "remove"):
                    with self.assertRaises(ValueError):
                        self.op(action, id=key, chat=dict(self.chat, id=key))
        for obj in [None, [], {}, {"action": "unknown"}, {"action": "put"}]:
            with self.assertRaises(ValueError):
                self.store.execute(obj)
        self.assertFalse(self.folder.exists())

    def test_reject_malformed_or_oversize_turns(self):
        turn = self.chat["runs"][0]
        frame = turn["frames"][0]
        for change in [{"title": "\ud800"}, {"updatedAt": False}, {"runs": []},
                       {"runs": [turn] * 301}, {"title": "x" * (MAX_BYTES + 1)},
                       {"runs": [dict(turn, text="mismatch")]},
                       {"runs": [dict(turn, tokens=turn["tokens"][::-1])]},
                       {"runs": [dict(turn, frames=[dict(frame, probs=[0] * 200)])]},
                       {"runs": [dict(turn, frames=[dict(frame, usage=True)])]}]:
            with self.assertRaises(ValueError):
                self.op("put", chat=dict(self.chat, **change))
        self.assertFalse(self.folder.exists())

    def test_broken_neighbors_are_isolated(self):
        self.op("put", chat=self.chat)
        for raw in (b"not json", b"\xff", b"[" * 3000, b"{}", b"0" * (MAX_BYTES + 1),
                    self.file.read_bytes()):
            key = str(uuid4())
            (self.folder / (key + ".json")).write_bytes(raw)
            with self.assertRaises(ValueError):
                self.op("get", id=key)
        self.assertEqual([v["id"] for v in self.op("list")], [self.chat["id"]])

    def test_interrupted_replacement_preserves_original(self):
        self.op("put", chat=self.chat)
        with patch("history_store.os.replace", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                self.op("put", chat=dict(self.chat, title="Uncommitted"))
        self.assertEqual(self.op("get", id=self.chat["id"]), self.chat)
        self.assertEqual(list(self.folder.iterdir()), [self.file])

    def test_cache_validates_edits_and_never_replaces_full_reads(self):
        import os
        self.op("put", chat=self.chat)
        with patch.object(self.store, "_validate", wraps=self.store._validate) as verify:
            self.op("list")[0]["title"] = "Do not change the cached result"
            self.assertEqual(self.op("list")[0]["title"], self.chat["title"])
            self.assertEqual(verify.call_count, 0)
            self.assertEqual(self.op("get", id=self.chat["id"]), self.chat)
            self.assertEqual(verify.call_count, 1)
            st = self.file.stat()
            self.file.write_bytes(self.file.read_bytes().replace(b"Hello", b"HELLO", 1))
            os.utime(self.file, ns=(st.st_atime_ns, st.st_mtime_ns))
            self.assertEqual(self.op("list")[0]["title"], self.chat["title"].replace("Hello","HELLO"))
            self.assertEqual(verify.call_count, 2)
            self.file.write_bytes(b"{}")
            self.assertEqual(self.op("list"), [])

    def test_concurrent_reads_and_writes(self):
        self.op("put", chat=self.chat)
        def task(n):
            store = HistoryStore(self.folder)
            if n % 2 == 0:
                updated = dict(self.chat, title=str(n), updatedAt=n)
                self.assertTrue(store.execute({"action": "put", "chat": updated}))
            else:
                record = store.execute({"action": "get", "id": self.chat["id"]})
                if record != self.chat:
                    self.assertEqual(record["title"], str(record["updatedAt"]))
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(task, range(16)))
        self.assertEqual(list(self.folder.iterdir()), [self.file])


if __name__ == "__main__":
    unittest.main()
