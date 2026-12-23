"""Tesseract OCR for scanned PDF pages: one page at a time, in page order, within a limit.

Only pages without a text layer (Extracted.scanned_pages) come here. Each page is rendered to
a grayscale image, read, and freed before the next one, so memory holds one page at most
(CLAUDE.md, free-tier rules: one OCR page at a time).
"""

from __future__ import annotations

import math
import re
from collections.abc import Callable
from pathlib import Path

import pymupdf
import pytesseract
from PIL import Image

from .extract_pdf import FRAGMENT_JOINER
from .model import Line

OCR_DPI = 200
# A page that would render to more pixels than this at OCR_DPI is rendered at a lower DPI,
# so a huge MediaBox can't use up memory (25 MP grayscale is 25 MB).
MAX_PIXELS = 25_000_000
TESSERACT_CONFIG = "--oem 1 --psm 6"  # LSTM engine, one uniform block of text
LANGUAGE = "eng"

# Tesseract often drops the narrow space after a numbered marker: "1.B" for "1. B".
_NUMBER_PREFIX = re.compile(r"(?<!\S)(\d{1,3}[.)])(?=[A-Za-z])")

# on_page(index, page): index counts the pages read so far (0-based), page is 1-based.
OnPage = Callable[[int, int], None]
# on_page_done(page, lines): page (1-based) has been read; lines are that page's OCR lines.
OnPageDone = Callable[[int, list[Line]], None]


class OcrUnavailable(RuntimeError):
    """Tesseract is not installed or not on PATH (an operator problem, not a bad file)."""


def page_dpi(rect: pymupdf.Rect) -> int:
    """OCR_DPI, or the highest DPI that keeps the page within MAX_PIXELS."""
    inches = (rect.width / 72) * (rect.height / 72)
    if inches <= 0 or inches * OCR_DPI * OCR_DPI <= MAX_PIXELS:
        return OCR_DPI
    return max(1, math.floor(math.sqrt(MAX_PIXELS / inches)))


def split_number_prefix(text: str) -> str:
    """Put back the space after a question or key number: "1.B 2.A" -> "1. B 2. A"."""
    return _NUMBER_PREFIX.sub(r"\1 ", text)


def split_pages(pages: list[int], max_pages: int | None) -> tuple[list[int], list[int]]:
    """(pages OCR will read, pages left out by the limit). max_pages None: no limit."""
    limit = len(pages) if max_pages is None else max(0, max_pages)
    return list(pages[:limit]), list(pages[limit:])


def ocr_pages(
    pdf_path: Path,
    pages: list[int],
    max_pages: int | None,
    on_page: OnPage | None = None,
    on_page_done: OnPageDone | None = None,
) -> tuple[list[Line], list[int], list[int]]:
    """Read `pages` (1-based, sorted) with OCR, at most `max_pages` of them (None: all).

    on_page runs as each page starts, on_page_done when it has been read. Returns (lines,
    pages read, pages skipped because of the limit). Raises OcrUnavailable when Tesseract
    is missing.
    """
    to_read, skipped = split_pages(pages, max_pages)
    if not to_read:
        return [], [], skipped
    try:
        pytesseract.get_tesseract_version()
    except (pytesseract.TesseractNotFoundError, OSError) as error:
        raise OcrUnavailable("Tesseract is not installed or not on PATH") from error

    lines: list[Line] = []
    doc = pymupdf.open(pdf_path, filetype="pdf")
    try:
        for index, number in enumerate(to_read):
            if on_page is not None:
                on_page(index, number)
            page = doc.load_page(number - 1)
            dpi = page_dpi(page.rect)
            image = _render(page, dpi)
            try:
                data = pytesseract.image_to_data(
                    image,
                    lang=LANGUAGE,
                    config=TESSERACT_CONFIG,
                    output_type=pytesseract.Output.DICT,
                )
            finally:
                image.close()
                del image
            page_lines = _lines(number, data, 72 / dpi)
            lines.extend(page_lines)
            if on_page_done is not None:
                on_page_done(number, page_lines)
    finally:
        doc.close()
    return lines, to_read, skipped


def _render(page: pymupdf.Page, dpi: int) -> Image.Image:
    """The page as a grayscale image (annotations left out); the pixmap is freed here."""
    pixmap = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY, alpha=False, annots=False)
    try:
        return Image.frombytes("L", (pixmap.width, pixmap.height), pixmap.samples)
    finally:
        del pixmap


def _lines(page: int, data: dict[str, list], scale: float) -> list[Line]:
    """Group Tesseract's words into lines (block, paragraph, line), bboxes in points."""
    groups: dict[tuple[int, int, int], list[int]] = {}
    for i, text in enumerate(data["text"]):
        if not str(text).strip() or float(data["conf"][i]) < 0:
            continue
        key = (int(data["block_num"][i]), int(data["par_num"][i]), int(data["line_num"][i]))
        groups.setdefault(key, []).append(i)

    lines: list[Line] = []
    for words in groups.values():
        words.sort(key=lambda i: int(data["left"][i]))
        left = [int(data["left"][i]) for i in words]
        top = [int(data["top"][i]) for i in words]
        right = [left[n] + int(data["width"][i]) for n, i in enumerate(words)]
        bottom = [top[n] + int(data["height"][i]) for n, i in enumerate(words)]
        height = max(b - t for t, b in zip(top, bottom, strict=True))
        parts = [str(data["text"][words[0]]).strip()]
        for n in range(1, len(words)):
            # A gap wider than the line is tall is a deliberate gap, as in extract_pdf.
            gap = left[n] - right[n - 1]
            parts.append(FRAGMENT_JOINER if gap > height else " ")
            parts.append(str(data["text"][words[n]]).strip())
        text = split_number_prefix("".join(parts))
        confs = [float(data["conf"][i]) for i in words]
        lines.append(
            Line(
                page=page,
                text=text,
                bbox=(
                    round(min(left) * scale, 1),
                    round(min(top) * scale, 1),
                    round(max(right) * scale, 1),
                    round(max(bottom) * scale, 1),
                ),
                ocr=True,
                ocr_conf=round(sum(confs) / len(confs) / 100, 4),
            )
        )
    return lines  # Tesseract's reading order
