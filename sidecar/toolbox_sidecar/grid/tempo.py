"""Tempo candidates and the half/double helper."""

from __future__ import annotations

import numpy as np

from .onsets import ENV_FPS

BPM_LO, BPM_HI = 58.0, 205.0
FACTORS = (0.5, 1.0, 2.0)


def match_tempo(bpm: float, ref: float) -> tuple[float, float]:
    """(factor, stretch): read `bpm` as bpm*factor to sit closest to `ref`.

    85 and 170 give (2.0, 1.0): no stretching. `stretch` is ref / (bpm*factor).
    """
    if bpm <= 0 or ref <= 0:
        return 1.0, 1.0
    f = min(FACTORS, key=lambda k: abs(np.log2(ref / (bpm * k))))
    return float(f), float(ref / (bpm * f))


def prior(bpm: np.ndarray | float) -> np.ndarray:
    return np.exp(-0.5 * (np.log2(np.asarray(bpm, dtype=float) / 122.0) / 0.75) ** 2)


def autocorrelation(env: np.ndarray) -> np.ndarray:
    """Normalised autocorrelation of the onset envelope (lag 0 = 1)."""
    if env.size < 8:
        return np.zeros(8)
    x = env - env.mean()
    n = 1 << int(np.ceil(np.log2(len(x) * 2)))
    f = np.fft.rfft(x, n)
    ac = np.fft.irfft(f * np.conj(f), n)[: len(x)]
    if ac[0] <= 1e-12:
        return np.zeros(len(x))
    # unbiased, so long lags aren't punished
    ac = ac / np.maximum(len(x) - np.arange(len(x)), len(x) // 4)
    return ac / ac[0]


def periodicity(ac: np.ndarray, bpm: np.ndarray) -> np.ndarray:
    """How strongly the envelope repeats every 1, 2, 4 and 8 beats."""
    lag = 60.0 / np.asarray(bpm, dtype=float) * ENV_FPS
    idx = np.arange(len(ac))
    out = np.zeros_like(lag)
    weight = np.zeros_like(lag)
    for k, w in ((1, 1.0), (2, 0.9), (4, 0.9), (8, 0.6)):
        ok = lag * k < len(ac) - 1
        out += np.where(ok, w * np.interp(lag * k, idx, ac), 0.0)
        weight += np.where(ok, w, 0.0)
    return out / np.maximum(weight, 1e-9)


def candidates(env: np.ndarray, count: int = 8) -> list[tuple[float, float]]:
    """[(bpm, periodicity)] local maxima, plus the halves and doubles of the best."""
    ac = autocorrelation(env)
    bpm = np.arange(BPM_LO, BPM_HI, 0.2)
    score = periodicity(ac, bpm)
    peaks = [i for i in range(1, len(bpm) - 1) if score[i] >= score[i - 1] and score[i] > score[i + 1]]
    peaks.sort(key=lambda i: -score[i] * prior(bpm[i]))
    out = [(float(bpm[i]), float(score[i])) for i in peaks[:count]]
    if out:
        best = out[0][0]
        for k in (0.5, 2.0, 2.0 / 3.0, 1.5):
            v = best * k
            if BPM_LO <= v <= BPM_HI and all(abs(v - b) / v > 0.02 for b, _ in out):
                near = (bpm > v * 0.985) & (bpm < v * 1.015)
                if near.any():
                    i = np.flatnonzero(near)[int(np.argmax(score[near]))]
                    out.append((float(bpm[i]), float(score[i])))
    return out
