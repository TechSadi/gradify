"""Reads one exam file and prints its progress and question drafts as JSON lines."""

import argparse
import json
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(prog="gradify_import", description=__doc__)
    parser.add_argument("--in", dest="source", type=Path, required=True, help="PDF or Word file")
    parser.parse_args()

    # The file isn't read yet, so there are no drafts.
    emit({"stage": "done", "drafts": []})


def emit(message: dict[str, object]) -> None:
    print(json.dumps(message, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
