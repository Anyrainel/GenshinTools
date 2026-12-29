"""Extract attributed video observations, never editable presets."""

import argparse
import hashlib
import json
import math
import re
from contextlib import nullcontext
from itertools import chain
from pathlib import Path

from guide_explicit import explicit, find, gear_for, literal_grade
from guide_format import GRADES, STATS, catalogs, compact, normalize
from guide_media import (
    CACHE,
    bili,
    images,
    preview_frames,
    save,
    subtitles,
    transcribe,
    video_frames,
)
from guide_model import server
from guide_scan import extract_items, frame_text


def file_id(file):
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def scan_groups(frames, groups):
    from guide_icons import detect, grids

    labels = {v: k for k, v in reversed(list(catalogs()[0]["characters"].items()))}
    for second, raw in frames:
        if raw is not None:
            for grid in grids(detect(raw)):
                names = [labels.get(p[3]) for p in grid]
                if all(names):
                    groups.append((second, names))
        yield second, raw


def annotate(row, text):
    # Prefer an unambiguous literal phrase over the model's interpretation.
    if "team" in row:
        # A teammate's weapon recommendation must not grade the team itself.
        scope = re.split(r"[,，。；;](?=[^，,。；;]{1,10}(?:带|拿|装备|武器|圣遗物|穿))", text)[0]
        row["grade"] = literal_grade(scope)
        row["clause"] = scope
    if not row.get("literal") and literal_grade(text) != "未评级":
        row["grade"] = literal_grade(row.get("clause") or text)
    if not row.get("condition") and row.get("grade") in ("过渡", "条件"):
        row["condition"] = (row.get("clause") or text)[:120]
    if "team" in row and isinstance(row["team"], list):
        members = []
        for member in row["team"]:
            name = member.get("who") if isinstance(member, dict) else member
            if not isinstance(name, str) or compact(name) not in text:
                members.append(member)
                continue
            members.append(gear_for(compact(name), text))
        row["team"] = members
    return row


def assemble(source, cues, proposals, groups, report):
    """Only project evidence-local claims. Keep rejected model guesses out of the dataset."""
    queue = []
    records = {}
    used = set()
    index = {}
    for t, names in groups:
        n = len(cues)
        cues.append([t, "portraits", " / ".join(names)])
        proposals.append({"at": n, "team": names, "grade": "未评级"})
    for literal, original in chain(
        ((True, x) for x in explicit(cues)), ((False, x) for x in proposals)
    ):
        row = dict(original)
        if not literal:
            row.pop("literal", None)
            row.pop("_fragment", None)
            row.pop("clause", None)
        start = row["at"]
        end = row.get("end", start)
        t, kind, _ = cues[start]
        cited = [i for i in range(start, end + 1) if cues[i][1] == kind]
        span = [cues[i] for i in cited]
        if len(span) > 1 and span[-1][0] - t > 40:
            queue.append([start, "跨来源或跨时段"])
            continue
        raw = row.get("literal") or " ".join(c[2] for c in span)
        if kind == "portraits" and "team" not in row:
            continue
        if (
            "team" in row
            and kind != "portraits"
            and not re.search(
                r"队伍|配队|阵容|队友|组队|搭配|组合|带上|加入|入队|一起|同队|组一队|[+＋]", raw
            )
        ):
            continue
        if (
            "team" not in row
            and not row.get("literal")
            and not re.search(
                r"圣遗物|套|配装|武器|词条|主属性|副属性|沙|杯|冠|头|推荐|用|带|佩戴|优先", raw
            )
        ):
            continue
        try:
            record = normalize(annotate(row, compact(raw)), (t, kind, raw), source)
        except (TypeError, KeyError, ValueError):
            record = None
        if not record:
            report["unmatched"] = report.get("unmatched", 0) + 1
            continue
        key = "team" if "team" in record else "build"
        payload = record[key]
        if kind == "card":
            record["issues"].append("表格识别结果需复核原图")
        if row.get("_fragment"):
            record["issues"].append("未明确角色")
        if kind == "portraits":
            record["issues"].append("仅识别到头像分组，需确认语境")
        if end != start:
            record["evidence"][0]["endCue"] = end
        if record["issues"] and kind != "portraits":
            queue.append([start, " / ".join(record["issues"])])
            # Do not expose a partly matched hallucination as a full recommendation.
            if any("原文或目录" in note or "不匹配" in note for note in record["issues"]):
                continue
        if key == "team":
            people = tuple(payload["characters"])
        else:
            people = (payload["characterId"],)
        token = (key, start, people)
        if token in index and not row.get("literal"):
            prior = index[token]
            if (
                key == "build"
                and prior["build"]["artifactSet"] == payload["artifactSet"]
                and prior["weapon"] == record["weapon"]
                and prior["grade"] != "unrated"
                and not record["condition"]
            ):
                continue
            if prior[key] == payload and record["grade"] == prior["grade"]:
                continue
            if (
                key == "team"
                and prior["team"]["characters"] == payload["characters"]
                and not record["condition"]
            ):
                continue
        index[token] = record
        used.update(cited)
        if payload["id"] in records:
            existing = records[payload["id"]]
            if record["evidence"][0] not in existing["evidence"]:
                existing["evidence"].extend(record["evidence"])
        else:
            records[payload["id"]] = record
    for i, (_, _, text) in enumerate(cues):
        if i not in used and (
            re.search(r"沙漏|圣遗物|武器|配队|阵容|词条|推荐|套装|毕业|过渡|阵容|[杯冠]|组队", text)
            or find("artifacts", text)
            or find("weapons", text)
        ):
            queue.append([i, "涉及配装或配队，未形成可引用条目"])
    builds = []
    teams = []
    fragments = []
    for record in sorted(records.values(), key=lambda r: r["evidence"][0]["second"]):
        if "team" in record:
            teams.append(record)
        elif record["build"]["characterId"] is None:
            fragments.append(record)
        else:
            builds.append(record)
    report["cues"] = len(cues)
    report["reviewCues"] = sorted({i for i, _ in queue})
    data = {
        "schema": "ggartifact.video.v1",
        "source": source,
        "coverage": report,
        "builds": builds,
        "teams": teams,
        "unassigned": fragments,
    }
    return data, sorted(set(map(tuple, queue)))


