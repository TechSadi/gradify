"""Scores the worker's drafts against the golden files, and checks the output contract.

Each expected draft has six fields: page, proposedType, stem, options, proposedCorrect, flags.
Drafts are matched by position. A missing or extra draft scores 0 for all six fields, so
accuracy = correct fields / (6 x max(expected, found)).

An "invented answer" is a found draft with a proposedCorrect where the golden draft at that
position has none, or where there is no golden draft: the worker never guesses an answer.
Results are cached here so the per-fixture tests, the overall test and the terminal summary
(conftest.py) share one run per fixture.
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

TESTS = Path(__file__).parent
FIXTURES_DIR = TESTS / "fixtures"
GOLDEN_DIR = TESTS / "golden"

FIELDS = ("page", "proposedType", "stem", "options", "proposedCorrect", "flags")
FIXTURE_THRESHOLD = 0.80
OVERALL_THRESHOLD = 0.95

# Flags the golden files leave out: decided by the parser's heuristics, not by the file.
UNSCORED_FLAGS = frozenset({"low_confidence"})


@dataclass(frozen=True)
class Golden:
    name: str  # golden file stem, e.g. pdf_messy
    fixture: Path
    kind: str
    page_count: int
    drafts: list[dict[str, Any]]


@dataclass
class FixtureResult:
    name: str
    kind: str
    expected: int
    found: int = 0
    correct: int = 0
    total: int = 0
    invented: list[int] = field(default_factory=list)  # positions
    page_count_ok: bool = True
    misses: list[str] = field(default_factory=list)
    error: str | None = None

    @property
    def accuracy(self) -> float:
        return self.correct / self.total if self.total else 0.0


def load_goldens() -> list[Golden]:
    """Every golden file whose fixture exists, sorted by name."""
    goldens = []
    for path in sorted(GOLDEN_DIR.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        fixture = FIXTURES_DIR / data["fixture"]
        if fixture.exists():
            goldens.append(
                Golden(path.stem, fixture, data["kind"], data["pageCount"], data["drafts"])
            )
    return goldens


def collapse(text: str) -> str:
    return " ".join(text.split())


def _options_key(draft: dict[str, Any]) -> object:
    options = draft.get("options")
    if draft.get("proposedType") == "mcq" and isinstance(options, list):
        return [
            (o.get("id"), collapse(o.get("text", ""))) if isinstance(o, dict) else o
            for o in options
        ]
    return options


def _field(draft: dict[str, Any], name: str) -> object:
    if name == "stem":
        stem = draft.get("stem")
        return collapse(stem) if isinstance(stem, str) else stem
    if name == "options":
        return _options_key(draft)
    if name == "flags":
        flags = draft.get("flags")
        return set(flags) - UNSCORED_FLAGS if isinstance(flags, list) else flags
    return draft.get(name)


def score(golden: Golden, record: dict[str, Any]) -> FixtureResult:
    found_drafts = record.get("drafts", [])
    result = FixtureResult(golden.name, golden.kind, expected=len(golden.drafts))
    result.found = len(found_drafts)
    result.page_count_ok = record.get("pageCount") == golden.page_count
    if not result.page_count_ok:
        result.misses.append(f"pageCount: want {golden.page_count}, got {record.get('pageCount')}")

    expected = {d["position"]: d for d in golden.drafts}
    found = {d.get("position"): d for d in found_drafts}
    result.total = len(FIELDS) * max(len(expected), len(found_drafts))

    for position, draft in found.items():
        want = expected.get(position)
        if draft.get("proposedCorrect") is not None and (
            want is None or want["proposedCorrect"] is None
        ):
            result.invented.append(position)

    for position, want in expected.items():
        got = found.get(position)
        if got is None:
            result.misses.append(f"#{position}: missing")
            continue
        for name in FIELDS:
            if _field(want, name) == _field(got, name):
                result.correct += 1
            else:
                result.misses.append(
                    f"#{position} {name}: want {_field(want, name)!r}, got {_field(got, name)!r}"
                )
    for position in found:
        if position not in expected:
            result.misses.append(f"#{position}: extra draft")
    result.invented.sort(key=lambda p: (p is None, p))
    return result


_RESULTS: dict[str, FixtureResult] = {}
_RECORDS: dict[str, dict[str, Any]] = {}


def run(golden: Golden) -> dict[str, Any]:
    """The worker's done record for a fixture (one run per fixture per session)."""
    if golden.name not in _RECORDS:
        from gradify_import.pipeline import process

        _RECORDS[golden.name] = process(golden.fixture)
    return _RECORDS[golden.name]


