"""Text lines from a PDF, in reading order, with their positions.

Text extraction only: links, annotations, embedded files and JavaScript are
never read, followed or run (docs/SECURITY.md).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

import pymupdf

from .model import BBox, Extracted, Line, UnreadableFile

# A page with fewer non-whitespace characters than this has no usable text
# layer and needs OCR (a later step; here it is only reported).
SCANNED_PAGE_MIN_CHARS = 20

# Separator between fragments drawn on one visual line, e.g. inline options.
FRAGMENT_JOINER = "   "

# A tab or a run of three or more spaces inside a line is a deliberate gap
# (e.g. "A. 3\tB. 4"): it becomes FRAGMENT_JOINER. Other whitespace runs
# become one space.
_GAP = re.compile(r"[^\S\n]*\t[^\S\n]*|[^\S\n]{3,}")
_WHITESPACE = re.compile(r"\s+")

# Option lines in a column may be indented this far (points) from its question lines.
COLUMN_INDENT = 30.0
# A line that starts a numbered question ("5.", "5)", "Q5"), used to recognise a column.
_QUESTION_START = re.compile(r"^(?:Q(?:uestion)?\s*)?\d{1,3}[.):]?\s", re.IGNORECASE)


def normalize_text(text: str) -> str:
    """Collapse whitespace on one line: gaps become FRAGMENT_JOINER, the rest one space."""
    parts = (_WHITESPACE.sub(" ", part).strip() for part in _GAP.split(text))
    return FRAGMENT_JOINER.join(part for part in parts if part)


@dataclass(slots=True)
class _Frag:
    text: str
    x0: float
    y0: float
    x1: float
    y1: float

    @property
    def cy(self) -> float:
        return (self.y0 + self.y1) / 2

    @property
    def height(self) -> float:
        return max(self.y1 - self.y0, 0.1)


def extract_pdf(path: Path) -> Extracted:
    """Read every page's text. Raises UnreadableFile for corrupt or locked files."""
    try:
        doc = pymupdf.open(path, filetype="pdf")
    except Exception as exc:  # pymupdf raises several types for bad input
        raise UnreadableFile("not a readable PDF") from exc
    try:
        if not doc.is_pdf or doc.needs_pass or doc.is_encrypted:
            raise UnreadableFile("the PDF is password protected")
        result = Extracted(lines=[], page_count=doc.page_count, scanned_pages=[], page_sizes=[])
        for index in range(doc.page_count):
            page = doc.load_page(index)
            number = index + 1
            result.page_sizes.append([round(page.rect.width, 2), round(page.rect.height, 2)])
            frags = _page_fragments(page)
            ordered = _reading_order(frags, page.rect.width)
            chars = sum(len(f.text.replace(" ", "")) for f in frags)
            if chars < SCANNED_PAGE_MIN_CHARS:
                result.scanned_pages.append(number)
            result.lines.extend(_row_line(number, row) for row in ordered)
        return result
    except UnreadableFile:
        raise
    except Exception as exc:
        raise UnreadableFile("the PDF could not be read") from exc
    finally:
        doc.close()


def _page_fragments(page: pymupdf.Page) -> list[_Frag]:
    """One fragment per PyMuPDF text line, spans joined, whitespace collapsed.

    PyMuPDF gives text positions on the unrotated page; they are moved onto the page as it
    is shown (page.rect, the OCR image and render.py's PNG), so /Rotate pages line up.
    """
    frags: list[_Frag] = []
    to_shown = page.rotation_matrix  # identity for an unrotated page
    data = page.get_text("dict", sort=True)
    for block in data.get("blocks", []):
        if block.get("type") != 0:
            continue  # images
        for line in block.get("lines", []):
            raw = "".join(span.get("text", "") for span in line.get("spans", []))
            text = normalize_text(raw)
            if not text:
                continue
            rect = pymupdf.Rect(line["bbox"])
            if page.rotation:
                rect = (rect * to_shown).normalize()
            x0, y0, x1, y1 = (float(v) for v in rect)
            frags.append(_Frag(text, x0, y0, x1, y1))
    return frags


def _rows(frags: list[_Frag]) -> list[list[_Frag]]:
    """Group fragments sharing a baseline into rows; rows top to bottom, each left to right."""
    rows: list[list[_Frag]] = []
    for frag in sorted(frags, key=lambda f: (f.cy, f.x0)):
        if rows:
            anchor = rows[-1][0]
            if abs(frag.cy - anchor.cy) <= 0.5 * min(frag.height, anchor.height):
                rows[-1].append(frag)
                continue
        rows.append([frag])
    return [sorted(row, key=lambda f: f.x0) for row in rows]


