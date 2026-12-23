"""Peak memory of the import worker on the largest scanned fixture, under the production limit.

The API runs the worker on Linux as
  prlimit --as=<IMPORT_MAX_MEMORY_KB * 1024> --cpu=<IMPORT_CPU_SECONDS> -- python -I -m ...
with a clean environment and its temp folder as the working directory
(apps/api/src/lib/importProcess.ts). This test starts it the same way, with the address-space
limit set by setrlimit (what prlimit does), so Tesseract, a child of the worker, inherits it too.

Two numbers are measured:
- the largest RSS of any one process (worker or Tesseract), from getrusage(RUSAGE_CHILDREN) in a
  small wrapper process that starts the worker: Linux counts every waited-for descendant there;
- the largest combined RSS of the worker and its Tesseract children at one moment, and each
  process's VmPeak (virtual), sampled from /proc while the worker runs.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

import pymupdf
import pytest

FIXTURES = Path(__file__).parent / "fixtures"
WORKER_DIR = Path(__file__).resolve().parents[1]
# The repo root is two folders up from workers/import; the folder may also be copied on its own.
ENV_EXAMPLE = WORKER_DIR.parent.parent / ".env.example"
IMPORT_PROCESS_TS = WORKER_DIR.parent.parent / "apps" / "api" / "src" / "lib" / "importProcess.ts"

# Keep in sync with IMPORT_MAX_MEMORY_KB in apps/api/src/config/env.ts and .env.example
# (test_default_limit_matches_env_example checks the latter).
DEFAULT_MAX_MEMORY_KB = 300_000
# IMPORT_CPU_SECONDS in packages/shared/src/constants.ts.
IMPORT_CPU_SECONDS = 240

# Starts the worker with the limits and writes the largest RSS of its descendants to argv[1].
WRAPPER = """
import json, resource, subprocess, sys
report, limit, cpu, *cmd = sys.argv[1:]
def limits():
    resource.setrlimit(resource.RLIMIT_AS, (int(limit), int(limit)))
    resource.setrlimit(resource.RLIMIT_CPU, (int(cpu), int(cpu)))
code = subprocess.call(cmd, preexec_fn=limits)
maxrss = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
with open(report, "w") as out:
    json.dump({"returncode": code, "maxrss_kb": maxrss}, out)
"""


def max_memory_kb() -> int:
    value = os.environ.get("IMPORT_MAX_MEMORY_KB")
    return int(value) if value else DEFAULT_MAX_MEMORY_KB


def largest_scanned_fixture() -> Path:
    return max(FIXTURES.glob("pdf_scanned_*.pdf"), key=lambda path: path.stat().st_size)


# The fixed part of the environment importProcess.ts gives the worker
# (test_fixed_env_matches_import_process checks it).
FIXED_ENV = {
    "LANG": "C.UTF-8",
    "PYTHONUNBUFFERED": "1",
    "PYTHONDONTWRITEBYTECODE": "1",
    "OMP_THREAD_LIMIT": "1",
}
# Test only, not production. pymupdf declares numpy, and pytesseract imports it when it is
# installed. The production image uninstalls numpy (apps/api/Dockerfile), but the dev and CI venvs
# keep it, and its OpenBLAS starts one thread per CPU at import: on a 4-CPU host those threads alone
# break the address-space limit ("pthread_create failed"). One thread keeps numpy loaded, so the
# peak measured here is a little above the production image's, never below it.
TEST_ONLY_ENV = {"OPENBLAS_NUM_THREADS": "1"}


def production_env(temp_dir: Path) -> dict[str, str]:
    """The environment importProcess.ts gives the worker, plus TEST_ONLY_ENV."""
    env = {
        **FIXED_ENV,
        **TEST_ONLY_ENV,
        "TMPDIR": str(temp_dir),
        "TEMP": str(temp_dir),
        "TMP": str(temp_dir),
    }
    if "PATH" in os.environ:
        env["PATH"] = os.environ["PATH"]
    return env


def proc_status(pid: int) -> dict[str, str]:
    try:
        text = Path(f"/proc/{pid}/status").read_text()
    except OSError:  # the process ended
        return {}
    return dict(line.split(":\t", 1) for line in text.splitlines() if ":\t" in line)


def kb(status: dict[str, str], key: str) -> int:
    match = re.match(r"\s*(\d+)", status.get(key, ""))
    return int(match.group(1)) if match else 0


def descendants(root: int) -> list[int]:
    children: dict[int, list[int]] = {}
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            stat = (entry / "stat").read_text()
        except OSError:
            continue
        ppid = int(stat.rsplit(")", 1)[1].split()[1])
        children.setdefault(ppid, []).append(int(entry.name))
    found: list[int] = []
    stack = list(children.get(root, []))
    while stack:
        pid = stack.pop()
        found.append(pid)
        stack.extend(children.get(pid, []))
    return found


@dataclass
class Sampler:
    """Samples the RSS and VmPeak of the wrapper's descendants (worker and Tesseract)."""

    root: int
    combined_rss_kb: int = 0
    vm_peak_kb: dict[str, int] = field(default_factory=dict)
    stop: threading.Event = field(default_factory=threading.Event)

    def run(self) -> None:
        while not self.stop.is_set():
            total = 0
            for pid in descendants(self.root):
                status = proc_status(pid)
                if "Name" not in status:  # ended between the listing and the read
                    continue
                name = status["Name"].strip()
                total += kb(status, "VmRSS")
                self.vm_peak_kb[name] = max(self.vm_peak_kb.get(name, 0), kb(status, "VmPeak"))
            self.combined_rss_kb = max(self.combined_rss_kb, total)
            time.sleep(0.01)