def evaluate(golden: Golden) -> FixtureResult:
    if golden.name not in _RESULTS:
        try:
            _RESULTS[golden.name] = score(golden, run(golden))
        except Exception as error:  # reported in the summary table, raised by the test
            result = FixtureResult(golden.name, golden.kind, expected=len(golden.drafts))
            result.total = len(FIELDS) * len(golden.drafts)
            result.error = f"{type(error).__name__}: {error}"
            _RESULTS[golden.name] = result
            raise
    return _RESULTS[golden.name]


def results() -> dict[str, FixtureResult]:
    return _RESULTS


def overall(items: list[FixtureResult]) -> float:
    total = sum(r.total for r in items)
    return sum(r.correct for r in items) / total if total else 0.0


# ---------------------------------------------------------------- output contract

DRAFT_KEYS = {
    "position", "page", "bbox", "rawText", "proposedType", "stem", "options",
    "proposedCorrect", "confidence", "flags",
}
DONE_KEYS = {
    "stage", "pageCount", "scannedPages", "ocrPages", "skippedPages", "drafts", "pageSizes",
}
# A bbox may stick out of its page by this much (points): font boxes overhang the ink.
BBOX_SLACK = 2.0
WORKER_FLAGS = {
    "ocr", "low_confidence", "no_answer", "ambiguous_type", "duplicate", "duplicate_options",
    "too_long",
}
MAX_STEM, MAX_OPTION, MAX_ACCEPTED, MAX_ACCEPTED_LENGTH = 2000, 500, 10, 100
OPTION_ID = re.compile(r"^o[1-6]$")


def _is_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _is_number(value: object) -> bool:
    return (isinstance(value, int | float) and not isinstance(value, bool)
            and math.isfinite(value))


def _text_errors(where: str, value: object, limit: int | None) -> list[str]:
    if not isinstance(value, str):
        return [f"{where}: not a string"]
    errors = []
    if "\0" in value:
        errors.append(f"{where}: holds NUL")
    if limit is not None and len(value) > limit:
        errors.append(f"{where}: longer than {limit}")
    return errors


def contract_errors(record: dict[str, Any]) -> list[str]:
    """Every way the done record breaks the JSON-lines contract (empty when it holds)."""
    errors: list[str] = []
    try:
        json.dumps(record, allow_nan=False)
    except (TypeError, ValueError) as error:
        errors.append(f"not JSON: {error}")
    if set(record) != DONE_KEYS:
        errors.append(f"done keys: {sorted(record)}")
    if record.get("stage") != "done":
        errors.append("stage is not done")
    page_count = record.get("pageCount")
    if not _is_int(page_count) or page_count < 1:
        errors.append("pageCount: not a positive int")
        page_count = 10**9
    scanned = record.get("scannedPages")
    if not isinstance(scanned, list) or not all(
        _is_int(p) and 1 <= p <= page_count for p in scanned
    ) or scanned != sorted(set(scanned)):
        errors.append("scannedPages: not sorted unique pages")
        scanned = []
    ocr_pages = record.get("ocrPages")
    skipped = record.get("skippedPages")
    for name, pages in (("ocrPages", ocr_pages), ("skippedPages", skipped)):
        if not isinstance(pages, list) or not all(_is_int(p) for p in pages) or pages != sorted(
            set(pages)
        ):
            errors.append(f"{name}: not sorted unique pages")
    if isinstance(ocr_pages, list) and isinstance(skipped, list):
        if set(ocr_pages) & set(skipped):
            errors.append("ocrPages and skippedPages overlap")
        if sorted([*ocr_pages, *skipped]) != scanned:
            errors.append("ocrPages and skippedPages together must equal scannedPages")
    else:
        ocr_pages = []
    sizes = record.get("pageSizes")
    if sizes is not None and not (
        isinstance(sizes, list)
        and len(sizes) == page_count
        and all(
            isinstance(s, list) and len(s) == 2 and all(_is_number(v) and v > 0 for v in s)
            and s == [round(v, 2) for v in s]
            for s in sizes
        )
    ):
        errors.append(f"pageSizes: not one [width, height] per page: {sizes!r}"[:200])
        sizes = None
    drafts = record.get("drafts")
    if not isinstance(drafts, list):
        return [*errors, "drafts: not a list"]

    for index, draft in enumerate(drafts):
        where = f"draft {index + 1}"
        if not isinstance(draft, dict):
            errors.append(f"{where}: not an object")
            continue
        if set(draft) != DRAFT_KEYS:
            errors.append(f"{where}: keys {sorted(draft)}")
            continue
        if draft["position"] != index + 1 or not _is_int(draft["position"]):
            errors.append(f"{where}: position {draft['position']!r}")
        if not _is_int(draft["page"]) or not 1 <= draft["page"] <= page_count:
            errors.append(f"{where}: page {draft['page']!r}")
        bbox = draft["bbox"]
        if bbox is not None and not (
            isinstance(bbox, list) and len(bbox) == 4 and all(_is_number(v) for v in bbox)
        ):
            errors.append(f"{where}: bbox {bbox!r}")
        elif bbox is not None and sizes is not None and _is_int(draft["page"]) and (
            1 <= draft["page"] <= len(sizes)
        ):
            width, height = sizes[draft["page"] - 1]
            x0, y0, x1, y1 = bbox
            if not (-BBOX_SLACK <= x0 < x1 <= width + BBOX_SLACK
                    and -BBOX_SLACK <= y0 < y1 <= height + BBOX_SLACK):
                errors.append(f"{where}: bbox {bbox!r} outside the page {width} x {height}")
        errors += _text_errors(f"{where} rawText", draft["rawText"], None)
        errors += _text_errors(f"{where} stem", draft["stem"], MAX_STEM)
        confidence = draft["confidence"]
        if not _is_number(confidence) or not 0 <= confidence <= 1:
            errors.append(f"{where}: confidence {confidence!r}")
        flags = draft["flags"]
        if not isinstance(flags, list) or flags != sorted(set(flags)) or not set(
            flags
        ) <= WORKER_FLAGS:
            errors.append(f"{where}: flags {flags!r}")
        elif (draft["proposedCorrect"] is None) != ("no_answer" in flags):
            errors.append(f"{where}: no_answer must be flagged exactly when there is no answer")
        elif draft["page"] in ocr_pages and "ocr" not in flags:
            errors.append(f"{where}: on an OCR page but not flagged ocr")
        errors += _typed_errors(where, draft)
    return errors


