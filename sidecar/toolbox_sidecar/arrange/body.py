"""The values that draw a sound (arrange.Body): the same numbers for every picture."""

from __future__ import annotations

import hashlib
from typing import Any

import numpy as np

from ..grid.onsets import SR, Onsets
from .audio import Audio
from .features import Spectra

VERSION = 1
MAX_ONSETS = 1024
MIDI_LO, MIDI_HI = 28.0, 96.0


def _segments(n_items: int, n: int) -> list[tuple[int, int]]:
    edges = np.linspace(0, n_items, n + 1)
    return [(min(int(edges[i]), n_items - 1), min(n_items, max(int(edges[i]) + 1, int(np.ceil(edges[i + 1]))))) for i in range(n)]


def envelope(y: np.ndarray, n: int = 512) -> np.ndarray:
    """Loudness, not the waveform: each point listens for at least 25 ms (one turn of a
    40 Hz wave), forwards, so an attack stays where it is."""
    out = np.zeros(n)
    least = int(0.025 * SR)
    cum = np.concatenate([[0.0], np.cumsum(np.square(y, dtype=np.float64))])
    for i, (a, b) in enumerate(_segments(len(y), n)):
        b = min(len(y), max(b, a + least))
        a = max(0, min(a, b - least))
        out[i] = np.sqrt(max(0.0, cum[b] - cum[a]) / max(1, b - a))
    top = out.max()
    if top <= 1e-6:
        return np.zeros(n)
    return np.clip(1 + 20 * np.log10(out / top + 1e-9) / 48.0, 0, 1)


def pitch_of(window: np.ndarray) -> float:
    """MIDI note of a window by autocorrelation; -1 when nothing repeats."""
    x = window.astype(np.float64) - window.mean()
    if float(np.abs(x).max(initial=0)) < 1e-5:
        return -1.0
    n = 1 << int(np.ceil(np.log2(2 * len(x))))
    f = np.fft.rfft(x, n)
    ac = np.fft.irfft(f * np.conj(f), n)[: len(x)]
    if ac[0] <= 0:
        return -1.0
    ac = ac / ac[0] * len(x) / np.maximum(len(x) - np.arange(len(x)), len(x) // 3)
    lo, hi = int(SR / 1600), min(int(SR / 35), len(x) // 2)
    if hi <= lo + 2:
        return -1.0
    peaks = np.flatnonzero((ac[lo:hi] > ac[lo - 1 : hi - 1]) & (ac[lo:hi] >= ac[lo + 1 : hi + 1])) + lo
    if not peaks.size:
        return -1.0
    best = float(ac[peaks].max())
    if best < 0.55:
        return -1.0
    lag = int(peaks[np.argmax(ac[peaks] > 0.75 * best)])  # the shortest good period: chords hear their notes
    y0, y1, y2 = ac[lag - 1], ac[lag], ac[lag + 1]
    d = y0 - 2 * y1 + y2
    frac = lag + (0.5 * (y0 - y2) / d if abs(d) > 1e-12 else 0.0)
    return float(69 + 12 * np.log2(SR / frac / 440.0))


def body(
    a: Audio, s: Spectra, o: Onsets, *, bar_start: float = 0.0, bar_sec: float = 0.0
) -> dict[str, Any]:
    y = a.mono
    env = envelope(y)
    segs = _segments(len(s.power), 128)
    bright, noise, low, high, pitch = (np.zeros(128) for _ in range(5))
    loud = float(s.power.max(initial=0.0))
    for i, (p, q) in enumerate(segs):
        w = s.power[p:q].astype(np.float64)
        total = w.sum()
        if a.silent or total <= max(loud * 1e-4, 1e-14) * (q - p):
            pitch[i] = -1
            continue
        w = w / total
        cen = float(w @ s.centroid[p:q])
        bright[i] = np.clip(np.log(max(cen, 1.0) / 150.0) / np.log(8000.0 / 150.0), 0, 1)
        flat = float(w @ s.flatness[p:q])
        noise[i] = np.clip((np.log10(flat + 1e-6) + 3.2) / 2.9, 0, 1)
        low[i] = np.clip(float(w @ s.low[p:q]), 0, 1)
        high[i] = np.clip(float(w @ s.high[p:q]), 0, 1)
        centre = int((p + int(np.argmax(w))) / s.fps * SR)
        start = max(0, min(len(y) - 4096, centre - 1024))
        m = pitch_of(y[start : start + 4096])
        pitch[i] = -1 if m < 0 or noise[i] > 0.75 else np.clip((m - MIDI_LO) / (MIDI_HI - MIDI_LO), 0, 1)

    keep = np.arange(len(o))
    if len(o) > MAX_ONSETS:
        keep = np.sort(np.argsort(o.strength)[::-1][:MAX_ONSETS])
    times, strengths = o.times[keep], o.strength[keep]

    gait = np.zeros(16)
    if bar_sec > 0:
        for t, v in zip(o.times, o.strength):
            pos = (t - bar_start) / bar_sec * 16
            gait[int(np.round(pos)) % 16] += v
        # hits per bar, not the total, so a long song and a loop walk alike
        bars = max(1.0, (a.duration - bar_start) / bar_sec)
        gait = np.clip(gait / bars, 0, None)
        if gait.max() > 0:
            gait = gait / gait.max()

    weight = env[::4]
    total = float(weight.sum())
    mean_bright = float(np.dot(weight, bright) / total) if total > 0 else 0.0
    voiced = pitch >= 0
    mean_pitch = float(pitch[voiced].mean()) if voiced.any() else mean_bright
    hue = float(np.clip(0.75 * mean_bright + 0.25 * mean_pitch, 0, 1))
    digest = hashlib.sha1((np.clip(y[:: max(1, len(y) // 65536)], -1, 1) * 32767).astype(np.int16).tobytes()).digest()

    def arr(v: np.ndarray) -> list[float]:
        return [round(float(x), 3) for x in v]

    return {
        "version": VERSION,
        "durationMs": round(a.duration * 1000, 2),
        "envelope": arr(env),
        "brightness": arr(bright),
        "noise": arr(noise),
        "pitch": arr(pitch),
        "low": arr(low),
        "high": arr(high),
        "onsets": [round(float(t) * 1000, 1) for t in times],
        "strengths": arr(strengths),
        "gait": arr(gait),
        "hue": round(hue, 3),
        "bestMs": round(best_second(env, o, a.duration) * 1000, 1),
        "loudness": round(a.loudness, 2),
        "seed": int.from_bytes(digest[:4], "big"),
    }


def best_second(env: np.ndarray, o: Onsets, duration: float) -> float:
    """Start of the second that says the most: loud and busy, starting on a hit."""
    if duration <= 1.0:
        return 0.0
    t = (np.arange(len(env)) + 0.5) / len(env) * duration
    hits = np.zeros(len(env))
    if len(o):
        np.add.at(hits, np.clip((o.times / duration * len(env)).astype(int), 0, len(env) - 1), o.strength)
    starts = np.arange(0, duration - 1.0, max(0.1, duration / 600))
    best, best_s = 0.0, -1.0
    for s0 in starts:
        a, b = np.searchsorted(t, [s0, s0 + 1.0])
        if b <= a:
            continue
        score = float(env[a:b].mean()) + 0.06 * min(8.0, float(hits[a:b].sum()))
        if score > best_s + 0.02:
            best, best_s = float(s0), score
    if len(o):
        near = o.times[(o.times >= best - 0.25) & (o.times <= best + 0.25)]
        if near.size:
            best = float(min(near[0], duration - 1.0))
    return max(0.0, best - 0.005)
