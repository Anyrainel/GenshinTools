import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from extract import assemble, summary
from guide_media import subtitles
from guide_scan import extract_items


def project(lines, model=None, groups=None):
    data, _ = assemble(
        {"id": "fixture", "title": "示例"},
        [[i * 5, "subtitle", s] for i, s in enumerate(lines)],
        model or [],
        groups or [],
        {"failures": [], "warnings": [], "speechCues": len(lines), "sampled": 0},
    )
    return data


class Extraction(unittest.TestCase):
    def test_static_slide_survives_frame_deduplication(self):
        import cv2
        import numpy as np
        from guide_cards import representative

        raw = cv2.imencode(".jpg", np.zeros((64, 120, 3), dtype=np.uint8))[1].tobytes()
        frames = [(0, raw), (2, None), (4, None)]
        self.assertEqual(list(representative(frames, {"sampled": 0})), [(2, raw)])

    def test_card_semicolons_keep_subject_and_unclear_slot_stays_empty(self):
        data, _ = assemble(
            {"id": "demo"},
            [
                [
                    0,
                    "card",
                    "角色：迪卢克 套装：炽烈的炎之魔女4件 主词条：时之沙优先百分比攻击；空之杯优先火属性伤害加成",
                ]
            ],
            [],
            [],
            {},
        )
        b = data["builds"][0]["build"]
        self.assertEqual(b["sandsWeights"][0]["stat"], "atk%")
        self.assertEqual(b["gobletWeights"][0]["stat"], "pyro%")
        self.assertEqual(b["circletWeights"], [])

    def test_grade_on_teammate_weapon_is_not_a_team_grade(self):
        data = project(["配队流浪者、珐露珊、钟离、班尼特，钟离推荐带西风长枪。"])
        self.assertEqual(data["teams"][0]["grade"], "unrated")

    def test_repeated_model_and_literal_evidence(self):
        data = project(
            ["特殊情况下才推荐甘雨和申鹤组队。"],
            [{"at": 0, "team": ["甘雨", "申鹤"], "condition": "特殊情况下才推荐甘雨和申鹤组队。"}],
        )
        self.assertEqual(len(data["teams"]), 1)

    def test_every_character_and_nullable_slots(self):
        data = project(
            [
                "达妮卡后台首选千岩四件套，充能沙、攻击杯、攻击头。",
                "神里绫华用冰伤杯。",
                "八重神子不推荐用遥天奉翠华引。",
            ]
        )
        a, b, c = data["builds"]
        self.assertEqual(
            [a["grade"], b["grade"], c["grade"]], ["preferred", "unrated", "discouraged"]
        )
        self.assertEqual(a["build"]["composition"], "4pc")
        self.assertEqual(b["build"]["gobletWeights"], [{"stat": "cryo%", "weight": None}])
        self.assertEqual(b["build"]["sandsWeights"], [])
        self.assertIsNone(b["weapon"])
        self.assertIsNone(b["build"]["artifactSet"])
        self.assertIsNone(c["build"]["composition"])
        self.assertNotIn("minCons", a["build"])

    def test_separate_grades(self):
        records = project(
            [
                "安娜丝塔夏首选肇史之遗，没刷就先用幻灭套过渡。",
                "只有双雷时才推荐丽莎用宗室套。",
                "夜兰推荐绝缘四件套。",
            ]
        )["builds"]
        self.assertEqual(
            [r["grade"] for r in records], ["preferred", "fallback", "situational", "recommended"]
        )
        self.assertEqual(records[0]["build"]["artifactSet"], "artifact_15049")
        self.assertEqual(records[1]["build"]["artifactSet"], "disenchantment_in_deep_shadow")

    def test_team_is_not_default_gear(self):
        data = project(
            [
                "钟离推荐千岩套。",
                "配队首推流浪者、珐露珊、班尼特和钟离，钟离带西风长枪。",
                "特殊情况下才推荐甘雨和申鹤组队。",
                "砂糖和行秋组队过渡。",
            ]
        )
        a, b, c = data["teams"]
        self.assertEqual(a["team"]["weapons"], [None, None, None, "favonius_lance"])
        self.assertEqual(a["team"]["artifacts"], [None] * 4)
        self.assertEqual(b["team"]["characters"], ["ganyu", "shenhe", None, None])
        self.assertEqual(
            [a["grade"], b["grade"], c["grade"]], ["preferred", "situational", "fallback"]
        )
        self.assertIn("钟离（西风长枪）", summary(data))

    def test_invented_fields_and_uncited_team_are_not_published(self):
        data = project(
            ["达妮卡用千岩套", "散兵和珐露珊角色比较"],
            [
                {"at": 0, "who": "达妮卡", "set": "千岩套", "weapon": "天空之傲", "grade": "首选"},
                {"at": 1, "team": ["散兵", "珐露珊"]},
            ],
        )
        self.assertEqual(len(data["builds"]), 1)
        self.assertIsNone(data["builds"][0]["weapon"])
        self.assertEqual(data["teams"], [])

    def test_no_inferred_owner_and_duplicate_evidence(self):
        team = ["流浪者", "珐露珊", "行秋", "北斗"]
        data = project(["攻击沙、攻击杯"], groups=[(1, team), (4, team)])
        self.assertEqual(data["builds"], [])
        self.assertIsNone(data["unassigned"][0]["build"]["characterId"])
        self.assertEqual(len(data["teams"]), 1)
        self.assertEqual(data["teams"][0]["grade"], "unrated")
        self.assertEqual([e["second"] for e in data["teams"][0]["evidence"]], [1, 4])

    def test_two_pieces(self):
        a = project(["甘雨推荐2攻击+2精通。"])["builds"][0]["build"]
        self.assertEqual([a["halfSet1"], a["halfSet2"]], ["atk%-18", "em-80"])

    def test_multiple_windows_both_tasks_and_no_budget_truncation(self):
        calls = []

        def infer(prompt, text):
            calls.append(text)
            return {"items": []}

        cues = [[i, "subtitle", f"内容{i}"] for i in range(57)]
        list(extract_items(cues, infer, {"failures": []}))
        self.assertEqual(sum("内容56" in call for call in calls), 2)

    def test_subtitles(self):
        with TemporaryDirectory() as tmp:
            file = Path(tmp) / "example.srt"
            file.write_text("1\n00:01:02,000 --> 00:01:03,000\n达妮卡用千岩套", encoding="utf8")
            self.assertEqual(subtitles(file), [[62, "达妮卡用千岩套"]])


if __name__ == "__main__":
    unittest.main()
