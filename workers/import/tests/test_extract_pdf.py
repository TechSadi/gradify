from pathlib import Path

import pymupdf
import pytest

from gradify_import.extract_pdf import extract_pdf
from gradify_import.model import UnreadableFile


def _texts(extracted, page: int | None = None) -> list[str]:
    return [line.text for line in extracted.lines if page is None or line.page == page]


def _save(doc: pymupdf.Document, path: Path, **kwargs) -> Path:
    doc.save(path, **kwargs)
    doc.close()
    return path


def test_lines_come_top_to_bottom_with_page_numbers(tmp_path: Path) -> None:
    doc = pymupdf.open()
    page = doc.new_page()
    # Inserted out of order on purpose: reading order comes from position.
    page.insert_text((72, 140), "2. Name the largest planet.", fontsize=11)
    page.insert_text((72, 72), "Science quiz", fontsize=14)
    page.insert_text((72, 100), "1. What colour is the sky on a clear day?", fontsize=11)
    page2 = doc.new_page()
    page2.insert_text((72, 72), "3. How many moons does Mars have?", fontsize=11)
    path = _save(doc, tmp_path / "order.pdf")

    result = extract_pdf(path)

    assert result.page_count == 2
    assert _texts(result) == [
        "Science quiz",
        "1. What colour is the sky on a clear day?",
        "2. Name the largest planet.",
        "3. How many moons does Mars have?",
    ]
    assert [line.page for line in result.lines] == [1, 1, 1, 2]


def test_line_has_rounded_bbox(tmp_path: Path) -> None:
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 100), "1. Define photosynthesis in one sentence.", fontsize=11)
    path = _save(doc, tmp_path / "bbox.pdf")

    (line,) = extract_pdf(path).lines

    assert line.bbox is not None
    x0, y0, x1, y1 = line.bbox
    assert x0 == pytest.approx(72.0, abs=0.5)
    assert y0 < 100 < y1
    assert x1 > x0
    assert all(value == round(value, 1) for value in line.bbox)


def test_whitespace_is_collapsed_and_empty_lines_skipped(tmp_path: Path) -> None:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 100), "  1.  What  is  2 + 2 ?  ", fontsize=11)
    page.insert_text((72, 130), "     ", fontsize=11)
    page.insert_text((72, 160), "2. Next question here, long enough.", fontsize=11)
    # Literal gaps inside one span (a tab, or three or more spaces) mark inline parts.
    page.insert_text((72, 190), "A. 3      B. 4\tC. 5", fontsize=11)
    path = _save(doc, tmp_path / "spaces.pdf")

    assert _texts(extract_pdf(path)) == [
        "1. What is 2 + 2 ?",
        "2. Next question here, long enough.",
        "A. 3   B. 4   C. 5",
    ]


def test_inline_option_fragments_on_one_baseline_become_one_line(tmp_path: Path) -> None:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 72), "1. What is 2 + 2?", fontsize=11)
    # Drawn right to left so the join must sort by x.
    page.insert_text((440, 90), "D. 6", fontsize=11)
    page.insert_text((320, 90), "C. 5", fontsize=11)
    page.insert_text((200, 90), "B. 4", fontsize=11)
    page.insert_text((90, 90), "A. 3", fontsize=11)
    page.insert_text((72, 120), "2. What is 3 + 3?", fontsize=11)
    page.insert_text((90, 138), "A. 6", fontsize=11)
    page.insert_text((320, 138), "B. 9", fontsize=11)
    path = _save(doc, tmp_path / "inline.pdf")

    result = extract_pdf(path)

    assert _texts(result) == [
        "1. What is 2 + 2?",
        "A. 3   B. 4   C. 5   D. 6",
        "2. What is 3 + 3?",
        "A. 6   B. 9",
    ]
    joined = result.lines[1]
    assert joined.bbox is not None
    assert joined.bbox[0] == pytest.approx(90.0, abs=0.5)
    assert joined.bbox[2] > 440