def test_default_limit_matches_env_example() -> None:
    if not ENV_EXAMPLE.exists():
        pytest.skip(".env.example is not here (worker folder copied on its own)")
    match = re.search(
        r"^IMPORT_MAX_MEMORY_KB=(\d+)", ENV_EXAMPLE.read_text(encoding="utf-8"), re.MULTILINE
    )
    assert match is not None
    assert int(match.group(1)) == DEFAULT_MAX_MEMORY_KB


def test_fixed_env_matches_import_process() -> None:
    if not IMPORT_PROCESS_TS.exists():
        pytest.skip("importProcess.ts is not here (worker folder copied on its own)")
    source = IMPORT_PROCESS_TS.read_text(encoding="utf-8")
    block = source[source.index("const env") :]
    block = block[: block.index("};")]
    assert dict(re.findall(r"(\w+): '([^']*)'", block)) == FIXED_ENV


@pytest.mark.skipif(
    not sys.platform.startswith("linux"),
    reason="memory limit is enforced only on Linux (prlimit); run in CI or Docker - see README",
)
def test_largest_scanned_file_stays_under_the_memory_limit(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], record_property
) -> None:
    fixture = largest_scanned_fixture()
    with pymupdf.open(fixture) as doc:
        pages = doc.page_count
    limit_kb = max_memory_kb()
    report = tmp_path / "rusage.json"
    stdout = tmp_path / "stdout.jsonl"
    worker = [
        sys.executable,
        "-I",
        "-m",
        "gradify_import",
        "--in",
        str(fixture),
        "--max-ocr-pages",
        str(pages),
    ]

    started = time.monotonic()
    with stdout.open("w") as out:
        wrapper = subprocess.Popen(
            [
                sys.executable,
                "-I",
                "-c",
                WRAPPER,
                str(report),
                str(limit_kb * 1024),
                str(IMPORT_CPU_SECONDS),
                *worker,
            ],
            cwd=tmp_path,
            env=production_env(tmp_path),
            stdout=out,
            stderr=subprocess.PIPE,
            text=True,
        )
        sampler = Sampler(wrapper.pid)
        thread = threading.Thread(target=sampler.run, daemon=True)
        thread.start()
        try:
            _, stderr = wrapper.communicate(timeout=IMPORT_CPU_SECONDS + 60)
        finally:
            sampler.stop.set()
            thread.join()
    seconds = time.monotonic() - started

    assert wrapper.returncode == 0, stderr
    usage = json.loads(report.read_text())
    lines = [json.loads(line) for line in stdout.read_text().splitlines()]
    assert usage["returncode"] == 0, (lines[-1:], stderr[-2000:])
    done = lines[-1]
    assert done["stage"] == "done"
    assert done["scannedPages"], "no page was scanned"
    assert done["ocrPages"] == done["scannedPages"]

    peak_kb = usage["maxrss_kb"]
    vm_peaks = ", ".join(f"{name} {value} KB" for name, value in sorted(sampler.vm_peak_kb.items()))
    scanned = len(done["scannedPages"])
    line = (
        f"import memory: {fixture.name} ({scanned} of {pages} pages scanned, {seconds:.1f}s) "
        f"peak RSS {peak_kb} KB per process, {sampler.combined_rss_kb} KB combined "
        f"(worker+tesseract) under limit {limit_kb} KB; VmPeak {vm_peaks}"
    )
    record_property("import_memory", line)
    with capsys.disabled():
        print(f"\n{line}")

    assert sampler.combined_rss_kb > 0, "the sampler saw no worker process"
    # The limit caps each process's address space (VmPeak); RSS is what the host really pays.
    assert max(sampler.vm_peak_kb.values()) < limit_kb
    assert peak_kb < limit_kb
    assert sampler.combined_rss_kb < limit_kb
