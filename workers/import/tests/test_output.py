"""Unit tests for the JSON records the API reads."""

import json

from gradify_import.model import Line
from gradify_import.output import (
    done_record,
    draft_to_dict,
    partial_record,
    sanitize,
    utf16_length,
)
from gradify_import.parse import Draft, parse

DRAFT_KEYS = [
    "position",
    "page",
    "bbox",
    "rawText",
    "proposedType",
    "stem",
    "options",
    "proposedCorrect",
    "confidence",
    "flags",
]


def mcq(**overrides: object) -> Draft:
    fields: dict = {
        "position": 1,
        "number": 1,
        "page": 1,
        "bbox": None,
        "raw_text": "1. What is 2 + 2?\nA. 3\nB. 4",
        "proposed_type": "mcq",
        "stem": "What is 2 + 2?",
        "options": ["3", "4"],
        "proposed_correct": {"optionId": "o2"},
        "flags": set(),
    }
    fields.update(overrides)
    return Draft(**fields)


def test_mcq_draft_keys_in_order() -> None:
    record = draft_to_dict(mcq(bbox=(50.0, 100.0, 300.5, 152.25)))
    assert list(record) == DRAFT_KEYS
    assert record == {
        "position": 1,
        "page": 1,
        "bbox": [50.0, 100.0, 300.5, 152.25],
        "rawText": "1. What is 2 + 2?\nA. 3\nB. 4",
        "proposedType": "mcq",
        "stem": "What is 2 + 2?",
        "options": [{"id": "o1", "text": "3"}, {"id": "o2", "text": "4"}],
        "proposedCorrect": {"optionId": "o2"},
        "confidence": 1.0,
        "flags": [],
    }


def test_bbox_is_null_without_positions() -> None:
    assert draft_to_dict(mcq())["bbox"] is None


def test_true_false_options() -> None:
    record = draft_to_dict(
        mcq(proposed_type="true_false", options=[], proposed_correct={"value": False})
    )
    assert record["options"] == [True, False]
    assert record["proposedCorrect"] == {"value": False}


def test_fill_blank_options_are_empty() -> None:
    record = draft_to_dict(
        mcq(proposed_type="fill_blank", options=[], proposed_correct={"accepted": ["Paris"]})
    )
    assert record["options"] == []
    assert record["proposedCorrect"] == {"accepted": ["Paris"]}


def test_no_answer_draft() -> None:
    record = draft_to_dict(
        mcq(proposed_type="fill_blank", options=[], proposed_correct=None, flags={"no_answer"})
    )
    assert record["proposedCorrect"] is None
    assert record["confidence"] == 0.7
    assert record["flags"] == ["no_answer"]


def test_flags_sorted_unique_and_low_confidence_added() -> None:
    record = draft_to_dict(mcq(proposed_correct=None, flags={"no_answer", "ambiguous_type"}))
    assert record["flags"] == ["ambiguous_type", "low_confidence", "no_answer"]
    assert record["confidence"] == 0.4


def test_long_stem_is_truncated_and_flagged() -> None:
    record = draft_to_dict(mcq(stem="x" * 2500))
    assert len(record["stem"]) == 2000
    assert "too_long" in record["flags"]
    assert record["confidence"] == 0.9


def test_stem_at_the_limit_is_kept() -> None:
    record = draft_to_dict(mcq(stem="x" * 2000))
    assert len(record["stem"]) == 2000
    assert "too_long" not in record["flags"]


def test_long_option_is_truncated_and_flagged() -> None:
    record = draft_to_dict(mcq(options=["y" * 501, "4"]))
    assert len(record["options"][0]["text"]) == 500
    assert record["flags"] == ["too_long"]


def test_long_accepted_answer_is_truncated_and_flagged() -> None:
    record = draft_to_dict(
        mcq(proposed_type="fill_blank", options=[], proposed_correct={"accepted": ["z" * 150]})
    )
    assert record["proposedCorrect"] == {"accepted": ["z" * 100]}
    assert "too_long" in record["flags"]


def test_more_than_ten_accepted_answers_keep_ten() -> None:
    answers = [f"a{n}" for n in range(12)]
    record = draft_to_dict(
        mcq(proposed_type="fill_blank", options=[], proposed_correct={"accepted": answers})
    )
    assert record["proposedCorrect"] == {"accepted": answers[:10]}
    assert "too_long" in record["flags"]


def test_control_characters_are_removed_from_all_text() -> None:
    record = draft_to_dict(
        mcq(
            raw_text="1. Wh\x00at\n\tB. 4\x1f",
            stem="Wh\x00at\x08 is it?",
            options=["3\x00", "4\x7f"],
        )
    )
    assert record["rawText"] == "1. What\n\tB. 4"
    assert record["stem"] == "What is it?"
    assert [o["text"] for o in record["options"]] == ["3", "4"]


