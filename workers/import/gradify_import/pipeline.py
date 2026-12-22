"""Reads one exam file and returns the done record, reporting progress on the way."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

from gradify_import.extract_docx import extract_docx
from gradify_import.extract_pdf import extract_pdf
from gradify_import.model import Extracted, UnreadableFile
from gradify_import.output import done_record
from gradify_import.parse import parse

MAX_BYTES = 20 * 1024 * 1024  # IMPORT_MAX_BYTES in packages/shared/src/constants.ts

Progress = Callable[[dict[str, Any]], None]


class WorkerError(Exception):
    """A failure the API shows to the teacher. code: unreadable, empty or too_large."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def _extractor(head: bytes) -> Callable[[Path], Extracted]:
    if head.startswith(b"%PDF-"):
        return extract_pdf
    if head.startswith(b"PK\x03\x04"):
        return extract_docx
    raise WorkerError("unreadable")


def process(
    path: Path,
    max_ocr_pages: int | None = None,
    on_progress: Progress | None = None,
) -> dict[str, Any]:
    """Extract, parse and build the done record. Raises WorkerError.

    max_ocr_pages is accepted for the OCR step and not used yet.
    """
    report: Progress = on_progress or (lambda _record: None)
    try:
        size = path.stat().st_size
        if size == 0:
            raise WorkerError("empty")
        if size > MAX_BYTES:
            raise WorkerError("too_large")
        with path.open("rb") as file:
            head = file.read(8)
    except OSError as error:
        raise WorkerError("unreadable") from error

    extract = _extractor(head)
    try:
        extracted = extract(path)
    except UnreadableFile as error:
        raise WorkerError("unreadable") from error

    report({"stage": "reading", "progress": 10, "pageCount": extracted.page_count})
    report({"stage": "finding_questions", "progress": 50})
    drafts = parse(extracted.lines)
    report({"stage": "matching_key", "progress": 80})
    return done_record(extracted.page_count, extracted.scanned_pages, drafts)
