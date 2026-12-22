"""Text lines from a Word (.docx) file, in document order.

Paragraphs and tables are read in the order they appear in the body. Word
auto-numbering is rendered into the text ("1. ", "a) ", "iv. "), because the
parser relies on question numbers and option letters. Images are ignored.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import docx
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph

from .extract_pdf import FRAGMENT_JOINER, normalize_text
from .model import Extracted, Line, UnreadableFile

# First cell of an answer-key row: "1", "1.", "1)", "Q1", "Q 1.".
_KEY_NUMBER = re.compile(r"^\s*(?:Q\s*)?(\d+)[.)]?\s*$", re.IGNORECASE)
_LEVEL_REF = re.compile(r"%([1-9])")
_MAX_STYLE_DEPTH = 20

Element = Any  # lxml element from python-docx


def extract_docx(path: Path) -> Extracted:
    """Read the body of a .docx file. Raises UnreadableFile for corrupt files."""
    try:
        document = docx.Document(str(path))
    except Exception as exc:  # bad zip, missing parts, broken XML, wrong content type
        raise UnreadableFile("not a readable Word document") from exc
    try:
        reader = _Reader(document)
        texts = list(reader.read())
    except Exception as exc:
        raise UnreadableFile("the Word document could not be read") from exc
    return Extracted(
        lines=[Line(page=1, text=text, bbox=None) for text in texts],
        page_count=1,
        scanned_pages=[],
    )


def _split_lines(text: str) -> list[str]:
    """Soft line breaks become separate lines; empty lines are dropped."""
    lines = (normalize_text(part) for part in text.split("\n"))
    return [line for line in lines if line]


def _val(element: Element | None, tag: str) -> str | None:
    """w:val of the child `tag` of element, or None."""
    if element is None:
        return None
    child = element.find(qn(tag))
    if child is None:
        return None
    return child.get(qn("w:val"))


def _int(value: str | None, default: int | None = None) -> int | None:
    try:
        return int(value) if value is not None else default
    except ValueError:
        return default


class _Reader:
    def __init__(self, document: Any) -> None:
        self.document = document
        self.numbering = _Numbering(document)

    def read(self) -> Iterator[str]:
        yield from self._block_items(self.document.element.body)

    def _block_items(self, container: Element) -> Iterator[str]:
        for child in container.iterchildren():
            if child.tag == qn("w:p"):
                yield from self._paragraph(child)
            elif child.tag == qn("w:tbl"):
                yield from self._table(child)
            elif child.tag == qn("w:sdt"):  # content control wrapping body content
                content = child.find(qn("w:sdtContent"))
                if content is not None:
                    yield from self._block_items(content)

    def _paragraph(self, p: Element) -> Iterator[str]:
        prefix = self.numbering.prefix(p)
        lines = _split_lines(Paragraph(p, self.document).text)
        if not lines:
            return
        if prefix:
            lines[0] = f"{prefix} {lines[0]}"
        yield from lines

    def _cell_lines(self, tc: Element) -> list[str]:
        lines: list[str] = []
        for p in tc.iterchildren(qn("w:p")):  # nested tables are ignored
            lines.extend(_split_lines(Paragraph(p, self.document).text))
        return lines

    def _rows(self, tbl: Element) -> list[list[list[str]]]:
        """Rows of cells of lines. Continuations of vertically merged cells are skipped."""
        rows: list[list[list[str]]] = []
        for tr in tbl.iterchildren(qn("w:tr")):
            cells: list[list[str]] = []
            for tc in tr.iterchildren(qn("w:tc")):
                tc_pr = tc.find(qn("w:tcPr"))
                v_merge = tc_pr.find(qn("w:vMerge")) if tc_pr is not None else None
                if v_merge is not None and v_merge.get(qn("w:val")) != "restart":
                    continue
                cells.append(self._cell_lines(tc))
            if any(cells):
                rows.append(cells)
        return rows

    def _table(self, tbl: Element) -> Iterator[str]:
        rows = self._rows(tbl)
        if not rows:
            return
        if all(len(cells) == 1 for cells in rows):
            for cells in rows:  # a boxed block: keep each paragraph as a line
                yield from cells[0]
            return
        key = _answer_key(rows)
        for index, cells in enumerate(rows):
            if key is not None and index in key:
                number, answer = key[index]
                if answer:
                    yield f"{number}. {answer}"
                continue
            if key is not None and index == 0:
                continue  # the key table's header row
            texts = [" ".join(cell) for cell in cells if cell]
            if texts:
                yield FRAGMENT_JOINER.join(texts)


def _answer_key(rows: list[list[list[str]]]) -> dict[int, tuple[int, str]] | None:
    """Detect a two-column (question number, answer) table.

    Returns {row index: (number, answer)} for the number rows, or None when
    the table is not an answer key. A first row without a number is a header.
    """
    if any(len(cells) != 2 for cells in rows):
        return None
    matches: dict[int, tuple[int, str]] = {}
    for index, (first, second) in enumerate(rows):
        match = _KEY_NUMBER.match(" ".join(first))
        if match:
            matches[index] = (int(match.group(1)), " ".join(second))
    data_rows = len(rows) - (0 if 0 in matches else 1)
    if not matches or len(matches) * 5 < data_rows * 4:  # at least 80% numbered
        return None
    return matches


class _Numbering:
    """Renders Word list numbers the way Word shows them.

    Counters are kept per abstract list (as Word does): a w:num that points at
    an abstract list already in use continues it unless it has a
    startOverride for that level, applied the first time that w:num is used.
    """

    def __init__(self, document: Any) -> None:
        self.nums: dict[int, Element] = {}
        self.abstracts: dict[int, Element] = {}
        self.styles: dict[str, Element] = {}
        self.default_style: Element | None = None
        self.counters: dict[int, dict[int, int]] = {}
        self.used_nums: set[int] = set()
        try:
            numbering = document.part.part_related_by(RT.NUMBERING).element
        except KeyError:
            numbering = None
        if numbering is not None:
            for num in numbering.iterchildren(qn("w:num")):
                num_id = _int(num.get(qn("w:numId")))
                if num_id is not None:
                    self.nums[num_id] = num
            for abstract in numbering.iterchildren(qn("w:abstractNum")):
                abstract_id = _int(abstract.get(qn("w:abstractNumId")))
                if abstract_id is not None:
                    self.abstracts[abstract_id] = abstract
        try:
            styles = document.part.styles.element
        except Exception:  # no styles part: paragraphs only use direct numbering
            styles = None
        if styles is not None:
            for style in styles.iterchildren(qn("w:style")):
                if style.get(qn("w:type")) != "paragraph":
                    continue
                style_id = style.get(qn("w:styleId"))
                if style_id:
                    self.styles[style_id] = style
                if style.get(qn("w:default")) in ("1", "true", "on"):
                    self.default_style = style

    # -- which list and level a paragraph is in ---------------------------------

    def _style_num_pr(self, style: Element | None) -> tuple[int | None, int | None]:
        num_id: int | None = None
        ilvl: int | None = None
        seen: set[int] = set()
        depth = 0
        while style is not None and id(style) not in seen and depth < _MAX_STYLE_DEPTH:
            seen.add(id(style))
            depth += 1
            num_pr = style.find(qn("w:pPr") + "/" + qn("w:numPr"))
            if num_pr is not None:
                if num_id is None:
                    num_id = _int(_val(num_pr, "w:numId"))
                if ilvl is None:
                    ilvl = _int(_val(num_pr, "w:ilvl"))
            if num_id is not None and ilvl is not None:
                break
            based_on = _val(style, "w:basedOn")
            style = self.styles.get(based_on) if based_on else None
        return num_id, ilvl

    def _list_of(self, p: Element) -> tuple[int, int] | None:
        p_pr = p.find(qn("w:pPr"))
        num_pr = p_pr.find(qn("w:numPr")) if p_pr is not None else None
        num_id = _int(_val(num_pr, "w:numId"))
        ilvl = _int(_val(num_pr, "w:ilvl"))
        if num_id is None or ilvl is None:
            style_id = _val(p_pr, "w:pStyle")
            style = self.styles.get(style_id) if style_id else self.default_style
            style_num, style_ilvl = self._style_num_pr(style)
            num_id = num_id if num_id is not None else style_num
            ilvl = ilvl if ilvl is not None else style_ilvl
        if not num_id:  # None, or 0 which switches numbering off
            return None
        return num_id, max(0, min(ilvl or 0, 8))

    # -- level definitions --------------------------------------------------------

    def _abstract_id(self, num_id: int, depth: int = 0) -> int | None:
        num = self.nums.get(num_id)
        abstract_id = _int(_val(num, "w:abstractNumId"))
        if abstract_id is None or depth > 2:
            return abstract_id
        abstract = self.abstracts.get(abstract_id)
        link = _val(abstract, "w:numStyleLink")
        if link and abstract is not None and abstract.find(qn("w:lvl")) is None:
            linked_num, _ = self._style_num_pr(self.styles.get(link))
            if linked_num and linked_num != num_id:
                return self._abstract_id(linked_num, depth + 1)
        return abstract_id

    def _level(self, num_id: int, abstract_id: int, ilvl: int) -> Element | None:
        num = self.nums.get(num_id)
        if num is not None:
            for override in num.iterchildren(qn("w:lvlOverride")):
                if _int(override.get(qn("w:ilvl"))) == ilvl:
                    lvl = override.find(qn("w:lvl"))
                    if lvl is not None:
                        return lvl
        abstract = self.abstracts.get(abstract_id)
        if abstract is None:
            return None
        for lvl in abstract.iterchildren(qn("w:lvl")):
            if _int(lvl.get(qn("w:ilvl"))) == ilvl:
                return lvl
        return None

    def _start_overrides(self, num_id: int) -> dict[int, int]:
        overrides: dict[int, int] = {}
        num = self.nums.get(num_id)
        if num is None:
            return overrides
        for override in num.iterchildren(qn("w:lvlOverride")):
            ilvl = _int(override.get(qn("w:ilvl")))
            start = _int(_val(override, "w:startOverride"))
            if ilvl is not None and start is not None:
                overrides[ilvl] = start
        return overrides

    # -- rendering ----------------------------------------------------------------

    def prefix(self, p: Element) -> str:
        """The rendered number for paragraph p, e.g. "1." or "b)"; "" when none."""
        found = self._list_of(p)
        if found is None:
            return ""
        num_id, ilvl = found
        abstract_id = self._abstract_id(num_id)
        if abstract_id is None:
            return ""
        lvl = self._level(num_id, abstract_id, ilvl)
        if lvl is None:
            return ""

        counters = self.counters.setdefault(abstract_id, {})
        overrides = self._start_overrides(num_id)
        if num_id not in self.used_nums:
            self.used_nums.add(num_id)
            for level in overrides:
                counters.pop(level, None)

        def start_of(level: int) -> int:
            if level in overrides:
                return overrides[level]
            level_el = self._level(num_id, abstract_id, level)
            start = _int(_val(level_el, "w:start"), 0) if level_el is not None else 0
            return start if start is not None else 0

        for deeper in [level for level in counters if level > ilvl]:
            del counters[deeper]
        counters[ilvl] = counters[ilvl] + 1 if ilvl in counters else start_of(ilvl)

        if (_val(lvl, "w:numFmt") or "decimal") == "bullet":
            return ""
        text = _val(lvl, "w:lvlText") or ""
        legal = lvl.find(qn("w:isLgl")) is not None

        def render(match: re.Match[str]) -> str:
            level = int(match.group(1)) - 1
            value = counters.get(level, start_of(level))
            level_el = lvl if level == ilvl else self._level(num_id, abstract_id, level)
            fmt = _val(level_el, "w:numFmt") or "decimal"
            if legal and level != ilvl:
                fmt = "decimal"
            return _format_number(value, fmt)

        return normalize_text(_LEVEL_REF.sub(render, text))


def _format_number(value: int, fmt: str) -> str:
    if fmt in ("none", "bullet"):
        return ""
    if fmt == "decimalZero":
        return f"{value:02d}"
    if fmt in ("lowerLetter", "upperLetter"):
        letters = _letters(value)
        return letters.upper() if fmt == "upperLetter" else letters
    if fmt in ("lowerRoman", "upperRoman"):
        roman = _roman(value)
        return roman.lower() if fmt == "lowerRoman" else roman
    return str(value)  # decimal and every other format


def _letters(value: int) -> str:
    """Word's letter numbering: a..z, then aa..zz, then aaa..."""
    if value <= 0:
        return str(value)
    index, repeat = (value - 1) % 26, (value - 1) // 26 + 1
    return chr(ord("a") + index) * repeat


_ROMAN = [
    (1000, "M"),
    (900, "CM"),
    (500, "D"),
    (400, "CD"),
    (100, "C"),
    (90, "XC"),
    (50, "L"),
    (40, "XL"),
    (10, "X"),
    (9, "IX"),
    (5, "V"),
    (4, "IV"),
    (1, "I"),
]


def _roman(value: int) -> str:
    if value <= 0 or value >= 4000:
        return str(value)
    out = []
    for number, symbol in _ROMAN:
        count, value = divmod(value, number)
        out.append(symbol * count)
    return "".join(out)