def summary(data):
    names = {v: k for table in catalogs()[0].values() for k, v in reversed(list(table.items()))}
    grades = {v: k for k, v in GRADES.items()}

    def label(key):
        return names.get(key, key) or "—"

    def clean(text):
        return re.sub(r"[<>\[\]()\n\r|*!`#\\]", " ", text)[:160]

    coverage = data["coverage"]
    rows = [
        "# " + clean(data["source"]["title"]),
        "",
        "视频提取草稿，未人工核实。空位表示缺少直接证据。",
    ]
    rows.extend("- " + clean(w) for w in coverage["warnings"])
    rows.append(
        f"- 已采样 {coverage['sampled']} 帧，字幕或转写 {coverage['speechCues']} 条，待核对 {len(coverage['reviewCues'])} 个片段，异常 {len(coverage['failures'])} 处。"
    )
    for field, title in [
        ("builds", "角色配装与武器"),
        ("teams", "配队"),
        ("unassigned", "角色未确定的片段"),
    ]:
        rows.extend(["", f"## {title}（{len(data[field])}）", ""])
        for record in data[field]:
            ref = record["evidence"][0]
            t = int(ref["second"])
            time = f"{t // 60}:{t % 60:02}"
            if ref.get("url"):
                time = f"[{time}]({ref['url']})"
            if field == "teams":
                team = record["team"]
                parts = []
                for who, weapon, artifact in zip(
                    team["characters"], team["weapons"], team["artifacts"], strict=True
                ):
                    gear = []
                    if weapon:
                        gear.append(label(weapon))
                    if artifact:
                        gear.append(
                            label(artifact["setId"])
                            if "setId" in artifact
                            else "+".join(artifact["halfSetIds"])
                        )
                    parts.append(label(who) + ("（" + "、".join(gear) + "）" if gear else ""))
                line = " + ".join(parts)
            else:
                b = record["build"]
                artifact = (
                    label(b["artifactSet"])
                    if not b["halfSet1"]
                    else b["halfSet1"] + "+" + b["halfSet2"]
                )
                line = (
                    f"{label(b['characterId'])} · 套装 {artifact} · 武器 {label(record['weapon'])}"
                )
                for slot, word in [
                    ("sandsWeights", "沙"),
                    ("gobletWeights", "杯"),
                    ("circletWeights", "头"),
                    ("substats", "副词条"),
                ]:
                    value = "/".join(STATS[s["stat"]].split()[0] for s in b[slot]) or "—"
                    line += f" · {word} {value}"
            cond = clean(record["condition"] or "")
            rows.append(f"- {time} **{grades[record['grade']]}**　{line}　{cond}")
    return "\n".join(rows) + "\n"


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("video", nargs="?", help="BV号或带分P的B站链接")
    cli.add_argument("--media", type=Path, help="本地视频或音频")
    cli.add_argument("--subs", type=Path, help="带时间戳的本地字幕")
    cli.add_argument("--title")
    cli.add_argument("--interval", type=float, default=2)
    cli.add_argument("--online", action="store_true", help="读取新版 B 站字幕，可复用本机扫码登录")
    cli.add_argument("--refresh", action="store_true")
    cli.add_argument("--no-frames", action="store_true")
    cli.add_argument("--cards", action="store_true", help="单独放大分析持续多帧的配装卡")
    cli.add_argument("--literal-only", action="store_true", help="仅匹配明确文字，跳过模型和画面")
    args = cli.parse_args()
    if not (args.video or args.media or args.subs) or not 0.25 <= args.interval <= 60:
        cli.error("请提供 BV 号、本地视频或字幕，采样间隔 0.25 至 60 秒")
    data = {}
    if args.video:
        folder, source, data = bili(
            args.video, args.refresh, args.online and not (args.subs or args.media)
        )
    else:
        file = args.media or args.subs
        key = "local-" + file_id(file)[:20]
        folder = CACHE / key
        source = {"id": key, "title": args.title or file.stem}
    folder.mkdir(parents=True, exist_ok=True)
    report = {
        "verifiedComplete": False,
        "warnings": list(data.get("warnings", [])),
        "failures": [],
        "sampled": 0,
        "processed": 0,
        "mode": "literal" if args.literal_only else "local-model",
    }
    if args.media:
        source["mediaSha256"] = file_id(args.media)
    if args.subs:
        lines = subtitles(args.subs)
        source["subtitleSha256"] = file_id(args.subs)
        channel = "subtitle"
    elif args.media:
        channel = "asr"
        lines = transcribe(args.media, folder / ("asr-" + source["mediaSha256"] + ".json"))
    else:
        channel = data.get("track") or "subtitle"
        lines = data.get("lines", [])
    cues = []
    for t, s in lines:
        if (
            not isinstance(t, (float, int))
            or not math.isfinite(t)
            or t < 0
            or not isinstance(s, str)
        ):
            raise ValueError("无效字幕时间或内容")
        if t > source.get("duration", math.inf) + 2:
            raise ValueError("字幕超出当前分P，请核对版本")
        if s.strip():
            cues.append([t, channel, s.strip()])
    report["speech"] = channel if cues else None
    report["speechCues"] = len(cues)
    if not cues:
        report["warnings"].append("未获得口播或字幕，不能覆盖只在语音里出现的建议")
    report["visual"] = None
    frames = None
    if not (args.literal_only or args.no_frames):
        if args.media:
            frames = video_frames(args.media, args.interval)
            report.update(visual="local", sampleInterval=args.interval)
        elif data.get("shots"):
            frames = preview_frames(data["shots"], folder / "sheets")
            report.update(visual="previews", expectedFrames=len(data["shots"]["times"]))
    if not cues and frames is None:
        raise ValueError("无证据输入，请提供对应字幕或本地媒体")
    report["warnings"].append(
        "画面采样可能漏掉短镜头或误识别文字、头像" if frames is not None else "未检查画面"
    )
    groups = []
    proposals = []
    with nullcontext() if args.literal_only else server(folder) as infer:
        if frames is not None:
            try:
                if args.cards:
                    from guide_cards import card_text

                    report["mode"] = "cards"
                    report["warnings"].append(
                        "卡片模式只转录持续显示的表格，文字与角色名需回看核实"
                    )
                    cues.extend(card_text(scan_groups(images(frames), groups), infer, report))
                else:
                    cues.extend(frame_text(scan_groups(images(frames), groups), infer, report))
            except (OSError, RuntimeError, ValueError) as exc:
                report["failures"].append(["visual", type(exc).__name__])
            if report.get("expectedFrames", report["sampled"]) != report["sampled"]:
                report["warnings"].append("预览未全部读取")
        cues.sort(key=lambda cue: cue[0])
        if not cues and not groups:
            raise ValueError("没有可读材料，请检查来源和 runtime.log")
        if infer:
            # Keep consecutive captions contiguous even when the video has frame evidence.
            for visual in (False, True):
                ids = [
                    i for i, c in enumerate(cues) if c[1] != "card" and (c[1] == "frame") == visual
                ]
                for row in extract_items([cues[i] for i in ids], infer, report):
                    row["at"], row["end"] = ids[row["at"]], ids[row["end"]]
                    proposals.append(row)
    data, queue = assemble(source, cues, proposals, groups, report)
    if report.get("ambiguousCards"):
        save(folder / "ambiguous-cards.json", report.pop("ambiguousCards"))
        report["warnings"].append("两次识别角色不一致的卡片单列在视频目录 ambiguous-cards.json")
    out = (
        folder
        / "extract"
        / hashlib.sha256(
            json.dumps(
                [source, args.interval, args.no_frames, args.literal_only, report["speech"]],
                sort_keys=True,
            ).encode()
        ).hexdigest()[:12]
    )
    if args.cards:
        out = out / "cards"
    save(out / "evidence.json", cues)
    save(out / "review.json", queue)
    save(out / "video.json", data)
    (out / "summary.md").write_text(summary(data), encoding="utf8")
    print(out / "video.json")
    print(
        f"配装 {len(data['builds'])} · 配队 {len(data['teams'])} · 待核对片段 {len(report['reviewCues'])} · 处理异常 {len(report['failures'])}"
    )
    for warning in report["warnings"]:
        print(warning)


if __name__ == "__main__":
    main()
