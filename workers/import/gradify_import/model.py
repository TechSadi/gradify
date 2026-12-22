"""Types shared by the extractors and the parser."""

from __future__ import annotations

from dataclasses import dataclass, field

BBox = tuple[float, float, float, float]


class UnreadableFile(Exception):
    """The file is corrupt, encrypted or not the format it claims to be."""


@dataclass(frozen=True, slots=True)
class Line:
    """One line of text in reading order.

    page is 1-based (always 1 for DOCX). bbox is (x0, y0, x1, y1) in PDF points,
    or None when the source has no positions (DOCX).
    """

    page: int
    text: str
    bbox: BBox | None = None


@dataclass(slots=True)
class Extracted:
    """What an extractor returns: lines in reading order plus page facts."""

    lines: list[Line] = field(default_factory=list)
    page_count: int = 1
    # 1-based pages with fewer than 20 characters of text (need OCR, later step).
    scanned_pages: list[int] = field(default_factory=list)