def test_two_column_page_reads_left_column_then_right(tmp_path: Path) -> None:
    doc = pymupdf.open()
    page = doc.new_page()  # 595 x 842
    page.insert_text((60, 60), "Physics midterm examination, second year, unit four", fontsize=14)
    left = [
        "1. Which quantity is measured in newtons?",
        "A. force",
        "B. energy",
        "2. Which unit is used for power?",
        "A. watt",
    ]
    right = [
        "3. What does a voltmeter measure in a circuit?",
        "A. potential difference",
        "B. current",
        "4. Which particle carries a negative charge?",
        "A. electron",
    ]
    # Same baselines on both sides, the hard case for a naive sort.
    for i, (a, b) in enumerate(zip(left, right, strict=True)):
        page.insert_text((40, 100 + i * 16), a, fontsize=10)
        page.insert_text((320, 100 + i * 16), b, fontsize=10)
    page.insert_text((285, 800), "Page 1", fontsize=10)  # centred footer
    path = _save(doc, tmp_path / "columns.pdf")

    assert _texts(extract_pdf(path)) == [
        "Physics midterm examination, second year, unit four",
        *left,
        *right,
        "Page 1",
    ]


def test_short_indented_column_and_key_under_it_keep_their_order(tmp_path: Path) -> None:
    # Short stems, options indented under each question, and an answer key printed under
    # the left column after a wider gap: the key must come after the right column.
    doc = pymupdf.open()
    page = doc.new_page()
    left = ["1. What is 7 x 8?", "A. 54", "B. 56", "2. What is 9 x 9?", "A. 81", "B. 72"]
    right = ["3. What is 2 + 2?", "A. 4", "B. 5", "4. What is 3 + 3?", "A. 6", "B. 7"]
    for i, (a, b) in enumerate(zip(left, right, strict=True)):
        indent = 0 if a[0].isdigit() else 18
        page.insert_text((56 + indent, 100 + i * 15), a, fontsize=11)
        page.insert_text((335 + indent, 100 + i * 15), b, fontsize=11)
    page.insert_text((56, 100 + 5 * 15 + 40), "Answer Key", fontsize=11)
    page.insert_text((56, 100 + 6 * 15 + 40), "1. B   2. A   3. A   4. A", fontsize=11)
    path = _save(doc, tmp_path / "short-columns.pdf")

    assert _texts(extract_pdf(path)) == [*left, *right, "Answer Key", "1. B   2. A   3. A   4. A"]


def test_two_up_options_right_of_centre_stay_with_their_question(tmp_path: Path) -> None:
    # Options laid out two per row: the right-hand ones are not a column (no numbered lines).
    doc = pymupdf.open()
    page = doc.new_page()
    y = 100
    for n in range(1, 4):
        page.insert_text((56, y), f"{n}. Pick one.", fontsize=11)
        page.insert_text((74, y + 15), "A. first", fontsize=11)
        page.insert_text((335, y + 15), "B. second", fontsize=11)
        page.insert_text((74, y + 30), "C. third", fontsize=11)
        page.insert_text((335, y + 30), "D. fourth", fontsize=11)
        y += 55
    path = _save(doc, tmp_path / "two-up.pdf")

    texts = _texts(extract_pdf(path))
    assert texts[:3] == ["1. Pick one.", "A. first   B. second", "C. third   D. fourth"]
    assert texts[3] == "2. Pick one."


def test_two_column_page_written_as_text_boxes(tmp_path: Path) -> None:
    doc = pymupdf.open()
    page = doc.new_page()
    left = "1. Name the process plants use to make food.\nA. photosynthesis\nB. respiration"
    right = "2. Name the organelle that holds the genetic code.\nA. nucleus\nB. ribosome"
    page.insert_textbox(pymupdf.Rect(40, 80, 290, 400), left, fontsize=10)
    page.insert_textbox(pymupdf.Rect(315, 80, 560, 400), right, fontsize=10)
    path = _save(doc, tmp_path / "boxes.pdf")

    assert _texts(extract_pdf(path)) == [*left.split("\n"), *right.split("\n")]


