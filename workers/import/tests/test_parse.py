"""Unit tests for the question parser. Lines are built by hand, not extracted."""

import pytest

from gradify_import.model import Line
from gradify_import.parse import Draft, parse


def lines(*texts: str, page: int = 1) -> list[Line]:
    return [Line(page, text) for text in texts]


def one(*texts: str) -> Draft:
    drafts = parse(lines(*texts))
    assert len(drafts) == 1, [d.stem for d in drafts]
    return drafts[0]


# --- Questions and numbering ------------------------------------------------------------


def test_text_before_the_first_question_is_ignored() -> None:
    drafts = parse(
        lines(
            "Biology midterm",
            "Name: ____________",
            "Answer every question.",
            "1. What is 2 + 2?",
            "A. 3",
            "B. 4",
        )
    )
    assert len(drafts) == 1
    assert drafts[0].stem == "What is 2 + 2?"
    assert drafts[0].options == ["3", "4"]
    assert drafts[0].position == 1
    assert drafts[0].number == 1


@pytest.mark.parametrize(
    "texts",
    [
        ["1. First question here?", "2) Second question here?"],
        ["Q1. First question here?", "Q 2) Second question here?"],
        ["Q1 First question here?", "q2: Second question here?"],
        ["Question 1: First question here?", "QUESTION 2. Second question here?"],
        ["Question 1", "First question here?", "Question 2", "Second question here?"],
    ],
)
def test_question_number_forms(texts: list[str]) -> None:
    drafts = parse(lines(*texts))
    assert [d.stem for d in drafts] == ["First question here?", "Second question here?"]
    assert [d.number for d in drafts] == [1, 2]
    assert [d.position for d in drafts] == [1, 2]


def test_a_number_that_does_not_increase_is_continuation_text() -> None:
    drafts = parse(
        lines(
            "1. Name the steps of the method.",
            "2. Write the first step and then",
            "1. the number again.",
        )
    )
    assert len(drafts) == 2
    assert drafts[1].stem == "Write the first step and then 1. the number again."


def test_numbers_may_skip_but_must_increase() -> None:
    drafts = parse(lines("3. Third question?", "5. Fifth question?", "4. Not a question"))
    assert [d.number for d in drafts] == [3, 5]
    assert drafts[1].stem == "Fifth question? 4. Not a question"


def test_a_year_at_the_start_of_a_wrapped_line_is_not_a_question() -> None:
    drafts = parse(lines("1. The war that ended in", "1945. was which one?"))
    assert len(drafts) == 1
    assert drafts[0].stem == "The war that ended in 1945. was which one?"


def test_decimal_numbers_do_not_start_questions() -> None:
    d = one("1. Round this number:", "3.14 to one decimal place ____")
    assert d.stem == "Round this number: 3.14 to one decimal place ____"


def test_stem_continuation_lines_are_joined_with_one_space() -> None:
    d = one("1.   What   is the", "   capital of", "France?  ")
    assert d.stem == "What is the capital of France?"


def test_page_and_bbox_of_a_question_crossing_a_page_break() -> None:
    drafts = parse(
        [
            Line(1, "1. First question?", (50, 100, 300, 112)),
            Line(1, "A. yes", (60, 120, 120, 132)),
            Line(1, "B. no", (60, 140, 110, 152)),
            Line(1, "2. This question starts on page one", (50, 700, 400, 712)),
            Line(2, "and ends on page two?", (50, 40, 250, 52)),
            Line(2, "A. 3", (60, 60, 90, 72)),
            Line(2, "B. 4", (60, 80, 90, 92)),
        ]
    )
    assert drafts[0].page == 1
    assert drafts[0].bbox == (50, 100, 300, 152)
    assert drafts[1].page == 1
    assert drafts[1].bbox == (50, 700, 400, 712)
    assert drafts[1].stem == "This question starts on page one and ends on page two?"
    assert drafts[1].options == ["3", "4"]


def test_bbox_is_none_without_positions() -> None:
    assert one("1. What is it? ____").bbox is None


def test_raw_text_keeps_the_original_lines_but_not_the_key() -> None:
    drafts = parse(lines("1. What is 2 + 2?", "A. 3   B. 4", "Answers", "1. B"))
    assert drafts[0].raw_text == "1. What is 2 + 2?\nA. 3   B. 4"


def test_control_characters_are_removed() -> None:
    d = one("1. Wh\x00at is\x07 the\x1b answer ____?")
    assert d.stem == "What is the answer ____?"
    assert "\x00" not in d.raw_text


def test_no_questions_gives_no_drafts() -> None:
    assert parse(lines("Just a title", "Some instructions")) == []
    assert parse([]) == []


