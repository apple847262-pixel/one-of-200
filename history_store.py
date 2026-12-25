"""Optional local chat history. No files are created until the first save."""
from __future__ import annotations

import hashlib
import json
import math
import os
from pathlib import Path
import re
import stat
import tempfile
import threading


MAX_BYTES = 16 * 1024 * 1024
MAX_TURNS = 300
_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
_FIELDS = {"id", "title", "updatedAt", "runs"}
_RUN = {"model", "provider", "lang", "tokens", "prompt", "text", "frames", "reason"}
_FRAME = {"index", "probs", "confidence", "usage", "output", "ms", "stop", "detail"}
_LOCK = threading.RLock()


def _directory() -> Path:
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local"
    else:
        base = os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state"
    return Path(base) / "OneOf200" / "History"


def _is_link(path: Path) -> bool:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    )


def _check_id(value):
    if not isinstance(value, str) or not _ID.fullmatch(value):
        raise ValueError("Invalid history ID.")
    return value


def _unique(items):
    obj = dict(items)
    if len(obj) != len(items):
        raise ValueError("Duplicate JSON key.")
    return obj


def _probability(value):
    return type(value) in (int, float) and 0 <= value <= 1


def _validate_run(run, tokens):
    if (not isinstance(run, dict) or run.keys() != _RUN
            or run["model"] != "gemini-decision-2" or run["lang"] != "en"
            or run["provider"] not in ("developer", "vertex")
            or run["tokens"] != tokens or not isinstance(run["prompt"], str)
            or not run["prompt"].strip() or len(run["prompt"]) > 8000
            or run["reason"] not in ("stopped", "limit", "error", "repetition", "eos")
            or not isinstance(run["frames"], list) or len(run["frames"]) > 512
            or (not run["frames"] and run["reason"] not in ("stopped", "error"))):
        raise ValueError("Invalid history turn.")
    answer = []
    for step, frame in enumerate(run["frames"], 1):
        if not isinstance(frame, dict) or frame.keys() != _FRAME:
            raise ValueError("Invalid history frame.")
        i, probs = frame["index"], frame["probs"]
        last = step == len(run["frames"])
        stop = run["reason"] if last and run["reason"] in ("eos", "repetition") else None
        if (type(i) is not int or not 0 <= i < 200 or not isinstance(probs, list)
                or len(probs) != 200 or not all(map(_probability, probs))
                or abs(math.fsum(probs) - 1) > 0.005 or max(probs) - probs[i] > 0.0000011
                or not _probability(frame["confidence"])
                or type(frame["ms"]) not in (int, float) or not 0 <= frame["ms"] <= 86400000
                or type(frame["usage"]) is not int or not 1 <= frame["usage"] <= 262144
                or type(frame["output"]) is not int or frame["output"] != 0
                or not isinstance(frame["detail"], str) or len(frame["detail"]) > 1000
                or frame["stop"] != stop or (tokens[i] == "<EOS>") != (stop == "eos")):
            raise ValueError("Invalid history decision.")
        if stop != "eos":
            answer.append(tokens[i])
    if run["text"] != "".join(answer):
        raise ValueError("History answer does not match its decisions.")


class HistoryStore:
    def __init__(self, directory=None):
        self._summaries = {}
        self.directory = Path(directory) if directory is not None else _directory()
        self.tokens = json.loads((Path(__file__).parent / "vocab/en.json").read_text("utf-8-sig"))

    def _path(self, key):
        path = self.directory / (_check_id(key) + ".json")
        if _is_link(self.directory) or _is_link(path):
            raise ValueError("History links are not supported.")
        return path

    def _validate(self, chat, *, serialize=True):
        if (not isinstance(chat, dict) or chat.keys() != _FIELDS
                or not isinstance(chat["title"], str)
                or type(chat["updatedAt"]) is not int or not 0 <= chat["updatedAt"] < 2**53
                or not isinstance(chat["runs"], list) or not 1 <= len(chat["runs"]) <= MAX_TURNS):
            raise ValueError("Invalid history record.")
        _check_id(chat["id"])
        for run in chat["runs"]:
            _validate_run(run, self.tokens)
        if not serialize:
            # Source bytes have already passed the read limit. Only escaped
            # string fields can contain unpaired surrogates after JSON decode.
            chat["title"].encode("utf8")
            for run in chat["runs"]:
                run["prompt"].encode("utf8")
                for frame in run["frames"]:
                    frame["detail"].encode("utf8")
            return
        try:
            raw = json.dumps(chat, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        except (TypeError, RecursionError) as exc:
            raise ValueError("Invalid history JSON.") from exc
        if len(raw) > MAX_BYTES:
            raise ValueError("History record exceeds 16 MiB.")
        return raw

    def _get(self, key, *, summary=False):
        path = self._path(key)
        if not path.is_file():
            return None
        with path.open("rb") as f:
            raw = f.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("History record exceeds 16 MiB.")
        # List views cache only metadata in memory. A new process or a
        # changed file always takes the validation path, as does opening a chat.
        fingerprint = hashlib.sha256(raw).digest()
        cached = self._summaries.get(key)
        if summary and cached and cached[0] == fingerprint:
            return cached[1].copy()
        try:
            chat = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique)
        except RecursionError as exc:
            raise ValueError("Invalid history JSON.") from exc
        self._validate(chat, serialize=False)
        if chat["id"] != key:
            raise ValueError("History ID does not match its filename.")
        row = {name: chat[name] for name in ("id", "title", "updatedAt")}
        self._summaries[key] = (fingerprint, row)
        return row.copy() if summary else chat

    def _put(self, chat):
        # Checkpoints are ordinary resumable traces. Never mutate a live caller's run.
        if isinstance(chat, dict) and isinstance(chat.get("runs"), list) and chat["runs"]:
            last = chat["runs"][-1]
            if isinstance(last, dict) and last.get("reason") == "":
                chat = {**chat, "runs": [*chat["runs"][:-1], {**last, "reason": "stopped"}]}
        raw = self._validate(chat)
        path = self._path(chat["id"])
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        pending = tempfile.NamedTemporaryFile(mode="wb", dir=self.directory, delete=False)
        try:
            with pending:
                pending.write(raw)
                pending.flush()
                os.fsync(pending.fileno())
            os.replace(pending.name, path)
        finally:
            Path(pending.name).unlink(missing_ok=True)
        row = {name: chat[name] for name in ("id", "title", "updatedAt")}
        self._summaries[chat["id"]] = (hashlib.sha256(raw).digest(), row)
        return True

    def _list(self):
        if _is_link(self.directory):
            raise ValueError("History links are not supported.")
        if not self.directory.is_dir():
            return []
        rows = []
        for path in self.directory.glob("*.json"):
            try:
                chat = self._get(path.stem, summary=True)
            except (ValueError, OSError):
                continue  # A damaged or unreadable chat must not hide its neighbors.
            if chat is not None:
                rows.append(chat)
        self._summaries = {row["id"]: self._summaries[row["id"]] for row in rows}
        rows.sort(key=lambda row: (row["updatedAt"], row["id"]), reverse=True)
        return rows

    def execute(self, body):
        if not isinstance(body, dict):
            raise ValueError("Expected a history operation.")
        action = body.get("action")
        with _LOCK:
            if action == "list":
                return self._list()
            if action == "get":
                return self._get(body.get("id"))
            if action == "put":
                return self._put(body.get("chat"))
            if action == "remove":
                path = self._path(body.get("id"))
                self._summaries.pop(path.stem, None)
                try:
                    path.unlink()
                except FileNotFoundError:
                    return False
                return True
        raise ValueError("Unknown history operation.")
