"""Where a song clearly changes: something enters, leaves or transforms."""

from __future__ import annotations

from typing import Any

import numpy as np

SPAN = 4
#: a change smaller than this is not clear enough to call a turn
THRESHOLD = 0.2
ON, OFF = 0.3, 0.12


def turns(bands: np.ndarray, energy: np.ndarray, chroma: np.ndarray, parts: list[np.ndarray]) -> list[dict[str, Any]]:
    """`bands` (bars x 5), `energy` (bars), `chroma` (bars x 12), and each part's energy per bar."""
    n = len(energy)
    if n < 4:
        return []
    ch = chroma / (np.linalg.norm(chroma, axis=1, keepdims=True) + 1e-9) if chroma.size else np.zeros((n, 12))
    stack = [bands * 0.9, energy[:, None] * 1.2, ch * 0.45]
    stack += [np.asarray(p[:n])[:, None] * 0.9 for p in parts if len(p) >= n]
    feat = np.hstack(stack)
    nov = np.zeros(n)
    for b in range(2, n - 1):
        before = feat[max(0, b - SPAN) : b].mean(axis=0)
        after = feat[b : b + SPAN].mean(axis=0)
        sharp = feat[b] - feat[b - 1]
        nov[b] = 0.75 * np.linalg.norm(after - before) + 0.25 * np.linalg.norm(sharp)
    nov /= np.sqrt(feat.shape[1] / 18.0)
    thr = max(THRESHOLD, float(np.median(nov[nov > 0]) if (nov > 0).any() else 0) * 1.4)
    out: list[dict[str, Any]] = []
    taken: list[int] = []
    for b in np.argsort(nov)[::-1]:
        b = int(b)
        if nov[b] < thr:
            break
        if any(abs(b - t) < SPAN for t in taken):
            continue
        taken.append(b)
    top = max((nov[t] for t in taken), default=1.0)
    for b in sorted(taken):
        out.append({"bar": float(b), "amount": round(float(nov[b] / top), 3), "kind": _kind(b, bands, energy, parts)})
    return out


def _kind(b: int, bands: np.ndarray, energy: np.ndarray, parts: list[np.ndarray]) -> str:
    def sides(x: np.ndarray) -> tuple[float, float]:
        return float(x[max(0, b - 2) : b].mean()), float(x[b : b + 2].mean())

    entered = left = 0.0
    # a part is a stem of the group; alone, a file's own bands stand in for them
    voices = [p for p in parts] if len(parts) > 1 else [bands[:, i] for i in range(bands.shape[1])] + [energy]
    for v in voices:
        if len(v) < b + 1:
            continue
        was, now = sides(np.asarray(v))
        if was < OFF and now > ON:
            entered = max(entered, now - was)
        if now < OFF and was > ON:
            left = max(left, was - now)
    if entered == 0 and left == 0:
        return "transform"
    return "enter" if entered >= left else "leave"
