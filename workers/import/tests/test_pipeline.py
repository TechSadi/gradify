"""Partial records: the drafts found so far, after extraction and after each OCR page."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pymupdf
import pytest
from PIL import Image

from gradify_import import ocr
from gradify_import.pipeline import process

FIXTURES = Path(__file__).parent / "fixtures"
LIMIT = FIXTURES / "pdf_scanned_limit.pdf"  # 3 scanned pages, the key on page 3
MIXED = FIXTURES / "pdf_scanned_mixed.pdf"  # page 1 text, page 2 scanned


def _run(path: Path, **kwargs: Any) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """(progress and partial records in the order they were reported, done record)."""
    seen: list[dict[str, Any]] = []
    record = process(path, on_progress=seen.append, on_partial=seen.append, **kwargs)
    return seen, record


def _stages(seen: list[dict[str, Any]]) -> list[str]:
    return [s["stage"] for s in seen]


def test_text_pdf_reports_one_partial_after_reading(tmp_path: Path) -> None:
    seen, record = _run(FIXTURES / "pdf_basic_key_end.pdf")

    assert _stages(seen) == ["reading", "partial", "finding_questions", "matching_key"]
    partial = seen[1]
    assert list(partial) == ["stage", "drafts", "pageSizes"]
    assert partial["drafts"] == record["drafts"]
    assert partial["pageSizes"] == record["pageSizes"]


def test_on_progress_alone_sees_no_partials() -> None:
    seen: list[dict[str, Any]] = []
    process(FIXTURES / "pdf_basic_key_end.pdf", on_progress=seen.append)
    assert "partial" not in _stages(seen)


def test_docx_partial_has_no_page_sizes() -> None:
    seen, record = _run(FIXTURES / "docx_mixed.docx")

    assert _stages(seen) == ["reading", "partial", "finding_questions", "matching_key"]
    assert seen[1]["pageSizes"] is None
    assert record["pageSizes"] is None
    assert seen[1]["drafts"] == record["drafts"]


def test_no_partial_without_drafts(tmp_path: Path) -> None:
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 72), "Welcome to the course. No questions here today.")
    source = tmp_path / "plain.pdf"
    doc.save(str(source))
    doc.close()

    seen, record = _run(source)

    assert _stages(seen) == ["reading", "finding_questions", "matching_key"]
    assert record["drafts"] == []


def test_scanned_pdf_reports_a_partial_after_each_ocr_page() -> None:
    seen, record = _run(LIMIT)

    # All three pages are scanned: nothing to show before OCR.
    assert _stages(seen) == [
        "reading",
        "ocr",
        "partial",
        "ocr",
        "partial",
        "ocr",
        "partial",
        "finding_questions",
        "matching_key",
    ]
    # The progress lines are unchanged.
    progress = [s for s in seen if s["stage"] != "partial"]
    assert [p["progress"] for p in progress] == [10, 10, 23, 36, 50, 80]
    partials = [s for s in seen if s["stage"] == "partial"]
    assert {d["page"] for d in partials[0]["drafts"]} == {1}
    assert {d["page"] for d in partials[1]["drafts"]} == {1, 2}
    assert len(partials[0]["drafts"]) < len(partials[1]["drafts"])
    # Page 3 holds the key: the last partial is the done record's drafts.
    assert partials[2]["drafts"] == record["drafts"]
    assert all(d["proposedCorrect"] is None for d in partials[1]["drafts"])
    assert all(p["pageSizes"] == record["pageSizes"] for p in partials)
    assert record["pageSizes"] == [[595.0, 842.0]] * 3


def test_mixed_pdf_partial_leaves_out_pages_waiting_for_ocr() -> None:
    seen, record = _run(MIXED)

    assert _stages(seen) == [
        "reading",
        "partial",
        "ocr",
        "partial",
        "finding_questions",
        "matching_key",
    ]
    first, second = (s for s in seen if s["stage"] == "partial")
    assert {d["page"] for d in first["drafts"]} == {1}
    assert all("ocr" not in d["flags"] for d in first["drafts"])
    assert second["drafts"] == record["drafts"]
    assert 2 in {d["page"] for d in second["drafts"]}


def test_skipped_pages_keep_their_text_in_partials() -> None:
    seen, record = _run(LIMIT, max_ocr_pages=1)

    partials = [s for s in seen if s["stage"] == "partial"]
    assert len(partials) == 1
    assert partials[-1]["drafts"] == record["drafts"]


def test_an_ocr_failure_on_page_k_keeps_the_earlier_partials(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    real_render = ocr._render

    def render(page: pymupdf.Page, dpi: int) -> Image.Image:
        if page.number + 1 == 3:
            raise RuntimeError("OCR crashed on page 3")
        return real_render(page, dpi)

    monkeypatch.setattr(ocr, "_render", render)
    seen: list[dict[str, Any]] = []

    with pytest.raises(RuntimeError, match="page 3"):
        process(LIMIT, on_progress=seen.append, on_partial=seen.append)

    assert _stages(seen) == ["reading", "ocr", "partial", "ocr", "partial", "ocr"]
    last = [s for s in seen if s["stage"] == "partial"][-1]
    assert last["drafts"], "pages 1 and 2 were read"
    assert {d["page"] for d in last["drafts"]} == {1, 2}
    assert all("ocr" in d["flags"] for d in last["drafts"])
