"""Audit recent uploads separately for declared tracks and readable Chinese captions."""

import argparse
import datetime as dt
import html
import re
import subprocess
import time

from bili_session import authenticated, load, location
from bili_tracks import authors, captions, metadata
from guide_media import CACHE, read, save


def recent(mid, reuse):
    file = CACHE / f"recent-{mid}.json"
    if not reuse or not file.exists():
        import bilibili_api as b

        listing = b.sync(b.user.User(mid).get_videos())["list"]["vlist"]
        save(
            file,
            [{k: v[k] for k in ("bvid", "title", "created", "mid", "aid")} for v in listing[:10]],
        )
    videos = read(file)
    if not videos or any(
        v["mid"] != mid or not re.fullmatch("BV[a-zA-Z0-9]{10}", v["bvid"]) for v in videos
    ):
        raise ValueError("invalid listing")
    return sorted(videos, key=lambda v: v["created"], reverse=True)


def report(file, results):
    lines = [
        "# B 站近期投稿中文字幕实测",
        "",
        f"运行时间 {dt.datetime.now().astimezone().isoformat(timespec='minutes')} · {'已登录' if file.stem == 'signed' else '匿名'}",
        "按发布时间取各账号最近 10 条投稿的第一分 P，含其他游戏。成功须读到非空、带时间戳的中文字幕。时间范围只展示首尾，不保证中间无漏句。",
        "",
    ]
    for mid, name in authors():
        videos = [v for v in results if v["mid"] == mid]
        if not videos:
            continue
        n = sum(bool(v["count"]) for v in videos)
        lines.extend(
            [
                f"## {name} {n}/{len(videos)}（{n / len(videos):.0%}）",
                "",
                "|日期|视频|字幕来源或状态|条数|起止秒 / 时长|",
                "|---|---|---|---:|---|",
            ]
        )
        for v in videos:
            label = v.get("track") or ("有轨未读到正文" if v.get("declared") else "读取未确认")
            text = html.escape(v["title"]).translate(
                str.maketrans({"|": "｜", "[": "［", "]": "］", "\\": "＼", "\n": " "})
            )
            t = f"{v['first']:.1f}–{v['last']:.1f} / {v['duration']}" if v["count"] else "—"
            lines.append(
                f"|{v['date']}|[{text}](https://www.bilibili.com/video/{v['bvid']}/)|{label}|{v['count']}|{t}|"
            )
        lines.append("")
    file.with_suffix(".md").write_text("\n".join(lines), encoding="utf8")


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--anonymous", action="store_true")
    cli.add_argument("--reuse-list", action="store_true")
    cli.add_argument("--resume", action="store_true")
    args = cli.parse_args()
    if not args.anonymous and not location().exists():
        cli.error("请先运行 bili_session.py login 或加 --anonymous")
    session = None if args.anonymous else load()
    if session and not authenticated(session):
        raise SystemExit("登录失效")
    file = CACHE / ("anonymous.json" if args.anonymous else "signed.json")
    prior = {r["bvid"]: r for r in read(file)} if args.resume and file.exists() else {}
    samples = [
        (mid, name, video) for mid, name in authors() for video in recent(mid, args.reuse_list)
    ]
    results = []
    for mid, name, video in samples:
        bv = video["bvid"]
        row = dict(
            video,
            author=name,
            date=dt.datetime.fromtimestamp(video["created"], dt.timezone(dt.timedelta(hours=8)))
            .date()
            .isoformat(),
        )
        if prior.get(bv, {}).get("count"):
            results.append(prior[bv])
            continue
        try:
            info = metadata(bv)
            if info["owner"]["mid"] != mid or info["aid"] != video["aid"]:
                raise ValueError("wrong author")
            cid = info["pages"][0]["cid"]
            row.update(cid=cid, duration=info["pages"][0]["duration"], parts=len(info["pages"]))
            data = captions(bv, info["aid"], cid, session, refresh=True)
            rows = data.pop("body")
            row.update(data, count=len(rows))
            if rows:
                row.update(first=rows[0]["from"], last=rows[-1]["to"])
        except (OSError, ValueError, LookupError, TypeError, subprocess.SubprocessError) as e:
            row.update(issues=[["video", type(e).__name__]], count=0)
        results.append(row)
        remaining = [prior[v["bvid"]] for _, _, v in samples[len(results) :] if v["bvid"] in prior]
        save(file, results + remaining)
        print(name, bv, row["count"], row["issues"], flush=True)
        time.sleep(1.2)
    save(file, results)
    report(file, results)
    if session and not authenticated(session):
        raise SystemExit("登录失效，复核结果")


if __name__ == "__main__":
    main()
