import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from released_catalog import complete_released_catalog  # noqa: E402


class ReleasedCatalogTests(unittest.TestCase):
    def test_only_formal_source_entities_are_promoted_with_source_names(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            game = root / "src/generated/catalog"
            game.mkdir(parents=True)
            formal = {
                "characters": [],
                "weapons": [],
                "artifacts": [],
                "artifactHalfSets": [],
                "elementResources": [],
                "weaponTypeResources": [],
                "i18nGameData": {"characters": {}, "weapons": {}},
            }
            beta = copy.deepcopy(formal)
            beta["characters"] = [
                {"id": identifier, "rarity": 5, "imagePath": f"/character/{identifier}.webp"}
                for identifier in ("released", "still_preview")
            ]
            for filename, payload in (
                ("character_stats.json", {"released": {"rarity": 4}}),
                ("character_4_en.json", {"released": {"id": "10000147", "name": "Source name"}}),
                ("character_4_zh.json", {"released": {"id": "10000147", "name": "源名称"}}),
                ("character_5_en.json", {}),
                ("character_5_zh.json", {}),
                ("weapon_stats.json", {}),
                ("weapon_en.json", {}),
                ("weapon_zh.json", {}),
                ("artifact_en.json", {}),
                ("artifact_zh.json", {}),
            ):
                (game / filename).write_text(json.dumps(payload), encoding="utf-8")
            asset = root / "public/character/released.webp"
            asset.parent.mkdir(parents=True)
            Image.new("RGBA", (1, 1)).save(asset, "WEBP")
            with (
                patch("released_catalog.load_ts_data", side_effect=[formal, beta]),
                patch("released_catalog.write_data") as write,
                patch("released_catalog.requests.get") as fetch,
            ):
                complete_released_catalog(root, cached_sources=True)
            fetch.assert_not_called()
            self.assertEqual(
                write.call_args.args[0],
                [{"id": "released", "rarity": 4, "imagePath": "/character/released.webp"}],
            )
            self.assertEqual(
                write.call_args.args[6]["characters"]["released"],
                {"en": "Source name", "zh": "源名称"},
            )
            # A later refresh must still work after beta cleanup removed the
            # promoted record, while the wiki listing continues to lag.
            formal["characters"] = []
            formal["i18nGameData"] = {"characters": {}, "weapons": {}, "artifacts": {}}
            beta["characters"] = []
            with (
                patch("released_catalog.load_ts_data", side_effect=[formal, beta]),
                patch("released_catalog.write_data") as write,
            ):
                complete_released_catalog(root, cached_sources=True)
            self.assertEqual(write.call_args.args[0][0]["id"], "released")


if __name__ == "__main__":
    unittest.main()
