import json
import os
import subprocess
import sys
from pathlib import Path

import pymupdf
import pytest
from PIL import Image

from gradify_import.pipeline import WorkerError, process

FIXTURES = Path(__file__).parent / "fixtures"


def run_cli(source: Path, cwd: Path, *extra: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "gradify_import", "--in", str(source), *extra],
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=60,
    )


def make_pdf(path: Path, texts: list[str]) -> None:
    doc = pymupdf.open()
    page = doc.new_page()
    y = 72
    for text in texts:
        page.insert_text((72, y), text, fontsize=11)
        y += 18
    doc.save(str(path))
    doc.close()


def test_empty_file_prints_an_empty_error(tmp_path: Path) -> None:
    exam = tmp_path / "exam.pdf"
    exam.touch()

    # Started from another folder, the way the API starts it.
    result = run_cli(exam, cwd=tmp_path)

    assert result.returncode == 1, result.stderr
    assert result.stdout == '{"stage":"error","code":"empty"}\n'


def test_random_bytes_are_unreadable(tmp_path: Path) -> None:
    exam = tmp_path / "exam.pdf"
    exam.write_bytes(os.urandom(2048).replace(b"%PDF-", b"xxxxx").replace(b"PK", b"xx"))

    result = run_cli(exam, cwd=tmp_path)

    assert result.returncode == 1
    assert result.stdout == '{"stage":"error","code":"unreadable"}\n'


def test_corrupt_pdf_is_unreadable_without_a_traceback_on_stdout(tmp_path: Path) -> None:
    exam = tmp_path / "exam.pdf"
    exam.write_bytes(b"%PDF-1.7\n" + b"\x00garbage" * 200)

    result = run_cli(exam, cwd=tmp_path)

    assert result.returncode == 1
    assert result.stdout.splitlines()[-1] == '{"stage":"error","code":"unreadable"}'
    assert "Traceback" not in result.stdout


def test_pdf_with_a_key_prints_progress_then_drafts(tmp_path: Path) -> None:
    exam = tmp_path / "exam.pdf"
    make_pdf(
        exam,
        [
            "Science quiz",
            "1. What is 2 + 2?",
            "A. 3",
            "B. 4",
            "C. 5",
            "2. The sun is a star. (True/False)",
            "Answer key",
            "1. B",
            "2. True",
        ],
    )

    result = run_cli(exam, cwd=tmp_path)

    assert result.returncode == 0, result.stderr
    assert result.stdout.endswith("\n")
    records = [json.loads(line) for line in result.stdout.splitlines()]
    assert [r["stage"] for r in records] == [
        "reading",
        "partial",
        "finding_questions",
        "matching_key",
        "done",
    ]
    *progress, done = [r for r in records if r["stage"] != "partial"]
    assert [p["progress"] for p in progress] == [10, 50, 80]
    (partial,) = [r for r in records if r["stage"] == "partial"]
    assert list(partial) == ["stage", "drafts", "pageSizes"]
    assert partial["drafts"] == done["drafts"]
    assert partial["pageSizes"] == done["pageSizes"] == [[595.0, 842.0]]
    assert progress[0]["pageCount"] == 1
    assert done["stage"] == "done"
    assert done["pageCount"] == 1
    assert done["scannedPages"] == []
    assert done["ocrPages"] == []
    assert done["skippedPages"] == []
    assert len(done["drafts"]) == 2
    first, second = done["drafts"]
    assert first["proposedType"] == "mcq"
    assert first["stem"] == "What is 2 + 2?"
    assert [o["text"] for o in first["options"]] == ["3", "4", "5"]
    assert first["proposedCorrect"] == {"optionId": "o2"}
    assert first["page"] == 1
    assert first["bbox"] is not None
    assert second["proposedType"] == "true_false"
    assert second["proposedCorrect"] == {"value": True}
    # Compact separators, one record per line.
    assert ", " not in result.stdout.splitlines()[0]


def test_process_reports_progress_and_returns_done(tmp_path: Path) -> None:
    exam = tmp_path / "exam.pdf"
    make_pdf(exam, ["1. The capital of France is ____.", "Answers", "1. Paris"])
    seen: list[dict] = []

    record = process(exam, on_progress=seen.append)

    assert [s["stage"] for s in seen] == ["reading", "finding_questions", "matching_key"]
    assert record["drafts"][0]["proposedCorrect"] == {"accepted": ["Paris"]}


