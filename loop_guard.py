"""Optional stop signal for exact repeated suffixes of model-selected pieces."""

_MAX_PERIOD = 32
_WINDOW = 32 * _MAX_PERIOD
_SOUNDS = ("ha", "he", "hi", "ho", "ah", "eh", "oh", "haha", "hehe", "lol", "la")


def _threshold(block: list[str]) -> int | None:
    """Demand more evidence for expressive sounds, spelling and whitespace."""
    word = "".join(block)
    letters = "".join(c for c in word if c.isalpha()).lower()
    if not letters:
        if any(c.isnumeric() for c in word):
            return None  # Repeating decimals and digit strings can be intentional.
        return 32
    # A partial final syllable can rotate the period in letter-by-letter mode.
    if any(len(letters) == len(s) and letters in s + s for s in _SOUNDS):
        return 16
    if len(letters) == 1:
        return 12
    return 5 if len(block) == 1 else 4


def detect_loop(parts: list[str]) -> str | None:
    """Suggest stopping without changing the output. Keep a separate step cap.

    Only the current suffix matters. Match literal token boundaries, including
    spaces and newlines, without normalizing or re-tokenizing model output.
    """
    tail = parts[-_WINDOW:]
    if len(tail) < 4 or any(not p or len(p) > 128 for p in tail):
        return None
    for width in range(1, min(_MAX_PERIOD, len(tail) // 4) + 1):
        block = tail[-width:]
        if tail[-4 * width:] != block * 4:
            continue
        # Only consider the shortest matching period. Otherwise a longer
        # multiple could defeat the higher threshold for laughter or spelling.
        count = _threshold(block)
        if count is not None and tail[-count * width:] == block * count:
            return f"The same {width}-token sequence repeated {count} times."
        return None
    return None
