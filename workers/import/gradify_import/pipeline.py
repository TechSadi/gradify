"""Reads one exam file and returns the done record, reporting progress on the way."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

from gradify_import.extract_docx import extract_docx
from gradify_import.extract_pdf import extract_pdf
from gradify_import.model import Extracted, Line, UnreadableFile
from gradify_import.ocr import ocr_pages, split_pages
from gradify_import.output import done_record, partial_record
from gradify_import.parse import parse

MAX_BYTES = 20 * 1024 * 1024  # IMPORT_MAX_BYTES in packages/shared/src/constants.ts

Progress = Callable[[dict[str, Any]], None]


class WorkerError(Exception):
    """A failure the API shows to the teacher. code: unreadable, empty or too_large."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


PDF_MAGIC = b"%PDF-"
DOCX_MAGIC = b"PK\x03\x04"


def check_file(path: Path) -> bytes:
    """Size checks, then the file's first bytes (for its magic number). Raises WorkerError."""
    try:
        size = path.stat().st_size
        if size == 0:
            raise WorkerError("empty")
        if size > MAX_BYTES:
            raise WorkerError("too_large")
        with path.open("rb") as file:
            return file.read(8)
    except OSError as error:
        raise WorkerError("unreadable") from error


def _extractor(head: bytes) -> Callable[[Path], Extracted]:
    if head.startswith(PDF_MAGIC):
        return extract_pdf
    if head.startswith(DOCX_MAGIC):
        return extract_docx
    raise WorkerError("unreadable")


def _merge(text_lines: list[Line], ocr_lines: list[Line], read: list[int]) -> list[Line]:
    """OCR lines replace the few text-layer lines of the pages they come from, in page order."""
    replaced = set(read)
    kept = [line for line in text_lines if line.page not in replaced]
    return sorted([*kept, *ocr_lines], key=lambda line: line.page)  # stable within a page


def process(
    path: Path,
    max_ocr_pages: int | None = None,
    on_progress: Progress | None = None,
    on_partial: Progress | None = None,
) -> dict[str, Any]:
    """Extract, OCR the scanned PDF pages, parse and build the done record.

    max_ocr_pages caps how many scanned pages are read with OCR (None: no cap). The rest are
    reported in skippedPages. on_partial gets a partial record (the drafts so far) after
    extraction and after each OCR page, skipped when nothing was found; each one parses all
    lines read so far again. Raises WorkerError.
    """
    report: Progress = on_progress or (lambda _record: None)
    extract = _extractor(check_file(path))
    try:
        extracted = extract(path)
    except UnreadableFile as error:
        raise WorkerError("unreadable") from error

    total = extracted.page_count
    report({"stage": "reading", "progress": 10, "pageCount": total})
    lines = extracted.lines
    scanned = extracted.scanned_pages if extract is extract_pdf else []
    to_read, _ = split_pages(scanned, max_ocr_pages)

    def partial(found: list[Line]) -> None:
        if on_partial is None:
            return
        drafts = parse(found)
        if drafts:
            on_partial(partial_record(drafts, extracted.page_sizes))

    # Before OCR: the text layer, without the pages still waiting to be read.
    waiting = set(to_read)
    partial([line for line in lines if line.page not in waiting])
    if scanned:  # also with a zero limit, to report the skipped pages
        reading = max(len(to_read), 1)
        ocr_so_far: list[Line] = []
        read_so_far: list[int] = []

        def on_page(index: int, page: int) -> None:
            # 10 up toward 50, one line as each page starts.
            progress = int(10 + 40 * index / reading)
            report({"stage": "ocr", "progress": progress, "page": page, "pageCount": total})

        def on_page_done(page: int, page_lines: list[Line]) -> None:
            ocr_so_far.extend(page_lines)
            read_so_far.append(page)
            waiting.discard(page)
            kept = [line for line in extracted.lines if line.page not in waiting]
            partial(_merge(kept, ocr_so_far, read_so_far))

        ocr_lines, extracted.ocr_pages, extracted.skipped_pages = ocr_pages(
            path, scanned, max_ocr_pages, on_page, on_page_done
        )
        lines = _merge(lines, ocr_lines, extracted.ocr_pages)
    report({"stage": "finding_questions", "progress": 50})
    drafts = parse(lines)
    report({"stage": "matching_key", "progress": 80})
    return done_record(
        total,
        extracted.scanned_pages,
        extracted.ocr_pages,
        extracted.skipped_pages,
        drafts,
        extracted.page_sizes,
    )