def test_docx_prints_a_partial_and_null_page_sizes(tmp_path: Path) -> None:
    result = run_cli(FIXTURES / "docx_mixed.docx", tmp_path)

    assert result.returncode == 0, result.stderr
    records = [json.loads(line) for line in result.stdout.splitlines()]
    assert [r["stage"] for r in records] == [
        "reading",
        "partial",
        "finding_questions",
        "matching_key",
        "done",
    ]
    partial, done = records[1], records[-1]
    assert partial["pageSizes"] is None
    assert done["pageSizes"] is None
    assert partial["drafts"] == done["drafts"]


def test_no_partial_line_when_nothing_is_found(tmp_path: Path) -> None:
    exam = tmp_path / "exam.pdf"
    make_pdf(exam, ["Welcome to the course.", "There are no questions in this file."])

    result = run_cli(exam, cwd=tmp_path)

    assert result.returncode == 0, result.stderr
    records = [json.loads(line) for line in result.stdout.splitlines()]
    assert [r["stage"] for r in records] == [
        "reading",
        "finding_questions",
        "matching_key",
        "done",
    ]
    assert records[-1]["drafts"] == []
    assert records[-1]["pageSizes"] == [[595.0, 842.0]]


def test_process_too_large(tmp_path: Path) -> None:
    exam = tmp_path / "big.pdf"
    with exam.open("wb") as f:
        f.write(b"%PDF-1.7\n")
        f.truncate(20 * 1024 * 1024 + 1)

    with pytest.raises(WorkerError) as caught:
        process(exam)
    assert caught.value.code == "too_large"


def test_process_at_the_size_limit_is_not_too_large(tmp_path: Path) -> None:
    exam = tmp_path / "big.pdf"
    with exam.open("wb") as f:
        f.write(b"%PDF-1.7\n")
        f.truncate(20 * 1024 * 1024)

    with pytest.raises(WorkerError) as caught:
        process(exam)
    assert caught.value.code == "unreadable"


def test_process_empty_and_missing(tmp_path: Path) -> None:
    empty = tmp_path / "empty.docx"
    empty.touch()
    with pytest.raises(WorkerError) as caught:
        process(empty)
    assert caught.value.code == "empty"

    with pytest.raises(WorkerError) as caught:
        process(tmp_path / "missing.pdf")
    assert caught.value.code == "unreadable"


def test_process_zip_that_is_not_docx_is_unreadable(tmp_path: Path) -> None:
    import zipfile

    exam = tmp_path / "exam.docx"
    with zipfile.ZipFile(exam, "w") as archive:
        archive.writestr("hello.txt", "not a word file")

    with pytest.raises(WorkerError) as caught:
        process(exam)
    assert caught.value.code == "unreadable"


def test_scanned_pdf_prints_ocr_progress_per_page(tmp_path: Path) -> None:
    result = run_cli(FIXTURES / "pdf_scanned_limit.pdf", tmp_path)

    assert result.returncode == 0, result.stderr
    records = [json.loads(line) for line in result.stdout.splitlines()]
    # A partial record follows each OCR page.
    assert [r["stage"] for r in records][1:7] == ["ocr", "partial"] * 3
    partials = [r for r in records if r["stage"] == "partial"]
    *progress, done = [r for r in records if r["stage"] != "partial"]
    assert partials[-1]["drafts"] == done["drafts"]
    assert [p["stage"] for p in progress] == [
        "reading",
        "ocr",
        "ocr",
        "ocr",
        "finding_questions",
        "matching_key",
    ]
    ocr_lines = [p for p in progress if p["stage"] == "ocr"]
    assert [p["page"] for p in ocr_lines] == [1, 2, 3]
    assert all(p["pageCount"] == 3 for p in ocr_lines)
    values = [p["progress"] for p in progress]
    assert values == sorted(values)
    assert [p["progress"] for p in ocr_lines] == [10, 23, 36]
    assert all(isinstance(v, int) and 10 <= v < 50 for v in values[1:4])
    assert done["ocrPages"] == [1, 2, 3]
    assert done["skippedPages"] == []
    assert done["drafts"] and all("ocr" in d["flags"] for d in done["drafts"])


