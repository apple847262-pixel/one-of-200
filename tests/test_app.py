"""Exercise the exhibition over loopback only. No credentials or Google client."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

import app
from codec200 import load_vocab


class ExhibitionTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("harness.read_setting", side_effect=AssertionError("No credentials")))
        self.factory = self.enterContext(patch("app.Engine", autospec=True))
        self.history = self.enterContext(patch("app.HistoryStore", autospec=True)).return_value
        temporary = self.enterContext(tempfile.TemporaryDirectory())
        self.settings = Path(temporary) / "OneOf200" / "preferences.json"
        self.engine = self.factory.return_value
        self.engine.provider = "developer"
        self.engine.vocabs = {"en": load_vocab(app.ROOT / "vocab" / "en.json")}
        self.frame = {"index": 0, "probs": [1.0] + [0.0] * 199, "confidence": 1,
                      "ms": 219, "usage": 1250, "output": 0, "stop": None, "detail": ""}
        self.engine.step.return_value = self.frame
        self.task = {"prompt": "  Hello!\nGo on.  ", "lang": "en", "indices": [3, 3, 2], "guard": True}

    def launch(self, offline=False):
        self.server = self.enterContext(app.Exhibition(0, offline=offline, settings_path=self.settings))
        self.assertEqual(self.server.server_address[0], "127.0.0.1")
        thread = threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join, 3)
        self.addCleanup(self.server.shutdown)
        self.config = self.request("GET", "/api/config")

    def request(self, method, path, status=200, body=None, headers=None):
        conn = HTTPConnection(*self.server.server_address, timeout=5)
        try:
            conn.request(method, path, body=body, headers=headers or {})
            response = conn.getresponse()
            data = response.read()
            self.assertEqual(response.status, status, data[:200])
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            self.assertEqual(response.headers.get_content_type(), "application/json")
            self.assertEqual(len(data), int(response.getheader("Content-Length")))
            return json.loads(data)
        finally:
            conn.close()

    def step(self, status=200, *, raw=None, extra_headers=None, path="/api/step"):
        headers = {"Content-Type": "application/json; charset=utf-8",
                   "Origin": self.server.origin, "X-Performance": self.config["nonce"]}
        headers.update(extra_headers or {})
        if raw is None:
            raw = json.dumps(self.task, ensure_ascii=False).encode("utf-8")
        return self.request("POST", path, status, raw, headers)

    def test_offline_config_and_examples(self):
        self.launch(offline=True)
        self.factory.assert_not_called()
        self.assertEqual(self.config["model"], "gemini-decision-2")
        self.assertEqual(self.config["provider"], "offline")
        self.assertTrue(self.config["warning"])
        self.assertEqual(self.config["vocabs"], self.engine.vocabs)
        self.assertEqual(self.config["examples"], list(app.EXAMPLES))
        self.assertTrue(self.config["examples"])
        for name in self.config["examples"]:
            with self.subTest(name=name):
                rec = self.request("GET", f"/examples/{name}.json")
                self.assertEqual(rec["model"], self.config["model"])
                self.assertEqual(rec["lang"], "en")
                self.assertTrue(rec["frames"])
        self.assertEqual(self.step(503)["error"], self.config["warning"])

    def test_missing_configuration_has_local_replay(self):
        notice = "Missing credentials. Recordings remain available."
        self.factory.side_effect = app.DecisionError(notice, status=503)
        self.launch()
        self.assertEqual(self.config["provider"], "offline")
        self.assertEqual(self.step(503)["error"], notice)
        self.assertEqual(len(self.config["vocabs"]["en"]), 200)

    def test_web_module_routes(self):
        expected = {"/", "/main.js", "/style.css", "/mark.svg", "/engine.js",
                    "/store.js", "/library.js", "/panel.js"}
        self.assertEqual(set(app.FILES), expected)
        self.assertEqual(app.FILES["/"], ("index.html", "text/html"))
        for path in expected:
            if path.endswith(".js"):
                self.assertEqual(app.FILES[path], (path[1:], "text/javascript"))

    def test_preferences_persist_across_loopback_ports_only_after_save(self):
        self.launch(offline=True)
        initial = {"zh": True, "save": False, "guard": True, "limit": 48, "delay": 0}
        self.assertEqual(self.config["settings"], initial)
        self.assertFalse(self.settings.parent.exists())
        saved = {"zh": False, "save": True, "guard": False, "limit": 512, "delay": 1500}
        result = self.step(path="/api/settings", raw=json.dumps(saved).encode())
        self.assertEqual(result, {"result": True})
        self.assertEqual(self.request("GET", "/api/config")["settings"], saved)
        self.assertEqual(json.loads(self.settings.read_text("utf-8")), saved)
        port = self.server.server_port
        self.launch(offline=True)
        self.assertNotEqual(self.server.server_port, port)
        self.assertEqual(self.config["settings"], saved)
        self.factory.assert_not_called()
        self.history.execute.assert_not_called()

    def test_preferences_validation_and_access(self):
        self.launch()
        path = "/api/settings"
        original = self.config["settings"]
        raw = json.dumps(original).encode()
        self.request("GET", path, 404)
        for header in ({"Host": "localhost"}, {"Origin": "null"}, {"X-Performance": "wrong"}):
            self.step(403, path=path, raw=raw, extra_headers=header)
        self.step(415, path=path, raw=raw, extra_headers={"Content-Type": "text/plain"})
        self.step(400, path=path, raw=raw, extra_headers={"Content-Length": "4097"})
        for invalid in [{"zh": True}, None, [], {}, *(dict(original, **changes) for changes in (
            {"zh": 1}, {"save": "no"}, {"guard": 0}, {"limit": 0}, {"limit": 513},
            {"limit": True}, {"limit": 1.5}, {"delay": False}, {"delay": 100}, {"extra": 1},
        ))]:
            with self.subTest(settings=invalid):
                self.step(400, path=path, raw=json.dumps(invalid).encode())
        self.assertFalse(self.settings.parent.exists())
        self.assertEqual(self.request("GET", "/api/config")["settings"], original)
        for delay in (0, 250, 750, 1500):
            data = dict(original, delay=delay, limit=1)
            self.step(path=path, raw=json.dumps(data).encode())
            self.assertEqual(self.request("GET", "/api/config")["settings"], data)
        self.engine.step.assert_not_called()

    def test_malformed_preferences_are_ignored_without_rewriting(self):
        self.settings.parent.mkdir()
        for content in (b"{", b"\xff", b'{"zh":1}', b" " * 4097):
            self.settings.write_bytes(content)
            self.assertEqual(app.load_settings(self.settings), app.DEFAULT_SETTINGS)
            self.assertEqual(self.settings.read_bytes(), content)

    def test_settings_write_failure_keeps_the_prior_file_and_configuration(self):
        self.launch(offline=True)
        original = self.config["settings"]
        self.step(path="/api/settings", raw=json.dumps(original).encode())
        change = json.dumps(dict(original, delay=250)).encode()
        with patch("app.os.replace", side_effect=OSError("private directory")):
            result = self.step(500, path="/api/settings", raw=change)
        self.assertNotIn("private", result["error"])
        self.assertEqual(list(self.settings.parent.iterdir()), [self.settings])
        self.assertEqual(app.load_settings(self.settings), original)
        self.assertEqual(self.request("GET", "/api/config")["settings"], original)

    def test_history_is_optional_and_works_offline(self):
        self.launch(offline=True)
        self.history.execute.assert_not_called()
        self.factory.assert_not_called()
        for body, result in [
            ({"action": "list"}, []),
            ({"action": "get", "id": "unknown"}, None),
            ({"action": "put", "chat": {"title": "test", "runs": ["a" * 110000]}}, True),
            ({"action": "remove", "id": "test"}, False),
        ]:
            self.history.execute.return_value = result
            response = self.step(path="/api/history", raw=json.dumps(body).encode())
            self.assertEqual(response, {"result": result})
            self.history.execute.assert_called_with(body)
        self.engine.step.assert_not_called()

    def test_history_rejects_stale_or_malformed_requests(self):
        self.launch(offline=True)
        path = "/api/history"
        raw = b'{"action":"list"}'
        self.request("GET", path, 404)
        for header in ({"Host": "localhost"}, {"Origin": "null"}, {"X-Performance": "expired"}):
            self.step(403, path=path, raw=raw, extra_headers=header)
        self.step(415, path=path, raw=raw, extra_headers={"Content-Type": "text/plain"})
        for invalid in (b"", b"[", b"[]", b"null", b"\xff"):
            self.step(400, path=path, raw=invalid)
        self.step(400, path=path, raw=raw, extra_headers={
            "Content-Length": str(app.MAX_BYTES + 4097)})
        self.history.execute.assert_not_called()

    def test_history_errors_do_not_leak_details_or_block_decisions(self):
        self.launch()
        self.history.execute.side_effect = [ValueError("private details"), OSError("private path")]
        for status in (400, 500):
            error = self.step(status, path="/api/history", raw=b'{"action":"list"}')
            self.assertNotIn("private", error["error"])
        self.assertEqual(self.step(), self.frame)

    def test_step_preserves_prompt_history_and_probabilities(self):
        self.launch()
        self.assertEqual(self.config["provider"], "developer")
        self.assertEqual(self.step(), self.frame)
        self.engine.step.assert_called_once_with(**self.task)

    def test_stale_session_and_missing_routes(self):
        self.launch()
        self.assertTrue(self.step(403, extra_headers={"X-Performance": "expired"})["error"])
        self.assertTrue(self.step(404, path="/api/unknown")["error"])
        self.assertTrue(self.request("GET", "/examples/unknown.json", 404)["error"])
        self.engine.step.assert_not_called()

    def test_malformed_input_does_not_run_the_engine(self):
        self.launch()
        self.step(415, extra_headers={"Content-Type": "text/plain"})
        for raw in (b"", b"[", b"[]", b"{}", b"\xff",
                    json.dumps(dict(self.task, prompt=None)).encode(),
                    json.dumps(dict(self.task, prompt="\ud800")).encode(),
                    json.dumps(dict(self.task, model="other")).encode()):
            with self.subTest(raw=raw):
                self.assertTrue(self.step(400, raw=raw)["error"])
        self.engine.step.assert_not_called()

    def test_validation_and_provider_errors_release_busy_flag(self):
        self.launch()
        self.engine.step.side_effect = [ValueError("internal details"),
                                        app.DecisionError("Please wait.", 7, 429), self.frame]
        self.assertNotIn("internal details", self.step(400)["error"])
        self.assertEqual(self.step(429), {"error": "Please wait.", "retry": 7})
        self.assertEqual(self.step(), self.frame)

    def test_busy_request_does_not_duplicate_the_decision(self):
        self.launch()
        started, finish = threading.Event(), threading.Event()

        def block(**kwargs):
            started.set()
            finish.wait(5)
            return self.frame

        self.engine.step.side_effect = block
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(self.step)
            try:
                self.assertTrue(started.wait(3))
                self.assertGreater(self.step(409)["retry"], 0)
                self.history.execute.return_value = []
                self.assertEqual(self.step(path="/api/history", raw=b'{"action":"list"}'),
                                 {"result": []})
                self.engine.step.assert_called_once_with(**self.task)
            finally:
                finish.set()
            self.assertEqual(pending.result(timeout=5), self.frame)


if __name__ == "__main__":
    unittest.main()
