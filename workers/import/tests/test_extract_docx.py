import zipfile
from pathlib import Path

import docx
import pytest
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls, qn

from gradify_import.extract_docx import extract_docx
from gradify_import.model import UnreadableFile

W = nsdecls("w")


def _texts(path: Path) -> list[str]:
    return [line.text for line in extract_docx(path).lines]


def _save(document, path: Path) -> Path:
    document.save(str(path))
    return path


def _numbering(document):
    return document.part.part_related_by(RT.NUMBERING).element


def _add_list(
    document,
    abstract_id: int,
    num_id: int,
    levels: list[tuple[str, str, int]],
    start_overrides: dict[int, int] | None = None,
) -> int:
    """Add an abstractNum with (numFmt, lvlText, start) per level and a num pointing at it."""
    lvls = "".join(
        f'<w:lvl w:ilvl="{i}"><w:start w:val="{start}"/><w:numFmt w:val="{fmt}"/>'
        f'<w:lvlText w:val="{text}"/></w:lvl>'
        for i, (fmt, text, start) in enumerate(levels)
    )
    numbering = _numbering(document)
    abstract = parse_xml(
        f'<w:abstractNum {W} w:abstractNumId="{abstract_id}">{lvls}</w:abstractNum>'
    )
    # abstractNum elements must come before num elements.
    first_num = numbering.find(qn("w:num"))
    first_num.addprevious(abstract)
    overrides = "".join(
        f'<w:lvlOverride w:ilvl="{ilvl}"><w:startOverride w:val="{val}"/></w:lvlOverride>'
        for ilvl, val in (start_overrides or {}).items()
    )
    numbering.append(
        parse_xml(
            f'<w:num {W} w:numId="{num_id}"><w:abstractNumId w:val="{abstract_id}"/>'
            f"{overrides}</w:num>"
        )
    )
    return num_id


def _numbered(document, text: str, num_id: int, ilvl: int | None = 0):
    paragraph = document.add_paragraph(text)
    ilvl_xml = "" if ilvl is None else f'<w:ilvl w:val="{ilvl}"/>'
    num_pr = parse_xml(f'<w:numPr {W}>{ilvl_xml}<w:numId w:val="{num_id}"/></w:numPr>')
    paragraph._p.get_or_add_pPr().append(num_pr)
    return paragraph


def test_paragraphs_and_tables_keep_document_order(tmp_path: Path) -> None:
    document = docx.Document()
    document.add_paragraph("Biology test")
    document.add_paragraph("   ")  # empty after trimming: skipped
    table = document.add_table(rows=2, cols=3)
    for cell, text in zip(table.rows[0].cells, ["Name", "Class", "Date"], strict=True):
        cell.text = text
    for cell, text in zip(table.rows[1].cells, ["", "  10 B ", "May"], strict=True):
        cell.text = text
    document.add_paragraph("1.  Which  organ pumps blood?")
    path = _save(document, tmp_path / "order.docx")

    result = extract_docx(path)

    assert [line.text for line in result.lines] == [
        "Biology test",
        "Name   Class   Date",
        "10 B   May",
        "1. Which organ pumps blood?",
    ]
    assert all(line.page == 1 and line.bbox is None for line in result.lines)
    assert result.page_count == 1
    assert result.scanned_pages == []


def test_list_number_style_is_rendered(tmp_path: Path) -> None:
    document = docx.Document()
    document.add_paragraph("Answer every question.")
    for text in ["What is 2 + 2?", "What is 3 + 3?", "What is 4 + 4?"]:
        document.add_paragraph(text, style="List Number")
    path = _save(document, tmp_path / "list.docx")

    assert _texts(path) == [
        "Answer every question.",
        "1. What is 2 + 2?",
        "2. What is 3 + 3?",
        "3. What is 4 + 4?",
    ]


def test_bullets_get_no_prefix(tmp_path: Path) -> None:
    document = docx.Document()
    document.add_paragraph("Bring a pencil", style="List Bullet")
    path = _save(document, tmp_path / "bullets.docx")

    assert _texts(path) == ["Bring a pencil"]


