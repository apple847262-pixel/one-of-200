"""Exercise the desktop host protocol over real pipes and loopback."""

from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
from pathlib import Path
import re
import socket
import subprocess
import sys
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "desktop_server.py"


class DesktopServerTests(unittest.TestCase):
    def check_lifetime(self, stop_line):
        args = [sys.executable, "-B", "-X", "utf8", str(SCRIPT), "--offline"]
        with ThreadPoolExecutor(1) as pool, subprocess.Popen(
            args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ) as proc:
            try:
                line = pool.submit(proc.stdout.readline).result(timeout=15)
                match = re.fullmatch(rb"http://127\.0\.0\.1:([1-9]\d{0,4})/\r?\n", line)
                self.assertIsNotNone(match, "Expected a single loopback URL")
                address = ("127.0.0.1", int(match[1]))
                conn = HTTPConnection(*address, timeout=5)
                try:
                    conn.request("GET", "/api/config")
                    response = conn.getresponse()
                    self.assertEqual(response.status, 200)
                    config = json.loads(response.read())
                    self.assertEqual(config["provider"], "offline")
                    self.assertEqual(config["model"], "gemini-decision-2")
                finally:
                    conn.close()

                if stop_line:
                    # Leave stdin open. The line alone must stop the worker.
                    proc.stdin.write(b"stop\r\n")
                    proc.stdin.flush()
                else:
                    proc.stdin.close()
                self.assertEqual(proc.wait(timeout=8), 0)
                self.assertEqual(proc.stdout.read(), b"")
                self.assertEqual(proc.stderr.read(), b"")
                with socket.socket() as probe:
                    probe.settimeout(1)
                    self.assertNotEqual(probe.connect_ex(address), 0)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=5)

    def test_explicit_shutdown(self):
        self.check_lifetime(stop_line=True)

    def test_parent_pipe_closed(self):
        self.check_lifetime(stop_line=False)