# --- Options ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "option_lines",
    [
        ["A. 3", "B. 4", "C. 5"],
        ["A) 3", "B) 4", "C) 5"],
        ["(A) 3", "(B) 4", "(C) 5"],
        ["a. 3", "b. 4", "c. 5"],
        ["a) 3", "b) 4", "c) 5"],
        ["(a) 3", "(b) 4", "(c) 5"],
        ["i. 3", "ii. 4", "iii. 5"],
        ["(i) 3", "(ii) 4", "(iii) 5"],
        ["i) 3", "ii) 4", "iii) 5"],
    ],
)
def test_option_label_forms(option_lines: list[str]) -> None:
    d = one("1. What is 2 + 2?", *option_lines)
    assert d.proposed_type == "mcq"
    assert d.stem == "What is 2 + 2?"
    assert d.options == ["3", "4", "5"]


def test_six_options_and_roman_up_to_vi() -> None:
    d = one("1. Pick one", "i. a", "ii. b", "iii. c", "iv. d", "v. e", "vi. f")
    assert d.options == ["a", "b", "c", "d", "e", "f"]
    assert "ambiguous_type" not in d.flags


def test_inline_options_on_their_own_line() -> None:
    d = one("1. What is 2 + 2?", "A. 3   B. 4   C. 5")
    assert d.options == ["3", "4", "5"]


def test_inline_options_with_parentheses_and_single_spaces() -> None:
    d = one("1. Pick the mammal", "(a) shark (b) whale (c) trout")
    assert d.options == ["shark", "whale", "trout"]


def test_inline_options_on_the_stem_line() -> None:
    d = one("1. What is 2 + 2? A. 3 B. 4 C. 5")
    assert d.stem == "What is 2 + 2?"
    assert d.options == ["3", "4", "5"]


def test_options_split_over_several_lines() -> None:
    d = one("1. Pick two", "A. 1   B. 2", "C. 3   D. 4")
    assert d.options == ["1", "2", "3", "4"]


def test_option_continuation_lines_belong_to_the_option() -> None:
    d = one("1. Pick the best answer", "A. a long option that", "wraps to a second line", "B. no")
    assert d.options == ["a long option that wraps to a second line", "no"]


def test_label_mid_sentence_is_not_an_option() -> None:
    d = one("1. Explain why (a) happens before the rest.")
    assert d.options == []
    assert d.stem == "Explain why (a) happens before the rest."
    assert d.proposed_type == "fill_blank"
    assert "ambiguous_type" in d.flags


def test_a_word_a_at_the_start_of_a_line_is_not_an_option() -> None:
    d = one("1. Read this:", "A train leaves at noon. When does it arrive?", "A. 3 pm", "B. 4 pm")
    assert d.stem == "Read this: A train leaves at noon. When does it arrive?"
    assert d.options == ["3 pm", "4 pm"]


def test_options_must_start_at_a() -> None:
    d = one("1. Which vitamin?", "B. complex is a group", "of vitamins ____")
    assert d.options == []
    assert d.stem == "Which vitamin? B. complex is a group of vitamins ____"


def test_out_of_sequence_label_is_continuation_of_the_option() -> None:
    d = one("1. Pick", "A. one", "C. three", "B. two")
    assert d.options == ["one C. three", "two"]


def test_seven_options_keep_six_and_are_ambiguous() -> None:
    d = one("1. Pick", "A. a", "B. b", "C. c", "D. d", "E. e", "F. f", "G. g")
    assert d.proposed_type == "mcq"
    assert d.options == ["a", "b", "c", "d", "e", "f"]
    assert "ambiguous_type" in d.flags


def test_seventh_roman_option_is_not_accepted() -> None:
    d = one("1. Pick", "i. a", "ii. b", "iii. c", "iv. d", "v. e", "vi. f", "vii. g")
    assert len(d.options) == 6
    assert "ambiguous_type" in d.flags


def test_one_option_becomes_an_ambiguous_fill_blank() -> None:
    d = one("1. Capital of France?", "A. Paris")
    assert d.proposed_type == "fill_blank"
    assert d.options == []
    assert d.stem == "Capital of France? A. Paris"
    assert "ambiguous_type" in d.flags


def test_duplicate_options_are_flagged() -> None:
    d = one("1. Pick", "A. red  car", "B. blue", "C. red car")
    assert "duplicate_options" in d.flags


def test_options_differing_in_case_are_not_duplicates() -> None:
    d = one("1. Pick", "A. Red", "B. red")
    assert "duplicate_options" not in d.flags


# --- True/false -------------------------------------------------------------------------


def test_true_false_from_labelled_options() -> None:
    d = one("1. The sun is a star.", "A. True", "B. False")
    assert d.proposed_type == "true_false"
    assert d.options == []
    assert d.stem == "The sun is a star."


def test_true_false_from_inline_unlabelled_case_options() -> None:
    d = one("1. Water is wet.", "a) FALSE   b) true")
    assert d.proposed_type == "true_false"


