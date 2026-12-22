"""Fitting one constant tempo to a list of onsets."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .onsets import Onsets

#: an onset counts for a beat's error when it is this close (seconds)
NEAR = 0.07
TIGHT = 0.03
STEADY_MS = 10.0


@dataclass
class Fit:
    period: float  # seconds per beat
    t0: float  # time of one beat (seconds)
    median_ms: float  # median |onset - beat| over beats that have an onset
    coverage: float  # share of sounding beats with an onset within TIGHT


def _weights(o: Onsets) -> np.ndarray:
    return o.strength * (1.0 + 1.2 * o.low + 0.6 * o.mid)


def comb_period(times: np.ndarray, w: np.ndarray, period: float, span: float = 0.02) -> float:
    """The period near `period` whose 1/1, 1/2 and 1/4 combs best explain the onsets."""
    n_beats = max(4.0, (times[-1] - times[0]) / period)
    step = period / (24.0 * n_beats)
    ps = np.arange(period * (1 - span), period * (1 + span) + step, step)
    score = np.zeros(len(ps))
    for a in range(0, len(ps), 256):
        chunk = ps[a : a + 256]
        ph = np.exp(2j * np.pi * times[None, :] / chunk[:, None])
        p2 = ph * ph
        p4 = p2 * p2
        score[a : a + 256] = np.abs(ph @ w) + 0.8 * np.abs(p2 @ w) + 0.8 * np.abs(p4 @ w)
    return float(ps[int(np.argmax(score))])


def phase_for(o: Onsets, period: float) -> float:
    """A beat time: the 16th-note phase from all onsets, then which 16th is the beat."""
    w = _weights(o)
    z = np.sum(w * np.exp(2j * np.pi * o.times * 4 / period))
    base = (np.angle(z) / (2 * np.pi)) * period / 4
    accent = o.strength * (0.3 + 2.0 * o.low + 1.0 * o.mid)
    best, best_s = base, -1.0
    for k in range(4):
        t = base + k * period / 4
        d = (o.times - t + period / 2) % period - period / 2
        s = float(np.sum(accent * np.exp(-0.5 * (d / 0.018) ** 2)))
        if s > best_s:
            best, best_s = t, s
    return float(best % period)


def refine(o: Onsets, period: float, t0: float, lock_period: bool = False) -> tuple[float, float]:
    """Weighted least squares on the onsets that sit on beats and eighths, tightening."""
    w = _weights(o)
    for window in (0.045, 0.028, 0.018, 0.012):
        k = np.round((o.times - t0) / (period / 2))
        err = o.times - (t0 + k * period / 2)
        use = np.abs(err) < window
        if use.sum() < 4:
            continue
        ww = w[use] * np.where(k[use] % 2 == 0, 2.0, 1.0)
        x, y = k[use] / 2.0, o.times[use]
        if lock_period or x.max() - x.min() < 3:
            t0 = float(np.sum(ww * (y - x * period)) / ww.sum())
            continue
        mx, my = np.sum(ww * x) / ww.sum(), np.sum(ww * y) / ww.sum()
        var = np.sum(ww * (x - mx) ** 2)
        if var <= 0:
            continue
        period = float(np.sum(ww * (x - mx) * (y - my)) / var)
        t0 = float(my - period * mx)
    return period, t0 % period


def errors(o: Onsets, beats: np.ndarray) -> tuple[float, float]:
    """(median error in ms, coverage) of a beat list against the onsets."""
    if len(o) == 0 or len(beats) == 0:
        return 999.0, 0.0
    i = np.searchsorted(o.times, beats)
    left = o.times[np.clip(i - 1, 0, len(o) - 1)]
    right = o.times[np.clip(i, 0, len(o) - 1)]
    d = np.minimum(np.abs(beats - left), np.abs(beats - right))
    # beats in silence (nothing within two beats) don't count against the grid
    sounding = d < (np.median(np.diff(beats)) * 1.5 if len(beats) > 1 else 1.0)
    near = d[d < NEAR]
    med = float(np.median(near)) * 1000.0 if near.size else 999.0
    cov = float((d < TIGHT).sum() / max(1, sounding.sum()))
    return med, min(1.0, cov)


def constant_fit(o: Onsets, bpm: float, duration: float, *, lock: bool = False) -> Fit | None:
    """One tempo for the whole file, starting from `bpm` (fixed when lock is set)."""
    if len(o) < 4 or bpm <= 0:
        return None
    period = 60.0 / bpm
    if not lock:
        period = comb_period(o.times, _weights(o), period)
    t0 = phase_for(o, period)
    period, t0 = refine(o, period, t0, lock_period=lock)
    n = int(np.floor((duration - t0) / period)) + 1
    beats = t0 + np.arange(max(0, n)) * period
    med, cov = errors(o, beats)
    return Fit(period=period, t0=t0, median_ms=med, coverage=cov)
