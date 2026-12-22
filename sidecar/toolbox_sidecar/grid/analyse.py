"""One signal to a beat grid: SPEC "A finer beat grid", all five steps.

1. a first guess of the tempo from the onset envelope (and half/double time),
2. every beat moved to the nearest onset, timed at audio rate,
3. one constant tempo fitted; steady when the median error is under 10 ms,
4. otherwise a grid per bar,
5. half and double time handled by ``tempo.match_tempo``.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np

from . import fit as fit_mod
from . import meter, tempo
from .onsets import ENV_FPS, HOP, SR, Onsets

LOOP_MAX_SEC = 75.0
ONE_SHOT_SEC = 1.5
DRIFT = 0.08


@dataclass
class Grid:
    bpm: float = 0.0
    first_ms: float = 0.0
    steady: bool = False
    bars_ms: list[float] = field(default_factory=list)
    confirmed: bool = False
    confidence: float = 0.0
    median_ms: float = 0.0
    problem: str = ""

    def json(self) -> dict[str, Any]:
        return {
            "bpm": round(float(self.bpm), 3),
            "firstMs": round(float(self.first_ms), 2),
            "steady": bool(self.steady),
            "barsMs": [] if self.steady else [round(float(b), 2) for b in self.bars_ms],
            "confirmed": bool(self.confirmed),
            "confidence": round(float(self.confidence), 3),
            "medianErrMs": round(float(self.median_ms), 2),
            "problem": self.problem,
        }

    def beat_times(self, duration: float) -> np.ndarray:
        """Beat times (seconds) from the first downbeat to the end of the file."""
        if self.bpm <= 0:
            return np.zeros(0)
        period = 60.0 / self.bpm
        if self.steady or len(self.bars_ms) < 2:
            start = self.first_ms / 1000.0
            n = max(0, int(np.ceil((duration - start) / period - 0.5)))
            return start + np.arange(n) * period
        bars = np.asarray(self.bars_ms) / 1000.0
        last = bars[-1] + (bars[-1] - bars[-2])
        edges = np.concatenate([bars, [last]])
        out = np.concatenate([edges[i] + (edges[i + 1] - edges[i]) * np.arange(4) / 4 for i in range(len(bars))])
        return out[out < duration - 0.5 * period]


def _backbeat(o: Onsets, period: float, t0: float, duration: float) -> float:
    """-1..1: how strongly kick and snare take turns at this beat length."""
    n = int((duration - t0) / period)
    if n < 6:
        return 0.0
    beats = t0 + np.arange(n) * period
    low = meter._at(o.env_low, beats)
    mid = meter._at(o.env_mid, beats)
    m = n // 2 * 2
    dl = low[0:m:2] - low[1:m:2]
    dm = mid[0:m:2] - mid[1:m:2]
    d = float(np.sqrt((dl * dl).sum() * (dm * dm).sum()))
    if d < 1e-6:
        return 0.0
    # only as trustworthy as the low end is uneven
    share = min(1.0, float(np.abs(dl).mean()) / (float(low.mean()) + 1e-6))
    return float(-(dl * dm).sum() / d) * share


def _pick_tempo(o: Onsets, duration: float) -> tuple[float, float]:
    """(bpm, periodicity) of the most believable metrical level."""
    best, best_s, best_p = 0.0, -1e9, 0.0
    for bpm, per in tempo.candidates(o.env):
        period = 60.0 / bpm
        f = fit_mod.constant_fit(o, bpm, duration)
        steadiness = 0.0
        if f is not None and abs(f.period / period - 1) < 0.025:
            # a level whose 16ths hold the hits for the whole file is the real one
            steadiness = max(0.0, _on_grid(o, f.period, f.t0))
            period, bpm = f.period, 60.0 / f.period
        t0 = f.t0 if f is not None and steadiness > 0 else fit_mod.phase_for(o, period)
        span = min(duration, 90.0)
        back = _backbeat(o, period, t0, span)
        beats = t0 + np.arange(int((span - t0) / period)) * period
        on = float(np.mean(meter._at(o.env, beats) > 0.15)) if beats.size else 0.0
        score = max(per, 0.0) * float(tempo.prior(bpm)) ** 0.6 * (1.0 + 0.5 * back) * (0.5 + 0.5 * on) * (0.35 + steadiness)
        if score > best_s:
            best, best_s, best_p = bpm, score, per
    return best, best_p


def _on_grid(o: Onsets, period: float, t0: float) -> float:
    """Share of onset weight on the 16th grid, above what chance would give."""
    step = period / 4
    d = (o.times - t0 + step / 2) % step - step / 2
    w = o.strength
    share = float(w[np.abs(d) < 0.014].sum() / max(w.sum(), 1e-9))
    chance = min(0.95, 0.028 / step)
    return (share - chance) / (1 - chance)


def _loop(o: Onsets, duration: float, known_bpm: float, role: str) -> Grid | None:
    """A file that is a whole number of bars long starts on beat one: exact."""
    if duration > LOOP_MAX_SEC or duration < 1.0:
        return None
    if known_bpm > 0:
        bars = duration * known_bpm / 240.0
        if round(bars) >= 1 and abs(bars - round(bars)) * 240.0 / known_bpm < 0.03:
            return Grid(bpm=240.0 * round(bars) / duration, first_ms=0.0, steady=True, confirmed=True, confidence=1.0,
                        median_ms=_loop_err(o, 60.0 / known_bpm, duration))
        return None
    options = []
    ac = tempo.autocorrelation(o.env) if len(o) >= 3 else None
    for bars in range(1, 65):
        bpm = 240.0 * bars / duration
        if not 62.0 <= bpm <= 200.0:
            continue
        period = 60.0 / bpm
        favour = 1.25 if bars in (1, 2, 4, 8, 16, 32) else 1.0
        if len(o) < 8 or float(np.median(np.diff(o.times))) > 1.2:  # too sparse to say anything about tempo
            options.append((favour * float(tempo.prior(bpm)), bpm, 0.0, False))
            continue
        fits = _on_grid(o, period, 0.0)
        per = float(tempo.periodicity(ac, np.array([bpm]))[0]) if ac is not None else 0.0
        back = _backbeat(o, period, 0.0, duration)
        score = favour * float(tempo.prior(bpm)) * max(fits, 0.0) * (0.4 + max(per, 0.0)) * (1.0 + 0.5 * back)
        options.append((score, bpm, fits, True))
    if not options:
        return None
    score, bpm, fits, heard = max(options)
    if heard and fits >= 0.6:
        return Grid(bpm=bpm, first_ms=0.0, steady=True, confirmed=True, confidence=min(1.0, 0.5 + 0.5 * fits),
                    median_ms=_loop_err(o, 60.0 / bpm, duration))
    bars = duration * bpm / 240.0
    powers = abs(np.log2(max(bars, 1e-9)) - round(np.log2(max(bars, 1e-9)))) < 1e-3
    if not heard and len(o) and powers and role in ("texture", "music", "bass", ""):
        # a pad or a drone: the length says loop, nothing says which tempo
        return Grid(bpm=bpm, first_ms=0.0, steady=True, confirmed=False, confidence=0.25)
    return None


def _near_loop(o: Onsets, duration: float, f: fit_mod.Fit) -> Grid | None:
    """Soft attacks (a voice, a bowed note) miss the strict test: if the free fit
    lands on a whole number of bars from the start, the loop is exact after all."""
    if duration > 40.0:
        return None
    bpm = 60.0 / f.period
    bars = round(duration * bpm / 240.0)
    if bars < 1:
        return None
    exact = 240.0 * bars / duration
    off = (f.t0 + f.period / 2) % f.period - f.period / 2
    if abs(bars * 4 * f.period - duration) > 0.04 or abs(off) > 0.06 or f.median_ms > 20:
        return None
    return Grid(bpm=exact, first_ms=0.0, steady=True, confirmed=True, confidence=0.7, median_ms=f.median_ms)


def _loop_err(o: Onsets, period: float, duration: float) -> float:
    if len(o) == 0:
        return 0.0
    med, _ = fit_mod.errors(o, np.arange(int(round(duration / period))) * period)
    return 0.0 if med >= 999 else med


def _tracked(o: Onsets, bpm: float, duration: float) -> np.ndarray:
    """Beats that follow a player: dynamic programming, then each to its nearest onset."""
    import librosa

    _, beats = librosa.beat.beat_track(onset_envelope=o.env, sr=SR, hop_length=HOP, bpm=bpm, tightness=300,
                                       units="time", trim=False)
    beats = np.asarray(beats, dtype=float)
    if len(beats) < 8:
        return beats
    period = 60.0 / bpm
    w = o.strength * (1 + o.low + 0.5 * o.mid)
    pos = beats.copy()
    conf = np.zeros(len(beats))
    for i, t in enumerate(beats):
        a, b = np.searchsorted(o.times, [t - 0.07, t + 0.07])
        if b > a:
            k = a + int(np.argmax(w[a:b] * np.exp(-0.5 * ((o.times[a:b] - t) / 0.04) ** 2)))
            pos[i], conf[i] = o.times[k], w[k] + 0.05
    # A local straight line through the neighbours keeps the grid from twitching.
    out = pos.copy()
    idx = np.arange(len(pos), dtype=float)
    for i in range(len(pos)):
        a, b = max(0, i - 8), min(len(pos), i + 9)
        x, y = idx[a:b] - i, pos[a:b]
        ww = conf[a:b] * np.exp(-0.5 * (x / 5.0) ** 2) + 1e-4
        for _ in range(2):
            mx, my = np.sum(ww * x) / ww.sum(), np.sum(ww * y) / ww.sum()
            slope = np.sum(ww * (x - mx) * (y - my)) / max(np.sum(ww * (x - mx) ** 2), 1e-9)
            line = my + slope * (x - mx)
            ww = ww * np.where(np.abs(y - line) > min(0.025, period * 0.08), 0.3, 1.0)
        out[i] = my - slope * mx
    return out


def fit_grid(
    o: Onsets,
    duration: float,
    *,
    bpm: float = 0.0,
    role: str = "",
    chroma: np.ndarray | None = None,
    chroma_fps: float = 0.0,
    power: np.ndarray | None = None,
    power_fps: float = 0.0,
) -> Grid:
    """The grid of one signal. `bpm` is a tempo that is already known (a loop, a Live set)."""
    known = bpm if bpm and bpm > 0 else 0.0
    if duration < ONE_SHOT_SEC or role == "one-shot":
        return Grid()
    power = power if power is not None else np.zeros(1)
    loop = _loop(o, duration, known, role)
    if loop is not None:
        return loop
    if len(o) < 8:
        if known:
            first = float(o.times[0]) if len(o) else 0.0
            return Grid(bpm=known, first_ms=first * 1000, steady=True, confirmed=True, confidence=0.5)
        return Grid(problem="no-beat")

    if known:
        guess, strength = known, 1.0
    else:
        guess, strength = _pick_tempo(o, duration)
    if guess <= 0:
        return Grid(problem="no-beat")

    f = fit_mod.constant_fit(o, guess, duration, lock=bool(known))
    if f is None:
        return Grid(problem="no-beat")
    if not known and (near := _near_loop(o, duration, f)) is not None:
        return near
    steady = f.median_ms < fit_mod.STEADY_MS and f.coverage >= 0.35
    beats = None
    if not steady and not known:
        beats = _tracked(o, 60.0 / f.period, duration)
        if len(beats) < 8:
            beats = None
    if beats is None:
        period = f.period
        start = f.t0 - period * np.floor(f.t0 / period)
        beats = start + np.arange(int((duration - start) / period)) * period
    period = float(np.median(np.diff(beats))) if len(beats) > 1 else f.period

    c = meter.cues(beats, o, chroma, chroma_fps, power, power_fps)
    first_hit = int(np.argmin(np.abs(beats - o.times[0]))) if len(o) and abs(float(beats[0]) - o.times[0]) < 8 * period else None
    phase, phase_conf = meter.downbeat_phase(c, first_hit)
    triple = meter.is_triple(c)

    bar = 4 * period
    g = Grid(bpm=60.0 / period, steady=steady or bool(known), median_ms=f.median_ms)
    g.confirmed = bool(known)
    if g.steady:
        first = float(beats[0] + phase * period)
        first -= bar * np.floor((first + 0.03) / bar)
        g.first_ms = max(0.0, first) * 1000.0
    else:
        downs = list(beats[phase::4])
        # carry the grid back to the start of the file and on to its end
        head = float(downs[1] - downs[0]) if len(downs) > 1 else bar
        while downs and downs[0] - head > -0.03:
            downs.insert(0, downs[0] - head)
        tail = float(downs[-1] - downs[-2]) if len(downs) > 1 else bar
        while downs and downs[-1] + tail < duration - period:
            downs.append(downs[-1] + tail)
        g.bars_ms = [max(0.0, d) * 1000.0 for d in downs]
        g.first_ms = g.bars_ms[0] if g.bars_ms else 0.0
        lengths = np.diff(downs)
        if lengths.size:
            med = float(np.median(lengths))
            g.bpm = 240.0 / med
            from scipy.ndimage import median_filter

            dev = np.abs(median_filter(lengths, size=3) / med - 1)
            if float(np.percentile(dev, 90)) > DRIFT:
                g.problem = "drifts"
        g.median_ms, _ = fit_mod.errors(o, g.beat_times(duration))
    if not known and strength < 0.06 and (g.steady or g.median_ms > 12):
        return Grid(problem="no-beat", median_ms=g.median_ms)
    if triple:
        g.problem = "not-4-4"
    if not known:
        fit_q = float(np.clip(1 - g.median_ms / 40.0, 0, 1))
        cov = f.coverage if g.steady else 0.6
        g.confidence = float(np.clip(0.45 * fit_q + 0.3 * min(1.0, cov * 1.5) + 0.25 * phase_conf, 0, 1))
        if g.problem:
            g.confidence *= 0.4
    else:
        g.confidence = 1.0
    return g


__all__ = ["Grid", "fit_grid", "ENV_FPS"]