def _typed_errors(where: str, draft: dict[str, Any]) -> list[str]:
    kind, options, correct = draft["proposedType"], draft["options"], draft["proposedCorrect"]
    errors: list[str] = []
    if kind == "mcq":
        if not isinstance(options, list) or not 2 <= len(options) <= 6:
            return [f"{where}: mcq needs 2-6 options"]
        for number, option in enumerate(options, start=1):
            if not isinstance(option, dict) or set(option) != {"id", "text"}:
                errors.append(f"{where}: option {number} shape")
                continue
            if option["id"] != f"o{number}" or not OPTION_ID.match(option["id"]):
                errors.append(f"{where}: option {number} id {option['id']!r}")
            errors += _text_errors(f"{where} option {number}", option["text"], MAX_OPTION)
        ids = {o.get("id") for o in options if isinstance(o, dict)}
        if correct is not None and (
            not isinstance(correct, dict) or set(correct) != {"optionId"}
            or correct["optionId"] not in ids
        ):
            errors.append(f"{where}: mcq answer {correct!r}")
    elif kind == "true_false":
        if options != [True, False] or not all(isinstance(o, bool) for o in options):
            errors.append(f"{where}: true_false options {options!r}")
        if correct is not None and (
            not isinstance(correct, dict) or set(correct) != {"value"}
            or not isinstance(correct["value"], bool)
        ):
            errors.append(f"{where}: true_false answer {correct!r}")
    elif kind == "fill_blank":
        if options != []:
            errors.append(f"{where}: fill_blank options {options!r}")
        if correct is not None:
            accepted = correct.get("accepted") if isinstance(correct, dict) else None
            if (
                not isinstance(correct, dict) or set(correct) != {"accepted"}
                or not isinstance(accepted, list)
                or not 1 <= len(accepted) <= MAX_ACCEPTED
            ):
                errors.append(f"{where}: fill_blank answer {correct!r}")
            else:
                for answer in accepted:
                    errors += _text_errors(f"{where} accepted", answer, MAX_ACCEPTED_LENGTH)
                    if isinstance(answer, str) and not answer.strip():
                        errors.append(f"{where}: empty accepted answer")
    else:
        errors.append(f"{where}: proposedType {kind!r}")
    return errors
