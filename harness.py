"""One of 200 — every appended piece is a real Decision 2 choice."""
from __future__ import annotations

from datetime import timezone
from email.utils import parsedate_to_datetime
import http.client
import json
import math
import os
from pathlib import Path
import re
import ssl
import threading
import time

from codec200 import load_vocab, option_key
from loop_guard import detect_loop

ROOT = Path(__file__).resolve().parent
MODEL = "gemini-decision-2"
MAX_STEPS = 512
MAX_PROMPT = 8000
EOS = "<EOS>"

EN = """Write a short direct answer to task in lowercase. answer_so_far is the exact prefix already written. Pick the single next literal piece. Prefer whole words. Between words choose <SPACE>. Spell missing words one letter at a time, keeping repeated letters. Never restart. Choose <EOS> exactly when the nonempty answer is complete."""
SPECIAL = {
    "en": {" ": "append a single space", "\n": "line break", EOS: "finished, stop"},
}


class DecisionError(Exception):
    """Public error text only. Provider responses and request headers stay private."""
    def __init__(self, message, retry_after=0, status=502):
        super().__init__(message)
        self.retry_after = retry_after
        self.status = status


def read_setting(name):
    value = os.environ.get(name, "").strip()
    if not value and os.name == "nt":
        # Apps that were opened before setx may have inherited an older environment.
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
                value = str(winreg.QueryValueEx(key, name)[0]).strip()
        except OSError:
            pass
    return value


def endpoint(provider):
    if provider not in ("auto", "developer", "vertex"):
        raise ValueError("Unknown provider.")
    if provider != "developer":
        project = read_setting("GOOGLE_CLOUD_PROJECT") or read_setting("GCP_PROJECT")
        access = read_setting("VERTEX_ACCESS_TOKEN") or read_setting("GOOGLE_OAUTH_ACCESS_TOKEN")
        key = read_setting("VERTEX_API_KEY") or read_setting("GOOGLE_VERTEX_API_KEY")
        if provider == "vertex" or (project and (key or access)):
            if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}", project):
                raise DecisionError("Set GOOGLE_CLOUD_PROJECT to your Vertex project ID.", status=503)
            if access:
                headers = {"Authorization": "Bearer " + access, "X-Goog-User-Project": project}
            elif key:
                headers = {"x-goog-api-key": key}
            else:
                raise DecisionError("Set VERTEX_ACCESS_TOKEN or a project-bound VERTEX_API_KEY.", status=503)
            return ("vertex", "aiplatform.googleapis.com",
                    f"/v1beta1/projects/{project}/locations/global/decisions", headers)
    key = read_setting("GEMINI_DEV_API_KEY") or read_setting("GEMINI_API_KEY")
    if not key:
        raise DecisionError("Set GEMINI_DEV_API_KEY or GEMINI_API_KEY to go live. Replays are available offline.", status=503)
    return "developer", "generativelanguage.googleapis.com", "/v1beta/decisions", {"x-goog-api-key": key}


def build_request(prompt, lang, tokens, indices):
    if not isinstance(lang, str) or lang not in SPECIAL or not isinstance(prompt, str) or not prompt.strip() or len(prompt) > MAX_PROMPT:
        raise ValueError(f"Use the en vocabulary and a prompt of 1 to {MAX_PROMPT} characters.")
    if not isinstance(indices, list) or len(indices) >= MAX_STEPS:
        raise ValueError("Step count out of range.")
    if any(type(i) is not int or not 0 <= i < len(tokens) or tokens[i] == EOS for i in indices):
        raise ValueError("History contains an invalid index or an end marker.")
    previous = "".join(tokens[i] for i in indices)
    context = {"task": prompt, "answer_so_far": previous}
    question = {"type": "choice", "instructions": EN,
                "criteria": {option_key(t): SPECIAL[lang].get(t, "") for t in tokens}}
    return {"model": MODEL, "input": json.dumps(context, ensure_ascii=False),
            "questions": {"next": question}}


def _p(value):
    return type(value) in (int, float) and 0 <= value <= 1


