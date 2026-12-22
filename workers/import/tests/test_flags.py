"""Unit tests for confidence scores and flags."""

import pytest

from gradify_import.flags import (
    confidence,
    finalize,
    has_duplicate_options,
    mark_duplicates,
    normalize_stem,
)
from gradify_import.parse import Draft


def draft(stem: str, position: int = 1) -> Draft:
    return Draft(position=position, number=position, stem=stem)


@pytest.mark.parametrize(
    ("flags", "stem", "expected"),
    [
        (set(), "A long enough stem", 1.0),
        ({"no_answer"}, "A long enough stem", 0.7),
        ({"ambiguous_type"}, "A long enough stem", 0.7),
        ({"no_answer", "ambiguous_type"}, "A long enough stem", 0.4),
        ({"duplicate_options"}, "A long enough stem", 0.8),
        ({"too_long"}, "A long enough stem", 0.9),
        (set(), "Short", 0.9),
        ({"duplicate"}, "A long enough stem", 1.0),
        ({"no_answer", "ambiguous_type", "duplicate_options", "too_long"}, "x", 0.0),
        ({"ocr"}, "A long enough stem", 0.9),
        ({"ocr", "no_answer"}, "A long enough stem", 0.6),
    ],
)
def test_confidence(flags: set[str], stem: str, expected: float) -> None:
    assert confidence(flags, stem) == expected


@pytest.mark.parametrize(
    ("ocr_conf", "expected"),
    [(None, 0.9), (1.0, 0.9), (0.8, 0.9), (0.75, 0.85), (0.5, 0.6), (0.0, 0.1)],
)
def test_ocr_confidence_below_0_8_lowers_the_score(ocr_conf: float | None, expected: float) -> None:
    assert confidence({"ocr"}, "A long enough stem", ocr_conf) == expected


def test_ocr_confidence_is_ignored_without_the_ocr_flag() -> None:
    assert confidence(set(), "A long enough stem", 0.1) == 1.0


def test_ocr_confidence_never_goes_below_zero() -> None:
    assert confidence({"ocr", "no_answer", "ambiguous_type"}, "x", 0.0) == 0.0


def test_low_ocr_confidence_adds_low_confidence() -> None:
    score, flags = finalize({"ocr"}, "A long enough stem", 0.45)
    assert score == 0.55
    assert flags == ["low_confidence", "ocr"]


def test_confidence_is_rounded_to_two_places() -> None:
    value = confidence({"no_answer", "too_long"}, "A long enough stem")
    assert value == 0.6
    assert str(value) == "0.6"


def test_finalize_adds_low_confidence_below_0_6_and_sorts() -> None:
    score, flags = finalize({"no_answer", "ambiguous_type"}, "A long enough stem")
    assert score == 0.4
    assert flags == ["ambiguous_type", "low_confidence", "no_answer"]


def test_finalize_at_exactly_0_6_is_not_low() -> None:
    score, flags = finalize({"too_long", "no_answer"}, "A long enough stem")
    assert score == 0.6
    assert flags == ["no_answer", "too_long"]


def test_finalize_does_not_mutate_its_input() -> None:
    given = {"no_answer", "ambiguous_type"}
    finalize(given, "A long enough stem")
    assert given == {"no_answer", "ambiguous_type"}


def test_normalize_stem() -> None:
    assert normalize_stem("  What IS the  capital, of France?! ") == "what is the capital of france"
    assert normalize_stem("Fill ____ in") == "fill in"


def test_mark_duplicates_flags_every_member() -> None:
    drafts = [
        draft("What is 2 + 2?", 1),
        draft("Capital of Spain?", 2),
        draft("what is 2 + 2", 3),
        draft("WHAT is 2+2?", 4),
    ]
    mark_duplicates(drafts)
    assert ["duplicate" in d.flags for d in drafts] == [True, False, True, False]


def test_mark_duplicates_ignores_empty_stems() -> None:
    drafts = [draft("", 1), draft("?", 2)]
    mark_duplicates(drafts)
    assert all("duplicate" not in d.flags for d in drafts)


@pytest.mark.parametrize(
    ("options", "expected"),
    [
        (["a", "b"], False),
        (["red car", "red  car"], True),
        ([" red car ", "red car"], True),
        (["Red", "red"], False),
        (["x", "y", "x"], True),
    ],
)
def test_has_duplicate_options(options: list[str], expected: bool) -> None:
    assert has_duplicate_options(options) is expected
