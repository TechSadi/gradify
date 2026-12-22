import json
import os
import subprocess
import sys
from pathlib import Path

import pymupdf
import pytest

from gradify_import.pipeline import WorkerError, process


def run_cli(source: Path, cwd: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "gradify_import", "--in", str(source)],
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
    *progress, done = records
    assert [p["stage"] for p in progress] == ["reading", "finding_questions", "matching_key"]
    assert [p["progress"] for p in progress] == [10, 50, 80]
    assert progress[0]["pageCount"] == 1
    assert done["stage"] == "done"
    assert done["pageCount"] == 1
    assert done["scannedPages"] == []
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
