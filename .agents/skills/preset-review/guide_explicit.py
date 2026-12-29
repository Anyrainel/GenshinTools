"""Second pass for literal statements that a small local model can skip."""

import re
from functools import lru_cache

from guide_format import STATS, WORDS, catalogs, compact


@lru_cache
def pattern(kind):
    names = sorted(catalogs()[0][kind], key=len, reverse=True)
    return re.compile("|".join(map(re.escape, names)))


def find(kind, text):
    matches = []
    for m in pattern(kind).finditer(text):
        name = m[0]
        if (
            kind == "artifacts"
            and name in ("千岩", "宗室")
            and re.match("长枪|古剑|长剑|大剑|秘法录|猎枪|长弓", text[m.end() :])
        ):
            continue
        if kind == "characters" and name == "流浪者" and text[m.end() :].startswith("的经验"):
            continue
        matches.append(m)
    return matches


def literal_grade(text):
    for g, regex in WORDS.items():
        if re.search(regex, text):
            return g
    return "未评级"


def separate_options(text):
    # Distinguish "A首选甲，没刷可用乙过渡" from one rating for both sets.
    clauses = re.split("[，,]", text)
    people = {m[0] for m in find("characters", text)}
    if len(people) != 1 or len(clauses) < 2:
        return
    subject = next(iter(people))
    for kind, key in [("artifacts", "set"), ("weapons", "weapon")]:
        matches = [(c, find(kind, c)) for c in clauses]
        if sum(bool(items) for _, items in matches) < 2:
            continue
        for clause, items in matches:
            if len(items) == 1 and literal_grade(clause) != "未评级":
                yield {
                    "who": subject,
                    key: items[0][0],
                    "literal": text,
                    "grade": literal_grade(clause),
                    "clause": clause,
                    **explicit_stats(clause),
                }


def gear_for(who, text):
    # Require a local grammatical link, never copy a general build onto the team.
    m = re.search(
        re.escape(who)
        + r"(?:则|可以|推荐|优先|建议|最好|要|可|来|负责|用|穿|携带|带|使用|选择|拿|装备|配|[（(：:])+",
        text,
    )
    item = {"who": who}
    if not m:
        return item
    local = re.split(r"[，。；;、+（）)]", text[m.end() :])[0]
    for kind, key in [("weapons", "weapon"), ("artifacts", "set")]:
        matches = find(kind, local)
        if len(matches) == 1:
            item[key] = matches[0][0]
    return item


STAT = "|".join(
    map(
        re.escape,
        sorted(
            {word for words in STATS.values() for word in words.split()} | {"双暴", "双爆"},
            key=len,
            reverse=True,
        ),
    )
)


def explicit_stats(text):
    fields = {}
    for slot, word in [("sands", "沙"), ("goblet", "杯"), ("circlet", "头|冠")]:
        values = re.findall(rf"({STAT})(?:{word})", text)
        label = {"sands": "时之[砂沙]|沙：", "goblet": "空之杯|杯：", "circlet": "理之冠|头："}[
            slot
        ]
        values += re.findall(
            rf"(?:{label})[：:]?(?:主词条)?(?:优先|选择|考虑|推荐|用|带)?({STAT})", text
        )
        if values:
            fields[slot] = values
    main = re.search(rf"主(?:词条|属性)[：:]*({STAT})[、,，/]*({STAT})[、,，/]*({STAT})", text)
    if main:
        fields.update(zip(["sands", "goblet", "circlet"], main.groups(), strict=True))
    sub = re.search(r"(?:副词条|副属性|有效词条)([^。；]{0,45})", text)
    if sub:
        values = [v for v in re.findall(STAT, sub[1]) if len(v) > 1]
        if values:
            fields["substats"] = values
    return fields


def card_items(i, line):
    # Labels delimit fields, semicolons in a card do not change the subject.
    match = re.search(r"角色：([^ ]+)", line)
    if not match or match[1] not in catalogs()[0]["characters"]:
        return
    row = {
        "at": i,
        "who": match[1],
        "literal": compact(line),
        "grade": "未评级",
        **explicit_stats(compact(line)),
    }
    value = re.search(r"套装：(.*?)(?: 主词条：| 备注：|$)", line)
    if not value:
        yield row
        return
    emitted = False
    for choice in re.split(r"or|或者|或|/|、", compact(value[1])):
        name = choice.split("：")[-1]
        pieces = re.split(r"[+＋·,，]", name)
        if len(pieces) == 2 and all(re.fullmatch(r".+2件套?", p) for p in pieces):
            yield {**row, "set": "+".join(pieces)}
            emitted = True
        elif len(pieces) == 1:
            single = re.match(r"^(.+?)(?:4件套?|四件套?|$)", name)
            if single and single[1] in catalogs()[0]["artifacts"]:
                yield {**row, "set": single[1]}
                emitted = True
    if not emitted:
        yield row


def explicit(cues):
    for i, (_, kind, line) in enumerate(cues):
        if kind == "card":
            yield from card_items(i, line)
            continue
        for text in re.split(r"[。！？；;]", compact(line)):
            if not text:
                continue
            people = list(dict.fromkeys(m[0] for m in find("characters", text)))
            if not people:
                fields = explicit_stats(text)
                sets = find("artifacts", text)
                if len(sets) == 1 and re.search(r"套|带|穿|选|推荐", text):
                    fields["set"] = sets[0][0]
                if fields:
                    yield {
                        "at": i,
                        "_fragment": True,
                        "literal": text,
                        "grade": literal_grade(text),
                        **fields,
                    }
                continue
            if (
                2 <= len(people) <= 4
                and re.search(r"队伍|配队|阵容|队友|组队|搭配|组合|带上|加入|\+", text)
                and not re.search("或|换成|替换|二选一|还是|对比|换下|替代", text)
            ):
                members = [gear_for(p, text) for p in people]
                yield {"at": i, "team": members, "grade": literal_grade(text), "literal": text}
            if len(people) > 1:
                for p in people:
                    gear = gear_for(p, text)
                    if len(gear) > 1:
                        yield {"at": i, **gear, "grade": "未评级", "literal": text}
                continue
            who = people[0]
            variants = list(separate_options(text))
            if variants:
                for variant in variants:
                    yield {"at": i, **variant}
                continue
            stats = explicit_stats(text)
            sets = find("artifacts", text)
            weapons = find("weapons", text)
            pair = re.search(
                r"([2两二][\u4e00-\u9fff]{1,12}[+＋][2两二][\u4e00-\u9fff]{1,12})", text
            )
            if pair:
                yield {
                    "at": i,
                    "who": who,
                    "set": pair[1],
                    "grade": literal_grade(text),
                    "literal": text,
                    **stats,
                }
                continue
            if (
                len(sets) > 1
                or len(weapons) > 1
                or re.search("替换|对比|差距|等于|不如|优于|大于", text)
            ):
                continue
            if not (
                stats
                or (sets or weapons)
                and re.search("推荐|首选|优先|选择|建议|穿|带|可用|套|过渡|下位|用|拿|配装", text)
            ):
                continue
            row = {"at": i, "who": who, "grade": literal_grade(text), "literal": text, **stats}
            if sets:
                row["set"] = sets[0][0]
            if weapons:
                row["weapon"] = weapons[0][0]
            yield row
