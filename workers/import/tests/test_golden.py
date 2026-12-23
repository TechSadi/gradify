"""Golden-file tests: the worker's drafts for every fixture against tests/golden.

The golden files are written from tests/fixture_specs.py, never from the parser. See
accuracy.py for the scoring; conftest.py prints the accuracy table after every run.
"""

from __future__ import annotations

import pytest
from accuracy import (
    FIXTURE_THRESHOLD,
    GOLDEN_DIR,
    OVERALL_THRESHOLD,
    contract_errors,
    evaluate,
    load_goldens,
    overall,
    results,
    run,
)

GOLDENS = load_goldens()
IDS = [golden.name for golden in GOLDENS]


def test_every_golden_file_has_its_fixture() -> None:
    golden_files = sorted(path.stem for path in GOLDEN_DIR.glob("*.json"))
    assert IDS == golden_files
    assert len(IDS) >= 12


SCANNED = [golden for golden in GOLDENS if golden.name.startswith("pdf_scanned_")]


def test_scanned_fixtures_are_read_with_ocr() -> None:
    assert len(SCANNED) >= 4
    for golden in SCANNED:
        record = run(golden)
        assert record["scannedPages"], f"{golden.name}: no page without a text layer"
        assert record["ocrPages"] == record["scannedPages"], golden.name
        assert record["skippedPages"] == [], golden.name
        ocr_drafts = [d for d in record["drafts"] if d["page"] in record["ocrPages"]]
        assert ocr_drafts, f"{golden.name}: no drafts on the OCR pages"
        assert all("ocr" in d["flags"] for d in ocr_drafts), golden.name


@pytest.mark.parametrize("golden", GOLDENS, ids=IDS)
def test_fixture_matches_golden(golden) -> None:
    result = evaluate(golden)
    detail = "\n".join(result.misses)

    # Hard rule: an answer the file doesn't give fails the fixture whatever the accuracy.
    assert not result.invented, f"invented answers at positions {result.invented}\n{detail}"
    assert result.page_count_ok, detail
    assert result.accuracy >= FIXTURE_THRESHOLD, (
        f"accuracy {result.accuracy:.1%} < {FIXTURE_THRESHOLD:.0%}\n{detail}"
    )


@pytest.mark.parametrize("golden", GOLDENS, ids=IDS)
def test_done_record_follows_the_contract(golden) -> None:
    errors = contract_errors(run(golden))
    assert not errors, "\n".join(errors)


@pytest.mark.parametrize("golden", GOLDENS, ids=IDS)
def test_page_sizes_follow_the_kind(golden) -> None:
    sizes = run(golden)["pageSizes"]
    if golden.kind == "docx":
        assert sizes is None
    else:
        assert isinstance(sizes, list)
        assert len(sizes) == golden.page_count


def test_overall_accuracy() -> None:
    items = []
    for golden in GOLDENS:
        try:
            items.append(evaluate(golden))
        except Exception:  # noqa: BLE001 - a crash scores 0 for that fixture
            items.append(results()[golden.name])
    accuracy = overall(items)
    assert accuracy >= OVERALL_THRESHOLD, f"overall accuracy {accuracy:.1%}"
