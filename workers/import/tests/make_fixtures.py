"""Renders tests/fixture_specs.py to tests/fixtures and writes the expected drafts to tests/golden.

Run by hand from workers/import after changing a spec, then commit both folders:

    .venv/Scripts/python tests/make_fixtures.py     (Windows)
    .venv/bin/python tests/make_fixtures.py         (macOS, Linux)

The output is the same on every run: fixed dates, no random ids, fixed ZIP timestamps.
The golden files come from the specs only, never from the parser.
"""

from __future__ import annotations

import datetime as dt
import io
import json
import re
import sys
import zipfile
from pathlib import Path

import docx
import pymupdf
from docx.shared import Pt

sys.path.insert(0, str(Path(__file__).parent))

from fixture_specs import FIXTURES, PAGE_BREAK, Fixture, Item  # noqa: E402

TESTS = Path(__file__).parent
FIXTURES_DIR = TESTS / "fixtures"
GOLDEN_DIR = TESTS / "golden"

# A4 in points.
PAGE_WIDTH, PAGE_HEIGHT = 595, 842
LEFT, RIGHT, TOP, BOTTOM = 56, 539, 64, 786
COLUMN_GAP = 40
INDENT = 18
LINE = 15  # baseline to baseline
QUESTION_GAP = 9
SECTION_GAP = 18
FONT_SIZE = 11
TITLE_SIZE = 13
SCAN_DPI = 200  # scanned pages are rendered at this resolution, then written as images

FIXED_PDF_DATE = "D:20260101000000Z"
FIXED_DOCX_DATE = dt.datetime(2026, 1, 1, tzinfo=dt.UTC)
FIXED_ZIP_DATE = (2026, 1, 1, 0, 0, 0)


# ---------------------------------------------------------------- PDF


class PdfWriter:
    """Places lines top to bottom; breaks pages only where the spec says so."""

    def __init__(self, name: str, size: float = FONT_SIZE) -> None:
        self.name = name
        self.size = size
        self.doc = pymupdf.open()
        self.regular = pymupdf.Font("helv")
        self.bold = pymupdf.Font("hebo")
        self.page: pymupdf.Page = self.doc.new_page(width=PAGE_WIDTH, height=PAGE_HEIGHT)
        self.y = float(TOP)

    @property
    def page_number(self) -> int:
        return self.page.number + 1

    def new_page(self) -> None:
        self.page = self.doc.new_page(width=PAGE_WIDTH, height=PAGE_HEIGHT)
        self.y = float(TOP)

    def line(self, text: str, x0: float, x1: float, *, bold: bool = False,
             size: float | None = None) -> None:
        size = self.size if size is None else size
        if text == PAGE_BREAK:
            self.new_page()
            return
        indent = INDENT if text.startswith("  ") else 0
        text = text.strip()
        font = self.bold if bold else self.regular
        width = font.text_length(text, fontsize=size)
        if x0 + indent + width > x1:
            raise ValueError(f"{self.name}: line too wide for its column: {text!r}")
        if self.y > BOTTOM:
            raise ValueError(f"{self.name}: page {self.page_number} overflows at {text!r}")
        writer = pymupdf.TextWriter(self.page.rect)
        writer.append((x0 + indent, self.y), text, font=font, fontsize=size)
        writer.write_text(self.page)
        self.y += LINE

    def item(self, item: Item, x0: float, x1: float) -> None:
        if item.page == self.page_number + 1:
            self.new_page()  # the spec puts this question at the top of the next page
        if self.page_number != item.page:
            raise ValueError(f"{self.name}: {item.printed[0]!r} starts on page "
                             f"{self.page_number}, the spec says {item.page}")
        for text in item.printed:
            self.line(text, x0, x1)
        self.y += QUESTION_GAP

    def scan(self, pages: tuple[int, ...]) -> None:
        """Replace each listed page with a grayscale image of itself (no text layer)."""
        if not pages:
            return  # leave text-only fixtures exactly as drawn
        for number in pages:
            if not 1 <= number <= self.doc.page_count:
                raise ValueError(f"{self.name}: scanned page {number} does not exist")
        source = self.doc
        scanned = pymupdf.open()
        for index in range(source.page_count):
            if index + 1 not in pages:
                scanned.insert_pdf(source, from_page=index, to_page=index)
                continue
            page = source.load_page(index)
            pixmap = page.get_pixmap(dpi=SCAN_DPI, colorspace=pymupdf.csGRAY, annots=False)
            target = scanned.new_page(width=page.rect.width, height=page.rect.height)
            target.insert_image(target.rect, pixmap=pixmap)
            _fix_image_name(scanned, target)
        source.close()
        self.doc = scanned

    def save(self, path: Path) -> None:
        self.doc.set_metadata({
            "title": self.name,
            "author": "",
            "subject": "",
            "keywords": "",
            "creator": "make_fixtures.py",
            "producer": "PyMuPDF",
            "creationDate": FIXED_PDF_DATE,
            "modDate": FIXED_PDF_DATE,
        })
        self.doc.save(path, garbage=4, deflate=True, no_new_id=True, reproducible=True)
        self.doc.close()


