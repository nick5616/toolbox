"""Bar phase and metre from several cues: kick, snare, chord changes, section jumps."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .onsets import ENV_FPS, Onsets

WINDOW = 0.045


@dataclass
class Cues:
    kick: np.ndarray  # per beat
    snare: np.ndarray
    hit: np.ndarray
    change: np.ndarray  # harmonic change entering the beat
    jump: np.ndarray  # loudness change entering the beat
    accent: np.ndarray  # how loud the beat itself is


def _at(env: np.ndarray, t: np.ndarray) -> np.ndarray:
    out = np.zeros(len(t))
    for i, s in enumerate(t):
        a = max(0, int((s - WINDOW) * ENV_FPS))
        b = min(len(env), int((s + WINDOW) * ENV_FPS) + 1)
        out[i] = float(env[a:b].max()) if b > a else 0.0
    return out


def _mean_cols(x: np.ndarray, fps: float, a: float, b: float) -> np.ndarray:
    i = max(0, int(round(a * fps)))
    j = min(x.shape[-1], max(i + 1, int(round(b * fps))))
    return x[..., i:j].mean(axis=-1) if j > i else np.zeros(x.shape[:-1])


def cues(beats: np.ndarray, o: Onsets, chroma: np.ndarray | None, chroma_fps: float, power: np.ndarray, power_fps: float) -> Cues:
    n = len(beats)
    period = float(np.median(np.diff(beats))) if n > 1 else 0.5
    change = np.zeros(n)
    jump = np.zeros(n)
    accent = np.array([float(_mean_cols(power, power_fps, t - 0.01, t + 0.09)) for t in beats])
    for i in range(1, n):
        t = beats[i]
        if chroma is not None and chroma.shape[1] > 1:
            a = _mean_cols(chroma, chroma_fps, t - 2 * period, t)
            b = _mean_cols(chroma, chroma_fps, t, t + 2 * period)
            d = float(np.linalg.norm(a) * np.linalg.norm(b))
            change[i] = max(0.0, 1.0 - float(a @ b) / d) if d > 1e-9 else 0.0
        a = float(_mean_cols(power, power_fps, t - 4 * period, t))
        b = float(_mean_cols(power, power_fps, t, t + 4 * period))
        jump[i] = abs(10 * np.log10(b + 1e-7) - 10 * np.log10(a + 1e-7))
    return Cues(_at(o.env_low, beats), _at(o.env_mid, beats), _at(o.env, beats), change, jump, accent)


def _ratio(v: np.ndarray, p: int, bar: int) -> float:
    """Mean of v at phase p over its mean everywhere, minus one."""
    m = float(v.mean()) if v.size else 0.0
    seg = v[p::bar]
    return float(seg.mean()) / m - 1.0 if m > 1e-9 and seg.size else 0.0


def downbeat_phase(c: Cues, first_hit_beat: int | None = None) -> tuple[int, float]:
    """(phase 0..3, confidence): which beat index modulo 4 is beat one."""
    n = len(c.kick)
    if n < 4:
        return 0, 0.0
    # The sharp changes matter, not the constant wobble.
    change = np.maximum(c.change - np.percentile(c.change, 60), 0)
    jump = np.maximum(c.jump - max(2.0, float(np.percentile(c.jump, 85))), 0)
    scores = np.zeros(4)
    for p in range(4):
        q = [(p + k) % 4 for k in range(4)]
        kick = [_ratio(c.kick, k, 4) for k in q]
        snare = [_ratio(c.snare, k, 4) for k in q]
        scores[p] = (
            1.0 * kick[0] + 0.3 * kick[2] - 0.4 * (kick[1] + kick[3]) / 2
            + 0.5 * (snare[1] + snare[3]) / 2 - 0.5 * (snare[0] + snare[2]) / 2
            + 0.9 * _ratio(change, p, 4)
            + 0.6 * _ratio(c.accent, p, 4)
            + 0.5 * _ratio(jump, p, 4)
        )
    if first_hit_beat is not None:
        scores[first_hit_beat % 4] += 0.35
    order = np.argsort(scores)[::-1]
    conf = float(np.clip((scores[order[0]] - scores[order[1]]) / 0.8, 0.0, 1.0))
    return int(order[0]), conf


def _lag_corr(x: np.ndarray, lag: int) -> float:
    a, b = x[lag:], x[:-lag]
    d = float(np.sqrt((a * a).sum() * (b * b).sum()))
    return float((a * b).sum()) / d if d > 1e-9 else 0.0


def is_triple(c: Cues) -> bool:
    """True when the accents repeat every three beats and clearly not every four."""
    n = len(c.kick)
    if n < 24:
        return False
    r = {3: 0.0, 4: 0.0, 6: 0.0, 8: 0.0}
    for v, w in ((c.kick, 1.0), (c.snare, 0.8), (c.hit, 0.6), (c.change, 0.6)):
        x = v - v.mean()
        if float(np.abs(x).max(initial=0)) < 0.02:
            continue
        for lag in r:
            r[lag] += w * _lag_corr(x, lag) / 3.0
    three, four = (r[3] + r[6]) / 2, (r[4] + r[8]) / 2
    return three > 0.3 and three > four + 0.25
