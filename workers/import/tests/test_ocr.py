"""OCR of scanned pages: one page at a time, only pages without a text layer, within a limit."""

from __future__ import annotations

from pathlib import Path

import pymupdf
import pytest
from PIL import Image

from gradify_import import ocr
from gradify_import.ocr import MAX_PIXELS, OCR_DPI, ocr_pages, page_dpi, split_number_prefix
from gradify_import.pipeline import process

FIXTURES = Path(__file__).parent / "fixtures"
LIMIT = FIXTURES / "pdf_scanned_limit.pdf"  # 3 scanned A4 pages
MIXED = FIXTURES / "pdf_scanned_mixed.pdf"  # page 1 text, page 2 scanned


def test_ocr_lines_are_flagged_with_confidence_and_bboxes_in_points() -> None:
    lines, read, skipped = ocr_pages(LIMIT, [1], None)

    assert read == [1]
    assert skipped == []
    assert lines, "page 1 has text"
    texts = [line.text for line in lines]
    assert "1. What is seven times eight?" in texts
    for line in lines:
        assert line.page == 1
        assert line.ocr is True
        assert line.ocr_conf is not None and 0.0 <= line.ocr_conf <= 1.0
        x0, y0, x1, y1 = line.bbox
        # Points on an A4 page (595 x 842), not pixels at 200 DPI (1653 x 2339).
        assert 0 <= x0 < x1 <= 595
        assert 0 <= y0 < y1 <= 842
    question = next(line for line in lines if line.text.startswith("1. What"))
    # The generator draws question lines 56 pt from the left edge.
    assert question.bbox[0] == pytest.approx(56, abs=4)


def test_key_entries_get_their_space_back() -> None:
    lines, _, _ = ocr_pages(LIMIT, [3], None)
    texts = [line.text for line in lines]
    assert any(text.startswith("1. B") for text in texts), texts


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("1.B 2.A 3.True", "1. B 2. A 3. True"),
        ("4. True 5.C", "4. True 5. C"),
        ("12.Which planet?", "12. Which planet?"),
        ("Pi is 3.14", "Pi is 3.14"),
        ("e.g. this", "e.g. this"),
        ("Q3.B", "Q3.B"),
    ],
)
def test_split_number_prefix(text: str, expected: str) -> None:
    assert split_number_prefix(text) == expected


@pytest.mark.parametrize(
    ("limit", "read", "skipped"),
    [(None, [1, 2, 3], []), (0, [], [1, 2, 3]), (1, [1], [2, 3]), (5, [1, 2, 3], [])],
)
def test_the_limit_reads_pages_in_order(limit, read, skipped) -> None:
    lines, got_read, got_skipped = ocr_pages(LIMIT, [1, 2, 3], limit)
    assert got_read == read
    assert got_skipped == skipped
    assert sorted({line.page for line in lines}) == read


def test_the_limit_in_the_done_record() -> None:
    record = process(LIMIT, max_ocr_pages=1)

    assert record["scannedPages"] == [1, 2, 3]
    assert record["ocrPages"] == [1]
    assert record["skippedPages"] == [2, 3]
    assert [d["page"] for d in record["drafts"]] == [1, 1]
    assert all("ocr" in d["flags"] for d in record["drafts"])
    # The key is on page 3, which was not read.
    assert all(d["proposedCorrect"] is None for d in record["drafts"])


def test_a_zero_limit_reads_nothing() -> None:
    record = process(LIMIT, max_ocr_pages=0)
    assert record["ocrPages"] == []
    assert record["skippedPages"] == [1, 2, 3]
    assert record["drafts"] == []


def test_each_image_is_closed_before_the_next_render(monkeypatch: pytest.MonkeyPatch) -> None:
    events: list[str] = []
    real_render = ocr._render

    def spy_render(page: pymupdf.Page, dpi: int) -> Image.Image:
        events.append(f"render {page.number + 1}")
        image = real_render(page, dpi)
        real_close = image.close

        def close() -> None:
            events.append(f"close {page.number + 1}")
            real_close()

        image.close = close  # type: ignore[method-assign]
        return image

    monkeypatch.setattr(ocr, "_render", spy_render)
    ocr_pages(LIMIT, [1, 2, 3], None)

    assert events == ["render 1", "close 1", "render 2", "close 2", "render 3", "close 3"]


