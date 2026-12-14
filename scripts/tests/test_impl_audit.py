"""Audit exports must read source text from the current generated layout."""

import contextlib
import gzip
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))

import impl_audit  # noqa: E402


class ImplAuditCatalogTests(unittest.TestCase):
    def test_released_ids_read_catalog_without_beta_merge(self):
        released = impl_audit._released_ids()
        self.assertIn("diluc", released["C"])
        self.assertIn("wolfs_gravestone", released["W"])
        self.assertIn("noblesse_oblige", released["A"])

    def test_character_export_contains_talent_text_and_parameters(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            impl_audit.cmd_show("C", "diluc")
        text = output.getvalue()
        self.assertIn("Searing Onslaught", text)
        self.assertIn("param1", text)
        self.assertIn("逆焰之刃", text)
        self.assertIn("diluc", impl_audit.get_char_stats())

    def test_weapon_export_contains_bilingual_effects(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            impl_audit.cmd_show("W", "wolfs_gravestone")
        text = output.getvalue()
        self.assertIn("ATK", text)
        self.assertIn("攻击力", text)
        self.assertIn("wolfs_gravestone", impl_audit.get_weapon_stats())

    def test_artifact_export_contains_both_set_bonuses(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            impl_audit.cmd_show("A", "noblesse_oblige")
        text = output.getvalue()
        self.assertIn("[2pc]", text)
        self.assertIn("[4pc]", text)
        self.assertIn("元素爆发", text)


class ImplAuditPreviewTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.output = self.root / "output"

        def kit(preview, zh):
            word = ("预览" if preview else "正式") if zh else ("Preview" if preview else "Released")
            return {
                "name": word,
                "skills": [
                    {
                        "name": f"{slot}. {word}",
                        "descHtml": f"{word} description",
                        "details": [{"label": "伤害" if zh else "DMG", "template": "{param1:P}"}],
                    }
                    for slot in ("A", "E", "Q")
                ],
            }

        for lang in ("en", "zh"):
            self.write(
                f"character_5_{lang}.json",
                {entity: kit(False, lang == "zh") for entity in ("hero", "ordinary")},
            )
            self.write(
                f"character_beta_{lang}.json.gz",
                {entity: kit(True, lang == "zh") for entity in ("hero", "ordinary")},
            )
            self.write(
                f"artifact_{lang}.json", {"set": {"effect2": "ER20", "effect4": "Released25"}}
            )
            self.write(
                f"artifact_beta_{lang}.json.gz",
                {"set": {"effect2": "ER20", "effect4": "Preview30"}},
            )
        for preview in (False, True):
            self.write(
                "character_beta_stats.json.gz" if preview else "character_stats.json",
                {
                    entity: {
                        "element": "Hydro",
                        "weaponType": "Polearm",
                        "region": "Liyue",
                        "talent": {
                            slot: [[2 if preview else 1] for _ in range(15)]
                            for slot in ("A", "E", "Q")
                        },
                    }
                    for entity in ("hero", "ordinary")
                },
            )
        (self.root / "previewEnhancements.ts").write_text(
            'export const previewCharacterEnhancements: readonly string[] = ["hero"];\n'
            'export const previewArtifactEnhancements: readonly string[] = ["set"];\n',
            encoding="utf-8",
        )
        fixture = {
            "characters": [{"id": entity, "rarity": 5} for entity in ("hero", "ordinary")],
            "artifacts": [{"id": "set", "rarity": 5}],
        }
        replacements = patch.multiple(
            impl_audit,
            GAME_DIR=self.root,
            DATA_DIR=self.output,
            CHAR_EN_PATHS=[
                self.root / "character_5_en.json",
                self.root / "character_beta_en.json.gz",
            ],
            CHAR_ZH_PATHS=[
                self.root / "character_5_zh.json",
                self.root / "character_beta_zh.json.gz",
            ],
            CHAR_STATS_PATH=self.root / "character_stats.json",
            CHAR_BETA_STATS_PATH=self.root / "character_beta_stats.json.gz",
            _CHAR_STATS_CACHE=None,
            _EXTRACTED_DATACache=fixture,
        )
        replacements.start()
        self.addCleanup(replacements.stop)

    def write(self, name, value):
        payload = json.dumps(value, ensure_ascii=False).encode("utf-8")
        (self.root / name).write_bytes(gzip.compress(payload) if name.endswith(".gz") else payload)

    def run_cli(self, *arguments):
        output = io.StringIO()
        with (
            patch.object(sys, "argv", ["impl_audit.py", *arguments]),
            contextlib.redirect_stdout(output),
        ):
            impl_audit.main()
        if any(argument.startswith("--detail=") for argument in arguments):
            return output.getvalue()
        return next(self.output.glob("*.txt")).read_text(encoding="utf-8")

    def test_preview_character_text_and_detail_use_the_same_selected_source(self):
        released = self.run_cli("show", "C", "hero")
        preview = self.run_cli("show", "C", "hero", "--preview")
        self.assertIn("Released description", released)
        self.assertNotIn("Preview description", released)
        self.assertIn("Preview description", preview)
        self.assertIn("100%", self.run_cli("show", "C", "hero", "--detail=Q10"))
        self.assertIn("200%", self.run_cli("show", "C", "hero", "--preview", "--detail=Q10"))
        self.assertIn("100%", self.run_cli("show", "C", "hero", "--detail=Q10"))
        chinese = self.run_cli("showzh", "C", "hero", "--preview")
        self.assertIn("预览", chinese)
        self.assertNotIn("Preview description", chinese)
        detail = self.run_cli("showzh", "C", "hero", "--preview", "--detail=Q10")
        self.assertIn("伤害: 200%", detail)
        self.assertNotIn("DMG", detail)

    def test_unlisted_preview_duplicates_cannot_override_released_data(self):
        preview = self.run_cli("show", "C", "ordinary", "--preview")
        self.assertIn("Released description", preview)
        self.assertNotIn("Preview description", preview)
        self.assertIn("100%", self.run_cli("show", "C", "ordinary", "--preview", "--detail=Q10"))

    def test_preview_artifact_changes_only_with_explicit_opt_in(self):
        self.assertIn("Released25", self.run_cli("show", "A", "set"))
        self.assertIn("Preview30", self.run_cli("show", "A", "set", "--preview"))

    def test_missing_declared_preview_text_and_stats_fail_instead_of_falling_back(self):
        self.write("character_beta_en.json.gz", {})
        with self.assertRaisesRegex(ValueError, "Missing declared preview data"):
            impl_audit.load_char_kits("hero", preview=True)
        self.write("character_beta_stats.json.gz", {})
        with self.assertRaisesRegex(ValueError, "Missing declared preview data"):
            impl_audit.get_char_stats(preview_id="hero")

    def test_missing_declared_talent_parameter_never_renders_zero(self):
        self.write("character_beta_stats.json.gz", {"hero": {"talent": {"Q": [[]] * 15}}})
        with (
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaisesRegex(ValueError, "Missing preview parameters"),
        ):
            impl_audit.cmd_detail("hero", "Q10", preview=True)


if __name__ == "__main__":
    unittest.main()
