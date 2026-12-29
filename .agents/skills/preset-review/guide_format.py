"""Project cited statements into nullable site fields. Never load build presets."""

import json
import re
from functools import lru_cache

from guide_media import ROOT, digest, read

# Curated, unambiguous aliases. Unknowns stay in the review queue.
ALIASES = {
    "characters": {
        "散兵": "wanderer",
        "冰神": "anastasya",
        "女皇": "anastasya",
        "安娜斯塔夏": "anastasya",
        "达尼卡": "danica",
        "木偶": "sandrone",
        "八重": "yae_miko",
        "神子": "yae_miko",
        "草神": "nahida",
        "雷神": "raiden_shogun",
        "芙芙": "furina",
        "水神": "furina",
        "万叶": "kaedehara_kazuha",
        "绫华": "kamisato_ayaka",
        "绫人": "kamisato_ayato",
        "冰主": "traveler_cryo",
        "莱欧": "wriothesley",
        "珐姐": "faruzan",
        "班爷": "bennett",
    },
    "artifacts": {
        "千岩": "tenacity_of_the_millelith",
        "炉火": "heart_of_the_furnace",
        "幻灭": "disenchantment_in_deep_shadow",
        "肇史": "artifact_15049",
        "遥天": "artifact_15050",
        "剧团": "golden_troupe",
        "绝缘": "emblem_of_severed_fate",
        "楼阁": "desert_pavilion_chronicle",
        "沙楼": "desert_pavilion_chronicle",
        "风套": "viridescent_venerer",
        "追忆": "shimenawas_reminiscence",
        "余响": "echoes_of_an_offering",
        "宗室": "noblesse_oblige",
        "猎人套": "marechaussee_hunter",
        "草套": "deepwood_memories",
        "饰金": "gilded_dreams",
        "乐团": "wanderers_troupe",
        "角斗士": "gladiators_finale",
        "魔女套": "crimson_witch_of_flames",
        "晨星": "aubade_of_morningstar_and_moon",
        "纺月": "silken_moons_serenade",
        "沙楼套": "desert_pavilion_chronicle",
        "翠绿": "viridescent_venerer",
        "平雷": "thundersoother",
        "如雷": "thundering_fury",
        "少女套": "maiden_beloved",
    },
    "weapons": {
        "讨龙": "thrilling_tales_of_dragon_slayers",
        "流浪乐章": "the_widsith",
        "四风": "lost_prayer_to_the_sacred_winds",
    },
}
STATS = {
    "atk%": "攻击 攻击力 大攻击 攻 百分比攻击 百分比攻击力",
    "hp%": "生命 生命值 大生命 生 血",
    "def%": "防御 防御力 大防御 防",
    "cr": "暴击 暴击率 暴率 爆率",
    "cd": "暴伤 爆伤 暴击伤害",
    "er": "元素充能效率 元素充能 充能 充能效率",
    "em": "元素精通 精通",
    "heal%": "治疗 治疗加成",
    "phys%": "物伤 物理伤害 物理伤害加成 物理属性伤害加成",
    "atk": "小攻击",
    "hp": "小生命",
    "def": "小防御",
    **{
        k + "%": f"{v}伤 {v}元素伤害 {v}伤加成 {v}元素伤害加成 {v}属性伤害加成 {v}属性伤害"
        for k, v in zip(
            ["cryo", "pyro", "electro", "hydro", "geo", "anemo", "dendro"],
            "冰火雷水岩风草",
            strict=True,
        )
    },
}
SLOTS = {
    "sands": {"hp%", "atk%", "def%", "er", "em"},
    "goblet": {s for s in STATS if s.endswith("%") and s != "heal%"} | {"em"},
    "circlet": {"hp%", "atk%", "def%", "em", "heal%", "cr", "cd"},
    "substats": {"hp%", "atk%", "def%", "em", "er", "cr", "cd", "hp", "atk", "def"},
}
GRADES = {
    "首选": "preferred",
    "推荐": "recommended",
    "条件": "situational",
    "过渡": "fallback",
    "不推荐": "discouraged",
    "未评级": "unrated",
}
WORDS = {
    "不推荐": r"不推荐|不建议|不要用|不值得|别带|不考虑|不适合|不太推荐",
    "过渡": r"过渡|凑合|下位|暂用|暂代|替代|没刷|不想刷|没有.+可以|先用|平替|将就",
    "条件": r"仅|只有|只在|特定|特殊|如果|前提|限定|情况下|才推荐|才考虑|才用",
    "首选": r"最强|最优|首推|强推|强烈推荐|非常推荐|最推荐|首选|第一选择|毕业首选|优先选",
    "推荐": r"推荐|建议|适合|优选|可以选|可选",
}
EMPTY = {"", "无", "不详", "未指定", "未提及", "未知", "null", "未说明", "未提到", "?", "？"}


@lru_cache
def catalogs():
    generated = ROOT / "src/generated"
    raw = (generated / "translations/i18n-game.ts").read_text(encoding="utf8")
    terms = json.loads(raw[raw.index("{") : raw.rindex("}") + 1])
    names = {}
    for kind, aliases in ALIASES.items():
        names[kind] = {v["zh"]: k for k, v in terms[kind].items()}
        names[kind].update({k: v for k, v in aliases.items() if v in terms[kind]})
    half = {}
    for line in (generated / "catalog/resources.ts").read_text(encoding="utf8").splitlines():
        if '"setIds":' in line:
            row = json.loads(line.strip().rstrip(","))
            for item in row["setIds"]:
                half[item] = row["id"]
    return (
        names,
        half,
        read(generated / "catalog/character_stats.json"),
        read(generated / "catalog/weapon_stats.json"),
    )


def compact(s):
    return re.sub(r"\s+", "", str(s or ""))


