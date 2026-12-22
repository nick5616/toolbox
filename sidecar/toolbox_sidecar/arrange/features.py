"""Spectra, chroma, per-beat harmony and per-bar energy."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..grid.onsets import SR

N_FFT = 2048
CHROMA_HOP = 2048
CHROMA_FPS = SR / CHROMA_HOP
#: the five bands of Track.bands (Hz)
BANDS = [(20, 60), (60, 250), (250, 2000), (2000, 6000), (6000, SR / 2)]


@dataclass
class Spectra:
    fps: float
    power: np.ndarray  # total, per frame
    bands: np.ndarray  # (5, frames)
    centroid: np.ndarray  # Hz
    flatness: np.ndarray  # 0..1
    low: np.ndarray  # share under 200 Hz
    high: np.ndarray  # share over 4 kHz


def spectra(y: np.ndarray) -> Spectra:
    hop = int(np.clip(len(y) // 1024, 64, 1024))
    n_f = 1 + len(y) // hop
    yp = np.pad(y.astype(np.float32), (N_FFT // 2, N_FFT // 2 + hop))
    view = np.lib.stride_tricks.sliding_window_view(yp, N_FFT)[::hop][:n_f]
    win = np.hanning(N_FFT).astype(np.float32)
    freqs = np.fft.rfftfreq(N_FFT, 1 / SR)
    sel = [(freqs >= lo) & (freqs < hi + 1) for lo, hi in BANDS]
    flat_sel = (freqs >= 100) & (freqs < 10000)
    out = {k: np.zeros(n_f, dtype=np.float32) for k in ("power", "centroid", "flatness", "low", "high")}
    bands = np.zeros((5, n_f), dtype=np.float32)
    for a in range(0, n_f, 2048):
        spec = np.fft.rfft(view[a : a + 2048] * win, axis=1)
        p = (spec.real**2 + spec.imag**2).astype(np.float32)
        b = a + len(p)
        total = p[:, 1:].sum(axis=1)
        out["power"][a:b] = total
        for i, s in enumerate(sel):
            bands[i, a:b] = p[:, s].sum(axis=1)
        out["centroid"][a:b] = (p[:, 1:] @ freqs[1:].astype(np.float32)) / (total + 1e-12)
        f = p[:, flat_sel]
        out["flatness"][a:b] = np.exp(np.mean(np.log(f + 1e-10), axis=1)) / (np.mean(f, axis=1) + 1e-10)
        out["low"][a:b] = p[:, freqs < 200][:, 1:].sum(axis=1) / (total + 1e-12)
        out["high"][a:b] = p[:, freqs >= 4000].sum(axis=1) / (total + 1e-12)
    # per-sample power, so numbers don't depend on the window
    scale = float((win**2).sum()) * N_FFT / 2
    out["power"] /= scale
    bands /= scale
    return Spectra(SR / hop, out["power"], bands, out["centroid"], out["flatness"], out["low"], out["high"])


def chroma(y: np.ndarray) -> np.ndarray:
    """(12, frames) pitch-class energy, C first, not normalised per frame."""
    import librosa

    if len(y) < SR // 2 or float(np.max(np.abs(y), initial=0)) < 1e-5:
        y = np.pad(y, (0, max(0, SR // 2 - len(y))))
        c = librosa.feature.chroma_stft(y=y, sr=SR, n_fft=4096, hop_length=CHROMA_HOP, norm=None, tuning=0.0)
        return np.sqrt(np.maximum(c, 0)).astype(np.float32)
    c = librosa.feature.chroma_cqt(y=y, sr=SR, hop_length=CHROMA_HOP, norm=None, tuning=0.0)
    return np.asarray(c, dtype=np.float32)


def beat_chroma(c: np.ndarray, beats: np.ndarray, duration: float) -> np.ndarray:
    """(beats, 12): median chroma of each beat, 0..1 against the file's loudest."""
    n = len(beats)
    out = np.zeros((n, 12), dtype=np.float32)
    if n == 0 or c.shape[1] == 0:
        return out
    period = float(np.median(np.diff(beats))) if n > 1 else 0.5
    for i, t in enumerate(beats):
        end = beats[i + 1] if i + 1 < n else min(duration, t + period)
        a = int(np.clip(round(t * CHROMA_FPS), 0, c.shape[1] - 1))
        b = int(np.clip(round(end * CHROMA_FPS), a + 1, c.shape[1]))
        out[i] = np.median(c[:, a:b], axis=1)
    top = float(np.percentile(out.max(axis=1), 98)) if n else 0.0
    if top <= 1e-9:
        return np.zeros_like(out)
    out = np.clip(out / top, 0, 1)
    out[out.max(axis=1) < 0.04] = 0
    return out


def chords(bc: np.ndarray, beats: np.ndarray, duration: float) -> list[str]:
    """One chord name per beat ("" = none)."""
    from ..viz import harmony

    if not len(bc):
        return []
    _, _, states = harmony.decide_chords(bc.T.astype(np.float64), beats * 1000.0, duration * 1000.0)
    _, meta = harmony.templates()
    return [harmony.chord_name(*meta[s]) if s >= 0 and bc[i].max() > 0 else "" for i, s in enumerate(states)]


def key_of(c: np.ndarray) -> tuple[str, float]:
    from ..handlers.analysis import rank_keys

    mean = c.sum(axis=1) if c.size else np.zeros(12)
    if float(mean.max(initial=0)) <= 1e-9 or float(mean.std()) / float(mean.mean()) < 0.08:
        return "", 0.0
    best = rank_keys(mean)[0]
    return best["key"], float(np.clip(best["r"], 0, 1))


def bar_edges(grid_bars: np.ndarray, duration: float) -> list[tuple[float, float]]:
    """(start, end) of every bar that is at least a quarter inside the file."""
    out = []
    for i, a in enumerate(grid_bars):
        b = grid_bars[i + 1] if i + 1 < len(grid_bars) else a + (a - grid_bars[i - 1] if i else duration - a)
        if a >= duration or min(b, duration) - a < 0.25 * (b - a):
            continue
        out.append((float(a), float(b)))
    return out


def per_bar(s: Spectra, bars: list[tuple[float, float]]) -> tuple[np.ndarray, np.ndarray]:
    """(bars x 5 band energies, energy per bar), both 0..1 within the file."""
    n = len(bars)
    bands = np.zeros((n, 5))
    energy = np.zeros(n)
    for k, (a, b) in enumerate(bars):
        i = int(np.clip(round(a * s.fps), 0, len(s.power) - 1))
        j = int(np.clip(round(b * s.fps), i + 1, len(s.power)))
        bands[k] = s.bands[:, i:j].mean(axis=1)
        energy[k] = s.power[i:j].mean()

    def scale(x: np.ndarray, span: float) -> np.ndarray:
        if not x.size or x.max() <= 1e-12:
            return np.zeros_like(x, dtype=np.float32)
        db = 10 * np.log10(x + 1e-15)
        out = np.clip((db - (db.max() - span)) / span, 0, 1)
        out[x < 1e-9] = 0
        return out.astype(np.float32)

    return scale(bands, 48.0), scale(energy, 36.0)
