"""Renders one PDF page to a PNG for the import review screen (--render-page N --out file)."""

from __future__ import annotations

from pathlib import Path

import pymupdf

from gradify_import.pipeline import PDF_MAGIC, WorkerError, check_file

RENDER_DPI = 150
MAX_SIDE = 2000  # pixels; a larger page is rendered at a lower DPI


def render_page(path: Path, number: int, out: Path) -> None:
    """Write page `number` (1-based) of the PDF at `path` to `out` as an RGB PNG.

    150 DPI, longest side at most MAX_SIDE px. Runs the same size and magic-byte checks as
    pipeline.process. Raises WorkerError: unreadable for a DOCX, a broken or locked PDF or a
    page that doesn't exist; empty or too_large from the size checks.
    """
    if not check_file(path).startswith(PDF_MAGIC):
        raise WorkerError("unreadable")
    try:
        doc = pymupdf.open(path, filetype="pdf")
    except Exception as error:  # pymupdf raises several types for bad input
        raise WorkerError("unreadable") from error
    try:
        if not doc.is_pdf or doc.needs_pass or doc.is_encrypted:
            raise WorkerError("unreadable")
        if not 1 <= number <= doc.page_count:
            raise WorkerError("unreadable")
        page = doc.load_page(number - 1)
        zoom = _zoom(page.rect)
        pixmap = page.get_pixmap(
            matrix=pymupdf.Matrix(zoom, zoom), colorspace=pymupdf.csRGB, alpha=False, annots=False
        )
        dpi = round(zoom * 72)
        pixmap.set_dpi(dpi, dpi)
        out.write_bytes(pixmap.tobytes("png"))
    except WorkerError:
        raise
    except Exception as error:
        raise WorkerError("unreadable") from error
    finally:
        doc.close()


def _zoom(rect: pymupdf.Rect) -> float:
    """Scale from points: 150 DPI, or less so the longest side stays within MAX_SIDE."""
    longest = max(rect.width, rect.height, 1.0)
    # One pixel of slack: MuPDF rounds the pixmap size outwards.
    return min(RENDER_DPI / 72, (MAX_SIDE - 1) / longest)