@pytest.mark.parametrize(
    ("text", "stem"),
    [
        ("1. The sun is a star. (True/False)", "The sun is a star."),
        ("1. The sun is a star (T/F)", "The sun is a star"),
        ("1. The sun is a star. True or False?", "The sun is a star."),
        ("1. The sun is a star. True/False.", "The sun is a star."),
        ("1. The sun is a star. T/F", "The sun is a star."),
        ("1. The sun is a star! (true / false)", "The sun is a star!"),
        ("1. The sun is a star. (TRUE OR FALSE)", "The sun is a star."),
    ],
)
def test_true_false_marker_in_the_stem(text: str, stem: str) -> None:
    d = one(text)
    assert d.proposed_type == "true_false"
    assert d.stem == stem
    assert "ambiguous_type" not in d.flags


def test_true_false_marker_on_a_continuation_line() -> None:
    d = one("1. The sun is", "a star. (T/F)")
    assert d.proposed_type == "true_false"
    assert d.stem == "The sun is a star."


def test_word_ending_in_tf_is_not_a_marker() -> None:
    d = one("1. Name the format GIF/TIFF")
    assert d.proposed_type == "fill_blank"
    assert "ambiguous_type" in d.flags


# --- Blanks -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "1. The capital of France is ___.",
        "1. The capital of France is ________ today.",
        "1. The capital of France is \u2026\u2026",
        "1. The capital of France is ....",
        "1. The capital of France is [blank].",
        "1. The capital of France is [BLANK].",
    ],
)
def test_blank_forms(text: str) -> None:
    d = one(text)
    assert d.proposed_type == "fill_blank"
    assert d.stem == text[3:]
    assert "ambiguous_type" not in d.flags


def test_two_underscores_or_three_dots_are_not_blanks() -> None:
    for text in ("1. Use snake__case", "1. Wait for it..."):
        d = one(text)
        assert "ambiguous_type" in d.flags


def test_no_options_no_marker_no_blank_is_ambiguous_fill_blank() -> None:
    d = one("1. Explain photosynthesis.")
    assert d.proposed_type == "fill_blank"
    assert d.options == []
    assert d.flags == {"ambiguous_type", "no_answer"}


# --- Answer key -------------------------------------------------------------------------


def test_key_heading_fills_proposed_correct() -> None:
    drafts = parse(
        lines(
            "1. What is 2 + 2?",
            "A. 3",
            "B. 4",
            "C. 5",
            "2. Pick a colour",
            "a) red",
            "b) blue",
            "Answer Key",
            "1. B",
            "2. b",
        )
    )
    assert len(drafts) == 2
    assert drafts[0].proposed_correct == {"optionId": "o2"}
    assert drafts[1].proposed_correct == {"optionId": "o2"}
    assert drafts[1].options == ["red", "blue"]
    assert "no_answer" not in drafts[0].flags


@pytest.mark.parametrize(
    "heading", ["Answers", "ANSWER KEY:", "Key", "answer sheet", "Answer:", "  Answer key  "]
)
def test_key_heading_forms(heading: str) -> None:
    d = one("1. Pick", "A. x", "B. y", heading, "1. A")
    assert d.proposed_correct == {"optionId": "o1"}


@pytest.mark.parametrize(
    "entry", ["1) C", "1 - C", "1: C", "1 C", "Q1. C", "q1 C", "1. c", "1. (C)", "1. C."]
)
def test_key_entry_forms(entry: str) -> None:
    d = one("1. Pick", "A. x", "B. y", "C. z", "Answers", entry)
    assert d.proposed_correct == {"optionId": "o3"}


def test_several_key_entries_on_one_line() -> None:
    drafts = parse(
        lines(
            "1. Pick",
            "A. x   B. y",
            "2. Pick again",
            "A. x   B. y   C. z",
            "3. The sun is a star. (True/False)",
            "4. The capital of France is ____.",
            "Answers",
            "1. B   2. C   3. True",
            "Q4. Paris",
        )
    )
    assert [d.proposed_correct for d in drafts] == [
        {"optionId": "o2"},
        {"optionId": "o3"},
        {"value": True},
        {"accepted": ["Paris"]},
    ]


def test_single_spaced_entries_with_numeric_answers() -> None:
    drafts = parse(
        lines(
            "1. Two plus two is ____.",
            "2. Six plus six is ____.",
            "3. Ten plus one is ____.",
            "Answers",
            "1. 4 2. 12 3. 11",
        )
    )
    assert [d.proposed_correct for d in drafts] == [
        {"accepted": ["4"]},
        {"accepted": ["12"]},
        {"accepted": ["11"]},
    ]


def test_trailing_key_without_heading() -> None:
    drafts = parse(
        lines(
            "1. What is 2 + 2?",
            "A. 3",
            "B. 4",
            "2. Pick the mammal",
            "A. shark",
            "B. whale",
            "1. B",
            "2. B",
        )
    )
    assert len(drafts) == 2
    assert drafts[0].proposed_correct == {"optionId": "o2"}
    assert drafts[1].proposed_correct == {"optionId": "o2"}
    assert drafts[1].options == ["shark", "whale"]
    assert "1. B" not in drafts[1].raw_text


