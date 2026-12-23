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
    or None when the source has no positions (DOCX). ocr is True for a line read from a
    scanned page by Tesseract; ocr_conf is then its mean word confidence in [0, 1].
    """

    page: int
    text: str
    bbox: BBox | None = None
    ocr: bool = False
    ocr_conf: float | None = None


@dataclass(slots=True)
class Extracted:
    """What an extractor returns: lines in reading order plus page facts."""

    lines: list[Line] = field(default_factory=list)
    page_count: int = 1
    # 1-based pages with fewer than 20 characters of text: they need OCR.
    scanned_pages: list[int] = field(default_factory=list)
    # The scanned pages read with OCR, and those left unread because of the OCR page limit.
    ocr_pages: list[int] = field(default_factory=list)
    skipped_pages: list[int] = field(default_factory=list)
    # PDF only: [width, height] in points per page, as the page is shown (after /Rotate,
    # CropBox at the origin), the space every bbox uses. None for DOCX.
    page_sizes: list[list[float]] | None = None
