"""Reads one exam file and prints its progress and question drafts as JSON lines.

With --render-page N --out FILE it writes page N of a PDF as a PNG instead, printing nothing
on success.
"""

import argparse
import json
import sys
import traceback
from collections.abc import Callable
from pathlib import Path

from gradify_import.pipeline import WorkerError, process
from gradify_import.render import render_page


def positive_int(value: str) -> int:
    try:
        number = int(value)
    except ValueError:
        raise argparse.ArgumentTypeError(f"not a whole number: {value!r}") from None
    if number < 1:
        raise argparse.ArgumentTypeError("must be 1 or more")
    return number


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="gradify_import", description=__doc__)
    parser.add_argument("--in", dest="source", type=Path, required=True, help="PDF or Word file")
    parser.add_argument(
        "--max-ocr-pages", dest="max_ocr_pages", type=int, default=None, help="OCR page budget"
    )
    parser.add_argument(
        "--render-page",
        dest="render_page",
        type=positive_int,
        default=None,
        help="1-based PDF page to write as a PNG (needs --out)",
    )
    parser.add_argument("--out", dest="out", type=Path, default=None, help="PNG file to write")
    args = parser.parse_args(argv)
    if args.render_page is not None and args.out is None:
        parser.error("--render-page needs --out")
    if args.out is not None and args.render_page is None:
        parser.error("--out is only used with --render-page")

    if args.render_page is not None:
        return run(lambda: render_page(args.source, args.render_page, args.out))
    return run(
        lambda: emit(
            process(args.source, args.max_ocr_pages, on_progress=emit, on_partial=emit)
        )
    )


def run(task: Callable[[], object]) -> int:
    try:
        task()
    except WorkerError as error:
        emit({"stage": "error", "code": error.code})
        return 1
    except Exception:
        # Any crash is an unreadable file to the API; the details go to stderr only.
        traceback.print_exc(file=sys.stderr)
        emit({"stage": "error", "code": "unreadable"})
        return 1
    return 0


def emit(message: dict[str, object]) -> None:
    print(json.dumps(message, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    sys.exit(main())
