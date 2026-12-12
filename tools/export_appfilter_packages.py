#!/usr/bin/env python3
"""Export Arcticons package-to-drawable mappings as CSV without guessing ties."""
import argparse
import csv
import re
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

COMPONENT = re.compile(r"ComponentInfo\{([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)/[^/{\s}]+\}")
DRAWABLE = re.compile(r"[a-z0-9_]+")
DEFAULT_FILTER = Path(__file__).resolve().parents[1] / "app/src/main/assets/appfilter.xml"


def export(appfilter, output):
    packages = defaultdict(set)
    for _, item in ET.iterparse(appfilter, events=("end",)):
        if item.tag == "item":
            component = COMPONENT.fullmatch(item.get("component", ""))
            drawable = item.get("drawable", "")
            if component and DRAWABLE.fullmatch(drawable):
                packages[component[1]].add(drawable)
        item.clear()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(("package", "drawable", "candidates"))
    for package, names in sorted(packages.items()):
        candidates = sorted(names)
        writer.writerow((package, candidates[0], "") if len(candidates) == 1
                        else (package, "", ";".join(candidates)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("appfilter", nargs="?", type=Path, default=DEFAULT_FILTER)
    args = parser.parse_args()
    try:
        export(args.appfilter, sys.stdout)
    except (OSError, ET.ParseError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