def test_max_ocr_pages_limits_the_ocr_lines(tmp_path: Path) -> None:
    result = run_cli(FIXTURES / "pdf_scanned_limit.pdf", tmp_path, "--max-ocr-pages", "1")

    assert result.returncode == 0, result.stderr
    records = [json.loads(line) for line in result.stdout.splitlines()]
    *progress, done = [r for r in records if r["stage"] != "partial"]
    assert [p.get("page") for p in progress if p["stage"] == "ocr"] == [1]
    assert done["ocrPages"] == [1]
    assert done["skippedPages"] == [2, 3]


def test_render_page_writes_a_png(tmp_path: Path) -> None:
    out = tmp_path / "page.png"

    result = run_cli(
        FIXTURES / "pdf_scanned_mixed.pdf", tmp_path, "--render-page", "2", "--out", str(out)
    )

    assert result.returncode == 0, result.stderr
    assert result.stdout == ""
    data = out.read_bytes()
    assert data.startswith(b"\x89PNG\r\n\x1a\n")
    with Image.open(out) as image:
        assert image.mode == "RGB"
        # A4 (595 x 842 pt) at 150 DPI; MuPDF rounds the size up to whole pixels.
        assert image.size == (1240, 1755)
        assert max(image.size) <= 2000
        assert round(image.info["dpi"][0]) == 150


def test_render_page_caps_the_longest_side(tmp_path: Path) -> None:
    source = tmp_path / "tall.pdf"
    doc = pymupdf.open()
    doc.new_page(width=600, height=3000).insert_text((72, 72), "A very tall page.", fontsize=11)
    doc.save(str(source))
    doc.close()
    out = tmp_path / "tall.png"

    result = run_cli(source, tmp_path, "--render-page", "1", "--out", str(out))

    assert result.returncode == 0, result.stderr
    with Image.open(out) as image:
        assert max(image.size) <= 2000
        assert image.size[1] >= 1990


@pytest.mark.parametrize("page", ["3", "99"])
def test_render_page_out_of_range_is_unreadable(tmp_path: Path, page: str) -> None:
    out = tmp_path / "page.png"
    result = run_cli(
        FIXTURES / "pdf_scanned_mixed.pdf", tmp_path, "--render-page", page, "--out", str(out)
    )

    assert result.returncode == 1
    assert result.stdout == '{"stage":"error","code":"unreadable"}\n'
    assert not out.exists()


def test_render_page_of_a_docx_is_unreadable(tmp_path: Path) -> None:
    out = tmp_path / "page.png"
    result = run_cli(
        FIXTURES / "docx_mixed.docx", tmp_path, "--render-page", "1", "--out", str(out)
    )

    assert result.returncode == 1
    assert result.stdout == '{"stage":"error","code":"unreadable"}\n'
    assert not out.exists()


def test_render_page_of_a_broken_file_is_unreadable(tmp_path: Path) -> None:
    exam = tmp_path / "exam.pdf"
    exam.write_bytes(b"%PDF-1.7\n" + b"\x00garbage" * 200)
    out = tmp_path / "page.png"

    result = run_cli(exam, tmp_path, "--render-page", "1", "--out", str(out))

    assert result.returncode == 1
    assert result.stdout.splitlines()[-1] == '{"stage":"error","code":"unreadable"}'
    assert "Traceback" not in result.stdout


def test_render_page_of_an_empty_file_is_empty(tmp_path: Path) -> None:
    exam = tmp_path / "exam.pdf"
    exam.touch()
    result = run_cli(exam, tmp_path, "--render-page", "1", "--out", str(tmp_path / "p.png"))

    assert result.returncode == 1
    assert result.stdout == '{"stage":"error","code":"empty"}\n'


def test_render_page_needs_out(tmp_path: Path) -> None:
    result = run_cli(FIXTURES / "pdf_scanned_mixed.pdf", tmp_path, "--render-page", "1")

    assert result.returncode == 2
    assert result.stdout == ""
    assert "--out" in result.stderr


@pytest.mark.parametrize("page", ["0", "-1", "two"])
def test_render_page_must_be_a_positive_number(tmp_path: Path, page: str) -> None:
    result = run_cli(
        FIXTURES / "pdf_scanned_mixed.pdf",
        tmp_path,
        "--render-page",
        page,
        "--out",
        str(tmp_path / "p.png"),
    )

    assert result.returncode == 2
    assert result.stdout == ""