def _reading_order(frags: list[_Frag], width: float) -> list[list[_Frag]]:
    """Rows in reading order; a two-column page gives its whole left column first."""
    split = _split_columns(frags, width)
    if split is None:
        return _rows(frags)
    header, left, right, footer = split
    return _rows(header) + _rows(left) + _rows(right) + _rows(footer)


def _split_columns(
    frags: list[_Frag], width: float
) -> tuple[list[_Frag], list[_Frag], list[_Frag], list[_Frag]] | None:
    """Detect a two-column layout with a gutter near the middle of the page.

    Returns (header, left, right, footer) or None for a single-column page.
    A fragment is left if it ends before the gutter band, right if it starts
    after it, and crossing otherwise. Full-width fragments above the columns
    are the header; a full-width fragment below them starts the footer. Any
    crossing fragment beside the columns means one column. The right column
    must also look like a column of text (aligned left edge, at least one
    long line), so inline options to the right of centre stay with their
    question.
    """
    mid = width / 2
    band = width * 0.05
    left_all: list[_Frag] = []
    right_all: list[_Frag] = []
    crossing: list[_Frag] = []
    for frag in frags:
        if frag.x0 >= mid - band and frag.x1 <= mid + band:
            crossing.append(frag)  # centred, e.g. a page number
        elif frag.x1 <= mid + band:
            left_all.append(frag)
        elif frag.x0 >= mid - band:
            right_all.append(frag)
        else:
            crossing.append(frag)

    if len(right_all) < 3:
        return None
    top = min(f.y0 for f in right_all)
    bottom = max(f.y1 for f in right_all)

    header = [f for f in frags if f.cy < top]
    footer_start = _footer_start(left_all, crossing, top, bottom)

    def in_footer(frag: _Frag) -> bool:
        return footer_start is not None and frag.cy >= footer_start

    if any(not (f.cy < top or in_footer(f)) for f in crossing):
        return None  # full-width text beside the columns: one column

    left = [f for f in left_all if f.cy >= top and not in_footer(f)]
    right = [f for f in right_all if not in_footer(f)]
    if len(left) < 3 or len(right) < 3:
        return None

    # The right column must look like a column of text: one left edge (indented option lines
    # allowed), and either a long line or several numbered questions. Inline options right of
    # centre fail this, so they stay with their question.
    edge = min(f.x0 for f in right)
    aligned = sum(1 for f in right if f.x0 - edge <= COLUMN_INDENT)
    longest = max(f.x1 - f.x0 for f in right)
    numbered = sum(1 for f in right if f.x0 - edge <= 4.0 and _QUESTION_START.match(f.text))
    if aligned < 0.8 * len(right):
        return None
    if longest < width * 0.22 and numbered < 2:
        return None

    footer = [f for f in frags if in_footer(f)]
    return header, left, right, footer


def _footer_start(
    left_all: list[_Frag], crossing: list[_Frag], top: float, bottom: float
) -> float | None:
    """Where the text under both columns starts, or None.

    The footer starts at the first full-width line below the right column, or where the left
    column, continuing below the right one, breaks its own line spacing (for example an answer
    key printed under the columns).
    """
    starts: list[float] = [f.y0 for f in crossing if f.cy > bottom]
    beside = sorted((f for f in left_all if top <= f.cy <= bottom), key=lambda f: f.y0)
    below = sorted((f for f in left_all if f.cy > bottom), key=lambda f: f.y0)
    if beside and below:
        gaps = [b.y0 - a.y1 for a, b in zip(beside, beside[1:], strict=False)]
        widest = max(gaps, default=0.0)
        previous = beside[-1]
        for frag in below:
            if frag.y0 - previous.y1 > widest + 2.0:
                starts.append(frag.y0)
                break
            previous = frag
    return min(starts, default=None)


def _row_line(page: int, row: list[_Frag]) -> Line:
    text = FRAGMENT_JOINER.join(f.text for f in row)
    bbox: BBox = (
        round(min(f.x0 for f in row), 1),
        round(min(f.y0 for f in row), 1),
        round(max(f.x1 for f in row), 1),
        round(max(f.y1 for f in row), 1),
    )
    return Line(page=page, text=text, bbox=bbox)
