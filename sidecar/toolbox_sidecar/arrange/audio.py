"""Decoding: mono at the analysis rate, plus level and loudness at the file's own rate."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..grid.onsets import SR
from ..registry import HandlerError

MAX_SEC = 30 * 60
#: below this peak a file is silent; quiet files above it are analysed as usual
SILENT_DB = -72.0


@dataclass
class Audio:
    mono: np.ndarray  # float32 at SR
    duration: float  # seconds
    peak_db: float
    loudness: float  # LUFS
    silent: bool


def _read(path: str) -> tuple[np.ndarray, int]:
    """(channels, frames) float32 at the file's own rate."""
    import soundfile as sf

    try:
        with sf.SoundFile(path) as f:
            if f.frames / max(f.samplerate, 1) > MAX_SEC:
                raise HandlerError("validation", "Sounds longer than 30 minutes can't be prepared", "Trim the file first.")
            y = f.read(dtype="float32", always_2d=True)
            return y.T, f.samplerate
    except HandlerError:
        raise
    except Exception:
        pass
    try:  # formats libsndfile can't read (m4a, some mp3s)
        import librosa

        y, sr = librosa.load(path, sr=None, mono=False, duration=MAX_SEC + 1)
    except Exception as e:
        raise HandlerError("tool_failed", f"Couldn't read audio: {e}", "Is this a valid audio file?") from e
    y = np.atleast_2d(np.asarray(y, dtype=np.float32))
    if y.shape[1] / sr > MAX_SEC:
        raise HandlerError("validation", "Sounds longer than 30 minutes can't be prepared", "Trim the file first.")
    return y, int(sr)


def _biquad_shelf(sr: int) -> tuple[list[float], list[float]]:
    f0, gain, q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    k = np.tan(np.pi * f0 / sr)
    vh = 10 ** (gain / 20)
    vb = vh**0.4996667741545416
    a0 = 1 + k / q + k * k
    b = [(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0]
    return b, [1.0, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]


def _biquad_hp(sr: int) -> tuple[list[float], list[float]]:
    f0, q = 38.13547087602444, 0.5003270373238773
    k = np.tan(np.pi * f0 / sr)
    a0 = 1 + k / q + k * k
    return [1.0, -2.0, 1.0], [1.0, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]


def lufs(y: np.ndarray, sr: int) -> float:
    """BS.1770 integrated loudness of (channels, frames); -70 for silence.

    Filtered a few seconds at a time and kept as 100 ms sums, so ten minutes
    cost little memory. The faint offset keeps the filters out of denormals in
    long silences, which would make them many times slower.
    """
    from scipy.signal import lfilter

    chans = y[:2]
    n = chans.shape[1]
    if n == 0:
        return -70.0
    hop = max(1, int(0.1 * sr))
    chunk = hop * 50
    sums = np.zeros((n + hop - 1) // hop)
    for ch in chans:
        shelf, hp = _biquad_shelf(sr), _biquad_hp(sr)
        z1, z2 = np.zeros(2), np.zeros(2)
        for a in range(0, n, chunk):
            x = ch[a : a + chunk].astype(np.float64) + 1e-18
            x[::2] += 1e-18
            x, z1 = lfilter(*shelf, x, zi=z1)
            x, z2 = lfilter(*hp, x, zi=z2)
            starts = np.arange(0, len(x), hop)
            part = np.add.reduceat(x * x, starts)
            sums[a // hop : a // hop + len(part)] += part
    if n <= 4 * hop:
        means = np.array([sums.sum() / n])
    else:
        full = sums[: n // hop]
        means = np.convolve(full, np.ones(4), mode="valid") / (4 * hop)
    loud = -0.691 + 10 * np.log10(np.maximum(means, 1e-12))
    keep = loud > -70
    if not keep.any():
        return -70.0
    rel = -0.691 + 10 * np.log10(means[keep].mean()) - 10
    keep2 = keep & (loud > rel)
    return float(-0.691 + 10 * np.log10(means[keep2].mean()))


def load(path: str) -> Audio:
    y, sr = _read(path)
    if y.shape[1] == 0:
        return Audio(np.zeros(1, dtype=np.float32), 0.0, -120.0, -70.0, True)
    y = np.nan_to_num(y, copy=False)
    peak = float(max(y.max(), -y.min()))
    peak_db = 20 * np.log10(peak) if peak > 1e-6 else -120.0
    mono = y.mean(axis=0).astype(np.float32)
    duration = y.shape[1] / sr
    loud = lufs(y, sr)
    if sr != SR:
        import soxr

        mono = soxr.resample(mono, sr, SR).astype(np.float32)
    return Audio(mono, float(duration), float(peak_db), loud, bool(peak_db < SILENT_DB))
