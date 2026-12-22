"""The source of every test fixture, as plain data.

tests/make_fixtures.py renders each fixture to tests/fixtures/<name>.pdf or .docx and writes the
expected drafts to tests/golden/<name>.json. Nothing here comes from the parser: each question
says how it is printed and, next to it, what a careful reader takes from it under the rules in
docs/ARCHITECTURE.md (Import and OCR pipeline).

Printed lines:
- PDF: one string per printed line. Two leading spaces indent the line (options, wrapped text).
  PAGE_BREAK starts a new page inside a question; a question whose page is one more than the
  page so far starts a new page. Lines are never wrapped by the renderer.
- DOCX: one string per paragraph. In the numbered_list layout the first paragraph of a question
  is written in the "List Number" style, so Word prints its number.

Scanned pages: the pages listed in scanned_pages are drawn as text, then rendered at 200 DPI and
written back as image-only pages, so the worker must read them with OCR. Their text is 12 pt
Helvetica and avoids characters OCR confuses (l and 1, O and 0, underscores). Every question on
a scanned page lists the ocr flag; no other question does.

Expected answers: mcq gives the 1-based number of the correct option (2 means o2); true_false a
bool; fill_blank a tuple of accepted answers; None when the file gives no usable answer, which
also means the flag no_answer. Other flags are listed explicitly (never low_confidence).
"""

from __future__ import annotations

from dataclasses import dataclass, field

PAGE_BREAK = "\f"


@dataclass(frozen=True)
class Item:
    printed: tuple[str, ...]
    type: str  # mcq | true_false | fill_blank
    stem: str
    options: tuple[str, ...] = ()
    correct: int | bool | tuple[str, ...] | None = None
    flags: tuple[str, ...] = ()
    page: int = 1


@dataclass(frozen=True)
class Fixture:
    name: str
    kind: str  # pdf | docx
    page_count: int
    preamble: tuple[str, ...]  # lines before question 1 (the first one is the title)
    items: tuple[Item, ...]
    key_heading: str | None = None
    key: tuple[str, ...] = ()  # printed key lines after the heading
    # single | two_column (PDF) | numbered_list | table_key (DOCX)
    layout: str = "single"
    left_column: int = 0  # two_column: how many items go in the left column
    key_rows: tuple[tuple[str, str], ...] = field(default=())  # table_key: rows after the header
    scanned_pages: tuple[int, ...] = ()  # PDF pages written as images only (read with OCR)
    font_size: float = 11


def true_false(number: str, stem: str, correct: bool | None, *, page: int = 1,
               flags: tuple[str, ...] = ()) -> Item:
    """A true/false question printed on one line with "(True/False)" after the stem."""
    return Item(printed=(f"{number}. {stem} (True/False)",), type="true_false", stem=stem,
                options=(True, False), correct=correct, flags=flags, page=page)


def mcq(number: str, stem: str, options: tuple[str, ...], correct: int | None, *,
        labels: str = "ABCDEFG", fmt: str = "{}. {}", inline: tuple[int, ...] = (),
        flags: tuple[str, ...] = (), page: int = 1, prefix: str = "{}. ",
        stem_lines: tuple[str, ...] | None = None, expected_options: tuple[str, ...] | None = None,
        ) -> Item:
    """A multiple-choice question printed with stacked options (or inline groups).

    inline: sizes of the option groups printed on one line each, e.g. (4,) or (2, 2).
    """
    first = prefix.format(number)
    lines = list(stem_lines) if stem_lines else [stem]
    printed = [first + lines[0], *("  " + line for line in lines[1:])]
    labelled = [fmt.format(labels[i], text) for i, text in enumerate(options)]
    if inline:
        start = 0
        for size in inline:
            printed.append("  " + "   ".join(labelled[start : start + size]))
            start += size
        assert start == len(options)
    else:
        printed.extend("  " + option for option in labelled)
    return Item(
        printed=tuple(printed),
        type="mcq",
        stem=stem,
        options=expected_options if expected_options is not None else options,
        correct=correct,
        flags=flags,
        page=page,
    )


