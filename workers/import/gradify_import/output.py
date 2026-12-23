"""Turns drafts into the JSON records the API reads (one per stdout line).

Text limits match packages/shared/src/constants.ts: longer text is cut and the draft is
flagged too_long so the teacher sees it in review.
"""

from __future__ import annotations

import re
from typing import Any

from gradify_import.flags import finalize
from gradify_import.parse import Draft

MAX_STEM_LENGTH = 2_000
MAX_OPTION_LENGTH = 500
MAX_ACCEPTED_ANSWERS = 10
MAX_ACCEPTED_ANSWER_LENGTH = 100

_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def sanitize(text: str) -> str:
    """Remove NUL and other control characters, keeping newline and tab."""
    return _CONTROL.sub("", text)


def utf16_length(text: str) -> int:
    """Length as JavaScript counts it (UTF-16 code units), which the API's limits use."""
    return len(text.encode("utf-16-le")) // 2


def _cut_utf16(text: str, size: int) -> str:
    """The longest start of `text` within `size` UTF-16 units, never half a character."""
    units = 0
    for index, char in enumerate(text):
        units += 2 if ord(char) > 0xFFFF else 1
        if units > size:
            return text[:index]
    return text


def _limit(text: str, size: int, flags: set[str]) -> str:
    text = sanitize(text)
    if utf16_length(text) > size:
        flags.add("too_long")
        return _cut_utf16(text, size)
    return text


def _correct(draft: Draft, flags: set[str]) -> dict[str, Any] | None:
    correct = draft.proposed_correct
    if correct is None or "accepted" not in correct:
        return correct
    accepted = [_limit(a, MAX_ACCEPTED_ANSWER_LENGTH, flags) for a in correct["accepted"]]
    if len(accepted) > MAX_ACCEPTED_ANSWERS:
        flags.add("too_long")
        accepted = accepted[:MAX_ACCEPTED_ANSWERS]
    return {"accepted": accepted}


def draft_to_dict(draft: Draft) -> dict[str, Any]:
    flags = set(draft.flags)
    stem = _limit(draft.stem, MAX_STEM_LENGTH, flags)
    options: list[Any]
    if draft.proposed_type == "mcq":
        options = [
            {"id": f"o{n}", "text": _limit(text, MAX_OPTION_LENGTH, flags)}
            for n, text in enumerate(draft.options, 1)
        ]
    elif draft.proposed_type == "true_false":
        options = [True, False]
    else:
        options = []
    correct = _correct(draft, flags)
    score, flag_list = finalize(flags, stem, draft.ocr_confidence)
    bbox = None if draft.bbox is None else [round(float(v), 2) for v in draft.bbox]
    return {
        "position": draft.position,
        "page": draft.page,
        "bbox": bbox,
        "rawText": sanitize(draft.raw_text),
        "proposedType": draft.proposed_type,
        "stem": stem,
        "options": options,
        "proposedCorrect": correct,
        "confidence": score,
        "flags": flag_list,
    }


def done_record(
    page_count: int,
    scanned_pages: list[int],
    ocr_pages: list[int],
    skipped_pages: list[int],
    drafts: list[Draft],
    page_sizes: list[list[float]] | None = None,
) -> dict[str, Any]:
    """The last stdout line. ocr_pages and skipped_pages split scanned_pages between them.

    pageSizes: one [width, height] in points per PDF page, the space of every bbox; null for
    a Word file.
    """
    return {
        "stage": "done",
        "pageCount": page_count,
        "scannedPages": list(scanned_pages),
        "ocrPages": list(ocr_pages),
        "skippedPages": list(skipped_pages),
        "drafts": [draft_to_dict(d) for d in drafts],
        "pageSizes": _sizes(page_sizes),
    }


def partial_record(drafts: list[Draft], page_sizes: list[list[float]] | None) -> dict[str, Any]:
    """The drafts found so far (after extraction, then after each OCR page), so a failed
    import still shows what was read. Drafts and pageSizes are as in the done record."""
    return {
        "stage": "partial",
        "drafts": [draft_to_dict(d) for d in drafts],
        "pageSizes": _sizes(page_sizes),
    }


def _sizes(page_sizes: list[list[float]] | None) -> list[list[float]] | None:
    if page_sizes is None:
        return None
    return [[round(float(w), 2), round(float(h), 2)] for w, h in page_sizes]
