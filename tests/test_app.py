"""Exercise the exhibition over loopback only. No credentials or Google client."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
import threading
import unittest
from unittest.mock import patch

import app
from codec200 import load_vocab


class ExhibitionTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("harness.read_setting", side_effect=AssertionError("No credentials")))
        self.factory = self.enterContext(patch("app.Engine", autospec=True))
        self.engine = self.factory.return_value
        self.engine.provider = "developer"
        self.engine.vocabs = {"en": load_vocab(app.ROOT / "vocab" / "en.json")}
        self.frame = {"index": 0, "probs": [1.0] + [0.0] * 199, "confidence": 1,
                      "ms": 219, "usage": 1250, "output": 0, "stop": None, "detail": ""}
        self.engine.step.return_value = self.frame
        self.task = {"prompt": "  Hello!\nGo on.  ", "lang": "en", "indices": [3, 3, 2], "guard": True}

    def launch(self, offline=False):
        self.server = self.enterContext(app.Exhibition(0, offline=offline))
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
                self.engine.step.assert_called_once_with(**self.task)
            finally:
                finish.set()
            self.assertEqual(pending.result(timeout=5), self.frame)


if __name__ == "__main__":
    unittest.main()
