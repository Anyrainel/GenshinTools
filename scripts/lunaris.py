"""Compatibility entry for preview refreshes. HoyoData also regenerates character info."""

import sys

from refresh_game_data import main

if __name__ == "__main__":
    raise SystemExit(main(["--target", "preview", *sys.argv[1:]]))
