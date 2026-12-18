"""JLCPCB assembly files from KiCad's placement export and build_board.PARTS.

  bom.csv: Comment, Designator, Footprint, LCSC Part #  (one row per part)
  cpl.csv: Designator, Mid X, Mid Y, Layer, Rotation   (one row per placement)

Parts with no LCSC number (the programming test pads) are left out of both.
"""

import csv
import sys

from build_board import PARTS


def main(positions_path, out_dir):
    with open(positions_path) as f:
        placed = {row["Ref"]: row for row in csv.DictReader(f)}

    groups = {}
    for ref, (_, footprint, _, _, _, _, value, lcsc) in PARTS.items():
        if lcsc:
            groups.setdefault((value, footprint, lcsc), []).append(ref)

    with open(out_dir + "/bom.csv", "w", newline="") as f:
        out = csv.writer(f)
        out.writerow(["Comment", "Designator", "Footprint", "LCSC Part #"])
        for (value, footprint, lcsc), refs in sorted(groups.items()):
            out.writerow([value, ",".join(sorted(refs)), footprint, lcsc])

    with open(out_dir + "/cpl.csv", "w", newline="") as f:
        out = csv.writer(f)
        out.writerow(["Designator", "Mid X", "Mid Y", "Layer", "Rotation"])
        for refs in groups.values():
            for ref in sorted(refs):
                row = placed[ref]
                layer = "Top" if row["Side"] == "top" else "Bottom"
                out.writerow([ref, row["PosX"] + "mm", row["PosY"] + "mm",
                              layer, row["Rot"]])


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
