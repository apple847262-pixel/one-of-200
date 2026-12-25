"""ONE OF 200. Stream one Decision 2 selection at a time."""

from __future__ import annotations

import argparse
from collections import deque
import json
from pathlib import Path
import sys
import time

from harness import DecisionError, Engine, MODEL
from codec200 import load_vocab
from resume import load_partial

PROMPT_LIMIT = 8000
LANG = "en"


def _options(argv):
    parser = argparse.ArgumentParser(
        prog="python cli.py",
        description=f"ONE OF 200 / {MODEL}. Each step sends the prompt and the full "
                    "answer so far, then appends one selected English piece.",
        epilog='Example: python cli.py "What does silence sound like?" --json run.json',
    )
    parser.add_argument("prompt", nargs="?", help="your question, or read from standard input")
    parser.add_argument("--chat", action="store_true",
                        help="talk across turns, one line per question. Use :clear or :quit")
    parser.add_argument("--resume", type=Path, metavar="FILE",
                        help="continue an unfinished single-turn JSON trace, including its prefix")
    parser.add_argument("--provider", choices=["auto", "developer", "vertex"], default="auto",
                        help="API route (default: auto). The model is always Decision 2")
    parser.add_argument("--max-steps", type=int, default=48, metavar="N",
                        help="1 to 512 total selections, including resumed steps and EOS (default: 48)")
    parser.add_argument("--guard", action="store_true", help="stop on persistent repetition")
    parser.add_argument("--delay", type=int, default=0, metavar="MS",
                        help="extra milliseconds between selections (default: 0)")
    parser.add_argument("--json", type=Path, metavar="FILE",
                        help="save prompts, answers and all probabilities to a new UTF-8 file")
    args = parser.parse_args(argv)
    if not 1 <= args.max_steps <= 512:
        parser.error("--max-steps must be between 1 and 512")
    if args.delay < 0:
        parser.error("--delay must be non-negative")
    if args.resume is not None and (args.prompt is not None or args.chat):
        parser.error("--resume cannot be combined with a prompt or --chat")
    if args.prompt is None and not args.chat and args.resume is None:
        if sys.stdin.isatty():
            print("Enter your question and press Return.", file=sys.stderr)
            args.prompt = sys.stdin.readline().rstrip("\r\n")
        else:
            args.prompt = sys.stdin.read().rstrip("\r\n")
    if args.prompt is not None:
        if not args.prompt.strip():
            parser.error("the prompt must contain text")
        if len(args.prompt) > PROMPT_LIMIT:
            parser.error(f"the prompt exceeds {PROMPT_LIMIT:,} characters")
    if args.json is not None and args.json.exists():
        parser.error("the trace file exists. Choose a new file name")
    return args


def _step(engine, args, prompt, indices):
    for attempt in range(3):
        try:
            return engine.step(prompt, LANG, indices, guard=args.guard)
        except DecisionError as exc:
            delay = exc.retry_after
            if attempt == 2 or not delay or not 0 < delay <= 90:
                raise
            print(f"\n{exc}. Retrying this step in {delay:g}s ({attempt + 1}/2).",
                  file=sys.stderr)
            time.sleep(delay)


def _answer(engine, args, prompt, previous=()):
    tokens = engine.vocabs[LANG]
    frames = list(previous)
    indices = [frame["index"] for frame in frames]
    reason, code = "limit", 0
    try:
        if frames:
            print(f"Resuming after {len(frames)} recorded decisions.", file=sys.stderr)
            print("".join(tokens[i] for i in indices), end="", flush=True)
        for step in range(len(previous), args.max_steps):
            if step > len(previous) and args.delay:
                time.sleep(args.delay / 1000)
            frame = _step(engine, args, prompt, indices)
            frames.append(frame)
            indices.append(frame["index"])
            token = tokens[frame["index"]]
            if token != "<EOS>":
                print(token, end="", flush=True)
            if frame.get("stop") or token == "<EOS>":
                if frame.get("detail"):
                    print(f"\n{frame['detail']}", file=sys.stderr)
                break
    except KeyboardInterrupt:
        reason, code = "stopped", 130
    except (DecisionError, OSError, ValueError, OverflowError) as exc:
        print(f"\nRun interrupted. {exc}", file=sys.stderr)
        reason, code = "error", 1

    # A frame is committed on append, even if Ctrl+C precedes console output.
    pieces = [tokens[frame["index"]] for frame in frames]
    if pieces and pieces[-1] == "<EOS>":
        pieces.pop()
        reason = "eos"
    elif frames and frames[-1].get("stop"):
        reason = frames[-1]["stop"]
    count = sum(frame.get("usage") or 0 for frame in frames)
    label = {"eos": "EOS selected", "limit": "Step limit reached",
             "repetition": "Repetition guard triggered", "stopped": "Stopped",
             "error": "Error"}[reason]
    print(f"\n{label} / {len(frames)} decisions / {count:,} recorded input tokens",
          file=sys.stderr)
    return dict(prompt=prompt, text="".join(pieces), frames=frames, reason=reason), code