def test_trailing_key_with_several_entries_per_line() -> None:
    drafts = parse(
        lines(
            "1. Pick",
            "A. x   B. y",
            "2. Pick",
            "A. x   B. y",
            "3. Sky is blue (T/F)",
            "1. A   2. B",
            "3. T",
        )
    )
    assert [d.proposed_correct for d in drafts] == [
        {"optionId": "o1"},
        {"optionId": "o2"},
        {"value": True},
    ]


def test_a_single_trailing_line_is_not_a_key() -> None:
    drafts = parse(lines("1. Pick", "A. x", "B. y", "2. Pick", "A. x", "B. y", "1. B 2. A"))
    assert [d.proposed_correct for d in drafts] == [None, None]


def test_short_questions_are_not_mistaken_for_a_trailing_key() -> None:
    drafts = parse(lines("1. Capital of France?", "2. Largest planet?", "3. Smallest prime?"))
    assert [d.stem for d in drafts] == ["Capital of France?", "Largest planet?", "Smallest prime?"]
    assert all(d.proposed_correct is None for d in drafts)


def test_heading_before_the_first_question_is_not_a_key() -> None:
    drafts = parse(lines("Answer sheet", "1. Capital of France is ____.", "2. Two plus two ____"))
    assert len(drafts) == 2
    assert all(d.proposed_correct is None for d in drafts)


def test_key_entry_for_a_missing_question_is_ignored() -> None:
    d = one("1. Pick", "A. x", "B. y", "Answers", "1. A", "9. B")
    assert d.proposed_correct == {"optionId": "o1"}


def test_key_answer_equal_to_an_option_text() -> None:
    d = one("1. What is 2 + 2?", "A. 3", "B. Four", "Answers", "1. four")
    assert d.proposed_correct == {"optionId": "o2"}


def test_roman_key_answer() -> None:
    d = one("1. Pick", "i. Lion", "ii. Tiger", "(iii) Bear", "Answers", "1. ii")
    assert d.options == ["Lion", "Tiger", "Bear"]
    assert d.proposed_correct == {"optionId": "o2"}


def test_lowercase_options_with_uppercase_key() -> None:
    d = one("1. Pick", "a) x", "b) y", "Answers", "1. B")
    assert d.proposed_correct == {"optionId": "o2"}


@pytest.mark.parametrize(
    ("options", "answer", "value"),
    [
        (["A. True", "B. False"], "A", True),
        (["A. True", "B. False"], "b", False),
        (["A. True", "B. False"], "False", False),
        (["A. False", "B. True"], "A", False),
        (["A. False", "B. True"], "B", True),
    ],
)
def test_true_false_key_from_labelled_options(options: list[str], answer: str, value: bool) -> None:
    d = one("1. The sun is a star.", *options, "Answers", f"1. {answer}")
    assert d.proposed_correct == {"value": value}


@pytest.mark.parametrize(
    ("answer", "value"), [("True", True), ("t", True), ("FALSE", False), ("F", False)]
)
def test_true_false_key_words(answer: str, value: bool) -> None:
    d = one("1. The sun is a star. (T/F)", "Answers", f"1. {answer}")
    assert d.proposed_correct == {"value": value}


@pytest.mark.parametrize(
    ("answer", "accepted"),
    [
        ("Paris", ["Paris"]),
        ("Paris / paris", ["Paris", "paris"]),
        ("Paris/Lutetia", ["Paris", "Lutetia"]),
        ("H2O or water; aqua", ["H2O", "water", "aqua"]),
        ("water / water ; aqua", ["water", "aqua"]),
        ("3/4", ["3/4"]),
    ],
)
def test_fill_blank_key_alternatives(answer: str, accepted: list[str]) -> None:
    d = one("1. The answer is ____.", "Answers", f"1. {answer}")
    assert d.proposed_correct == {"accepted": accepted}


def test_ambiguous_item_with_a_key_answer_gets_accepted() -> None:
    d = one("1. Name the capital of France.", "Answers", "1. Paris")
    assert d.proposed_correct == {"accepted": ["Paris"]}
    assert d.flags == {"ambiguous_type"}


# --- Inline answers ---------------------------------------------------------------------


def test_inline_answer_line_is_used_and_removed() -> None:
    d = one("1. What is 2 + 2?", "A. 3", "B. 4", "Answer: B")
    assert d.options == ["3", "4"]
    assert d.proposed_correct == {"optionId": "o2"}
    assert "Answer: B" in d.raw_text


@pytest.mark.parametrize("line", ["Ans: True", "(Answer: T)", "answer - true", "ANS. true"])
def test_inline_answer_forms_for_true_false(line: str) -> None:
    d = one("1. The sun is a star. (True/False)", line)
    assert d.proposed_correct == {"value": True}
    assert d.stem == "The sun is a star."


def test_trailing_inline_answer_on_the_stem_line() -> None:
    d = one("1. The capital of France is ____. (Answer: Paris)")
    assert d.stem == "The capital of France is ____."
    assert d.proposed_correct == {"accepted": ["Paris"]}


