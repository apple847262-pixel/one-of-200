"""Validate a saved, unfinished One of 200 single turn before any API call."""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Sequence


_MAX_BYTES = 8 * 1024 * 1024
_FIELDS = {"model", "provider", "lang", "tokens", "prompt", "text", "frames", "reason"}
_FRAME = {"index", "probs", "confidence", "usage", "output", "ms", "stop", "detail"}


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate JSON key in the trace.")
    return obj


def _probability(x):
    return type(x) in (int, float) and 0 <= x <= 1


def _check_frame(frame, tokens, step):
    if not isinstance(frame, dict) or frame.keys() != _FRAME:
        raise ValueError(f"Step {step} has missing or unexpected fields.")
    i = frame["index"]
    if type(i) is not int or not 0 <= i < 200:
        raise ValueError(f"Invalid choice at step {step}.")
    if frame["stop"] is not None or frame["detail"] != "" or tokens[i] == "<EOS>":
        raise ValueError(f"Step {step} already contains a stop marker.")
    p = frame["probs"]
    if (not isinstance(p, list) or len(p) != 200 or not all(map(_probability, p))
            or abs(math.fsum(p) - 1) > 0.005 or max(p) - p[i] > 1e-6
            or not _probability(frame["confidence"])):
        raise ValueError(f"Invalid probabilities at step {step}.")
    if (type(frame["usage"]) is not int or not 1 <= frame["usage"] <= 262144
            or type(frame["output"]) is not int or frame["output"] != 0
            or type(frame["ms"]) is not int or not 0 <= frame["ms"] <= 2**53 - 1):
        raise ValueError(f"Invalid usage or elapsed time at step {step}.")
    return tokens[i]


def load_partial(path: str | Path, tokens: Sequence[str]) -> dict:
    """Read a single-turn CLI trace and preserve every original token boundary.

    Pass the engine's validated English vocabulary as tokens. The returned object
    retains its original frames, including probability vectors and timing data.
    Raises OSError on a read failure and ValueError on an unusable recording.
    """
    source = Path(path)
    if not source.is_file():
        raise ValueError("The resume path must be a regular file.")
    with source.open("rb") as handle:
        raw = handle.read(_MAX_BYTES + 1)
    if len(raw) > _MAX_BYTES:
        raise ValueError("The resume file exceeds 8 MiB.")
    try:
        run = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise ValueError("Expected a valid UTF-8 JSON trace without duplicate keys.") from None
    if not isinstance(run, dict) or run.keys() != _FIELDS:
        raise ValueError("Resume requires a single-turn trace, not a chat log.")
    if (run["model"] != "gemini-decision-2" or run["lang"] != "en"
            or run["provider"] not in ("vertex", "developer")
            or len(tokens) != 200 or run["tokens"] != list(tokens)):
        raise ValueError("The model, provider or ordered English vocabulary does not match.")
    if run["reason"] not in ("stopped", "limit", "error"):
        raise ValueError("Only interrupted, failed or step-limited runs can resume.")
    prompt = run["prompt"]
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 8000:
        raise ValueError("The saved prompt is empty or too long.")
    try:
        prompt.encode("utf-8")
    except UnicodeError:
        raise ValueError("Invalid Unicode in the saved prompt.") from None
    frames = run["frames"]
    if not isinstance(frames, list) or not 1 <= len(frames) < 512:
        raise ValueError("Resume requires 1 to 511 previously recorded steps.")
    text = "".join(_check_frame(f, tokens, n) for n, f in enumerate(frames, 1))
    if run["text"] != text:
        raise ValueError("The saved text does not match the recorded choices.")
    return run
