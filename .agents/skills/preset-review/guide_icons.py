"""Compare rows of guide portraits to local character assets, without using team presets."""

from functools import lru_cache
from itertools import combinations, pairwise

import cv2
import numpy as np
from guide_media import ROOT


@lru_cache
def templates():
    keys = []
    images = []
    for f in sorted((ROOT / "public/character").glob("*.webp")):
        img = cv2.imdecode(np.frombuffer(f.read_bytes(), dtype=np.uint8), cv2.IMREAD_UNCHANGED)
        if img is not None:
            if img.shape[2] == 3:
                img = cv2.cvtColor(img, cv2.COLOR_BGR2BGRA)
            h, w = img.shape[:2]
            keys.append(f.stem)
            images.append(
                cv2.resize(
                    img[h // 20 : h - h // 20, w // 20 : w - w // 20],
                    (16, 16),
                    interpolation=cv2.INTER_AREA,
                )
            )
    # Ignore the transparent background, which each guide replaces differently.
    arr = np.asarray(images, dtype=np.float32)
    refs = arr[:, :, :, :3].reshape(len(images), -1)
    mask = np.repeat((arr[:, :, :, 3].reshape(len(images), -1) > 240).astype("float32"), 3, axis=1)
    mask /= np.maximum(1, mask.sum(1, keepdims=True))
    return keys, mask.T.copy(), (refs * mask).T.copy(), (refs**2 * mask).sum(1)


def detect(raw):
    img = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
    h, w = img.shape[:2]
    b, g, r = cv2.split(img)
    mask = (r > 215) & (g > 198) & (b > 175) & (cv2.absdiff(r, g) < 32) & (cv2.absdiff(g, b) < 35)
    _, _, boxes, centers = cv2.connectedComponentsWithStats(mask.astype(np.uint8))
    samples = []
    locations = []
    for (x, y), (_, _, a, d, area) in zip(centers[1:], boxes[1:], strict=True):
        if not (
            0.04 * w < x < 0.91 * w
            and 0.09 * h < y < 0.91 * h
            and 6 <= a < 0.09 * w
            and 4 <= d <= a * 2
            and area > 0.3 * a * a
            and area < a * a * 1.6
        ):
            continue
        for scale in (3.1, 3.4, 3.7, 4, 4.3, 4.6, 5, 5.4):
            size = scale * float(a)
            if not w * 0.046 < size < w * 0.28:
                continue
            for dx in (-0.025, 0, 0.025):
                for dy in (-0.055, -0.025, 0, 0.025, 0.055):
                    cx = round(x + size * dx)
                    cy = round(y + size * dy)
                    rx = ry = round(size * 0.45)
                    if rx > cx or ry > cy or cx + rx > w or cy + ry > h:
                        continue
                    samples.append(
                        cv2.resize(
                            img[cy - ry : cy + ry, cx - rx : cx + rx],
                            (16, 16),
                            interpolation=cv2.INTER_AREA,
                        )
                    )
                    locations.append((cx, cy, size))
    if not samples:
        return []
    keys, mask, refs, bias = templates()
    q = np.asarray(samples, dtype=np.float32).reshape(len(samples), -1)
    mse = cv2.gemm(q, refs, -2, cv2.gemm(q * q, mask, 1, None, 0), 1) + bias
    scores = 1 - np.sqrt(np.maximum(0, mse)) / 100
    candidates = []
    for n in np.where(scores.max(axis=1) > 0.60)[0]:
        i, j = np.argpartition(scores[n], -2)[-2:]
        if scores[n, j] - scores[n, i] > 0.065:
            candidates.append((float(scores[n, j]), *locations[n], keys[j]))
    picks = []
    for score, x, y, size, key in sorted(candidates, reverse=True):
        if not any(abs(x - a) < s * 0.5 and abs(y - b) < s * 0.5 for a, b, s, _, _ in picks):
            picks.append((x, y, size, key, round(score, 3)))
    return picks


def grids(picks):
    """Only equally spaced 2x2 or horizontal 4-slot groups. Never the vertical HUD."""
    if len(picks) > 16:
        return
    for group in combinations(picks, 4):
        sizes = [p[2] for p in group]
        if len({p[3] for p in group}) != 4 or max(sizes) > 1.38 * min(sizes):
            continue
        s = sum(sizes) / 4
        if sum(p[4] for p in group) / 4 < 0.7:
            continue
        order = sorted(group, key=lambda p: p[0])
        if max(p[1] for p in order) - min(p[1] for p in order) < 0.15 * s:
            gaps = [q[0] - p[0] for p, q in pairwise(order)]
            if min(gaps) > 0.72 * s and max(gaps) < 1.9 * s and max(gaps) - min(gaps) < 0.2 * s:
                yield order
        else:
            ordered = sorted(group, key=lambda p: p[1])
            a, b = sorted(ordered[:2])
            c, d = sorted(ordered[2:])
            if (
                max(abs(a[0] - c[0]), abs(b[0] - d[0]), abs(a[1] - b[1]), abs(c[1] - d[1]))
                < s * 0.15
                and s * 0.75 < b[0] - a[0] < s * 1.85
                and s * 0.75 < c[1] - a[1] < s * 1.85
            ):
                yield [a, b, c, d]