def test_answer_the_following_is_not_an_inline_answer() -> None:
    d = one("1. Answer the following ____")
    assert d.stem == "Answer the following ____"
    assert d.proposed_correct is None


def test_inline_answer_and_key_that_agree() -> None:
    d = one("1. Pick", "A. x", "B. y", "Answer: b", "Answers", "1. B")
    assert d.proposed_correct == {"optionId": "o2"}


def test_inline_answer_and_key_that_disagree_give_no_answer() -> None:
    d = one("1. Pick", "A. x", "B. y", "Answer: A", "Answers", "1. B")
    assert d.proposed_correct is None
    assert "no_answer" in d.flags


# --- Never guess ------------------------------------------------------------------------


def test_without_a_key_nothing_is_proposed() -> None:
    drafts = parse(
        lines(
            "1. What is 2 + 2?",
            "A. 3",
            "B. 4",
            "2. The sun is a star. (T/F)",
            "3. The capital of France is ____.",
        )
    )
    for d in drafts:
        assert d.proposed_correct is None
        assert "no_answer" in d.flags


@pytest.mark.parametrize("answer", ["E", "G", "AB", "B or C", "maybe", "ii"])
def test_key_letter_that_names_no_option_gives_null(answer: str) -> None:
    d = one("1. Pick", "A. x", "B. y", "C. z", "Answers", f"1. {answer}")
    assert d.proposed_correct is None
    assert "no_answer" in d.flags


def test_key_for_a_dropped_seventh_option_gives_null() -> None:
    d = one("1. Pick", "A. a", "B. b", "C. c", "D. d", "E. e", "F. f", "G. g", "Answers", "1. G")
    assert d.proposed_correct is None


def test_option_text_matching_two_options_gives_null() -> None:
    d = one("1. Pick", "A. same", "B. same", "Answers", "1. same")
    assert d.proposed_correct is None


@pytest.mark.parametrize("answer", ["Yes", "C", "maybe"])
def test_true_false_key_that_is_not_true_or_false_gives_null(answer: str) -> None:
    d = one("1. The sun is a star.", "A. True", "B. False", "Answers", f"1. {answer}")
    assert d.proposed_correct is None
    assert "no_answer" in d.flags


# --- Duplicates -------------------------------------------------------------------------


def test_duplicate_stems_are_flagged_on_every_member() -> None:
    drafts = parse(
        lines(
            "1. What is the capital of France? ____",
            "2. what is the CAPITAL of France ____",
            "3. What is the capital of Spain? ____",
        )
    )
    assert "duplicate" in drafts[0].flags
    assert "duplicate" in drafts[1].flags
    assert "duplicate" not in drafts[2].flags


# --- OCR --------------------------------------------------------------------------------


def test_a_draft_with_an_ocr_line_is_flagged_ocr_with_the_mean_confidence() -> None:
    drafts = parse(
        [
            Line(1, "1. What is 2 + 2?"),
            Line(1, "A. 3"),
            Line(1, "B. 4"),
            Line(2, "2. Which is a colour?", ocr=True, ocr_conf=0.9),
            Line(2, "A. Red", ocr=True, ocr_conf=0.7),
            Line(2, "B. Run", ocr=True, ocr_conf=0.8),
        ]
    )
    assert "ocr" not in drafts[0].flags
    assert drafts[0].ocr_confidence is None
    assert "ocr" in drafts[1].flags
    assert drafts[1].ocr_confidence == pytest.approx(0.8)
    assert drafts[1].options == ["Red", "Run"]


def test_a_question_running_onto_an_ocr_page_is_flagged_ocr() -> None:
    drafts = parse(
        [
            Line(1, "1. Which is a colour?"),
            Line(1, "A. Red"),
            Line(2, "B. Run", ocr=True, ocr_conf=0.6),
        ]
    )
    assert "ocr" in drafts[0].flags
    assert drafts[0].ocr_confidence == pytest.approx(0.6)


def test_cleaning_keeps_the_ocr_fields() -> None:
    drafts = parse([Line(1, "1. Wh\x00at is ____?", ocr=True, ocr_conf=0.5)])
    assert drafts[0].stem == "What is ____?"
    assert "ocr" in drafts[0].flags


# --- More option label forms (step 4.6) -------------------------------------------------


