"""Dense guide slides need a larger single-frame read than ordinary speech overlays."""

import cv2
import numpy as np

CARD = """这是原神视频截图。只抄配装推荐表，不用游戏知识补全。非攻略表返回 {}。看左下角或角色旁实际写出的中文名，不要凭衣服猜。
返回 JSON 对象：角色（原字）、套装（原文，含数字）、沙、杯、头、副词条、条件。值用原文字符串，不重复。写不清楚的字段省略，战斗展示返回 {}。"""
READBACK = """仅转录一张原神配装卡。仔细辨认左下角的角色名原字，右上角套装标题下一行的套装名、件数和右下角主词条。逐字抄录，不提供自己的建议。
返回 JSON 对象，键为角色、套装、主词条、备注，值为简短中文字符串。不要重复，不确定留空。"""


def representative(frames, report):
    prior = None
    run = []
    for t, raw in frames:
        report["sampled"] += 1
        if raw is None:
            # images() deduplicates near-identical slides, but duration still counts.
            if run:
                run.append((t, run[-1][1]))
            continue
        img = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
        current = cv2.resize(img[: int(0.87 * len(img))], (120, 64), interpolation=cv2.INTER_AREA)
        if prior is not None and np.mean(cv2.absdiff(prior, current)) > 3.5:
            if len(run) >= 2:
                yield run[len(run) // 2]
            run = []
        run.append((t, raw))
        prior = current
    if len(run) >= 2:
        yield run[len(run) // 2]


def card_text(frames, infer, report):
    for t, raw in representative(frames, report):
        report["processed"] += 1
        img = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
        scale = min(1200 / img.shape[1], 900 / img.shape[0])
        pic = cv2.imencode(
            ".jpg", cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
        )[1].tobytes()
        try:
            card = infer(CARD, "", [(t, pic)])
            if card:
                other = infer(READBACK, "", [(t, pic)])

                def flatten(row):
                    return " ".join(f"{k}：{v}" for k, v in row.items() if v and isinstance(v, str))

                a, b = card.get("角色"), other.get("角色")
                if not a or a != b:
                    report.setdefault("ambiguousCards", []).append(
                        [t, flatten(card), flatten(other)]
                    )
                    continue
                yield [t, "card", flatten(other)]
        except (ValueError, TypeError, KeyError, OSError) as exc:
            report["failures"].append([t, "card", type(exc).__name__])