def _fix_image_name(doc: pymupdf.Document, page: pymupdf.Page) -> None:
    """PyMuPDF names an inserted image randomly; use a fixed name so the bytes repeat."""
    (image, *_), = page.get_images()
    doc.xref_set_key(page.xref, "Resources", f"<</XObject<</Scan {image} 0 R>>>>")
    for xref in page.get_contents():
        stream = doc.xref_stream(xref)
        doc.update_stream(xref, re.sub(rb"/fzImg-[^\s/]+", b"/Scan", stream))


def render_pdf(fixture: Fixture, path: Path) -> None:
    out = PdfWriter(fixture.name, fixture.font_size)
    title, *rest = fixture.preamble
    out.line(title, LEFT, RIGHT, bold=True, size=TITLE_SIZE)
    for text in rest:
        out.line(text, LEFT, RIGHT)
    out.y += SECTION_GAP - LINE + QUESTION_GAP

    if fixture.layout == "two_column":
        middle = (LEFT + RIGHT) / 2
        top = out.y
        for item in fixture.items[: fixture.left_column]:
            out.item(item, LEFT, middle - COLUMN_GAP / 2)
        left_bottom = out.y
        out.y = top
        for item in fixture.items[fixture.left_column :]:
            out.item(item, middle + COLUMN_GAP / 2, RIGHT)
        out.y = max(left_bottom, out.y)
    elif fixture.layout == "single":
        for item in fixture.items:
            out.item(item, LEFT, RIGHT)
    else:
        raise ValueError(f"{fixture.name}: layout {fixture.layout} is not for PDF")

    if fixture.key_heading or fixture.key:
        out.y += SECTION_GAP - QUESTION_GAP
        if fixture.key_heading:
            out.line(fixture.key_heading, LEFT, RIGHT, bold=True)
        for text in fixture.key:
            out.line(text, LEFT, RIGHT)
    if out.page_number != fixture.page_count:
        raise ValueError(f"{fixture.name}: {out.page_number} pages, spec says {fixture.page_count}")
    out.scan(fixture.scanned_pages)
    out.save(path)


# ---------------------------------------------------------------- DOCX


def render_docx(fixture: Fixture, path: Path) -> None:
    document = docx.Document()
    normal = document.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(FONT_SIZE)

    title, *rest = fixture.preamble
    document.add_paragraph(title, style="Title")
    for text in rest:
        document.add_paragraph(text)

    for item in fixture.items:
        first, *others = item.printed
        style = "List Number" if fixture.layout == "numbered_list" else None
        document.add_paragraph(first.strip(), style=style)
        for text in others:
            if text == PAGE_BREAK:
                raise ValueError(f"{fixture.name}: DOCX fixtures have no page breaks")
            document.add_paragraph(text.strip())

    if fixture.key_heading:
        document.add_paragraph(fixture.key_heading, style="Heading 2")
    for text in fixture.key:
        document.add_paragraph(text)
    if fixture.layout == "table_key":
        rows = (("Question", "Answer"), *fixture.key_rows)
        table = document.add_table(rows=len(rows), cols=2)
        table.style = "Table Grid"
        for row, values in zip(table.rows, rows, strict=True):
            for cell, value in zip(row.cells, values, strict=True):
                cell.text = value
    elif fixture.key_rows:
        raise ValueError(f"{fixture.name}: key_rows need the table_key layout")

    props = document.core_properties
    props.author = ""
    props.last_modified_by = ""
    props.title = fixture.name
    props.created = FIXED_DOCX_DATE
    props.modified = FIXED_DOCX_DATE
    props.last_printed = FIXED_DOCX_DATE
    props.revision = 1

    buffer = io.BytesIO()
    document.save(buffer)
    path.write_bytes(_fixed_zip(buffer.getvalue()))