@pytest.mark.parametrize(
    "option_lines",
    [
        ["A: 3", "B: 4", "C: 5"],
        ["A - 3", "B - 4", "C - 5"],
        ["A- 3", "B- 4", "C- 5"],
        ["A \u2013 3", "B \u2013 4", "C \u2013 5"],
        ["a- 3", "b- 4", "c- 5"],
        ["a: 3", "b: 4", "c: 5"],
        ["[A] 3", "[B] 4", "[C] 5"],
        ["A] 3", "B] 4", "C] 5"],
        ["[a] 3", "[b] 4", "[c] 5"],
        ["a] 3", "b] 4", "c] 5"],
        ["[i] 3", "[ii] 4", "[iii] 5"],
        ["i] 3", "ii] 4", "iii] 5"],
        ["i: 3", "ii: 4", "iii: 5"],
    ],
)
def test_more_option_label_forms(option_lines: list[str]) -> None:
    d = one("1. What is 2 + 2?", *option_lines, "Answers", "1. 4")
    assert d.proposed_type == "mcq"
    assert d.stem == "What is 2 + 2?"
    assert d.options == ["3", "4", "5"]
    assert d.proposed_correct == {"optionId": "o2"}


@pytest.mark.parametrize(
    "line", ["A: 3   B: 4   C: 5", "A - 3   B - 4   C - 5", "[A] 3 [B] 4 [C] 5", "a] 3 b] 4 c] 5"]
)
def test_more_option_label_forms_inline(line: str) -> None:
    d = one("1. What is 2 + 2?", line)
    assert d.options == ["3", "4", "5"]


def test_more_label_forms_on_the_stem_line() -> None:
    d = one("1. What is 2 + 2? A: 3 B: 4 C: 5")
    assert d.stem == "What is 2 + 2?"
    assert d.options == ["3", "4", "5"]


def test_hyphenated_words_and_colons_mid_sentence_are_not_options() -> None:
    d = one("1. Explain how an X-ray works, using the term a: frequency ____")
    assert d.options == []
    assert d.stem == "Explain how an X-ray works, using the term a: frequency ____"


def test_the_pronoun_i_with_a_colon_or_dash_is_not_an_option() -> None:
    d = one("1. Read the dialogue.", "I: Where is the station?", "Fill in the reply ____")
    assert d.options == []
    assert d.stem == "Read the dialogue. I: Where is the station? Fill in the reply ____"
    d = one("1. Read the poem.", "I - the narrator - walk alone ____")
    assert d.options == []


@pytest.mark.parametrize("answer", ["B", "[B]", "B]", "(b)"])
def test_key_letter_written_like_a_bracket_label(answer: str) -> None:
    d = one("1. What is 2 + 2?", "[A] 3", "[B] 4", "Answers", f"1. {answer}")
    assert d.proposed_correct == {"optionId": "o2"}


def test_true_false_from_colon_labels() -> None:
    d = one("1. The sun is a star.", "A: True", "B: False", "Answers", "1. A")
    assert d.proposed_type == "true_false"
    assert d.proposed_correct == {"value": True}


# --- More inline answer forms (step 4.6) ------------------------------------------------


@pytest.mark.parametrize(
    "line",
    [
        "Correct answer: B",
        "Correct Answer - B",
        "Correct: B",
        "The answer is B",
        "The answer is B.",
        "The correct answer is (B)",
        "(Correct answer: B)",
    ],
)
def test_more_inline_answer_forms(line: str) -> None:
    d = one("1. What is 2 + 2?", "A. 3", "B. 4", "C. 5", line)
    assert d.options == ["3", "4", "5"]
    assert d.proposed_correct == {"optionId": "o2"}
    assert line in d.raw_text


def test_trailing_correct_answer_on_the_stem_line() -> None:
    d = one("1. The capital of France is ____. (Correct answer: Paris)")
    assert d.stem == "The capital of France is ____."
    assert d.proposed_correct == {"accepted": ["Paris"]}


def test_the_answer_is_on_a_true_false_question() -> None:
    d = one("1. The sun is a star. (True/False)", "The answer is True.")
    assert d.stem == "The sun is a star."
    assert d.proposed_correct == {"value": True}


def test_correct_inside_an_option_is_option_text() -> None:
    d = one("1. Which statement is right?", "A. Correct: the cell divides", "B. Wrong")
    assert d.options == ["Correct: the cell divides", "Wrong"]
    assert d.proposed_correct is None


def test_correct_as_an_option_word_is_not_an_answer() -> None:
    d = one("1. Is the sentence right?", "A. Correct", "B. Incorrect")
    assert d.options == ["Correct", "Incorrect"]
    assert d.proposed_correct is None


def test_a_wrapped_line_saying_the_answer_is_stays_in_the_stem() -> None:
    d = one("1. Explain why", "the answer is always positive when x is large ____")
    assert d.stem == "Explain why the answer is always positive when x is large ____"
    assert d.proposed_correct is None


def test_correct_the_sentence_is_not_an_answer() -> None:
    d = one("1. Correct the sentence: he go to school ____")
    assert d.stem == "Correct the sentence: he go to school ____"
    assert d.proposed_correct is None


def test_a_long_correct_line_stays_in_the_stem() -> None:
    d = one("1. Read the note.", "Correct: the meeting moved to the big hall today", "Where? ____")
    assert d.proposed_correct is None
    assert "Correct: the meeting moved" in d.stem


# --- More key headings (step 4.6) -------------------------------------------------------


