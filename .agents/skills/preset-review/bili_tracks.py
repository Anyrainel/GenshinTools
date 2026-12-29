"""Bilibili Chinese captions. Only return downloaded, usable timed rows."""

import json
import math
import re
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from bili_session import API, HOME, request
from google.protobuf import descriptor_pb2, descriptor_pool, message_factory
from google.protobuf.message import DecodeError
from guide_media import CACHE, read, save


def authors():
    js = "import {authors} from './bili.mjs'; console.log(JSON.stringify([...authors]))"
    return json.loads(
        subprocess.check_output(
            ["node", "--input-type=module", "-e", js], cwd=Path(__file__).parent
        )
    )


def schema():
    # Field numbers for /x/v2/subtitle/web/view, see ccBilly-aipm/bilibili-ai-subtitle.
    spec = descriptor_pb2.FileDescriptorProto(name="captions.proto", syntax="proto3")
    track = spec.message_type.add(name="Track")
    track.field.add(name="lan", number=3, type=9)
    track.field.add(name="url", number=5, type=9)
    data = spec.message_type.add(name="Data")
    data.field.add(name="tracks", number=3, type=11, type_name=".Track", label=3)
    response = spec.message_type.add(name="Response")
    response.field.add(name="data", number=1, type=11, type_name=".Data")
    return message_factory.GetMessageClass(
        descriptor_pool.DescriptorPool().Add(spec).message_types_by_name["Response"]
    )


Response = schema()


def decode(raw):
    response = Response.FromString(raw)
    if not response.HasField("data"):
        raise ValueError("unknown reply")
    return [(t.lan, t.url) for t in response.data.tracks]


def metadata(bv):
    if not re.fullmatch("BV[a-zA-Z0-9]{10}", bv):
        raise ValueError("invalid BV")
    payload = subprocess.check_output(
        ["curl.exe", "-qfsS", "--max-time", "15", API + "web-interface/view?bvid=" + bv],
        stderr=subprocess.DEVNULL,
    )
    info = json.loads(payload)["data"]
    if info["bvid"] != bv:
        raise ValueError("wrong video")
    return info


def tracks(bv, aid, cid, session, mode):
    ref = HOME + "video/" + bv + "/"
    if mode == "protobuf":
        params = {
            "oid": cid,
            "pid": aid,
            "context_ext": '{"video_type":1}',
            "type": 1,
            "cur_production_type": 0,
            "preferred_language": "ai-zh",
            "playlist_switch": 0,
        }
        raw, _ = request(API + "v2/subtitle/web/view", params, session, True, ref)
        return decode(raw)
    reply, _ = request(API + "player/v2", {"bvid": bv, "cid": cid}, session, referer=ref)
    return [(t["lan"], t.get("subtitle_url")) for t in reply["data"]["subtitle"]["subtitles"]]


def download(url):
    if not url:
        raise ValueError("missing subtitle URL")
    url = "https:" + url if url.startswith("//") else url
    u = urlsplit(url)
    if (
        u.scheme != "https"
        or not (u.hostname or "").endswith(".hdslb.com")
        or u.username
        or u.password
        or u.port
        or "\\" in u.netloc
    ):
        raise ValueError("unexpected subtitle destination")
    return validate(request(url)[0]["body"])


def player(bv, part, cid, session):
    result = subprocess.run(
        ["node", str(Path(__file__).with_name("bili_player.mjs"))],
        input=json.dumps({"bv": bv, "part": part, "cid": cid, "session": session}).encode(),
        capture_output=True,
        timeout=38,
        check=True,
    )
    rows = validate(json.loads(result.stdout))
    if not any(re.search("[一-鿿]", r["content"]) for r in rows):
        raise ValueError("unconfirmed language")
    return rows


def validate(body):
    rows = []
    for item in body:
        start, end, text = item["from"], item["to"], item["content"].strip()
        if not (math.isfinite(start) and math.isfinite(end) and 0 <= start < end):
            raise ValueError("invalid timing")
        if text:
            rows.append({"from": start, "to": end, "content": text})
    if not rows:
        raise ValueError("empty captions")
    return rows


def path(bv, cid):
    return CACHE / "captions" / f"{bv}-{cid}.json"


def captions(bv, aid, cid, session=None, refresh=False, part=1):
    file = path(bv, cid)
    if not refresh and file.exists():
        return read(file)
    issues = []
    declared = None
    for mode in ("protobuf", "legacy"):
        try:
            options = tracks(bv, aid, cid, session, mode)
        except (
            DecodeError,
            OSError,
            ValueError,
            LookupError,
            TypeError,
            subprocess.SubprocessError,
        ) as exc:
            issues.append([mode, type(exc).__name__, getattr(exc, "code", None)])
            continue
        for lang, url in sorted(options, key=lambda t: t[0].startswith("ai-")):
            if not lang.startswith(("zh", "ai-zh")):
                continue
            declared = lang
            if url and urlsplit(url).hostname == "subtitle.bilibili.com":
                continue
            try:
                rows = download(url)
            except (
                DecodeError,
                OSError,
                ValueError,
                LookupError,
                TypeError,
                subprocess.SubprocessError,
            ) as exc:
                issues.append([mode, lang, type(exc).__name__, getattr(exc, "code", None)])
                continue
            result = {
                "bv": bv,
                "cid": cid,
                "track": lang,
                "method": mode,
                "body": rows,
                "issues": issues,
            }
            save(file, result)
            return result
    try:
        rows = player(bv, part, cid, session)
    except (
        DecodeError,
        OSError,
        ValueError,
        LookupError,
        TypeError,
        subprocess.SubprocessError,
    ) as exc:
        issues.append(["player", type(exc).__name__])
        return {"body": [], "issues": issues, "declared": declared}
    result = {
        "bv": bv,
        "cid": cid,
        "track": "zh-player",
        "method": "player",
        "body": rows,
        "issues": issues,
        "declared": declared,
    }
    save(file, result)
    return result


if __name__ == "__main__":
    import argparse

    from bili_session import authenticated, load, location

    cli = argparse.ArgumentParser()
    cli.add_argument("bv")
    cli.add_argument("part", type=int)
    cli.add_argument("cid", type=int)
    cli.add_argument("--refresh", action="store_true")
    args = cli.parse_args()
    if not re.fullmatch("BV[a-zA-Z0-9]{10}", args.bv) or args.part < 1:
        cli.error("无效 BV 或分 P")
    if not args.refresh and path(args.bv, args.cid).exists():
        raise SystemExit(0)
    info = metadata(args.bv)

    if (
        info["owner"]["mid"] not in dict(authors())
        or info["pages"][args.part - 1]["cid"] != args.cid
    ):
        cli.error("请核对作者和分 P")
    session = load() if location().exists() else None
    if session and not authenticated(session):
        cli.error("请重新扫码登录")
    result = captions(args.bv, info["aid"], args.cid, session, args.refresh, args.part)
    if not result["body"]:
        cli.error("未读取到中文字幕，请检查登录及字幕轨")