def test_nested_letter_options_restart_under_each_question(tmp_path: Path) -> None:
    document = docx.Document()
    num = _add_list(document, 90, 90, [("decimal", "%1.", 1), ("lowerLetter", "%2)", 1)])
    _numbered(document, "What is the capital of France?", num, 0)
    _numbered(document, "Paris", num, 1)
    _numbered(document, "London", num, 1)
    _numbered(document, "Rome", num, 1)
    _numbered(document, "What is the capital of Spain?", num, 0)
    _numbered(document, "Madrid", num, 1)
    path = _save(document, tmp_path / "nested.docx")

    assert _texts(path) == [
        "1. What is the capital of France?",
        "a) Paris",
        "b) London",
        "c) Rome",
        "2. What is the capital of Spain?",
        "a) Madrid",
    ]


@pytest.mark.parametrize(
    ("fmt", "text", "expected"),
    [
        ("upperLetter", "%1.", ["A. one", "B. two", "C. three", "D. four"]),
        ("lowerRoman", "(%1)", ["(i) one", "(ii) two", "(iii) three", "(iv) four"]),
        ("upperRoman", "%1)", ["I) one", "II) two", "III) three", "IV) four"]),
        ("decimalZero", "%1.", ["01. one", "02. two", "03. three", "04. four"]),
        ("ordinal", "%1.", ["1. one", "2. two", "3. three", "4. four"]),  # unknown: decimal
        ("none", "", ["one", "two", "three", "four"]),
    ],
)
def test_number_formats(tmp_path: Path, fmt: str, text: str, expected: list[str]) -> None:
    document = docx.Document()
    num = _add_list(document, 91, 91, [(fmt, text, 1)])
    for word in ["one", "two", "three", "four"]:
        _numbered(document, word, num)
    path = _save(document, tmp_path / "formats.docx")

    assert _texts(path) == expected


def test_multi_level_text_and_missing_ilvl(tmp_path: Path) -> None:
    document = docx.Document()
    num = _add_list(document, 92, 92, [("decimal", "%1.", 1), ("decimal", "%1.%2", 1)])
    _numbered(document, "Section", num, None)  # no ilvl means level 0
    _numbered(document, "first part", num, 1)
    _numbered(document, "second part", num, 1)
    path = _save(document, tmp_path / "multi.docx")

    assert _texts(path) == ["1. Section", "1.1 first part", "1.2 second part"]


def test_start_value_and_start_override(tmp_path: Path) -> None:
    document = docx.Document()
    started = _add_list(document, 93, 93, [("decimal", "%1.", 3)])
    restarted = _add_list(document, 94, 94, [("decimal", "%1.", 1)], start_overrides={0: 7})
    _numbered(document, "third", started)
    _numbered(document, "fourth", started)
    _numbered(document, "seventh", restarted)
    path = _save(document, tmp_path / "start.docx")

    assert _texts(path) == ["3. third", "4. fourth", "7. seventh"]


def test_lists_sharing_an_abstract_list_continue_like_word(tmp_path: Path) -> None:
    # Word keeps one counter per abstract list; a new w:num restarts only with an override.
    document = docx.Document()
    first = _add_list(document, 95, 95, [("decimal", "%1.", 1)])
    numbering = _numbering(document)
    numbering.append(parse_xml(f'<w:num {W} w:numId="96"><w:abstractNumId w:val="95"/></w:num>'))
    _numbered(document, "one", first)
    _numbered(document, "two", first)
    _numbered(document, "three", 96)
    path = _save(document, tmp_path / "shared.docx")

    assert _texts(path) == ["1. one", "2. two", "3. three"]


def test_num_id_zero_switches_off_style_numbering(tmp_path: Path) -> None:
    document = docx.Document()
    document.add_paragraph("Numbered", style="List Number")
    _numbered(document, "Not numbered", 0).style = document.styles["List Number"]
    path = _save(document, tmp_path / "off.docx")

    assert _texts(path) == ["1. Numbered", "Not numbered"]


def test_unknown_num_id_gets_no_prefix(tmp_path: Path) -> None:
    document = docx.Document()
    _numbered(document, "Dangling list item", 4242)
    path = _save(document, tmp_path / "dangling.docx")

    assert _texts(path) == ["Dangling list item"]