def _fixed_zip(data: bytes) -> bytes:
    """The same ZIP with fixed timestamps, so the bytes don't change between runs."""
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as source, zipfile.ZipFile(out, "w") as target:
        for info in source.infolist():
            fixed = zipfile.ZipInfo(info.filename, date_time=FIXED_ZIP_DATE)
            fixed.compress_type = zipfile.ZIP_DEFLATED
            fixed.external_attr = 0o644 << 16
            target.writestr(fixed, source.read(info.filename))
    return out.getvalue()


# ---------------------------------------------------------------- golden


def expected_draft(position: int, item: Item, kind: str) -> dict[str, object]:
    if item.type == "mcq":
        options: list[object] = [
            {"id": f"o{n}", "text": text} for n, text in enumerate(item.options, start=1)
        ]
        assert 2 <= len(options) <= 6, item
        correct: object = None if item.correct is None else {"optionId": f"o{item.correct}"}
        assert item.correct is None or 1 <= int(item.correct) <= len(options), item
    elif item.type == "true_false":
        options = [True, False]
        assert item.correct is None or isinstance(item.correct, bool), item
        correct = None if item.correct is None else {"value": item.correct}
    elif item.type == "fill_blank":
        options = []
        assert item.correct is None or isinstance(item.correct, tuple), item
        correct = None if item.correct is None else {"accepted": list(item.correct)}
    else:
        raise ValueError(item.type)
    flags = set(item.flags)
    assert "low_confidence" not in flags and "no_answer" not in flags, item
    if correct is None:
        flags.add("no_answer")
    return {
        "position": position,
        "page": item.page if kind == "pdf" else 1,
        "proposedType": item.type,
        "stem": item.stem,
        "options": options,
        "proposedCorrect": correct,
        "flags": sorted(flags),
    }


def golden(fixture: Fixture) -> dict[str, object]:
    for item in fixture.items:
        if ("ocr" in item.flags) != (item.page in fixture.scanned_pages):
            raise ValueError(f"{fixture.name}: {item.printed[0]!r} must list the ocr flag "
                             "exactly when it is on a scanned page")
    if fixture.scanned_pages and fixture.kind != "pdf":
        raise ValueError(f"{fixture.name}: only PDF fixtures have scanned pages")
    return {
        "fixture": f"{fixture.name}.{fixture.kind}",
        "kind": fixture.kind,
        "pageCount": fixture.page_count,
        "drafts": [
            expected_draft(position, item, fixture.kind)
            for position, item in enumerate(fixture.items, start=1)
        ],
    }


def main() -> None:
    FIXTURES_DIR.mkdir(exist_ok=True)
    GOLDEN_DIR.mkdir(exist_ok=True)
    for fixture in FIXTURES:
        target = FIXTURES_DIR / f"{fixture.name}.{fixture.kind}"
        if fixture.kind == "pdf":
            render_pdf(fixture, target)
        else:
            render_docx(fixture, target)
        text = json.dumps(golden(fixture), indent=2, ensure_ascii=False) + "\n"
        (GOLDEN_DIR / f"{fixture.name}.json").write_text(text, encoding="utf-8", newline="\n")
        print(f"{target.relative_to(TESTS)}  ({len(fixture.items)} questions)")
    print("Golden files are JSON from json.dumps; run `pnpm format` to apply Prettier.")


if __name__ == "__main__":
    main()