ROMAN = ("i", "ii", "iii", "iv", "v", "vi")
OCR = ("ocr",)

FIXTURES: tuple[Fixture, ...] = (
    # Ten stacked MCQs over two pages, key under a heading at the end.
    Fixture(
        name="pdf_basic_key_end",
        kind="pdf",
        page_count=2,
        preamble=("Biology 101 - Unit 3 Quiz", "Choose the best answer for each question."),
        items=(
            mcq("1", "Which organelle produces most of the cell's ATP?",
                ("Nucleus", "Mitochondrion", "Ribosome", "Golgi apparatus"), 2),
            mcq("2", "What is the basic unit of life?", ("Atom", "Molecule", "Cell", "Organ"), 3),
            mcq("3", "Which molecule carries genetic information?",
                ("DNA", "Glucose", "Lipid", "Water"), 1),
            mcq("4", "Where does photosynthesis take place?",
                ("Mitochondria", "Chloroplasts", "Vacuoles", "Lysosomes"), 2),
            mcq("5", "Which process makes two identical daughter cells?",
                ("Meiosis", "Fertilization", "Mitosis", "Osmosis"), 3),
            mcq("6", "What do red blood cells carry?",
                ("Oxygen", "Hormones", "Antibodies", "Enzymes"), 1),
            mcq("7", "Which gas do plants take in for photosynthesis?",
                ("Oxygen", "Nitrogen", "Hydrogen", "Carbon dioxide"), 4, page=2),
            mcq("8", "What is the main function of the cell membrane?",
                ("Store DNA", "Control what enters and leaves the cell", "Make proteins",
                 "Produce energy"), 2, page=2),
            mcq("9", "Which blood vessels carry blood away from the heart?",
                ("Veins", "Capillaries", "Arteries", "Lymph vessels"), 3, page=2),
            mcq("10", "Which part of the plant absorbs water from the soil?",
                ("Roots", "Leaves", "Flowers", "Stem"), 1, page=2),
        ),
        key_heading="Answer Key",
        key=("1. B", "2. C", "3. A", "4. B", "5. C", "6. A", "7. D", "8. B", "9. C", "10. A"),
    ),
    # Options printed on one line ("A. x   B. y"), one question split over two lines.
    Fixture(
        name="pdf_inline_options",
        kind="pdf",
        page_count=1,
        preamble=("Geography Quiz",),
        items=(
            mcq("1", "What is the capital of France?", ("Paris", "Lyon", "Nice", "Lille"), 1,
                inline=(4,)),
            mcq("2", "Which is the longest river in Africa?",
                ("Congo", "Niger", "Nile", "Zambezi"), 3, inline=(4,)),
            mcq("3", "Which ocean is the largest?", ("Atlantic", "Pacific", "Indian"), 2,
                inline=(3,)),
            mcq("4", "Which country has the largest population in Africa?",
                ("Egypt", "Ethiopia", "Kenya", "Nigeria"), 4, inline=(4,)),
            mcq("5", "On which continent is Senegal?",
                ("Africa", "Asia", "Europe", "South America"), 1, inline=(4,)),
            mcq("6", "Which desert is the largest hot desert?",
                ("Gobi", "Sahara", "Kalahari", "Namib"), 2, inline=(2, 2)),
        ),
        key_heading="Answer Key",
        key=("1. A   2. C   3. B", "4. D   5. A   6. B"),
    ),
    # Two columns of four questions, MCQ and true/false, key across the bottom.
    Fixture(
        name="pdf_two_column",
        kind="pdf",
        page_count=1,
        layout="two_column",
        left_column=4,
        preamble=("Mathematics Quiz - Form 2",),
        items=(
            mcq("1", "What is 7 x 8?", ("54", "56", "58", "64"), 2),
            Item(printed=("2. 81 is a perfect square. (T/F)",), type="true_false",
                 stem="81 is a perfect square.", options=(True, False), correct=True),
            mcq("3", "Which number is prime?", ("9", "15", "17", "21"), 3),
            Item(printed=("4. A triangle has four sides.", "  A. True", "  B. False"),
                 type="true_false", stem="A triangle has four sides.", options=(True, False),
                 correct=False),
            mcq("5", "What is 15% of 200?", ("15", "20", "30", "45"), 3),
            Item(printed=("6. Every square is a rectangle.", "  True or False?"),
                 type="true_false", stem="Every square is a rectangle.", options=(True, False),
                 correct=True),
            mcq("7", "What is 2 to the power 5?", ("10", "16", "32", "64"), 3),
            Item(printed=("8. Zero is an odd number. (True/False)",), type="true_false",
                 stem="Zero is an odd number.", options=(True, False), correct=False),
        ),
        key_heading="Answer Key",
        key=("1. B   2. True   3. C   4. B", "5. C   6. T   7. C   8. F"),
    ),
    # Every type and both true/false forms, blanks of each kind, text answers in the key.
    Fixture(
        name="pdf_mixed_types",
        kind="pdf",
        page_count=1,
        preamble=("Science Review", "Answer every question."),
        items=(
            mcq("1", "What is the chemical symbol for gold?", ("Ag", "Au", "Gd", "Go"), 2),
            Item(printed=("2. Water boils at 100 degrees Celsius at sea level. (True/False)",),
                 type="true_false", stem="Water boils at 100 degrees Celsius at sea level.",
                 options=(True, False), correct=True),
            Item(printed=("3. The Sun is a planet. T/F",), type="true_false",
                 stem="The Sun is a planet.", options=(True, False), correct=False),
            Item(printed=("4. Sound travels faster than light.", "  A. True", "  B. False"),
                 type="true_false", stem="Sound travels faster than light.",
                 options=(True, False), correct=False),
            Item(printed=("5. The capital of France is ________.",), type="fill_blank",
                 stem="The capital of France is ________.", correct=("Paris", "paris")),
            Item(printed=("6. Water is made of hydrogen and \u2026\u2026.",), type="fill_blank",
                 stem="Water is made of hydrogen and \u2026\u2026.", correct=("oxygen",)),
            Item(printed=("7. The largest planet in our solar system is ......",),
                 type="fill_blank", stem="The largest planet in our solar system is ......",
                 correct=("Jupiter",)),
            Item(printed=("8. The process plants use to make food is called [blank].",),
                 type="fill_blank", stem="The process plants use to make food is called [blank].",
                 correct=("photosynthesis", "Photosynthesis")),
            Item(printed=("9. The freezing point of water is ____ degrees Celsius.",),
                 type="fill_blank", stem="The freezing point of water is ____ degrees Celsius.",
                 correct=("0", "zero")),
        ),
        key_heading="Answer key",
        key=("1. B", "2. True", "3. F", "4. False", "5. Paris / paris", "6. oxygen",
             "7. Jupiter", "8. photosynthesis or Photosynthesis", "9. 0; zero"),
    ),
    # No key anywhere: no answer may be proposed.
    Fixture(
        name="pdf_no_key",
        kind="pdf",
        page_count=1,
        preamble=("General Knowledge Test",),
        items=(
            mcq("1", "Which planet is known as the Red Planet?",
                ("Venus", "Mars", "Jupiter", "Saturn"), None),
            mcq("2", "How many continents are there?", ("Five", "Six", "Seven", "Eight"), None),
            Item(printed=("3. The Moon produces its own light. (True/False)",),
                 type="true_false", stem="The Moon produces its own light.",
                 options=(True, False)),
            mcq("4", "Which instrument measures temperature?",
                ("Barometer", "Thermometer", "Ruler", "Scale"), None),
            Item(printed=("5. The chemical formula for water is ________.",), type="fill_blank",
                 stem="The chemical formula for water is ________."),
            mcq("6", "Which animal is a mammal?", ("Shark", "Frog", "Dolphin", "Eagle"), None),
            Item(printed=("7. Lightning is a form of electricity. True or False?",),
                 type="true_false", stem="Lightning is a form of electricity.",
                 options=(True, False)),
            mcq("8", "Which layer of the Earth is the hottest?",
                ("Crust", "Mantle", "Outer core", "Inner core"), None),
        ),
    ),
    # Answers written under each question; one names no option, one is missing.
    Fixture(
        name="pdf_inline_answers",
        kind="pdf",
        page_count=1,
        preamble=("Social Studies Quiz",),
        items=(
            Item(printed=("1. Which language is mainly spoken in Brazil?", "  A. Spanish",
                          "  B. Portuguese", "  C. French", "  D. English", "Answer: B"),
                 type="mcq", stem="Which language is mainly spoken in Brazil?",
                 options=("Spanish", "Portuguese", "French", "English"), correct=2),
            Item(printed=("2. Mount Kilimanjaro is in Tanzania. (True/False)", "Ans: True"),
                 type="true_false", stem="Mount Kilimanjaro is in Tanzania.",
                 options=(True, False), correct=True),
            Item(printed=(
                "3. The author of Things Fall Apart is ________. (Answer: Chinua Achebe)",),
                 type="fill_blank", stem="The author of Things Fall Apart is ________.",
                 correct=("Chinua Achebe",)),
            Item(printed=("4. Which planet is closest to the Sun?", "  A. Venus", "  B. Mercury",
                          "  C. Earth", "  D. Mars", "Answer: E"),
                 type="mcq", stem="Which planet is closest to the Sun?",
                 options=("Venus", "Mercury", "Earth", "Mars"), correct=None),
            mcq("5", "What is the largest organ of the human body?",
                ("Heart", "Liver", "Skin", "Lungs"), None),
            Item(printed=("6. 12 divided by 4 equals ____.", "Answer: 3"), type="fill_blank",
                 stem="12 divided by 4 equals ____.", correct=("3",)),
        ),
    ),
    # "Q1." numbering, "(a)" options (stacked and inline) and roman "i." options.
    Fixture(
        name="pdf_lowercase_roman",
        kind="pdf",
        page_count=1,
        preamble=("Physical Science Quiz",),
        items=(
            mcq("1", "Which gas is most common in Earth's atmosphere?",
                ("Oxygen", "Nitrogen", "Argon", "Carbon dioxide"), 2, prefix="Q{}. ",
                labels="abcdef", fmt="({}) {}"),
            mcq("2", "Which of these is a renewable energy source?",
                ("Coal", "Solar", "Natural gas", "Diesel"), 2, prefix="Q{}. ", labels=ROMAN),
            mcq("3", "Which metal is liquid at room temperature?",
                ("Iron", "Copper", "Mercury", "Silver"), 3, prefix="Q{}. ", labels="abcdef",
                fmt="({}) {}"),
            mcq("4", "How many sides does a hexagon have?", ("Five", "Six", "Eight"), 2,
                prefix="Q{}. ", labels=ROMAN),
            mcq("5", "Which is the smallest prime number?", ("0", "1", "2", "3"), 3,
                prefix="Q{}. ", labels="abcdef", fmt="({}) {}", inline=(4,)),
            mcq("6", "Which planet has the most visible rings?",
                ("Mars", "Venus", "Saturn", "Mercury"), 3, prefix="Q{}. ", labels=ROMAN),
        ),
        key_heading="Answer Key",
        key=("1. B   2. ii   3. C", "4. ii   5. C   6. iii"),
    ),
    # Word: questions numbered by Word itself (List Number), typed options, key paragraphs.
    Fixture(
        name="docx_numbered_lists",
        kind="docx",
        page_count=1,
        layout="numbered_list",
        preamble=("History Test", "Answer all questions."),
        items=(
            mcq("1", "In which year did World War II end?", ("1918", "1939", "1945", "1950"), 3,
                prefix=""),
            mcq("2", "Who was the first President of the United States?",
                ("Abraham Lincoln", "George Washington", "Thomas Jefferson", "John Adams"), 2,
                prefix=""),
            mcq("3", "Which empire built Machu Picchu?", ("Aztec", "Maya", "Inca", "Roman"), 3,
                prefix=""),
            Item(printed=("Nelson Mandela became President of South Africa in 1994. (True/False)",),
                 type="true_false",
                 stem="Nelson Mandela became President of South Africa in 1994.",
                 options=(True, False), correct=True),
            Item(printed=("The Great Wall is in ________.",), type="fill_blank",
                 stem="The Great Wall is in ________.", correct=("China",)),
            mcq("6", "Which ancient civilization built the pyramids of Giza?",
                ("Greeks", "Egyptians", "Romans", "Persians"), 2, prefix=""),
        ),
        key_heading="Answer Key",
        key=("1. C", "2. B", "3. C", "4. True", "5. China", "6. B"),
    ),
    # Word: typed numbers, answer key in a real two-column table.
    Fixture(
        name="docx_table_key",
        kind="docx",
        page_count=1,
        layout="table_key",
        preamble=("Chemistry Quiz",),
        items=(
            mcq("1", "What is the atomic number of carbon?", ("4", "6", "8", "12"), 2),
            mcq("2", "Which element has the symbol Na?",
                ("Nitrogen", "Neon", "Sodium", "Nickel"), 3),
            Item(printed=("3. Acids have a pH below 7. (True/False)",), type="true_false",
                 stem="Acids have a pH below 7.", options=(True, False), correct=True),
            Item(printed=(
                "4. The gas released when zinc reacts with hydrochloric acid is ________.",),
                 type="fill_blank",
                 stem="The gas released when zinc reacts with hydrochloric acid is ________.",
                 correct=("hydrogen", "H2")),
            mcq("5", "Which of these is a noble gas?",
                ("Oxygen", "Helium", "Chlorine", "Hydrogen"), 2),
        ),
        key_heading="Answer Key",
        key_rows=(("1", "B"), ("2", "C"), ("3", "True"), ("4", "hydrogen / H2"), ("5", "B")),
    ),
    # Word: "Question 1." numbering, every type, several answers per key paragraph.
    Fixture(
        name="docx_mixed",
        kind="docx",
        page_count=1,
        preamble=("African Geography Test",),
        items=(
            mcq("1", "What is the capital of Kenya?",
                ("Nairobi", "Mombasa", "Kisumu", "Nakuru"), 1, prefix="Question {}. "),
            Item(printed=("Question 2. The Nile flows into the Mediterranean Sea. (True/False)",),
                 type="true_false", stem="The Nile flows into the Mediterranean Sea.",
                 options=(True, False), correct=True),
            Item(printed=("Question 3. The largest lake in Africa is Lake ________.",),
                 type="fill_blank", stem="The largest lake in Africa is Lake ________.",
                 correct=("Victoria",)),
            mcq("4", "Which country is known as the Land of a Thousand Hills?",
                ("Uganda", "Rwanda", "Burundi", "Malawi"), 2, prefix="Question {}. "),
            Item(printed=("Question 5. Mount Kenya is higher than Mount Kilimanjaro. T/F",),
                 type="true_false", stem="Mount Kenya is higher than Mount Kilimanjaro.",
                 options=(True, False), correct=False),
            Item(printed=("Question 6. The currency of Nigeria is the [blank].",),
                 type="fill_blank", stem="The currency of Nigeria is the [blank].",
                 correct=("naira",)),
        ),
        key_heading="Answers",
        key=("1. A   2. True   3. Victoria", "4. B   5. False   6. naira"),
    ),
    # Word: "Q1)" numbering, "a)" options, key as a trailing run with no heading.
    Fixture(
        name="docx_q_prefix",
        kind="docx",
        page_count=1,
        preamble=("Physics Quiz",),
        items=(
            mcq("1", "Which device converts AC to DC?",
                ("Transformer", "Rectifier", "Generator", "Motor"), 2, prefix="Q{}) ",
                labels="abcdef", fmt="{}) {}"),
            mcq("2", "What is the SI unit of force?", ("Joule", "Watt", "Newton", "Pascal"), 3,
                prefix="Q{}) ", labels="abcdef", fmt="{}) {}"),
            mcq("3", "What is the SI unit of electric current?",
                ("Volt", "Ampere", "Ohm", "Coulomb"), 2, prefix="Q{}) ", labels="abcdef",
                fmt="{}) {}"),
            mcq("4", "Which colour of visible light has the longest wavelength?",
                ("Blue", "Green", "Violet", "Red"), 4, prefix="Q{}) ", labels="abcdef",
                fmt="{}) {}"),
            Item(printed=("Q5) Sound cannot travel through a vacuum. True/False",),
                 type="true_false", stem="Sound cannot travel through a vacuum.",
                 options=(True, False), correct=True),
        ),
        key=("1. b", "2. c", "3. b", "4. d", "5. True"),
    ),
    # A real-world mess: header block, wrapped stems, a page break inside a question, a key
    # letter that names no option, seven options, a repeated question, repeated options and a
    # question with neither options nor a blank (and no key entry).
    Fixture(
        name="pdf_messy",
        kind="pdf",
        page_count=2,
        preamble=(
            "Ministry of Education - End of Term Examination",
            "Subject: General Science        Time: 1 hour",
            "Name: ____________________   Class: ________",
            "Instructions: Answer all questions. Each question carries 1 mark.",
        ),
        items=(
            mcq("1", "A student heats a beaker of water on a stove and records the temperature "
                "every minute until the water starts to boil. Which of the following best "
                "describes what happens to the temperature once the water is boiling?",
                ("It keeps rising quickly", "It stays about the same", "It drops sharply",
                 "It rises and falls"), 2,
                stem_lines=(
                    "A student heats a beaker of water on a stove and records the temperature",
                    "every minute until the water starts to boil. Which of the following best",
                    "describes what happens to the temperature once the water is boiling?",
                )),
            mcq("2", "Which of these is a source of light?", ("Moon", "Mirror", "Sun", "Glass"),
                None),
            mcq("3", "Which of these is the closest star to Earth?",
                ("Sirius", "Polaris", "Betelgeuse", "Vega", "Rigel", "The Sun",
                 "Alpha Centauri"), 6,
                expected_options=("Sirius", "Polaris", "Betelgeuse", "Vega", "Rigel", "The Sun"),
                flags=("ambiguous_type",)),
            mcq("4", "Which organ pumps blood around the body?",
                ("Lungs", "Heart", "Liver", "Kidney"), 2, flags=("duplicate",)),
            Item(printed=("5. Explain why the sky appears blue during the day.",),
                 type="fill_blank", stem="Explain why the sky appears blue during the day.",
                 flags=("ambiguous_type",)),
            Item(printed=("6. Which simple machine is a ramp?", "  A. Lever", "  B. Pulley",
                          PAGE_BREAK, "  C. Inclined plane", "  D. Wheel and axle"),
                 type="mcq", stem="Which simple machine is a ramp?",
                 options=("Lever", "Pulley", "Inclined plane", "Wheel and axle"), correct=3),
            Item(printed=(
                "7. Metals such as copper and aluminium are good conductors of electricity,",
                "  which is why they are used in electrical wires. (True/False)"),
                 type="true_false",
                 stem="Metals such as copper and aluminium are good conductors of electricity, "
                 "which is why they are used in electrical wires.",
                 options=(True, False), correct=True, page=2),
            mcq("8", "Which organ pumps blood around the body?",
                ("Lungs", "Heart", "Liver", "Kidney"), 2, flags=("duplicate",), page=2),
            Item(printed=("9. The force that pulls objects towards the Earth is called ______.",),
                 type="fill_blank",
                 stem="The force that pulls objects towards the Earth is called ______.",
                 correct=("gravity",), page=2),
            mcq("10", "Which of these is NOT a state of matter?",
                ("Solid", "Liquid", "Gas", "Energy"), 4, page=2),
            mcq("11", "Which unit is used to measure mass?",
                ("Kilogram", "Metre", "Kilogram", "Litre"), 1, flags=("duplicate_options",),
                page=2),
        ),
        key_heading="Answer Key:",
        key=("1. B   2. E   3. F   4. B", "6. C   7. True   8. B", "9. gravity   10. D   11. A"),
    ),

    # --- Scanned (image-only) pages, read with OCR -------------------------------------------
    # Every page scanned, answer key at the end of the last page.
    Fixture(
        name="pdf_scanned_key_end",
        kind="pdf",
        page_count=2,
        preamble=("Scanned Geography Quiz", "Choose the best answer for each question."),
        items=(
            mcq("1", "Which ocean is the biggest?", ("Atlantic", "Pacific", "Indian", "Arctic"),
                2, flags=OCR),
            mcq("2", "What is the capital of Kenya?", ("Nairobi", "Mombasa", "Kisumu", "Nakuru"),
                1, flags=OCR),
            true_false("3", "The Nile is a river in Africa.", True, flags=OCR),
            mcq("4", "Which desert is the biggest hot desert?",
                ("Gobi", "Sahara", "Kalahari", "Namib"), 2, flags=OCR),
            mcq("5", "Which country has the most people?", ("Brazil", "India", "Canada", "Spain"),
                2, flags=OCR, page=2),
            true_false("6", "Mount Everest is in South America.", False, flags=OCR, page=2),
            mcq("7", "On which continent is Senegal?",
                ("Africa", "Asia", "Europe", "Antarctica"), 1, flags=OCR, page=2),
        ),
        key_heading="Answer Key",
        key=("1. B   2. A   3. True   4. B", "5. B   6. False   7. A"),
        scanned_pages=(1, 2),
        font_size=12,
    ),
    # Page 1 has a text layer, page 2 is scanned: OCR runs on page 2 only.
    Fixture(
        name="pdf_scanned_mixed",
        kind="pdf",
        page_count=2,
        preamble=("Science Review", "Answer every question."),
        items=(
            mcq("1", "Which planet is nearest the Sun?", ("Venus", "Mercury", "Earth", "Mars"), 2),
            mcq("2", "What gas do humans breathe out?",
                ("Oxygen", "Helium", "Carbon dioxide", "Argon"), 3),
            mcq("3", "Which part of a plant makes seeds?", ("Root", "Stem", "Flower", "Bark"), 3,
                flags=OCR, page=2),
            true_false("4", "Sound travels faster than light.", False, flags=OCR, page=2),
        ),
        key_heading="Answer Key",
        key=("1. B   2. C   3. C   4. False",),
        scanned_pages=(2,),
        font_size=12,
    ),
    # One scanned page with no answer key: every draft is ocr and no_answer.
    Fixture(
        name="pdf_scanned_no_key",
        kind="pdf",
        page_count=1,
        preamble=("Scanned History Quiz", "Answer every question."),
        items=(
            mcq("1", "Who was the first president of Senegal?",
                ("Senghor", "Diouf", "Wade", "Sall"), None, flags=OCR),
            mcq("2", "In which city is the Great Mosque of Touba?",
                ("Dakar", "Touba", "Thies", "Kaolack"), None, flags=OCR),
            true_false("3", "The pyramids of Giza are in Egypt.", None, flags=OCR),
        ),
        scanned_pages=(1,),
        font_size=12,
    ),
    # Three scanned pages, used by the OCR page-limit test. The key is on page 3.
    Fixture(
        name="pdf_scanned_limit",
        kind="pdf",
        page_count=3,
        preamble=("Scanned Maths Quiz", "Choose the best answer for each question."),
        items=(
            mcq("1", "What is seven times eight?", ("Fifty", "Fifty-six", "Sixty", "Sixty-four"),
                2, flags=OCR),
            mcq("2", "How many sides does a hexagon have?", ("Five", "Six", "Seven", "Eight"), 2,
                flags=OCR),
            mcq("3", "What is half of ninety?", ("Thirty", "Forty", "Forty-five", "Fifty"), 3,
                flags=OCR, page=2),
            true_false("4", "A square has four equal sides.", True, flags=OCR, page=2),
            mcq("5", "Which number is a prime?", ("Four", "Six", "Seven", "Nine"), 3, flags=OCR,
                page=3),
        ),
        key_heading="Answer Key",
        key=("1. B   2. B   3. C", "4. True   5. C"),
        scanned_pages=(1, 2, 3),
        font_size=12,
    ),
)