def parse_response(data, tokens):
    try:
        ans = data["answers"]["next"]
        keys = [option_key(t) for t in tokens]
        probs_map = ans["probabilities"]
        conf = ans["confidence"]
        choice = ans["choice"]
        if ans["type"] != "choice" or not _p(conf) or set(probs_map) != set(keys):
            raise ValueError
        probs = [probs_map[k] for k in keys]
        index = keys.index(choice)
        if (not all(map(_p, probs)) or abs(math.fsum(probs) - 1) > 0.005
                or max(probs) - probs[index] > 1e-6):
            raise ValueError
        usage = data["usage"]
        count = usage.get("total_input_tokens", usage.get("totalInputTokens"))
        out = usage.get("total_output_tokens", usage.get("totalOutputTokens"))
        if type(count) is not int or count <= 0 or type(out) is not int or out != 0:
            raise ValueError
    except (ValueError, KeyError, TypeError, AttributeError):
        raise DecisionError("Incomplete or invalid Decision 2 response. No selection appended.") from None
    return {"index": index, "probs": probs, "confidence": conf, "usage": count,
            "output": 0, "stop": "eos" if tokens[index] == EOS else None, "detail": ""}


def api_error(code, raw, retry_header):
    if code in (408, 429, 500, 502, 503, 504):
        limited = code == 429
        if limited and re.search(rb"per.?day|daily", raw, re.I):
            return DecisionError("Daily project quota reached. Stopping.", status=429)
        header = (retry_header or "").strip()
        if re.fullmatch(r"[0-9]+", header):
            wait = float(header)
        else:
            try:
                date = parsedate_to_datetime(header)
                if date.tzinfo is None:
                    date = date.replace(tzinfo=timezone.utc)
                wait = date.timestamp() - time.time()
            except (ValueError, OverflowError, OSError, IndexError, TypeError):
                hint = re.search(rb'"retry[Dd]elay"\s*:\s*"(\d+(?:\.\d+)?)s"', raw)
                wait = float(hint.group(1)) if hint else (12 if limited else 3)
        message = "Google rate limit reached." if limited else f"Google temporarily unavailable (HTTP {code})."
        status = 429 if limited else 502
        if not math.isfinite(wait) or wait > 120:
            return DecisionError(message + " Please try again later.", status=status)
        return DecisionError(message, max(2, math.ceil(wait)), status)
    if code in (401, 403):
        return DecisionError(f"Access denied (HTTP {code}). Check credentials and project permissions.")
    if code == 400:
        return DecisionError("Request rejected (HTTP 400). Check the key, vocabulary and prompt.")
    return DecisionError(f"Google request failed (HTTP {code}). No fallback.")


class Engine:
    def __init__(self, provider="auto"):
        self.vocabs = {lang: load_vocab(ROOT / "vocab" / f"{lang}.json") for lang in SPECIAL}
        self.provider, self._host, self._path, self._headers = endpoint(provider)
        self._conn = None
        self._lock = threading.Lock()
        self._context = ssl.create_default_context()

    def close(self):
        if self._conn is not None:
            self._conn.close()
            self._conn = None

    def _post(self, body):
        payload = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if self._conn is None:
            self._conn = http.client.HTTPSConnection(self._host, timeout=24, context=self._context)
        try:
            self._conn.request("POST", self._path, body=payload,
                               headers={**self._headers, "Content-Type": "application/json; charset=utf-8"})
            res = self._conn.getresponse()
            raw = res.read(262145)
            if len(raw) > 262144:
                self.close()
                raise DecisionError("Response too large.")
            if res.status != 200:
                raise api_error(res.status, raw, res.getheader("Retry-After"))
            return json.loads(raw)
        except ssl.SSLCertVerificationError:
            self.close()
            raise DecisionError("HTTPS certificate verification failed.") from None
        except (http.client.HTTPException, OSError):
            self.close()
            raise DecisionError("Google connection dropped or timed out.", 2) from None
        except (ValueError, UnicodeError):
            self.close()
            raise DecisionError("Malformed response or configuration.") from None

    def step(self, prompt, lang, indices, guard=False):
        if not isinstance(lang, str) or lang not in self.vocabs or type(guard) is not bool:
            raise ValueError("Invalid vocabulary or repetition guard.")
        tokens = self.vocabs[lang]
        body = build_request(prompt, lang, tokens, indices)
        with self._lock:
            start = time.monotonic()
            data = self._post(body)
            ms = round((time.monotonic() - start) * 1000)
        frame = parse_response(data, tokens)
        frame["ms"] = ms
        if guard and not frame["stop"]:
            detail = detect_loop([tokens[i] for i in indices] + [tokens[frame["index"]]])
            if detail:
                frame.update(stop="repetition", detail=detail)
        return frame
