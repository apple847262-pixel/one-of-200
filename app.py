"""Minimal same-origin, loopback-only exhibition server. Requires Python 3.11+."""
from __future__ import annotations

import argparse
import contextlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import secrets
import threading
import time
import webbrowser

from harness import ROOT, MODEL, DecisionError, Engine, SPECIAL
from codec200 import load_vocab

FILES = {
    "/": ("index.html", "text/html"),
    "/style.css": ("style.css", "text/css"),
    "/main.js": ("main.js", "text/javascript"),
    "/archive.js": ("archive.js", "text/javascript"),
    "/visuals.js": ("visuals.js", "text/javascript"),
    "/score.js": ("score.js", "text/javascript"),
    "/receipt.js": ("receipt.js", "text/javascript"),
    "/mark.svg": ("mark.svg", "image/svg+xml"),
}
EXAMPLES = ("silence", "freedom", "zebra", "math", "hello", "paris", "dream", "balloon")


class Exhibition(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def __init__(self, port, provider="auto", offline=False):
        self.nonce = secrets.token_hex(24)
        self.last_seen = time.monotonic()
        self.active = threading.Lock()
        self.engine = None
        warning = "Offline mode. Only saved runs can be played." if offline else ""
        if not offline:
            try:
                self.engine = Engine(provider)
            except DecisionError as exc:
                warning = str(exc)
        self.configuration = {
            "model": MODEL,
            "provider": self.engine.provider if self.engine else "offline",
            "warning": warning,
            "nonce": self.nonce,
            "vocabs": (self.engine.vocabs if self.engine else
                       {k: load_vocab(ROOT / "vocab" / f"{k}.json") for k in SPECIAL}),
            "examples": list(EXAMPLES),
        }
        super().__init__(("127.0.0.1", port), Handler)
        self.origin = f"http://127.0.0.1:{self.server_port}"

    def server_close(self):
        super().server_close()
        if self.engine:
            self.engine.close()


class Handler(BaseHTTPRequestHandler):
    server_version = "OneOf200"
    sys_version = ""
    timeout = 30

    def log_message(self, *args):
        pass

    def send_bytes(self, content, mime, status=200):
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; object-src 'none'; "
                         "base-uri 'none'; frame-ancestors 'none'; form-action 'none'; "
                         "style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:")
        self.end_headers()
        with contextlib.suppress(OSError):
            self.wfile.write(content)

    def emit(self, obj, status=200):
        self.send_bytes(json.dumps(obj, ensure_ascii=False, allow_nan=False).encode("utf8"),
                        "application/json", status)

    def local(self):
        return self.headers.get("Host") == self.server.origin[7:]

    def do_GET(self):
        if not self.local():
            return self.emit({"error": "Loopback access only."}, 403)
        path = self.path.partition("?")[0]
        self.server.last_seen = time.monotonic()
        if path == "/api/config":
            return self.emit(self.server.configuration)
        if path in FILES:
            name, mime = FILES[path]
            file = ROOT / "web" / name
        elif path in {"/examples/" + e + ".json" for e in EXAMPLES}:
            file, mime = ROOT / "examples" / path.split("/")[-1], "application/json"
        else:
            return self.emit({"error": "Page not found."}, 404)
        try:
            data = file.read_bytes()
        except OSError:
            return self.emit({"error": "Missing asset. Check your installation."}, 404)
        self.send_bytes(data, mime)

    def do_POST(self):
        if (not self.local() or self.headers.get("Origin") != self.server.origin or
                self.headers.get("X-Performance") != self.server.nonce):
            return self.emit({"error": "Local session expired. Reload this page."}, 403)
        if self.path != "/api/step":
            return self.emit({"error": "Endpoint not found."}, 404)
        if not self.server.engine:
            return self.emit({"error": self.server.configuration["warning"]}, 503)
        if self.headers.get_content_type() != "application/json":
            return self.emit({"error": "Expected JSON."}, 415)
        try:
            length = int(self.headers.get("Content-Length", "-1"))
            if not 0 < length <= 100000:
                raise ValueError
            task = json.loads(self.rfile.read(length).decode("utf8"))
            if not isinstance(task, dict) or set(task) != {"prompt", "lang", "indices", "guard"}:
                raise ValueError
            task["prompt"].encode("utf-8")
        except (ValueError, TypeError, KeyError, RecursionError, AttributeError):
            return self.emit({"error": "Malformed or oversized submission."}, 400)
        if not self.server.active.acquire(blocking=False):
            return self.emit({"error": "Another decision is in progress.", "retry": 2}, 409)
        try:
            self.server.last_seen = time.monotonic()
            result = self.server.engine.step(**task)
            self.emit(result)
        except DecisionError as exc:
            self.emit({"error": str(exc), "retry": exc.retry_after}, exc.status)
        except (ValueError, TypeError):
            self.emit({"error": "Check input length, vocabulary and previous choices."}, 400)
        finally:
            self.server.active.release()


def start(args):
    try:
        server = Exhibition(args.port, args.provider, args.offline)
    except OSError:
        if args.port != 8720:
            raise
        server = Exhibition(0, args.provider, args.offline)
    with server:
        print(f"One of 200  ·  {MODEL}  ·  {server.configuration['provider']}", flush=True)
        print(server.origin + "/", flush=True)
        print("Press Ctrl+C to close the local studio.", flush=True)
        if not args.no_open:
            webbrowser.open(server.origin + "/")
        if args.idle_minutes:
            server.timeout = 2
            while time.monotonic() - server.last_seen < args.idle_minutes * 60:
                server.handle_request()
        else:
            server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="One of 200 • local studio")
    parser.add_argument("--port", type=int, default=8720)
    parser.add_argument("--provider", choices=("auto", "developer", "vertex"), default="auto")
    parser.add_argument("--no-open", action="store_true", help="do not open the browser")
    parser.add_argument("--offline", action="store_true", help="replay only, no credentials or API requests")
    parser.add_argument("--idle-minutes", type=int, default=0, help="exit after this many idle minutes (default: never)")
    try:
        start(parser.parse_args())
    except KeyboardInterrupt:
        pass