def lookup(kind, raw, text, issues):
    value = compact(raw)
    if value in EMPTY:
        return None
    names = catalogs()[0][kind]
    options = [value]
    if kind == "artifacts":
        options.append(re.sub(r"^(?:四件套?|4件套?|4|四)|(?:四件套?|4件套?|套|4|四)$", "", value))
    for name in options:
        if name in names and name in text:
            return names[name]
    issues.append(f"{kind} 未对上原文或目录 {value[:40]}")
    return None


def equipment(item, who, text, issues):
    weapon = lookup("weapons", item.get("weapon"), text, issues)
    _, half, characters, weapons = catalogs()
    if weapon and (not who or characters[who]["weaponType"] != weapons[weapon]["type"]):
        issues.append("武器与角色不匹配")
        weapon = None
    raw = compact(item.get("set"))
    parts = re.split(r"[+＋]", raw)
    if len(parts) == 2:
        stats = {
            "攻击": "atk%-18",
            "攻击力": "atk%-18",
            "精通": "em-80",
            "充能": "er-20",
            "生命": "hp%-20",
        }
        ids = []
        for part in parts:
            name = re.sub(r"^[2两二](件套?)?|[2两二](件套?)?$", "", part)
            if name in stats and name in text:
                ids.append(stats[name])
            else:
                ids.append(half.get(lookup("artifacts", name, text, issues)))
        if all(ids) and re.search(r"[2二两].*[+＋·,，].*[2二两]", text):
            return weapon, {"halfSetIds": ids}, "2pc+2pc"
        issues.append("两件套组合待确认")
        return weapon, None, None
    key = lookup("artifacts", raw, text, issues)
    if not key:
        return weapon, None, None
    explicit = any(
        re.search(rf"(?:四件套?|4件套?|4){re.escape(n)}|{re.escape(n)}(?:四件套?|4件套?|4)", text)
        for n, k in catalogs()[0]["artifacts"].items()
        if k == key
    )
    return weapon, {"setId": key}, "4pc" if explicit else None


def main_stats(row, slot, text, issues):
    found = []
    values = row.get(slot) or []
    if isinstance(values, str):
        values = re.split("[/、或]", values)
    if not isinstance(values, list):
        issues.append(f"无法识别 {slot}")
        return []
    for value in values:
        v = compact(value)
        if v in EMPTY:
            continue
        keys = [k for k, names in STATS.items() if v in names.split() and v in text]
        if v in ("双爆", "双暴") and v in text:
            keys = ["cd", "cr"]
        if not keys or not set(keys) <= SLOTS[slot]:
            issues.append(f"{slot} 待核对 {v[:30]}")
            continue
        for key in keys:
            if key not in found:
                found.append(key)
    return [{"stat": k, "weight": None} for k in found]


def grade(row, text, issues):
    text = row.get("clause") or text
    requested = row.get("grade", "未评级")
    matches = [g for g, p in WORDS.items() if re.search(p, text)]
    if "不推荐" in matches and requested != "不推荐":
        issues.append("同段存在否定语气")
        return "unrated"
    if requested not in matches:
        if requested != "未评级":
            issues.append("评级缺少直接措辞")
        return "unrated"
    if requested in ("推荐", "首选") and ("过渡" in matches or "条件" in matches):
        issues.append("同段含条件或过渡语气")
        return "unrated"
    return GRADES[requested]


def normalize(row, cue, source):
    t, channel, raw = cue
    text = compact(raw)
    issues = []
    condition = compact(row.get("condition")).strip("。；，,;！!")
    if condition in EMPTY:
        condition = None
    elif condition not in text:
        issues.append("条件未逐字匹配")
        condition = None
    record = {"grade": grade(row, text, issues), "condition": condition, "issues": issues}
    if "team" in row:
        group = row["team"]
        if not isinstance(group, list) or len(group) > 4:
            return None
        team = {"characters": [], "weapons": [], "artifacts": []}
        for member in group + [None] * (4 - len(group)):
            item = member if isinstance(member, dict) else {"who": member}
            who = lookup("characters", item.get("who"), text, issues)
            if who and who in team["characters"]:
                return None
            weapon, artifact, _ = equipment(item, who, text, issues) if who else (None, None, None)
            team["characters"].append(who)
            team["weapons"].append(weapon)
            team["artifacts"].append(artifact)
        if sum(bool(c) for c in team["characters"]) < 2:
            return None
        record["team"] = team
    else:
        who = lookup("characters", row.get("who"), text, issues)
        if not who and not row.get("_fragment"):
            return None
        weapon, artifact, composition = equipment(row, who, text, issues)
        build = {
            "characterId": who,
            "composition": composition,
            "artifactSet": None,
            "halfSet1": None,
            "halfSet2": None,
        }
        if artifact:
            build["artifactSet"] = artifact.get("setId")
            if "halfSetIds" in artifact:
                build["halfSet1"], build["halfSet2"] = artifact["halfSetIds"]
        for slot in SLOTS:
            build[slot if slot == "substats" else slot + "Weights"] = main_stats(
                row, slot, text, issues
            )
        if not (
            weapon
            or artifact
            or any(
                build[k] for k in ("substats", "sandsWeights", "gobletWeights", "circletWeights")
            )
        ):
            return None
        record.update(build=build, weapon=weapon)
    key = "team" if "team" in record else "build"
    stable = json.dumps(
        [source["id"], {k: v for k, v in record.items() if k != "issues"}],
        sort_keys=True,
        ensure_ascii=False,
    )
    record[key]["id"] = "video-" + digest(stable.encode())[:16]
    evidence = {"cue": row["at"], "second": t, "channel": channel}
    if source.get("url"):
        evidence["url"] = source["url"] + "&t=" + str(int(t))
    record["evidence"] = [evidence]
    return record
