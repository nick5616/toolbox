"""Small audio tools for Bloom. numpy and scipy only, everything seeded or pure.

Filters are zero-phase (forward and back) so a filtered copy stays in step with
its source: neighbouring Bloom stages crossfade without cancelling.
"""

from __future__ import annotations

import numpy as np
from scipy import signal

SR = 44100


def sos_filter(x: np.ndarray, kind: str, hz: float | tuple[float, float], order: int = 2, wrap: bool = False) -> np.ndarray:
    """Zero-phase Butterworth. ``wrap`` treats x as a loop, so its ends stay joined."""
    nyq = SR / 2
    wn = np.clip(np.asarray(hz, dtype=float) / nyq, 1e-4, 0.999)
    sos = signal.butter(order, wn, btype=kind, output="sos")
    n = len(x)
    pad = min(n, SR // 2)
    if wrap and n > 64:
        y = np.concatenate([x[-pad:], x, x[:pad]])
        return signal.sosfiltfilt(sos, y, axis=0, padlen=0)[pad : pad + n]
    return signal.sosfiltfilt(sos, x, axis=0, padlen=min(n - 1, 256)) if n > 8 else x.copy()


def envelope(x: np.ndarray, ms: float, wrap: bool = False) -> np.ndarray:
    """Zero-lag RMS envelope of a mono or stereo signal."""
    p = x * x if x.ndim == 1 else np.mean(x * x, axis=1)
    win = max(1, int(SR * ms / 1000))
    mode = "wrap" if wrap else "constant"
    pad = min(win, len(p))
    q = np.pad(p, (pad, pad), mode=mode)
    c = np.cumsum(np.insert(q, 0, 0.0))
    out = (c[win:] - c[:-win]) / win
    start = max(0, pad - win // 2)
    out = out[start : start + len(p)]
    if len(out) < len(p):
        out = np.pad(out, (0, len(p) - len(out)), mode="edge")
    return np.sqrt(np.maximum(out, 0.0))


def width(x: np.ndarray, side_gain: float) -> np.ndarray:
    mid = (x[:, 0] + x[:, 1]) * 0.5
    side = (x[:, 0] - x[:, 1]) * 0.5 * side_gain
    return np.stack([mid + side, mid - side], axis=1)


def mono(x: np.ndarray) -> np.ndarray:
    return (x[:, 0] + x[:, 1]) * 0.5


def fades(seg: np.ndarray, in_ms: float, out_ms: float) -> np.ndarray:
    """Equal-power fades on a copy."""
    y = seg.copy()
    n = len(y)
    a = min(n, max(1, int(SR * in_ms / 1000)))
    b = min(n, max(1, int(SR * out_ms / 1000)))
    y[:a] *= np.sin(np.linspace(0, np.pi / 2, a))[:, None]
    y[n - b :] *= np.cos(np.linspace(0, np.pi / 2, b))[:, None]
    return y


def place(buf: np.ndarray, seg: np.ndarray, at: int, gain: float = 1.0, loop_len: int = 0) -> None:
    """Adds seg at sample ``at``. Before the start of a loop it wraps to the end."""
    if at < 0 and loop_len:
        head = min(-at, len(seg))
        place(buf[:loop_len], seg[:head], loop_len + at, gain)
        seg, at = seg[head:], 0
    elif at < 0:
        seg, at = seg[-at:], 0
    end = min(len(buf), at + len(seg))
    if end > at:
        buf[at:end] += seg[: end - at] * gain


def reverb(x: np.ndarray, seconds: float, damp_hz: float, seed: int, predelay_ms: float = 12.0) -> np.ndarray:
    """Wet only, len(x) + the tail long. The room is made of seeded noise; the
    sound in it is only ever the source."""
    rng = np.random.default_rng(seed)
    n = max(64, int(SR * seconds))
    t = np.arange(n) / SR
    ir = rng.standard_normal((n, 2)) * np.exp(-6.9 * t / seconds)[:, None]
    ir = sos_filter(ir, "lowpass", damp_hz, 1)
    ir = sos_filter(ir, "highpass", 90, 1)
    ramp = min(n, int(SR * 0.008))
    ir[:ramp] *= np.linspace(0, 1, ramp)[:, None]
    ir /= np.sqrt(np.sum(ir * ir, axis=0, keepdims=True)) + 1e-12
    ir = np.concatenate([np.zeros((int(SR * predelay_ms / 1000), 2)), ir])
    out = np.stack([signal.oaconvolve(x[:, c], ir[:, c]) for c in range(2)], axis=1)
    return out


def wobble_delay(x: np.ndarray, base_ms: float, depth_ms: float, cycles: int, phase: float, wrap: bool) -> np.ndarray:
    """A slowly moving delay (chorus, tape wow). Whole cycles over the file, so a loop stays a loop."""
    n = len(x)
    lfo = np.sin(2 * np.pi * (cycles * np.arange(n) / max(1, n) + phase))
    d = (base_ms + depth_ms * lfo) * SR / 1000
    idx = np.arange(n) - d
    idx = np.mod(idx, n) if wrap else np.clip(idx, 0, n - 1)
    i0 = np.floor(idx).astype(np.int64)
    frac = (idx - i0)[:, None]
    i1 = (i0 + 1) % n if wrap else np.minimum(i0 + 1, n - 1)
    y = x[i0] * (1 - frac) + x[i1] * frac
    if not wrap:
        y[: int(base_ms * SR / 1000)] = 0
    return y


def loudness(x: np.ndarray) -> float:
    """Gated, K-weighted level in dB of the parts that are sounding. Silence
    between hits doesn't count, so one hit alone reads as loud as itself."""
    if len(x) == 0 or not np.any(x):
        return -120.0
    # K-weighting: the shelf and the high-pass of BS.1770, at 44.1 kHz.
    y = signal.lfilter([1.5308412300, -2.6509799893, 1.1690790340], [1.0, -1.6636551132, 0.7125954280], x, axis=0)
    y = signal.lfilter([1.0, -2.0, 1.0], [1.0, -1.9891696736, 0.9891990357], y, axis=0)
    p = np.sum(y * y, axis=1)
    block = min(len(p), int(SR * 0.2))
    hop = max(1, block // 4)
    c = np.cumsum(np.insert(p, 0, 0.0))
    starts = np.arange(0, len(p) - block + 1, hop)
    z = (c[starts + block] - c[starts]) / block
    z = z[z > 10 ** ((-70 + 0.691) / 10)]
    if len(z) == 0:
        return -120.0
    z = z[z > np.max(z) * 0.08]  # against the loudest moment, so long quiet rings don't count
    return float(-0.691 + 10 * np.log10(np.mean(z) + 1e-20))


def soft_ceiling(x: np.ndarray, knee: float = 0.88, top: float = 0.985) -> np.ndarray:
    """Rounds off anything above the knee; below it nothing changes."""
    a = np.abs(x)
    over = a > knee
    if not np.any(over):
        return x
    y = x.copy()
    room = top - knee
    y[over] = np.sign(x[over]) * (knee + room * np.tanh((a[over] - knee) / room))
    return y


def onsets(x: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Onset samples and strengths 0..1, by spectral flux, moved back to the start of the rise."""
    m = mono(x)
    nfft, hop = 1024, 256
    if len(m) < nfft:
        m = np.pad(m, (0, nfft - len(m)))
    pad = np.pad(m, (nfft // 2, nfft // 2))
    frames = np.lib.stride_tricks.sliding_window_view(pad, nfft)[::hop]
    win = np.hanning(nfft).astype(np.float64)
    flux = np.zeros(len(frames))
    prev = np.zeros(nfft // 2 + 1)
    for a in range(0, len(frames), 4096):
        mag = np.log1p(40 * np.abs(np.fft.rfft(frames[a : a + 4096] * win, axis=1)))
        d = np.diff(np.concatenate([prev[None, :], mag]), axis=0)
        flux[a : a + len(mag)] = np.sum(np.maximum(d, 0), axis=1)
        prev = mag[-1]
    if not np.any(flux > 0):
        return np.zeros(0, int), np.zeros(0)
    top = np.percentile(flux, 99.5) + 1e-9
    local = signal.medfilt(flux, min(31, (len(flux) - 1) | 1))
    peaks, _ = signal.find_peaks(flux - local, height=top * 0.08, distance=max(1, int(0.07 * SR / hop)), prominence=top * 0.06)
    if len(flux) > 1 and flux[0] > top * 0.25 and (len(peaks) == 0 or peaks[0] > 8):
        peaks = np.insert(peaks, 0, 0)
    env = envelope(x, 2.0)
    at, amt = [], []
    for p in peaks:
        c = p * hop
        lo, hi = max(0, c - int(0.03 * SR)), min(len(m), c + int(0.03 * SR))
        if hi <= lo:
            continue
        seg = env[lo:hi]
        peak = lo + int(np.argmax(seg))
        floor = env[lo:peak + 1].min() if peak > lo else env[lo]
        thr = floor + 0.2 * (env[peak] - floor)
        k = peak
        while k > lo and env[k] > thr:
            k -= 1
        at.append(k)
        amt.append(float(np.clip((flux[p] - local[p]) / top, 0, 1) * 0.5 + 0.5 * np.clip(env[peak] / (env.max() + 1e-9), 0, 1)))
    return np.asarray(at, int), np.asarray(amt, float)
