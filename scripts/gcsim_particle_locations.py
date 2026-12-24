"""Refresh the HoyoData source index and copy its established format for local reviewers."""

import shutil
from pathlib import Path

from refresh_game_data import ROOT, refresh


def main() -> int:
    producer = ROOT.parent / "HoyoData"
    status = refresh(ROOT, producer, target="gcsim")
    if status:
        return status
    source = producer / "data/reference/gcsim/particle-locations.json"
    output = Path(__file__).resolve().parent / "out" / source.name
    output.parent.mkdir(exist_ok=True)
    shutil.copyfile(source, output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
