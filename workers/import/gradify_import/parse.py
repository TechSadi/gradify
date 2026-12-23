"""Turns extracted lines into question drafts.

The rules are in docs/ARCHITECTURE.md (Import and OCR pipeline, Parsing). A correct
answer is never guessed: proposed_correct is filled only from an answer key or an inline
answer written in the file, and only when it names exactly one option or value.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field, replace

from gradify_import.flags import has_duplicate_options, mark_duplicates
from gradify_import.model import BBox, Line

MAX_OPTIONS = 6
# A question number may skip a few (a missing question), not jump: "1945." at the start
# of a wrapped line is text, not question 1945.
MAX_NUMBER_JUMP = 20

_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")

_DASH = "\\-\u2013\u2014"  # hyphen, en dash, em dash (inside a character class)
_KEY_WORDS = (
    r"answers?|answers?\s*keys?|key|answer\s*sheet|solutions?|marking\s+scheme"
    r"|correct\s+answers?"
)
_KEY_HEADING = re.compile(rf"^\s*(?:{_KEY_WORDS})\s*:?\s*$", re.I)
# A heading with its first entries on the same line: "Answer Key: 1. A 2. B". The singular
# "Answer:" and "Correct answer:" are left out: they are inline answers ("Answer: 3 apples").
_KEY_HEADING_ENTRIES = re.compile(
    rf"^\s*(?!(?:correct\s+)?answer\b\s*[:{_DASH}]?\s*\d)(?:{_KEY_WORDS})\s*[:{_DASH}]?\s*"
    r"(?P<rest>(?:q\s*)?\d.*)$",
    re.I,
)
_QUESTION_START = re.compile(
    rf"^\s*(?:question\s+(?P<a>\d+)\s*[.):{_DASH}]?\s*"
    rf"|q\s*[.{_DASH}]?\s*(?P<b>\d+)\s*[.):{_DASH}]?(?:\s+|$)"
    r"|(?P<c>\d+)[.)](?:\s+|$)"
    # Looser forms "1 -", "1- " and "1 .": only in sequence (see _blocks), and not before a
    # digit or an operator, so "2 - 1 + 3" on a wrapped line stays text.
    rf"|(?P<d>\d+)(?:\s*[{_DASH}]|\s+\.)\s+(?=[^\d\s=+*/\u00d7\u00f7{_DASH}]))",
    re.I,
)
# "Q1", "Q.1", "Q-1": the question prefix a key entry may carry, as in the numbering.
_KEY_Q = rf"q\s*(?:[.{_DASH}]\s*)?"
# A key entry marker: "1.", "1)", "1-", "1 –", "1:", "1", "Q1." or "Q.1" followed by a
# space. It may follow a comma or semicolon right after an answer: "1. A,2. B".
_KEY_MARK = re.compile(
    rf"(?:^|(?<=\s)|(?<=[A-Za-z.)\]][,;]))(?:{_KEY_Q})?(\d+)\s*([.):{_DASH}]?)(?=\s)", re.I
)
# A compact entry: "1A", "1.A", "1-A", "1)A", "1:True". Rewritten to "1. A" before reading;
# kept only when its answer is one letter, roman numeral or true/false (see _key_entries).
_COMPACT_ENTRY = re.compile(
    rf"(?:^|(?<=\s)|(?<=[A-Za-z.)\]][,;]))(?P<mark>(?:{_KEY_Q})?\d+)(?P<p>[.):{_DASH}]?)"
    r"(?P<ans>true|false|[ivx]+|[a-z])(?=[\s,;.]|$)",
    re.I,
)
_COMPACT_ANSWER = re.compile(r"^(?:true|false|[ivx]+|[a-z])$", re.I)
_ANSWER_LINE = re.compile(
    rf"^\s*\(?\s*(?:correct\s+)?(?:answer|ans)\s*[:.{_DASH}]\s*(.+?)\)?\s*$", re.I
)
# Looser inline answers, accepted only when short (_SHORT_ANSWER_WORDS): "Correct: B" and
# "The (correct) answer is B." ("The" capitalised, so a wrapped "the answer is ..." stays).
_SHORT_ANSWER_LINE = re.compile(
    r"^\s*(?:correct\s*:|(?-i:T)he\s+(?:correct\s+)?answer\s+is\s*:?)\s*(.+?)\.?\s*$", re.I
)
_SHORT_ANSWER_WORDS = 3
_TRAILING_ANSWER = re.compile(
    rf"\s*\(\s*(?:(?:correct\s+)?(?:answer|ans)|correct)\s*[:.{_DASH}]\s*([^()]+?)\s*\)\s*$",
    re.I,
)
_TF_MARKER = re.compile(
    r"\s*(?:\(\s*)?(?<![A-Za-z])(?:true\s*/\s*false|true\s+or\s+false|t\s*/\s*f)"
    r"(?:\s*\))?\s*[?.]?\s*$",
    re.I,
)
# The same marker at the start of the stem, followed by ":" or "-" or in parentheses:
# "T/F: ...", "(True/False) ...", "True or False: ...".
_TF_WORDS = r"true\s*/\s*false|true\s+or\s+false|t\s*/\s*f"
_TF_LEAD = re.compile(
    rf"^\s*(?:\(\s*(?:{_TF_WORDS})\s*\)\s*[:.{_DASH}]?|(?:{_TF_WORDS})\s*[:{_DASH}])\s*", re.I
)
_BLANK = re.compile(r"_{3,}|\u2026{2,}|\.{4,}|\[blank\]", re.I)
# Answer alternatives: " / " or "/" (not inside a number like 3/4), " or ", ";".
_ALTERNATIVES = re.compile(r"\s*(?<!\d)/(?!\d)\s*|\s+or\s+|\s*;\s*")

_LETTERS = ["A", "B", "C", "D", "E", "F", "G"]
_ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii"]
# One label list per scheme. The 7th label is read only to flag it and drop it.
SCHEMES: dict[str, list[str]] = {
    "A": _LETTERS,
    "a": [x.lower() for x in _LETTERS],
    "i": _ROMAN,
    "I": [x.upper() for x in _ROMAN],
}


@dataclass(slots=True)
class Draft:
    """One question found in the file, before it is turned into JSON.

    options holds the MCQ option texts in label order (empty for other types).
    proposed_correct is {"optionId"}, {"value"}, {"accepted"} or None.
    ocr_confidence is the mean Tesseract confidence of its OCR lines (None without any).
    """

    position: int
    number: int
    page: int = 1
    bbox: BBox | None = None
    raw_text: str = ""
    proposed_type: str = "fill_blank"
    stem: str = ""
    options: list[str] = field(default_factory=list)
    proposed_correct: dict | None = None
    flags: set[str] = field(default_factory=set)
    ocr_confidence: float | None = None


@dataclass(slots=True)
class _Block:
    number: int
    lines: list[Line]
    first_text: str  # the first line without its number prefix


@dataclass(slots=True)
class _Option:
    label: str  # as written, e.g. "(a)" or "B."
    parts: list[str]

    @property
    def text(self) -> str:
        return collapse(" ".join(self.parts))


def clean(text: str) -> str:
    """Remove control characters (except tab and newline)."""
    return _CONTROL.sub("", text)


def collapse(text: str) -> str:
    return " ".join(text.split())


def parse(lines: list[Line]) -> list[Draft]:
    lines = [replace(line, text=clean(line.text)) for line in lines]
    body, key = _split_key(lines)
    drafts = [_draft(position, block, key) for position, block in enumerate(_blocks(body), 1)]
    mark_duplicates(drafts)
    return drafts


# --- Answer key -------------------------------------------------------------------------


def _key_entries(text: str) -> list[tuple[int, str]] | None:
    """Reads "1. B   2. C" style entries. None when the line doesn't start with one.

    Compact entries ("1A", "1.A", "1-A") are read as "1. A" when every one of them then has a
    one-token answer; otherwise the line is read as written ("1. 2D shape" stays one entry).
    """
    s = text.strip()
    compact: set[int] = set()

    def spaced(match: re.Match[str]) -> str:
        compact.add(int(re.sub(r"\D", "", match["mark"])))
        return f"{match['mark']}{match['p'] or '.'} {match['ans']}"

    rewritten = _COMPACT_ENTRY.sub(spaced, s)
    if compact:
        entries = _read_entries(rewritten)
        answers = dict(entries or [])
        if all(n in answers and _COMPACT_ANSWER.match(answers[n]) for n in compact):
            return entries
    return _read_entries(s)


def _read_entries(s: str) -> list[tuple[int, str]] | None:
    marks = list(_KEY_MARK.finditer(s))
    if not marks or marks[0].start() != 0:
        return None
    punctuated = bool(marks[0].group(2))
    chosen = [marks[0]]
    for mark in marks[1:]:
        prev = chosen[-1]
        if bool(mark.group(2)) != punctuated:
            continue
        if not s[prev.end() : mark.start()].strip():
            continue
        if int(mark.group(1)) <= int(prev.group(1)):
            continue
        chosen.append(mark)
    entries = []
    for index, mark in enumerate(chosen):
        end = chosen[index + 1].start() if index + 1 < len(chosen) else len(s)
        # "1. A, 2. B": the comma or semicolon separates entries, it isn't part of the answer.
        entries.append((int(mark.group(1)), s[mark.end() : end].strip().rstrip(",;").strip()))
    return entries


def _short_key_line(text: str) -> list[tuple[int, str]] | None:
    """Entries of a line made only of number + short answer (at most 4 words each)."""
    entries = _key_entries(text)
    if not entries:
        return None
    if any(not answer or len(answer.split()) > 4 for _, answer in entries):
        return None
    return entries


def _heading_entries(text: str) -> list[tuple[int, str]] | None:
    """Entries after a key heading on the same line ("Answer Key: 1. A 2. B").

    One entry is enough only with a punctuated number ("Answers: 1. A"), so a line such as
    "Answers: 4 or four" isn't read as a key.
    """
    match = _KEY_HEADING_ENTRIES.match(text)
    if not match:
        return None
    rest = match["rest"]
    entries = _key_entries(rest)
    if not entries or any(not answer for _, answer in entries):
        return None
    if len(entries) == 1 and not _KEY_MARK.match(rest).group(2):
        return None
    return entries


def _question_numbers(lines: list[Line]) -> set[int]:
    return {block.number for block in _blocks(lines)}


def _split_key(lines: list[Line]) -> tuple[list[Line], dict[int, str]]:
    """Separates the answer key from the questions."""
    start: int | None = None
    first: list[tuple[int, str]] = []  # entries written on the heading line itself
    for index in range(len(lines) - 1, -1, -1):
        text = lines[index].text
        heading = _KEY_HEADING.match(text)
        if not heading:
            first = _heading_entries(text) or []
        if (heading or first) and _question_numbers(lines[:index]):
            start = index
            break
    if start is not None:
        key: dict[int, str] = {}
        for number, answer in first:
            key.setdefault(number, answer)
        for line in lines[start + 1 :]:
            for number, answer in _key_entries(line.text) or []:
                if answer:
                    key.setdefault(number, answer)
        return lines[:start], key

    # No heading: a trailing run of at least 2 short key lines whose numbers repeat
    # question numbers seen before the run.
    run_start = len(lines)
    while run_start > 0 and _short_key_line(lines[run_start - 1].text):
        run_start -= 1
    for begin in range(run_start, len(lines) - 1):
        entries = [e for line in lines[begin:] for e in _short_key_line(line.text) or []]
        seen = _question_numbers(lines[:begin])
        if seen and all(number in seen for number, _ in entries):
            key = {}
            for number, answer in entries:
                key.setdefault(number, answer)
            return lines[:begin], key
    return lines, {}


# --- Questions --------------------------------------------------------------------------


def _blocks(lines: list[Line]) -> list[_Block]:
    blocks: list[_Block] = []
    for line in lines:
        match = _QUESTION_START.match(line.text)
        if match:
            loose = match.group("d") is not None
            number = int(match.group("a") or match.group("b") or match.group("c") or match["d"])
            prev = blocks[-1].number if blocks else None
            if loose:  # "1 -", "1 .": exactly the next number, and the first must be 1
                accepted = number == (1 if prev is None else prev + 1)
            else:
                accepted = prev is None or prev < number <= prev + MAX_NUMBER_JUMP
            if accepted:
                blocks.append(_Block(number, [line], line.text[match.end() :]))
                continue
        if blocks:
            blocks[-1].lines.append(line)
    return blocks


def _label_forms(label: str) -> str:
    """ "(A)", "[A]", "A.", "A)", "A]", and "A:", "A -", "A-" except for upper-case roman
    labels: "I:" and "I -" start lines of dialogue and verse, not options."""
    x = re.escape(label)
    forms = rf"\({x}\)|\[{x}\]|{x}[.)\]]"
    if label not in SCHEMES["I"]:
        forms += rf"|{x}:|{x}\s?[{_DASH}]"
    return forms


def _label_at_start(label: str) -> re.Pattern[str]:
    return re.compile(rf"^\s*({_label_forms(label)})(?=\s|$)")


def _label_inside(label: str) -> re.Pattern[str]:
    return re.compile(rf"(?<=\s)({_label_forms(label)})(?=\s|$)")


def _split_inline(text: str, labels: list[str], index: int) -> list[tuple[str, str]]:
    """Splits text that follows option `index` at later labels in sequence.

    Returns (label as written, text) pairs; the first pair's label is "".
    """
    pieces: list[tuple[str, str]] = []
    label, pos = "", 0
    while index + 1 < len(labels):
        match = _label_inside(labels[index + 1]).search(text, pos)
        if not match:
            break
        pieces.append((label, text[pos : match.start()]))
        label, pos = match.group(1), match.end()
        index += 1
    pieces.append((label, text[pos:]))
    return pieces


def _options_start(text: str) -> tuple[str, int, str, int] | None:
    """Where options begin in a stem line: (scheme, position, label as written, end).

    At the start of the line the first label (A, a, i, I) is enough. Inside the line it
    must be followed by the second label, so "(a)" mid-sentence stays in the stem.
    """
    for scheme, labels in SCHEMES.items():
        match = _label_at_start(labels[0]).match(text)
        if match:
            return scheme, match.start(1), match.group(1), match.end()
    best: tuple[str, int, str, int] | None = None
    for scheme, labels in SCHEMES.items():
        for match in _label_inside(labels[0]).finditer(text):
            if _label_inside(labels[1]).search(text, match.end()):
                if best is None or match.start() < best[1]:
                    best = (scheme, match.start(1), match.group(1), match.end())
                break
    return best


def _read_block(block: _Block) -> tuple[list[str], list[_Option], str | None, list[str]]:
    """Returns stem parts, options, the inline answer and the option labels."""
    stem: list[str] = []
    options: list[_Option] = []
    labels: list[str] = []
    answer: str | None = None
    texts = [block.first_text] + [line.text for line in block.lines[1:]]
    for line_no, text in enumerate(texts):
        match = _ANSWER_LINE.match(text)
        if match:
            answer = answer or match.group(1).strip()
            continue
        # Not on the stem's first line: "1. The answer is ____." is a question.
        match = _SHORT_ANSWER_LINE.match(text) if line_no > 0 else None
        if match and len(match.group(1).split()) <= _SHORT_ANSWER_WORDS:
            answer = answer or match.group(1).strip()
            continue
        match = _TRAILING_ANSWER.search(text)
        if match:
            answer = answer or match.group(1).strip()
            text = text[: match.start()]
        if not text.strip():
            continue

        if not labels:
            found = _options_start(text)
            if not found:
                stem.append(text)
                continue
            scheme, position, label, end = found
            labels = SCHEMES[scheme]
            stem.append(text[:position])
            pieces = _split_inline(text[end:], labels, 0)
            options.extend(_Option(lab or label, [part]) for lab, part in pieces)
            continue

        index = len(options)
        match = _label_at_start(labels[index]).match(text) if index < len(labels) else None
        if not match:
            options[-1].parts.append(text)
            continue
        pieces = _split_inline(text[match.end() :], labels, index)
        options.extend(_Option(lab or match.group(1), [part]) for lab, part in pieces)
    return stem, options, answer, labels


def _union(lines: list[Line]) -> BBox | None:
    page = lines[0].page
    boxes = [line.bbox for line in lines if line.page == page and line.bbox is not None]
    if not boxes:
        return None
    return (
        min(b[0] for b in boxes),
        min(b[1] for b in boxes),
        max(b[2] for b in boxes),
        max(b[3] for b in boxes),
    )


_TF_VALUES = {"true": True, "t": True, "false": False, "f": False}


def _tf_value(text: str) -> bool | None:
    """True for "True"/"T", False for "False"/"F" (any case, a final dot allowed)."""
    return _TF_VALUES.get(text.casefold().rstrip("."))


def _is_true_false(texts: list[str]) -> bool:
    return len(texts) == 2 and {_tf_value(t) for t in texts} == {True, False}


def _draft(position: int, block: _Block, key: dict[int, str]) -> Draft:
    stem_parts, options, inline_answer, labels = _read_block(block)
    stem = collapse(" ".join(stem_parts))
    flags: set[str] = set()
    texts = [o.text for o in options]
    tf_values: dict[str, bool] = {}

    if len(options) >= 2 and _is_true_false(texts):
        kind = "true_false"
        tf_values = {labels[i].casefold(): _tf_value(texts[i]) is True for i in range(2)}
        stem = _TF_LEAD.sub("", _TF_MARKER.sub("", stem)).strip()
        texts = []
    elif len(options) >= 2:
        kind = "mcq"
        if len(texts) > MAX_OPTIONS:
            texts = texts[:MAX_OPTIONS]
            flags.add("ambiguous_type")
        if has_duplicate_options(texts):
            flags.add("duplicate_options")
    elif len(options) == 1:
        kind = "fill_blank"
        option = options[0]
        stem = collapse(f"{stem} {option.label} {option.text}")
        texts = []
        flags.add("ambiguous_type")
    elif _TF_MARKER.search(stem) or _TF_LEAD.match(stem):
        kind = "true_false"
        stem = _TF_LEAD.sub("", _TF_MARKER.sub("", stem)).strip()
    else:
        kind = "fill_blank"
        if not _BLANK.search(stem):
            flags.add("ambiguous_type")

    candidates = [
        _map_answer(answer, kind, texts, labels, tf_values)
        for answer in (inline_answer, key.get(block.number))
        if answer is not None
    ]
    correct = candidates[0] if candidates else None
    if len(candidates) == 2 and not _same(candidates[0], candidates[1]):
        correct = None
    if correct is None:
        flags.add("no_answer")
    ocr_scores = [line.ocr_conf for line in block.lines if line.ocr and line.ocr_conf is not None]
    if any(line.ocr for line in block.lines):
        flags.add("ocr")

    return Draft(
        position=position,
        number=block.number,
        page=block.lines[0].page,
        bbox=_union(block.lines),
        raw_text="\n".join(line.text for line in block.lines),
        proposed_type=kind,
        stem=stem,
        options=texts,
        proposed_correct=correct,
        flags=flags,
        ocr_confidence=sum(ocr_scores) / len(ocr_scores) if ocr_scores else None,
    )


# --- Answers ----------------------------------------------------------------------------


def _token(answer: str) -> str:
    """ "(b)", "[b]", "B.", "b)", "b]" -> "b"."""
    token = answer.strip()
    if (token[:1], token[-1:]) in (("(", ")"), ("[", "]")):
        token = token[1:-1].strip()
    return token.rstrip(".)]").strip()


def _map_answer(
    answer: str, kind: str, texts: list[str], labels: list[str], tf_values: dict[str, bool]
) -> dict | None:
    token = _token(answer).casefold()
    if kind == "mcq":
        named = [label.casefold() for label in labels[: len(texts)]]
        if token in named:
            return {"optionId": f"o{named.index(token) + 1}"}
        wanted = collapse(answer).casefold()
        matches = [i for i, text in enumerate(texts) if collapse(text).casefold() == wanted]
        if len(matches) == 1:
            return {"optionId": f"o{matches[0] + 1}"}
        return None
    if kind == "true_false":
        if token in ("true", "t"):
            return {"value": True}
        if token in ("false", "f"):
            return {"value": False}
        if token in tf_values:
            return {"value": tf_values[token]}
        return None
    accepted: list[str] = []
    for part in _ALTERNATIVES.split(answer):
        part = part.strip()
        if part and part not in accepted:
            accepted.append(part)
    return {"accepted": accepted} if accepted else None


def _same(a: dict | None, b: dict | None) -> bool:
    if a is None or b is None:
        return False
    if "accepted" in a and "accepted" in b:
        return [x.casefold() for x in a["accepted"]] == [x.casefold() for x in b["accepted"]]
    return a == b
