"""Process every cue and sampled frame. Errors and unparsed candidates are retained."""

import re
from itertools import batched

from guide_model import EXTRACT, TASKS, VISUAL


def frame_text(frames, infer, report):
    def batch(items):
        try:
            rows = infer(VISUAL, "", items)["frames"]
            ids = {str(t): t for t, _ in items}
            out = []
            for item in rows:
                key = str(item["id"]).removeprefix("图")
                if key not in ids or not isinstance(item["text"], str):
                    raise ValueError("无效的画面引用")
                if item["text"].strip():
                    out.append([ids[key], "frame", item["text"].strip()])
            return out
        except (ValueError, TypeError, KeyError, OSError) as exc:
            if len(items) > 1:
                mid = len(items) // 2
                return batch(items[:mid]) + batch(items[mid:])
            report["failures"].append([items[0][0], "frame", type(exc).__name__])
            return []

    def unique():
        for t, raw in frames:
            report["sampled"] += 1
            if raw is not None:
                report["processed"] += 1
                yield t, raw

    for group in batched(unique(), 4):
        yield from batch(group)


def extract_items(cues, infer, report):
    """Bounded, overlapping chunks. Dedicated passes avoid losing side characters."""
    start = 0
    while start < len(cues):
        stop = start
        size = 0
        while stop < len(cues) and stop - start < 16 and size < 800:
            size += len(cues[stop][2])
            stop += 1
        for kind in ("build", "team"):
            yield from parse_window(cues, start, stop, kind, infer, report)
        if stop == len(cues):
            break
        start = max(start + 1, stop - 2)


def parse_window(cues, start, stop, kind, infer, report):
    text = "\n".join(f"{i} {cues[i][2]}" for i in range(start, stop))
    prompt = EXTRACT + "\n" + TASKS[kind]
    try:
        rows = infer(prompt, text)["items"]
        if not isinstance(rows, list):
            raise TypeError("无效提取结果")
    except (ValueError, KeyError, TypeError, OSError) as exc:
        if stop - start > 2:
            mid = (start + stop) // 2
            yield from parse_window(cues, start, mid, kind, infer, report)
            yield from parse_window(cues, mid, stop, kind, infer, report)
        else:
            report["failures"].append([start, stop, kind, type(exc).__name__])
        return
    for row in rows:
        if not isinstance(row, dict) or not re.fullmatch(r"\d+", str(row.get("at"))):
            report["failures"].append([start, stop, kind, "missing citation"])
            continue
        at = int(row["at"])
        end = row.get("end") or at
        if not re.fullmatch(r"\d+", str(end)) or not start <= at <= int(end) < min(stop, at + 6):
            if stop - start > 3:
                mid = (start + stop) // 2
                yield from parse_window(cues, start, mid, kind, infer, report)
                yield from parse_window(cues, mid, stop, kind, infer, report)
                return
            report["failures"].append([start, stop, kind, "invalid citation"])
            continue
        if ("team" in row) == (kind == "team"):
            yield {**row, "at": at, "end": int(end)}
