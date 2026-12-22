"""How far one file sits from another: the offset that lines their hits up."""

from __future__ import annotations

from typing import Any

import numpy as np

from .onsets import SR, detect

#: resolution of the pulse trains that are compared (seconds)
STEP = 0.002


def pulses(times: np.ndarray, weights: np.ndarray, duration: float) -> np.ndarray:
    """Onsets as a signal at STEP, each a small Gaussian."""
    n = max(1, int(np.ceil(duration / STEP)) + 8)
    out = np.zeros(n)
    idx = np.clip(np.round(times / STEP).astype(int), 0, n - 1)
    np.add.at(out, idx, weights)
    k = np.exp(-0.5 * (np.arange(-12, 13) * STEP / 0.006) ** 2)
    return np.convolve(out, k, mode="same")


def offset_scores(a: np.ndarray, b: np.ndarray, max_offset: float | None = None) -> tuple[np.ndarray, np.ndarray]:
    """(offsets in seconds, normalised correlation) of two pulse trains.

    A positive offset means `b` has to start that much later than `a` to line up.
    """
    n = 1 << int(np.ceil(np.log2(len(a) + len(b))))
    c = np.fft.irfft(np.fft.rfft(a, n) * np.conj(np.fft.rfft(b, n)), n)
    lags = np.arange(-(len(b) - 1), len(a))
    vals = c[lags % n] / max(float(np.linalg.norm(a) * np.linalg.norm(b)), 1e-9)
    off = lags * STEP
    if max_offset is not None:
        keep = np.abs(off) <= max_offset
        off, vals = off[keep], vals[keep]
    return off, vals


def register(a: np.ndarray, b: np.ndarray, max_offset: float | None = None) -> dict[str, Any]:
    """The best offset between two mono signals at onsets.SR."""
    oa, ob = detect(a), detect(b)
    if not len(oa) or not len(ob):
        return {"offsetMs": 0.0, "score": 0.0, "confidence": 0.0}
    off, v = offset_scores(pulses(oa.times, oa.strength, len(a) / SR), pulses(ob.times, ob.strength, len(b) / SR), max_offset)
    i = int(np.argmax(v))
    best = float(off[i])
    if 0 < i < len(v) - 1:
        y0, y1, y2 = v[i - 1], v[i], v[i + 1]
        d = y0 - 2 * y1 + y2
        if abs(d) > 1e-12:
            best += float(0.5 * (y0 - y2) / d) * STEP
    other = v[np.abs(off - off[i]) > 0.08]
    second = float(other.max()) if other.size else 0.0
    conf = float(np.clip((v[i] - second) / max(v[i], 1e-9) * 3, 0, 1))
    return {"offsetMs": round(best * 1000.0, 2), "score": round(float(v[i]), 4), "confidence": round(conf, 3)}


def register_files(path_a: str, path_b: str, max_offset_ms: float | None = None) -> dict[str, Any]:
    from ..arrange.audio import load

    return register(load(path_a).mono, load(path_b).mono, None if max_offset_ms is None else max_offset_ms / 1000.0)
