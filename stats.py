"""Offline usage report for One of 200 recordings. No network or API key."""

import argparse
import json
import math
import sys
from pathlib import Path


def summarize(run):
    """Count decisions including EOS and literal text characters excluding EOS."""
    frames, text = run["frames"], run["text"]
    if not isinstance(frames, list) or not isinstance(text, str):
        raise ValueError("invalid frames or text")
    inputs = outputs = elapsed = 0
    for frame in frames:
        used, generated, ms = frame["usage"], frame["output"], frame["ms"]
        if type(used) is not int or used < 1 or type(generated) is not int or generated < 0:
            raise ValueError("invalid token count")
        if type(ms) not in (int, float) or not math.isfinite(ms) or ms < 0:
            raise ValueError("invalid latency")
        inputs += used
        outputs += generated
        elapsed += ms
    return len(frames), inputs, outputs, len(text), elapsed


def read_rows(path):
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict) or data.get("model") != "gemini-decision-2":
        raise ValueError("expected a Gemini Decision 2 recording")
    if "turns" not in data:
        return [(path.stem, summarize(data))]
    if not isinstance(data["turns"], list) or not data["turns"]:
        raise ValueError("no chat turns")
    return [(f"{path.stem} #{i}", summarize(turn)) for i, turn in enumerate(data["turns"], 1)]


def report(rows):
    def format_row(label, values):
        n, inputs, outputs, chars, ms = values
        return (label, f"{n:,}", f"{inputs:,}", f"{outputs:,}", f"{chars:,}",
                f"{ms / 1000:.3f}", f"{ms / n:.1f}" if n else "-")

    totals = [sum(column) for column in zip(*(values for _, values in rows))]
    table = [("Recording", "Decisions", "Input", "Output", "Chars", "API (s)", "ms/step")]
    table.extend(format_row(*row) for row in rows)
    table.append(format_row(f"Total ({len(rows)})", totals))
    widths = [max(map(len, col)) for col in zip(*table)]
    for i, row in enumerate(table):
        if i in (1, len(table) - 1):
            print("  ".join("-" * width for width in widths))
        print("  ".join(s.rjust(w) if j else s.ljust(w)
                        for j, (s, w) in enumerate(zip(row, widths))))


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Summarize saved decisions, API tokens, text length and latency offline.",
        epilog="Chars includes whitespace. API time excludes pacing and retry delays.")
    parser.add_argument("paths", nargs="*", type=Path, help="JSON files or directories (default: examples/)")
    paths = parser.parse_args(argv).paths or [Path(__file__).resolve().parent / "examples"]
    rows, seen = [], set()
    errors = False
    for path in paths:
        files = sorted(path.glob("*.json")) if path.is_dir() else [path]
        if not files:
            print(f"{path}: no JSON files", file=sys.stderr)
            errors = True
        for file in files:
            try:
                key = file.resolve()
                if key not in seen:
                    seen.add(key)
                    rows.extend(read_rows(file))
            except (OSError, ValueError, TypeError, KeyError, OverflowError, RecursionError) as exc:
                print(f"{file}: {exc}", file=sys.stderr)
                errors = True
    if rows:
        report(rows)
    return int(errors)


if __name__ == "__main__":
    raise SystemExit(main())
