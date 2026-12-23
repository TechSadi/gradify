"""A draft's bbox divided by its pageSizes entry is the same fraction of the review PNG.

bbox (text layer and OCR), pageSizes and render.py must share one space: the page as it is
shown, so after /Rotate and relative to the CropBox's top-left corner, in points.
"""

from __future__ import annotations

from pathlib import Path

import pymupdf
import pytest
from PIL import Image

from gradify_import.extract_pdf import extract_pdf
from gradify_import.ocr import ocr_pages
from gradify_import.pipeline import process
from gradify_import.render import render_page

TOLERANCE = 0.01  # of the page side; ink and the font bbox differ by a few points


def _ink(png: Path) -> tuple[float, float, float, float]:
    """Dark-pixel bounding box as fractions of the image (x0, y0, x1, y1)."""
    with Image.open(png) as image:
        gray = image.convert("L")
        box = gray.point(lambda v: 255 if v < 128 else 0).getbbox()
        assert box is not None, "the rendered page is blank"
        w, h = gray.size
    return box[0] / w, box[1] / h, box[2] / w, box[3] / h


def _fractions(bbox, size) -> tuple[float, float, float, float]:
    w, h = size
    return bbox[0] / w, bbox[1] / h, bbox[2] / w, bbox[3] / h


def _assert_inside(ink, bbox, where: str) -> None:
    """The ink lies inside the text bbox (with a little slack) and fills most of it."""
    x0, y0, x1, y1 = bbox
    ix0, iy0, ix1, iy1 = ink
    assert x0 - TOLERANCE <= ix0 and iy0 >= y0 - TOLERANCE, (where, ink, bbox)
    assert ix1 <= x1 + TOLERANCE and iy1 <= y1 + TOLERANCE, (where, ink, bbox)
    # The long side of the text box is covered by ink (same orientation, same place).
    assert abs((ix1 - ix0) - (x1 - x0)) < 0.05 or abs((iy1 - iy0) - (y1 - y0)) < 0.05


@pytest.mark.parametrize("rotation", [0, 90, 180, 270])
def test_text_layer_bbox_maps_onto_the_rendered_page(tmp_path: Path, rotation: int) -> None:
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    page.insert_text((72, 100), "1. Which planet is known as the red planet?", fontsize=11)
    page.set_rotation(rotation)
    source = tmp_path / f"rot{rotation}.pdf"
    doc.save(str(source))
    doc.close()
    png = tmp_path / "page.png"

    extracted = extract_pdf(source)
    render_page(source, 1, png)

    expected_size = [595.0, 842.0] if rotation in (0, 180) else [842.0, 595.0]
    assert extracted.page_sizes == [expected_size]
    (line,) = extracted.lines
    _assert_inside(_ink(png), _fractions(line.bbox, expected_size), f"rotation {rotation}")


def test_cropbox_offset_is_removed(tmp_path: Path) -> None:
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    page.insert_text((100, 200), "1. Name the largest ocean on Earth.", fontsize=11)
    page.set_cropbox(pymupdf.Rect(50, 100, 500, 700))
    source = tmp_path / "crop.pdf"
    doc.save(str(source))
    doc.close()
    png = tmp_path / "page.png"

    extracted = extract_pdf(source)
    render_page(source, 1, png)

    assert extracted.page_sizes == [[450.0, 600.0]]
    (line,) = extracted.lines
    _assert_inside(_ink(png), _fractions(line.bbox, (450, 600)), "cropbox")


def test_page_sizes_are_rounded_to_two_decimals(tmp_path: Path) -> None:
    doc = pymupdf.open()
    doc.new_page(width=612.123456, height=791.987654).insert_text((72, 72), "Hello there")
    source = tmp_path / "odd.pdf"
    doc.save(str(source))
    doc.close()

    assert extract_pdf(source).page_sizes == [[612.12, 791.99]]


def test_ocr_bbox_on_a_rotated_scan_maps_onto_the_rendered_page(tmp_path: Path) -> None:
    # A landscape scan stored on a portrait page with /Rotate 90: upright as shown.
    paper = pymupdf.open()
    sheet = paper.new_page(width=842, height=595)
    sheet.insert_text((100, 100), "1. What is seven times eight?", fontsize=14)
    pixmap = sheet.get_pixmap(dpi=200)
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    page.set_rotation(90)
    page.insert_image(page.rect * page.derotation_matrix, pixmap=pixmap, rotate=90)
    source = tmp_path / "scan.pdf"
    doc.save(str(source))
    doc.close()
    paper.close()
    png = tmp_path / "page.png"

    lines, read, _ = ocr_pages(source, [1], None)
    render_page(source, 1, png)

    assert read == [1]
    question = next(line for line in lines if line.text.startswith("1. What"))
    _assert_inside(_ink(png), _fractions(question.bbox, (842, 595)), "ocr")


def test_done_record_page_sizes_match_the_pages(tmp_path: Path) -> None:
    doc = pymupdf.open()
    first = doc.new_page(width=595, height=842)
    first.insert_text((72, 100), "1. What is 2 + 2?", fontsize=11)
    second = doc.new_page(width=595, height=842)
    second.insert_text((72, 100), "2. What is 3 + 3?", fontsize=11)
    second.set_rotation(90)
    source = tmp_path / "two.pdf"
    doc.save(str(source))
    doc.close()

    record = process(source)

    assert record["pageSizes"] == [[595.0, 842.0], [842.0, 595.0]]
    for draft in record["drafts"]:
        w, h = record["pageSizes"][draft["page"] - 1]
        x0, y0, x1, y1 = draft["bbox"]
        assert 0 <= x0 < x1 <= w and 0 <= y0 < y1 <= h, draft