def test_sanitize_keeps_newline_and_tab() -> None:
    assert sanitize("a\x00b\nc\td\x0be\r") == "ab\nc\tde"


def test_done_record() -> None:
    drafts = parse([Line(1, "1. What is 2 + 2?"), Line(1, "A. 3"), Line(1, "B. 4")])
    record = done_record(
        page_count=3,
        scanned_pages=[2, 3],
        ocr_pages=[2],
        skipped_pages=[3],
        drafts=drafts,
        page_sizes=[[595.0, 842.0], [595.0, 842.0], [842.0, 595.0]],
    )
    assert list(record) == [
        "stage",
        "pageCount",
        "scannedPages",
        "ocrPages",
        "skippedPages",
        "drafts",
        "pageSizes",
    ]
    assert record["pageSizes"] == [[595.0, 842.0], [595.0, 842.0], [842.0, 595.0]]
    assert record["stage"] == "done"
    assert record["pageCount"] == 3
    assert record["scannedPages"] == [2, 3]
    assert record["ocrPages"] == [2]
    assert record["skippedPages"] == [3]
    assert len(record["drafts"]) == 1
    assert record["drafts"][0]["proposedCorrect"] is None
    assert record["drafts"][0]["flags"] == ["no_answer"]
    json.dumps(record)


def test_every_parsed_draft_is_valid_json_with_allowed_flags() -> None:
    allowed = {
        "ocr",
        "low_confidence",
        "no_answer",
        "ambiguous_type",
        "duplicate",
        "duplicate_options",
        "too_long",
    }
    drafts = parse(
        [
            Line(1, "1. Pick"),
            Line(1, "A. x   B. x   C. y   D. z   E. w   F. v   G. u"),
            Line(1, "2. Explain."),
            Line(1, "3. Explain."),
            Line(1, "4. Sky is blue (T/F)"),
        ]
    )
    record = done_record(
        page_count=1, scanned_pages=[], ocr_pages=[], skipped_pages=[], drafts=drafts
    )
    for item in record["drafts"]:
        assert list(item) == DRAFT_KEYS
        assert set(item["flags"]) <= allowed
        assert item["flags"] == sorted(set(item["flags"]))
        assert 0.0 <= item["confidence"] <= 1.0
    assert json.loads(json.dumps(record)) == record


def test_ocr_draft_confidence_uses_its_ocr_confidence() -> None:
    clear = draft_to_dict(mcq(flags={"ocr"}, ocr_confidence=0.95))
    assert clear["confidence"] == 0.9
    assert clear["flags"] == ["ocr"]
    blurry = draft_to_dict(mcq(flags={"ocr"}, ocr_confidence=0.4))
    assert blurry["confidence"] == 0.5
    assert blurry["flags"] == ["low_confidence", "ocr"]


def test_done_record_page_sizes_default_to_null() -> None:
    record = done_record(
        page_count=1, scanned_pages=[], ocr_pages=[], skipped_pages=[], drafts=[]
    )
    assert record["pageSizes"] is None


def test_partial_record_drafts_match_the_done_record() -> None:
    drafts = parse([Line(1, "1. What is 2 + 2?", (72.0, 90.0, 200.0, 103.0)), Line(1, "A. 3"),
                    Line(1, "B. 4")])
    sizes = [[595.0, 842.0]]
    partial = partial_record(drafts, sizes)
    done = done_record(
        page_count=1, scanned_pages=[], ocr_pages=[], skipped_pages=[], drafts=drafts,
        page_sizes=sizes,
    )
    assert list(partial) == ["stage", "drafts", "pageSizes"]
    assert partial["stage"] == "partial"
    assert partial["drafts"] == done["drafts"]
    assert partial["pageSizes"] == sizes
    for item in partial["drafts"]:
        assert list(item) == DRAFT_KEYS


def test_partial_record_without_page_sizes() -> None:
    drafts = parse([Line(1, "1. Name a colour.")])
    assert partial_record(drafts, None)["pageSizes"] is None


def test_limits_count_utf16_units_like_the_api() -> None:
    # U+1D465 (math italic x, common in PDF math fonts) is two UTF-16 units.
    stem = "\U0001d465" * 20 + "a" * 1_990
    record = draft_to_dict(mcq(stem=stem, options=["\U0001d465" * 300, "4"]))
    assert utf16_length(record["stem"]) <= 2_000
    assert utf16_length(record["options"][0]["text"]) <= 500
    assert "too_long" in record["flags"]
    # Never half of a surrogate pair: the cut text encodes cleanly.
    record["options"][0]["text"].encode("utf-16-le")
    assert record["options"][0]["text"] == "\U0001d465" * 250


def test_text_within_the_limit_in_utf16_is_kept() -> None:
    stem = "\U0001d465" * 1_000
    record = draft_to_dict(mcq(stem=stem))
    assert record["stem"] == stem
    assert "too_long" not in record["flags"]
