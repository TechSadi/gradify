"""Reads one exam file and prints its progress and question drafts as JSON lines."""

import argparse
import json
import sys
import traceback
from pathlib import Path

from gradify_import.pipeline import WorkerError, process


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="gradify_import", description=__doc__)
    parser.add_argument("--in", dest="source", type=Path, required=True, help="PDF or Word file")
    parser.add_argument(
        "--max-ocr-pages", dest="max_ocr_pages", type=int, default=None, help="OCR page budget"
    )
    args = parser.parse_args(argv)

    try:
        record = process(args.source, args.max_ocr_pages, on_progress=emit)
    except WorkerError as error:
        emit({"stage": "error", "code": error.code})
        return 1
    except Exception:
        # Any crash is an unreadable file to the API; the details go to stderr only.
        traceback.print_exc(file=sys.stderr)
        emit({"stage": "error", "code": "unreadable"})
        return 1
    emit(record)
    return 0


def emit(message: dict[str, object]) -> None:
    print(json.dumps(message, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    sys.exit(main())
