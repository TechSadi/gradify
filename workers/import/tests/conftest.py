"""Prints the golden-file accuracy table at the end of every pytest run."""

from __future__ import annotations

import accuracy


def pytest_terminal_summary(terminalreporter, exitstatus, config) -> None:  # noqa: ARG001
    rows = []
    for golden in accuracy.load_goldens():
        result = accuracy.results().get(golden.name)
        if result is None:  # the golden tests didn't run (-k, one file): score it now
            try:
                result = accuracy.evaluate(golden)
            except Exception:  # noqa: BLE001 - shown in the table instead
                result = accuracy.results()[golden.name]
        rows.append(result)

    write = terminalreporter.write_line
    terminalreporter.write_sep("=", "import accuracy (golden files)")
    header = (
        f"{'fixture':<22} {'kind':<5} {'expected':>8} {'found':>6} {'fields':>8} "
        f"{'invented':>9}"
    )
    write(header)
    write("-" * len(header))
    for r in rows:
        fields = "error" if r.error else f"{r.accuracy:.1%}"
        note = "" if r.page_count_ok else "  (pageCount differs)"
        write(f"{r.name:<22} {r.kind:<5} {r.expected:>8} {r.found:>6} {fields:>8} "
              f"{len(r.invented):>9}{note}")
        if r.error:
            write(f"    {r.error}"[:200])
    write("-" * len(header))
    expected = sum(r.expected for r in rows)
    found = sum(r.found for r in rows)
    invented = sum(len(r.invented) for r in rows)
    write(f"{'OVERALL':<22} {'':<5} {expected:>8} {found:>6} "
          f"{accuracy.overall(rows):>8.1%} {invented:>9}")
    write(f"Thresholds: each fixture >= {accuracy.FIXTURE_THRESHOLD:.0%}, overall >= "
          f"{accuracy.OVERALL_THRESHOLD:.0%}, no invented answers.")
