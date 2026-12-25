"""Fixed, ordered vocabulary for a 200-way Decisions API choice."""

from __future__ import annotations

import json
import string
import unicodedata
from collections.abc import Iterable, Sequence
from pathlib import Path

__all__ = ["load_vocab", "validate_vocab", "option_key", "encode", "decode"]

_EOS = "<EOS>"
_ESCAPES = {" ": "<SPACE>", "\n": "<NL>"}
_REQUIRED = (*string.ascii_lowercase, *_ESCAPES, _EOS)


def option_key(token: str) -> str:
    """Escape whitespace at the edges of an API option. Keep the raw token for output."""
    if token in _ESCAPES:
        return _ESCAPES[token]
    if not (token.startswith(" ") or token.endswith(" ")):
        return token
    left = len(token) - len(token.lstrip(" "))
    body = token.strip(" ")
    right = len(token) - left - len(body)
    return "␣" * left + body + "␣" * right


def validate_vocab(tokens: Sequence[str]) -> None:
    """Validate a full vocabulary without changing its spelling or order."""
    if not isinstance(tokens, Sequence) or isinstance(tokens, str) or len(tokens) != 200:
        raise ValueError("Expected a vocabulary of exactly 200 strings")
    seen: dict[str, int] = {}
    for index, token in enumerate(tokens):
        if not isinstance(token, str) or not token:
            raise ValueError(f"Token {index} must be a nonempty string")
        if token != _EOS and _EOS in token:
            raise ValueError(f"Token {index} contains the reserved end marker {_EOS}")
        if token != "\n" and not token.isprintable():
            raise ValueError(f"Token {index} contains unsupported whitespace or control characters")
        key = option_key(token)
        if len(key) > 128 or len(key.encode("utf-8")) > 512:
            raise ValueError(f"Option {index} exceeds 128 characters or 512 UTF-8 bytes")
        canonical = unicodedata.normalize("NFC", key)
        if canonical in seen:
            raise ValueError(f"Tokens {seen[canonical]} and {index} have the same option key")
        seen[canonical] = index
    missing = [option_key(token) for token in _REQUIRED if token not in tokens]
    if missing:
        raise ValueError("Missing required tokens: " + ", ".join(missing))


def load_vocab(path: str | Path) -> list[str]:
    """Read a JSON array, accepting an optional UTF-8 BOM on Windows."""
    tokens = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    validate_vocab(tokens)
    return tokens


def encode(text: str, tokens: Sequence[str]) -> list[int]:
    """Greedily match the longest token at each zero-based character offset."""
    validate_vocab(tokens)
    if not isinstance(text, str):
        raise TypeError("Expected a string to encode")
    if _EOS in text:
        raise ValueError(f"Reserved end marker {_EOS} at offset {text.index(_EOS)}")
    heads: dict[str, list[tuple[str, int]]] = {}
    for index, token in enumerate(tokens):
        if token != _EOS:
            heads.setdefault(token[0], []).append((token, index))
    for choices in heads.values():
        choices.sort(key=lambda item: len(item[0]), reverse=True)
    result: list[int] = []
    offset = 0
    while offset < len(text):
        for token, index in heads.get(text[offset], ()):
            if text.startswith(token, offset):
                result.append(index)
                offset += len(token)
                break
        else:
            raise ValueError(f"No matching token for {text[offset]!r} at offset {offset}")
    return result


def decode(indices: Iterable[int], tokens: Sequence[str]) -> str:
    """Join raw pieces, stopping before the first end marker."""
    validate_vocab(tokens)
    parts: list[str] = []
    for position, index in enumerate(indices):
        if type(index) is not int or not 0 <= index < len(tokens):
            raise ValueError(f"Token ID at position {position} must be an integer from 0 to 199")
        token = tokens[index]
        if token == _EOS:
            break
        parts.append(token)
    return "".join(parts)
