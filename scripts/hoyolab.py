"""Site-specific wiki field names and stable identifiers."""

import re

WEAPON_TYPE_MAP = {
    "Sword": "Sword",
    "Claymore": "Claymore",
    "Polearm": "Polearm",
    "Catalyst": "Catalyst",
    "Bow": "Bow",
    "单手剑": "Sword",
    "双手剑": "Claymore",
    "长柄武器": "Polearm",
    "法器": "Catalyst",
    "弓": "Bow",
}
STAT_MAP = {
    "CRIT DMG": "cd",
    "CRIT Rate": "cr",
    "Elemental Mastery": "em",
    "Energy Recharge": "er",
    "ATK Percentage": "atk%",
    "HP Percentage": "hp%",
    "DEF Percentage": "def%",
    "Physical DMG Bonus": "phys%",
    "暴击伤害": "cd",
    "暴击率": "cr",
    "元素精通": "em",
    "元素充能效率": "er",
    "攻击力": "atk%",
    "生命值": "hp%",
    "防御力": "def%",
    "物理伤害加成": "phys%",
}
ARTIFACT_SUFFIX: dict[str, str] = {
    "flower": "",
    "plume": "2",
    "sands": "3",
    "goblet": "4",
    "circlet": "5",
}

IGNORE_KEYS = {
    "Name",
    "Region",
    "Source",
    "Type",
    "Secondary Attributes",
    "Version Released",
    "名称",
    "来源",
    "类型",
    "副属性",
    "版本发布",
}


def generate_id(name: str) -> str:
    """Generate a consistent ID from character name"""
    slug = re.sub(r"[^a-z0-9_]", "", name.lower().replace(" ", "_"))
    # Preserve IDs already used in saved builds before their English release names.
    return {
        "epochal_advent": "artifact_15049",
        "empyrean_sojourn": "artifact_15050",
    }.get(slug, slug)
