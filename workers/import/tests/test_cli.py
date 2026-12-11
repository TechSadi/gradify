import subprocess
import sys
from pathlib import Path


def test_prints_one_json_line(tmp_path: Path) -> None:
    exam = tmp_path / "exam.pdf"
    exam.touch()

    # Started from another folder, the way the API starts it.
    result = subprocess.run(
        [sys.executable, "-m", "gradify_import", "--in", str(exam)],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=30,
    )

    assert result.returncode == 0, result.stderr
    assert result.stdout == '{"stage":"done","drafts":[]}\n'