def test_missing_numbering_part_gives_no_prefixes(tmp_path: Path) -> None:
    document = docx.Document()
    document.add_paragraph("Still read", style="List Number")
    rels = document.part.rels
    for r_id in [r_id for r_id, rel in rels.items() if rel.reltype == RT.NUMBERING]:
        del rels[r_id]
    path = _save(document, tmp_path / "nonumbering.docx")
    with zipfile.ZipFile(path) as archive:
        assert "word/numbering.xml" not in archive.namelist()

    assert _texts(path) == ["Still read"]


def test_tabs_become_a_gap_and_line_breaks_split_lines(tmp_path: Path) -> None:
    document = docx.Document()
    paragraph = document.add_paragraph("1. Pick the largest number.")
    paragraph.add_run().add_break()
    paragraph.add_run("A. 3\tB. 30\t\tC. 300")
    path = _save(document, tmp_path / "breaks.docx")

    assert _texts(path) == ["1. Pick the largest number.", "A. 3   B. 30   C. 300"]


def test_answer_key_table_becomes_numbered_lines(tmp_path: Path) -> None:
    document = docx.Document()
    document.add_paragraph("Answer key")
    rows = [
        ("Question", "Answer"),
        ("1", "B"),
        ("Q2", " True "),
        ("3.", "Paris"),
        ("4)", "c"),
        ("5", ""),
    ]
    table = document.add_table(rows=len(rows), cols=2)
    for row, (number, answer) in zip(table.rows, rows, strict=True):
        row.cells[0].text = number
        row.cells[1].text = answer
    path = _save(document, tmp_path / "key.docx")

    assert _texts(path) == ["Answer key", "1. B", "2. True", "3. Paris", "4. c"]


def test_two_column_table_of_words_is_a_generic_table(tmp_path: Path) -> None:
    document = docx.Document()
    table = document.add_table(rows=2, cols=2)
    for row, pair in zip(table.rows, [("Term", "Meaning"), ("Cell", "Unit of life")], strict=True):
        row.cells[0].text, row.cells[1].text = pair
    path = _save(document, tmp_path / "terms.docx")

    assert _texts(path) == ["Term   Meaning", "Cell   Unit of life"]


def test_merged_cells_are_read_once(tmp_path: Path) -> None:
    document = docx.Document()
    table = document.add_table(rows=2, cols=3)
    merged = table.cell(0, 0).merge(table.cell(0, 2))
    merged.text = "Section A"
    for cell, text in zip(table.rows[1].cells, ["x", "y", "z"], strict=True):
        cell.text = text
    path = _save(document, tmp_path / "merged.docx")

    assert _texts(path) == ["Section A", "x   y   z"]


def test_single_cell_table_keeps_its_paragraph_lines(tmp_path: Path) -> None:
    document = docx.Document()
    table = document.add_table(rows=1, cols=1)
    cell = table.cell(0, 0)
    cell.text = "1. Which gas do plants take in?"
    cell.add_paragraph("A. oxygen")
    cell.add_paragraph("B. carbon dioxide")
    path = _save(document, tmp_path / "box.docx")

    assert _texts(path) == ["1. Which gas do plants take in?", "A. oxygen", "B. carbon dioxide"]


def test_random_bytes_are_unreadable(tmp_path: Path) -> None:
    path = tmp_path / "random.docx"
    path.write_bytes(bytes(range(256)) * 4)

    with pytest.raises(UnreadableFile):
        extract_docx(path)


def test_empty_file_is_unreadable(tmp_path: Path) -> None:
    path = tmp_path / "empty.docx"
    path.write_bytes(b"")

    with pytest.raises(UnreadableFile):
        extract_docx(path)


def test_zip_without_word_document_is_unreadable(tmp_path: Path) -> None:
    path = tmp_path / "notword.docx"
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("hello.txt", "not a word file")

    with pytest.raises(UnreadableFile):
        extract_docx(path)


def test_broken_document_xml_is_unreadable(tmp_path: Path) -> None:
    good = _save(docx.Document(), tmp_path / "good.docx")
    path = tmp_path / "broken.docx"
    with zipfile.ZipFile(good) as source, zipfile.ZipFile(path, "w") as target:
        for item in source.infolist():
            data = source.read(item.filename)
            if item.filename == "word/document.xml":
                data = data[: len(data) // 2]
            target.writestr(item, data)

    with pytest.raises(UnreadableFile):
        extract_docx(path)
