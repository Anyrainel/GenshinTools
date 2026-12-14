import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from gen_char_info import detect_enlightened_aspects  # noqa: E402


class EnlightenedMetadataTests(unittest.TestCase):
    def test_unlock_clause_declares_one_or_both_traits(self):
        for clause, expected in (
            ("完成任务后，将成为启玄·洞阴角色。", ["ProfoundYin"]),
            (
                "完成任务后，将同时视为<color>显阳</color>与洞阴角色。",
                ["RadiantYang", "ProfoundYin"],
            ),
        ):
            with self.subTest(clause=clause):
                data = {"passives": [{"name": "启玄·咸临", "descHtml": clause}]}
                self.assertEqual(detect_enlightened_aspects(data), expected)

    def test_mentions_of_teammates_do_not_declare_owner_traits(self):
        data = {
            "passives": [
                {
                    "name": "启玄·咸临",
                    "descHtml": "完成任务后，将成为启玄·洞阴角色。队伍中显阳角色获得增益。",
                },
                {"name": "其他天赋", "descHtml": "显阳与洞阴角色获得增益。"},
            ]
        }
        self.assertEqual(detect_enlightened_aspects(data), ["ProfoundYin"])


if __name__ == "__main__":
    unittest.main()
