"""Onsets at audio rate.

A spectral flux at 5.8 ms finds the hits; each one is then re-timed on the
waveform itself (the point where a 1.5 ms energy envelope leaves the floor), so
times are good to a millisecond or two instead of an analysis frame.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

SR = 22050
HOP = 128
N_FFT = 1024
ENV_FPS = SR / HOP
CHUNK = 4096
#: log-spaced band edges for the flux
EDGES = [30, 70, 120, 200, 320, 500, 800, 1200, 2000, 3200, 5000, 7500, 11025]
#: onsets quieter than this below the file's loud level are ignored (dB)
FLOOR_DB = 45.0


@dataclass
class Onsets:
    times: np.ndarray  # seconds, sorted
    strength: np.ndarray  # 0..1
    low: np.ndarray  # flux under 120 Hz at the onset (kick), 0..1
    mid: np.ndarray  # 200 Hz-5 kHz (snare), 0..1
    high: np.ndarray  # over 5 kHz (hats), 0..1
    env: np.ndarray  # full-band flux at ENV_FPS, 0..1
    env_low: np.ndarray
    env_mid: np.ndarray

    def __len__(self) -> int:
        return len(self.times)


def _flux(y: np.ndarray) -> np.ndarray:
    """(bands, frames) positive difference of log band energy."""
    n_f = 1 + len(y) // HOP
    yp = np.pad(y.astype(np.float32), (N_FFT // 2, N_FFT // 2 + HOP))
    win = np.hanning(N_FFT).astype(np.float32)
    freqs = np.fft.rfftfreq(N_FFT, 1.0 / SR)
    idx = np.searchsorted(freqs, EDGES)
    bands = np.zeros((len(EDGES) - 1, n_f), dtype=np.float32)
    view = np.lib.stride_tricks.sliding_window_view(yp, N_FFT)[::HOP][:n_f]
    for a in range(0, n_f, CHUNK):
        spec = np.fft.rfft(view[a : a + CHUNK] * win, axis=1)
        p = (spec.real**2 + spec.imag**2).astype(np.float32)
        for i in range(len(EDGES) - 1):
            bands[i, a : a + len(p)] = p[:, idx[i] : max(idx[i + 1], idx[i] + 1)].sum(axis=1)
    top = float(np.percentile(bands.sum(axis=0), 99.5)) if n_f else 0.0
    floor = max(top * 10 ** (-FLOOR_DB / 10), 1e-12)
    db = 10.0 * np.log10(bands + floor)
    lag = 2
    prev = np.concatenate([np.repeat(db[:, :1], lag, axis=1), db[:, :-lag]], axis=1)
    return np.maximum(db - prev, 0.0)


def _norm(x: np.ndarray) -> np.ndarray:
    if not x.size:
        return x
    nz = x[x > 0]
    top = float(np.percentile(nz, 99)) if nz.size else 0.0
    return np.clip(x / top, 0.0, 1.0).astype(np.float32) if top > 1e-9 else np.zeros_like(x, dtype=np.float32)


def _refine(y: np.ndarray, cum: np.ndarray, frame: int) -> float:
    """The audio-rate start of the attack near flux frame `frame` (seconds)."""
    w = int(0.0015 * SR)
    c = frame * HOP
    a, b = max(0, c - int(0.025 * SR)), min(len(y) - w, c + int(0.040 * SR))
    if b - a < 8:
        return c / SR
    env = cum[a + w : b + w] - cum[a:b]  # energy of [i, i+w)
    env = np.sqrt(np.maximum(env, 0.0))
    peak = int(np.argmax(np.diff(env, prepend=env[:1]) if env.size > 1 else env))
    # the top of this attack, then walk back to where it left the floor
    top = peak + int(np.argmax(env[peak : peak + int(0.012 * SR)]))
    lo_from = max(0, peak - int(0.020 * SR))
    floor = float(env[lo_from : peak + 1].min())
    thr = floor + 0.2 * (float(env[top]) - floor)
    i = peak
    while i > lo_from and env[i] > thr:
        i -= 1
    return (a + i + w * 0.8) / SR


def detect(y: np.ndarray, min_gap: float = 0.05) -> Onsets:
    """Onsets of a mono signal at SR."""
    empty = np.zeros(0)
    if len(y) < N_FFT or float(np.max(np.abs(y), initial=0.0)) < 1e-5:
        e = np.zeros(max(1, len(y) // HOP), dtype=np.float32)
        return Onsets(empty, empty, empty, empty, empty, e, e, e)
    flux = _flux(y)
    env = _norm(flux.mean(axis=0))
    low = _norm(flux[0:2].mean(axis=0))
    mid = _norm(flux[3:10].mean(axis=0))
    high = _norm(flux[10:].mean(axis=0))

    from scipy.ndimage import maximum_filter1d, uniform_filter1d

    gap = max(1, int(round(min_gap * ENV_FPS)))
    local_max = maximum_filter1d(env, size=2 * gap + 1)
    mean = uniform_filter1d(env, size=int(0.25 * ENV_FPS) | 1)
    cand = np.flatnonzero((env >= local_max) & (env > mean + 0.04) & (env > 0.07))
    # pre-emphasis so the attack of a low note is still sharp
    ye = np.empty_like(y)
    ye[0] = y[0]
    ye[1:] = y[1:] - 0.9 * y[:-1]
    cum = np.concatenate([[0.0], np.cumsum(ye.astype(np.float64) ** 2)])

    times, strength, lo, md, hi = [], [], [], [], []
    last = -1.0
    for f in cand:
        t = max(0.0, _refine(ye, cum, int(f)))
        a, b = max(0, f - 2), min(len(env), f + 3)
        s = float(env[a:b].max())
        if t - last < min_gap:
            if times and s > strength[-1]:
                times[-1], strength[-1] = t, s
            continue
        last = t
        times.append(t)
        strength.append(s)
        lo.append(float(low[a:b].max()))
        md.append(float(mid[a:b].max()))
        hi.append(float(high[a:b].max()))
    return Onsets(np.array(times), np.array(strength), np.array(lo), np.array(md), np.array(hi), env, low, mid)