def test_on_page_reports_each_page_before_it_is_read(monkeypatch: pytest.MonkeyPatch) -> None:
    events: list[str] = []
    real_render = ocr._render

    def spy_render(page: pymupdf.Page, dpi: int) -> Image.Image:
        events.append(f"render {page.number + 1}")
        return real_render(page, dpi)

    monkeypatch.setattr(ocr, "_render", spy_render)
    ocr_pages(LIMIT, [1, 2, 3], 2, on_page=lambda i, n: events.append(f"page {i} {n}"))

    assert events == ["page 0 1", "render 1", "page 1 2", "render 2"]


def test_on_page_done_reports_each_page_with_its_lines_after_it_is_read(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    done: list[tuple[int, list]] = []
    real_render = ocr._render

    def spy_render(page: pymupdf.Page, dpi: int) -> Image.Image:
        events.append(f"render {page.number + 1}")
        return real_render(page, dpi)

    def on_page_done(number: int, lines: list) -> None:
        events.append(f"done {number}")
        done.append((number, lines))

    monkeypatch.setattr(ocr, "_render", spy_render)
    lines, read, _ = ocr_pages(
        LIMIT,
        [1, 2, 3],
        2,
        on_page=lambda i, n: events.append(f"page {i} {n}"),
        on_page_done=on_page_done,
    )

    assert events == ["page 0 1", "render 1", "done 1", "page 1 2", "render 2", "done 2"]
    assert read == [1, 2]
    assert [n for n, _ in done] == [1, 2]
    assert all(line.page == n for n, page_lines in done for line in page_lines)
    assert [line for _, page_lines in done for line in page_lines] == lines


def test_page_dpi_is_200_for_a4_and_lower_for_a_huge_page() -> None:
    assert OCR_DPI == 200
    assert page_dpi(pymupdf.Rect(0, 0, 595, 842)) == 200
    huge = pymupdf.Rect(0, 0, 14_400, 14_400)  # the largest page PDF allows: 200 x 200 inches
    dpi = page_dpi(huge)
    assert 1 <= dpi < 200
    assert (14_400 / 72 * dpi) ** 2 <= MAX_PIXELS


def test_a_huge_page_is_rendered_at_the_lower_dpi(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    doc = pymupdf.open()
    doc.new_page(width=14_400, height=14_400)
    path = tmp_path / "huge.pdf"
    doc.save(path)
    doc.close()
    seen: list[int] = []

    def fake_render(page: pymupdf.Page, dpi: int) -> Image.Image:
        seen.append(dpi)
        return Image.new("L", (100, 100), 255)  # blank: no need to render 25 MP

    monkeypatch.setattr(ocr, "_render", fake_render)
    lines, read, _ = ocr_pages(path, [1], None)

    assert seen == [page_dpi(pymupdf.Rect(0, 0, 14_400, 14_400))]
    assert seen[0] < 200
    assert read == [1]
    assert lines == []


def test_a_text_page_is_never_sent_to_ocr(monkeypatch: pytest.MonkeyPatch) -> None:
    rendered: list[int] = []
    real_render = ocr._render

    def spy_render(page: pymupdf.Page, dpi: int) -> Image.Image:
        rendered.append(page.number + 1)
        return real_render(page, dpi)

    monkeypatch.setattr(ocr, "_render", spy_render)
    record = process(MIXED)

    assert rendered == [2]
    assert record["scannedPages"] == [2]
    assert record["ocrPages"] == [2]
    assert record["skippedPages"] == []
    by_page = {d["page"]: d for d in record["drafts"]}
    assert "ocr" not in by_page[1]["flags"]
    assert "ocr" in by_page[2]["flags"]


def test_a_text_only_pdf_never_calls_ocr(monkeypatch: pytest.MonkeyPatch) -> None:
    def fail(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("OCR must not run")

    monkeypatch.setattr("gradify_import.pipeline.ocr_pages", fail)
    record = process(FIXTURES / "pdf_basic_key_end.pdf")
    assert record["ocrPages"] == []
    assert record["skippedPages"] == []


def test_missing_tesseract_is_an_operational_error(monkeypatch: pytest.MonkeyPatch) -> None:
    import pytesseract

    def missing(*_args: object, **_kwargs: object) -> None:
        raise pytesseract.TesseractNotFoundError()

    monkeypatch.setattr(pytesseract, "get_tesseract_version", missing)
    with pytest.raises(ocr.OcrUnavailable):
        ocr_pages(LIMIT, [1], None)
