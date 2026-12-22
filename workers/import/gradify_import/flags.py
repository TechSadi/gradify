"""Confidence scores and review flags for drafts."""

from __future__ import annotations

import unicodedata
from collections import Counter
from collections.abc import Iterable
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from gradify_import.parse import Draft

LOW_CONFIDENCE = 0.6
SHORT_STEM = 10
# OCR text is never fully trusted; a line Tesseract was unsure of costs more (see confidence).
OCR_TRUSTED = 0.8
PENALTIES = {
    "ocr": 0.1,
    "no_answer": 0.3,
    "ambiguous_type": 0.3,
    "duplicate_options": 0.2,
    "too_long": 0.1,
}


def confidence(flags: Iterable[str], stem: str, ocr_conf: float | None = None) -> float:
    """1.0 minus a penalty per flag (and for a very short stem), in [0, 1], 2 places.

    An ocr draft also loses max(0, 0.8 - ocr_conf), where ocr_conf is the mean Tesseract
    confidence of its lines in [0, 1].
    """
    flags = set(flags)
    score = 1.0 - sum(penalty for flag, penalty in PENALTIES.items() if flag in flags)
    if len(stem) < SHORT_STEM:
        score -= 0.1
    if "ocr" in flags and ocr_conf is not None:
        score -= max(0.0, OCR_TRUSTED - ocr_conf)
    return round(min(1.0, max(0.0, score)), 2)


def finalize(
    flags: Iterable[str], stem: str, ocr_conf: float | None = None
) -> tuple[float, list[str]]:
    """The confidence and the sorted flag list, with low_confidence added when due."""
    result = set(flags)
    score = confidence(result, stem, ocr_conf)
    if score < LOW_CONFIDENCE:
        result.add("low_confidence")
    return score, sorted(result)


def normalize_stem(stem: str) -> str:
    """Casefolded, without punctuation, whitespace collapsed (for duplicate checks)."""
    kept = "".join(ch for ch in stem.casefold() if not unicodedata.category(ch).startswith("P"))
    return " ".join(kept.split())


def mark_duplicates(drafts: list[Draft]) -> None:
    """Flag every draft whose normalized stem equals another draft's."""
    keys = [normalize_stem(d.stem) for d in drafts]
    counts = Counter(k for k in keys if k)
    for draft, key in zip(drafts, keys, strict=True):
        if key and counts[key] > 1:
            draft.flags.add("duplicate")


def has_duplicate_options(options: list[str]) -> bool:
    """Two options equal after trimming and collapsing whitespace (case-sensitive)."""
    seen = [" ".join(o.split()) for o in options]
    return len(set(seen)) != len(seen)