def _context(history, question):
    """Keep complete, recent user/assistant pairs. Never clip the new question."""
    if len(question) > PROMPT_LIMIT:
        raise ValueError(f"Question exceeds {PROMPT_LIMIT:,} characters.")
    if not history:
        return question
    head = 'Answer the latest question in this conversation.\n{"history":['
    tail = '],"question":' + json.dumps(question, ensure_ascii=False) + '}'
    size = len(head) + len(tail) + sum(map(len, history)) + len(history) - 1
    omitted = 0
    while history and size > PROMPT_LIMIT:
        size -= len(history.popleft()) + 1
        omitted += 1
    if omitted:
        print(f"Context limit reached. Omitted {omitted} older turn(s).", file=sys.stderr)
    return head + ",".join(history) + tail if history else question


def _chat(engine, args, record):
    history = deque()
    record["turns"] = []
    initial = args.prompt
    print("One question per line. :clear resets context. :quit ends the chat.", file=sys.stderr)
    try:
        while True:
            if initial is not None:
                question, initial = initial, None
            else:
                if sys.stdin.isatty():
                    print("You > ", end="", file=sys.stderr, flush=True)
                line = sys.stdin.readline()
                if not line:
                    return 0
                question = line.rstrip("\r\n")
            command = question.strip()
            if not command:
                continue
            if command == ":quit":
                return 0
            if command == ":clear":
                history.clear()
                print("Context cleared." + (" Earlier turns remain in the trace." if args.json else ""),
                      file=sys.stderr)
                continue
            try:
                prompt = _context(history, question)
            except ValueError as exc:
                print(f"{exc} Please shorten it.", file=sys.stderr)
                continue
            turn, code = _answer(engine, args, prompt)
            if args.json:
                record["turns"].append(dict(question=question, **turn))
            print(flush=True)
            if code:
                return code
            history.append(json.dumps({"user": question, "assistant": turn["text"]},
                                      ensure_ascii=False, separators=(",", ":")))
    except KeyboardInterrupt:
        return 130


def main(argv=None) -> int:
    try:
        args = _options(argv)
        previous = []
        if args.resume is not None:
            vocab = load_vocab(Path(__file__).resolve().parent / "vocab" / "en.json")
            saved = load_partial(args.resume, vocab)
            previous = saved["frames"]
            if args.max_steps <= len(previous):
                raise ValueError(f"Set --max-steps above the {len(previous)} recorded decisions.")
            if args.provider not in ("auto", saved["provider"]):
                raise ValueError("The provider must match the original recording.")
            args.provider = saved["provider"]
            args.prompt = saved["prompt"]
        engine = Engine(provider=args.provider)
    except KeyboardInterrupt:
        return 130
    except (DecisionError, ValueError, OSError) as exc:
        print(f"Cannot start. {exc}", file=sys.stderr)
        return 1

    print(f"{MODEL} / {engine.provider} / English / up to {args.max_steps} steps per answer",
          file=sys.stderr)
    record = dict(model=MODEL, provider=engine.provider, lang=LANG, tokens=engine.vocabs[LANG])
    try:
        if args.chat:
            code = _chat(engine, args, record)
        else:
            turn, code = _answer(engine, args, args.prompt, previous)
            record.update(turn)
    finally:
        engine.close()

    if args.json is not None:
        try:
            args.json.parent.mkdir(parents=True, exist_ok=True)
            with args.json.open("x", encoding="utf-8") as handle:
                json.dump(record, handle, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            print(f"Trace saved to {args.json}", file=sys.stderr)
        except (OSError, ValueError) as exc:
            print(f"Cannot save the trace. {exc}", file=sys.stderr)
            return 1
    return code


if __name__ == "__main__":
    # Use UTF-8 in redirected Windows streams even on systems with legacy code pages.
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if not stream.isatty():
            stream.reconfigure(encoding="utf-8")
    raise SystemExit(main())
