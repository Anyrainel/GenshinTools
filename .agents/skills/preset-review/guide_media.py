"""Local evidence readers. Keep complete timelines out of model-facing logs."""

import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[3]
CACHE = ROOT / ".preset-review"
RUNTIME = CACHE / "runtime"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".partial")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf8")
    tmp.replace(path)


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def bili(video, refresh, online=False):
    """Reuse the same author, CID, part and public-host checks as the indexer."""
    script = Path(__file__).with_name("bili.mjs")
    result = subprocess.run(
        [
            "node",
            str(script),
            video,
            "--budget",
            "0",
            *(["--online"] if online else []),
            *(["--refresh"] if refresh else []),
        ],
        cwd=ROOT,
        check=False,
        capture_output=True,
        encoding="utf8",
        errors="replace",
    )
    if result.returncode:
        raise ValueError("B站读取失败，请检查 BV、分P、作者或网络")
    key = re.search(r"^\.preset-review/(BV\w{10}-p\d+)/index.html\s*$", result.stdout, re.MULTILINE)
    if not key:
        raise ValueError("找不到视频索引")
    folder = CACHE / key[1]
    data = read(folder / "data.json")
    bv, part = key[1].split("-p")
    source = {
        k: data[k] for k in ("title", "partTitle", "author", "mid", "cid", "duration", "published")
    }
    source.update(id=key[1], url=f"https://www.bilibili.com/video/{bv}/?p={part}")
    cached = CACHE / "captions" / f"{bv}-{data['cid']}.json"
    if cached.exists():
        transcript = read(cached)
        if transcript["bv"] != bv or transcript["cid"] != data["cid"]:
            raise ValueError("字幕缓存不匹配")
        data.update(lines=subtitles(cached), track=transcript["track"])
        source["subtitleSha256"] = digest(cached.read_bytes())
    return folder, source, data


def subtitles(path):
    script = Path(__file__).with_name("bili.mjs").as_uri()
    code = f'import {{captions}} from "{script}";import fs from "node:fs";process.stdout.write(JSON.stringify(captions(fs.readFileSync(process.argv[1],"utf8"))))'
    lines = json.loads(
        subprocess.check_output(["node", "--input-type=module", "-e", code, str(path.resolve())])
    )
    if not lines:
        raise ValueError("字幕缺少时间戳")
    return lines


def preview_frames(shots, folder):
    """Bilibili public timeline sprites only. Do not request protected streams."""
    import cv2
    import numpy as np

    w, h, cols, rows = shots["dims"]
    for i, url in enumerate(shots["images"]):
        u = urlsplit(url)
        if (
            u.scheme != "https"
            or not (u.hostname or "").endswith(".hdslb.com")
            or u.username
            or u.port
        ):
            raise ValueError("不支持的预览地址")
        file = folder / (digest(url.encode()) + ".jpg")
        if not file.exists():
            for attempt in range(2):
                response = subprocess.run(
                    [
                        "curl.exe" if sys.platform == "win32" else "curl",
                        "-q",
                        "-g",
                        "-fsS",
                        "--max-time",
                        "80",
                        "--max-filesize",
                        "16000000",
                        "--",
                        url,
                    ],
                    capture_output=True,
                    check=False,
                )
                if response.returncode == 0:
                    raw = response.stdout
                    break
                if response.returncode != 28 or attempt:
                    raise OSError(f"预览读取失败 {i}")
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(raw)
        img = cv2.imdecode(np.frombuffer(file.read_bytes(), dtype=np.uint8), cv2.IMREAD_COLOR)
        if img is None or img.shape[1] != w * cols:
            raise ValueError("预览图尺寸不匹配")
        for j in range(cols * rows):
            k = i * cols * rows + j
            if k >= len(shots["times"]):
                return
            y, x = divmod(j, cols)
            yield shots["times"][k], img[y * h : (y + 1) * h, x * w : (x + 1) * w]


def video_frames(path, interval):
    import cv2

    cap = cv2.VideoCapture(str(path))
    try:
        if not cap.isOpened():
            raise ValueError("无法打开本地视频")
        fps = cap.get(cv2.CAP_PROP_FPS)
        if fps <= 0:
            raise ValueError("无法确定帧率")
        i = 0
        due = 0
        while cap.grab():
            if i / fps >= due:
                ok, img = cap.retrieve()
                if not ok:
                    raise ValueError(f"读取视频帧失败 {due}s")
                yield round(i / fps, 2), img
                due += interval
            i += 1
    finally:
        cap.release()


def images(frames):
    """Only drop consecutive near-identical images, retaining each original timestamp."""
    import cv2

    cv2.setNumThreads(2)
    previous = None
    for t, img in frames:
        if img.size == 0:
            raise ValueError(f"空预览帧 {t}")
        if img.shape[1] > 1000:
            img = cv2.resize(
                img, (1000, round(img.shape[0] * 1000 / img.shape[1])), interpolation=cv2.INTER_AREA
            )
        gray = cv2.resize(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (320, 180))
        if previous is not None and cv2.mean(cv2.absdiff(gray, previous))[0] < 0.35:
            yield t, None
            continue
        previous = gray
        yield t, cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tobytes()


def transcribe(file, cache):
    """Split mono PCM at quiet boundaries, avoiding fixed-length word cuts."""
    import imageio_ffmpeg
    import numpy as np
    import sherpa_onnx

    if cache.exists():
        return read(cache)
    pcm = subprocess.check_output(
        [
            imageio_ffmpeg.get_ffmpeg_exe(),
            "-v",
            "error",
            "-nostdin",
            "-i",
            str(file),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "s16le",
            "-",
        ]
    )
    model = sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=str(RUNTIME / "model.int8.onnx"),
        tokens=str(RUNTIME / "tokens.txt"),
        language="zh",
        use_itn=True,
        num_threads=4,
    )
    samples = np.frombuffer(pcm, dtype="<i2")
    start = 0
    rows = []
    while start < len(samples):
        end = min(len(samples), start + 16000 * 13)
        if end < len(samples):
            windows = samples[end - 16000 * 6 : end].astype(np.float32).reshape(-1, 1600)
            end = end - 16000 * 6 + int(np.argmin((windows**2).mean(axis=1))) * 1600 + 800
        chunk = samples[start:end].astype(np.float32) / 32768
        if len(chunk) > 1600 and np.max(abs(chunk)) > 0.002:
            stream = model.create_stream()
            stream.accept_waveform(16000, chunk)
            model.decode_stream(stream)
            text = re.sub(r"<\|.*?\|>", "", stream.result.text).strip()
            if text:
                rows.append([round(start / 16000, 2), text])
        start = end
    save(cache, rows)
    return rows