def test_single_column_with_full_width_stems_is_not_split(tmp_path: Path) -> None:
    doc = pymupdf.open()
    page = doc.new_page()
    y = 72
    expected = []
    for n in range(1, 4):
        stem = f"{n}. Which of the following statements about question {n} is correct?"
        page.insert_text((60, y), stem, fontsize=11)
        page.insert_text((80, y + 18), "A. first", fontsize=11)
        page.insert_text((340, y + 18), "B. second", fontsize=11)
        expected += [stem, "A. first   B. second"]
        y += 50
    path = _save(doc, tmp_path / "single.pdf")

    assert _texts(extract_pdf(path)) == expected


def test_blank_or_nearly_blank_page_is_reported_as_scanned(tmp_path: Path) -> None:
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 72), "1. A page with plenty of real text on it.", fontsize=11)
    doc.new_page()  # blank: an image-only scan has no text layer
    doc.new_page().insert_text((72, 72), "Page 3", fontsize=11)  # 5 characters
    path = _save(doc, tmp_path / "scanned.pdf")

    result = extract_pdf(path)

    assert result.page_count == 3
    assert result.scanned_pages == [2, 3]
    # Text on a nearly blank page is still returned.
    assert _texts(result, page=3) == ["Page 3"]


def test_exactly_twenty_characters_is_not_scanned(tmp_path: Path) -> None:
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 72), "abcde fghij klmno pqrst", fontsize=11)  # 20 non-space
    doc.new_page().insert_text((72, 72), "abcde fghij klmno pqrs", fontsize=11)  # 19
    path = _save(doc, tmp_path / "twenty.pdf")

    assert extract_pdf(path).scanned_pages == [2]


def test_random_bytes_are_unreadable(tmp_path: Path) -> None:
    path = tmp_path / "random.pdf"
    path.write_bytes(bytes(range(256)) * 8)

    with pytest.raises(UnreadableFile):
        extract_pdf(path)


def test_truncated_pdf_is_unreadable(tmp_path: Path) -> None:
    path = tmp_path / "trunc.pdf"
    path.write_bytes(b"%PDF-1.7\n1 0 obj\n<< /Type /Catalog")

    with pytest.raises(UnreadableFile):
        extract_pdf(path)


def test_empty_file_is_unreadable(tmp_path: Path) -> None:
    path = tmp_path / "empty.pdf"
    path.write_bytes(b"")

    with pytest.raises(UnreadableFile):
        extract_pdf(path)


def test_docx_bytes_are_not_read_as_pdf(tmp_path: Path) -> None:
    path = tmp_path / "fake.pdf"
    path.write_bytes(b"PK\x03\x04" + b"\x00" * 200)

    with pytest.raises(UnreadableFile):
        extract_pdf(path)


def test_password_protected_pdf_is_unreadable(tmp_path: Path) -> None:
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 72), "1. Secret question text here.", fontsize=11)
    path = _save(
        doc,
        tmp_path / "locked.pdf",
        encryption=pymupdf.PDF_ENCRYPT_AES_256,
        user_pw="student",
        owner_pw="teacher",
    )

    with pytest.raises(UnreadableFile):
        extract_pdf(path)


def test_owner_password_only_pdf_is_still_read(tmp_path: Path) -> None:
    # Print or copy restrictions without an open password: anyone can read it.
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 72), "1. Restricted but readable question.", fontsize=11)
    path = _save(
        doc,
        tmp_path / "restricted.pdf",
        encryption=pymupdf.PDF_ENCRYPT_AES_256,
        owner_pw="teacher",
        permissions=0,
    )

    assert _texts(extract_pdf(path)) == ["1. Restricted but readable question."]


def test_links_and_embedded_files_are_ignored(tmp_path: Path) -> None:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 72), "1. Question next to a link and an attachment.", fontsize=11)
    page.insert_link(
        {"kind": pymupdf.LINK_URI, "from": pymupdf.Rect(72, 60, 300, 75), "uri": "https://x.test"}
    )
    doc.embfile_add("payload.txt", b"do not read me")
    path = _save(doc, tmp_path / "links.pdf")

    assert _texts(extract_pdf(path)) == ["1. Question next to a link and an attachment."]