@pytest.mark.parametrize(
    "heading",
    [
        "Solutions",
        "Solution:",
        "Marking scheme",
        "MARKING SCHEME:",
        "Answers Key",
        "Correct answers",
        "Correct Answers:",
        "Answer keys",
    ],
)
def test_more_key_heading_forms(heading: str) -> None:
    d = one("1. Pick", "A. x", "B. y", heading, "1. A")
    assert d.proposed_correct == {"optionId": "o1"}
    assert d.options == ["x", "y"]


@pytest.mark.parametrize(
    "heading",
    [
        "Answer Key: 1. A 2. B",
        "Answers: 1. A, 2. B",
        "Solutions - 1) A 2) B",
        "Marking scheme: 1-A 2-B",
        "ANSWER KEY 1. A   2. B",
    ],
)
def test_key_entries_on_the_heading_line(heading: str) -> None:
    drafts = parse(lines("1. Pick", "A. x", "B. y", "2. Pick", "A. x", "B. y", heading))
    assert [d.options for d in drafts] == [["x", "y"], ["x", "y"]]
    assert [d.proposed_correct for d in drafts] == [{"optionId": "o1"}, {"optionId": "o2"}]


def test_key_entries_on_the_heading_line_and_after_it() -> None:
    drafts = parse(
        lines("1. Pick", "A. x", "B. y", "2. Pick", "A. x", "B. y", "Answer key: 1. B", "2. A")
    )
    assert [d.proposed_correct for d in drafts] == [{"optionId": "o2"}, {"optionId": "o1"}]


def test_solutions_inside_a_stem_is_not_a_heading() -> None:
    drafts = parse(
        lines(
            "1. Which of these solutions is acidic?", "A. Vinegar", "B. Soap", "Solutions", "1. A"
        )
    )
    assert drafts[0].stem == "Which of these solutions is acidic?"
    assert drafts[0].proposed_correct == {"optionId": "o1"}


def test_an_inline_answer_with_a_number_is_not_a_heading_with_entries() -> None:
    drafts = parse(
        lines("1. Two plus two is ____.", "2. Count the apples: ____", "Answer: 3 apples")
    )
    assert drafts[1].proposed_correct == {"accepted": ["3 apples"]}
    assert drafts[0].proposed_correct is None


def test_a_heading_word_with_one_unpunctuated_number_is_not_a_key() -> None:
    drafts = parse(lines("1. Pick a number ____", "2. Name two numbers ____", "Answers: 4 or four"))
    assert [d.proposed_correct for d in drafts] == [None, None]
    assert drafts[1].stem == "Name two numbers ____ Answers: 4 or four"


# --- More key entry forms (step 4.6) ----------------------------------------------------


@pytest.mark.parametrize(
    "entry",
    [
        "1-C",
        "1.C",
        "1)C",
        "1C",
        "1 \u2013 C",
        "1\u2013C",
        "1. C,",
        "Q1-C",
        "1:C",
        "1.c",
        "Q.1 C",
        "Q.1. C",
        "Q-1 C",
        "Q.1-C",
        "Q.1C",
    ],
)
def test_more_key_entry_forms(entry: str) -> None:
    d = one("1. Pick", "A. x", "B. y", "C. z", "Answers", entry)
    assert d.proposed_correct == {"optionId": "o3"}


@pytest.mark.parametrize("heading", [["Answer key"], []])
def test_q_dot_numbering_with_a_q_dot_key(heading: list[str]) -> None:
    drafts = parse(
        lines(
            "Q.1 Capital of France?",
            "A. Paris",
            "B. Rome",
            "Q.2 2 + 2?",
            "A. 3",
            "B. 4",
            *heading,
            "Q.1 A",
            "Q.2 B",
        )
    )
    assert [d.proposed_correct for d in drafts] == [{"optionId": "o1"}, {"optionId": "o2"}]
    assert drafts[1].options == ["3", "4"]


@pytest.mark.parametrize(
    "line",
    [
        "1. A, 2. B, 3. True",
        "1.A, 2.B, 3.True",
        "1-A 2-B 3. True",
        "1A 2B 3. True",
        "1)A  2)B  3) T",
        "1 \u2013 A   2 \u2013 B   3 \u2013 True",
        "1.A,2.B,3.T",
        "1. A; 2. B; 3. True",
    ],
)
def test_several_compact_or_comma_separated_entries(line: str) -> None:
    drafts = parse(
        lines(
            "1. Pick",
            "A. x   B. y",
            "2. Pick",
            "A. x   B. y",
            "3. The sun is a star. (T/F)",
            "Answers",
            line,
        )
    )
    assert [d.proposed_correct for d in drafts] == [
        {"optionId": "o1"},
        {"optionId": "o2"},
        {"value": True},
    ]


def test_compact_trailing_key_without_heading() -> None:
    drafts = parse(lines("1. Pick", "A. x", "B. y", "2. Pick", "A. x", "B. y", "1-B", "2-A"))
    assert [d.proposed_correct for d in drafts] == [{"optionId": "o2"}, {"optionId": "o1"}]
    assert drafts[1].options == ["x", "y"]


def test_lines_that_look_like_1a_are_not_a_trailing_key() -> None:
    drafts = parse(
        lines(
            "1. Which room is the class in? ____",
            "2. Which rooms are on the first floor? ____",
            "1A or 1B",
            "2A and 2B",
        )
    )
    assert [d.proposed_correct for d in drafts] == [None, None]
    assert drafts[1].stem == "Which rooms are on the first floor? ____ 1A or 1B 2A and 2B"


def test_a_number_and_word_in_the_key_keeps_its_space() -> None:
    d = one("1. Name the shape ____", "Answers", "1. 2D shape")
    assert d.proposed_correct == {"accepted": ["2D shape"]}


def test_a_compact_entry_needs_a_single_letter() -> None:
    d = one("1. Name the shape ____", "Answers", "1D shapes")
    assert d.proposed_correct is None


# --- More question number forms (step 4.6) ----------------------------------------------


@pytest.mark.parametrize(
    "texts",
    [
        ["Q.1 First question here?", "Q.2 Second question here?"],
        ["Q-1 First question here?", "Q-2. Second question here?"],
        ["Q.1) First question here?", "q-2: Second question here?"],
        ["1 - First question here?", "2 - Second question here?"],
        ["1 \u2013 First question here?", "2 \u2013 Second question here?"],
        ["1- First question here?", "2- Second question here?"],
        ["1 . First question here?", "2 . Second question here?"],
        ["Question 1 - First question here?", "Question 2 \u2013 Second question here?"],
        ["1. First question here?", "2 - Second question here?"],
    ],
)
def test_more_question_number_forms(texts: list[str]) -> None:
    drafts = parse(lines(*texts))
    assert [d.stem for d in drafts] == ["First question here?", "Second question here?"]
    assert [d.number for d in drafts] == [1, 2]


def test_q_dash_number_mid_sentence_is_not_a_question() -> None:
    d = one("1. What is the value of Q-1 when Q is 5? ____")
    assert d.stem == "What is the value of Q-1 when Q is 5? ____"


def test_a_subtraction_on_a_wrapped_line_is_not_a_question() -> None:
    drafts = parse(lines("1. Work out the value of", "2 - 1 + 3 ____", "2. Next question ____"))
    assert [d.number for d in drafts] == [1, 2]
    assert drafts[0].stem == "Work out the value of 2 - 1 + 3 ____"


def test_a_dash_number_must_follow_in_sequence() -> None:
    drafts = parse(lines("1. First question ____", "3 - not a question", "2 - Second ____"))
    assert [d.number for d in drafts] == [1, 2]
    assert drafts[0].stem == "First question ____ 3 - not a question"


def test_a_dash_number_first_question_must_be_one() -> None:
    drafts = parse(lines("Page 4 - Science", "5 - Not a question", "1 - First question ____"))
    assert [d.number for d in drafts] == [1]
    assert drafts[0].stem == "First question ____"


def test_a_space_dot_number_must_follow_in_sequence() -> None:
    drafts = parse(lines("1 . First question ____", "7 . Seven days ____", "2 . Second ____"))
    assert [d.number for d in drafts] == [1, 2]


# --- More true/false forms (step 4.6) ---------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "1. T/F: The sun is a star.",
        "1. (True/False) The sun is a star.",
        "1. True or False: The sun is a star.",
        "1. TRUE/FALSE - The sun is a star.",
        "1. (T/F) The sun is a star.",
        "1. (true or false): The sun is a star.",
    ],
)
def test_true_false_marker_at_the_start_of_the_stem(text: str) -> None:
    d = one(text, "Answers", "1. T")
    assert d.proposed_type == "true_false"
    assert d.stem == "The sun is a star."
    assert d.proposed_correct == {"value": True}


def test_true_or_false_words_at_the_start_without_a_mark_stay() -> None:
    d = one("1. True or false statements are called ____.")
    assert d.proposed_type == "fill_blank"
    assert d.stem == "True or false statements are called ____."


@pytest.mark.parametrize(
    ("options", "answer", "value"),
    [
        (["A. T", "B. F"], "A", True),
        (["A. T", "B. F"], "B", False),
        (["a) F", "b) T"], "a", False),
        (["A. T   B. F"], "F", False),
    ],
)
def test_true_false_from_t_and_f_options(options: list[str], answer: str, value: bool) -> None:
    d = one("1. The sun is a star.", *options, "Answers", f"1. {answer}")
    assert d.proposed_type == "true_false"
    assert d.options == []
    assert d.stem == "The sun is a star."
    assert d.proposed_correct == {"value": value}


def test_t_and_f_with_a_third_option_stay_mcq() -> None:
    d = one("1. Which letter?", "A. T", "B. F", "C. G")
    assert d.proposed_type == "mcq"
    assert d.options == ["T", "F", "G"]
