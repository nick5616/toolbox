"""Bloom: a sound at every stage of its life, made only from itself (SPEC "Bloom").

Every stage is exactly as long as its source and in step with it, so the mixer
can swap or crossfade stages on any bar. What rings past the end is a separate
tail. ``bloom`` itself is the original file: nothing is made for it.

Variants are seeded takes of one stage (another hit for the seed, another set
of extra hits for overgrown …) so a loop that repeats doesn't repeat.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from . import bloom_dsp as d
from .bloom_dsp import SR

STAGES = ["seed", "sprout", "bud", "overgrown", "gone-to-seed", "pressed", "roots"]

# Loudness against the original, in dB. A memory and a shadow sit back a little.
LEVEL = {"seed": 0.0, "sprout": 0.0, "bud": -0.5, "overgrown": 0.3, "gone-to-seed": -1.5, "pressed": -3.0, "roots": -4.0}

MAX_TAIL = 6.0


@dataclass
class Event:
    at: int
    end: int
    strength: float
    level: float


@dataclass
class Source:
    x: np.ndarray  # (n, 2) float64
    bpm: float
    first: int  # sample of the first downbeat
    role: str
    loop: bool  # a whole number of bars: process it as a circle
    sustained: bool
    events: list[Event] = field(default_factory=list)
    notes: list[tuple[int, int, float]] = field(default_factory=list)  # start, end, amount

    @property
    def n(self) -> int:
        return len(self.x)

    @property
    def beat(self) -> int:
        return max(1, int(round(SR * 60 / self.bpm)))

    @property
    def bar(self) -> int:
        return 4 * self.beat


def guess_bpm(seconds: float) -> float:
    """A loop's tempo from its length: the whole number of bars that lands nearest 120."""
    best, score = 120.0, 9.0
    for bars in (1, 2, 4, 8, 16, 32, 64, 128):
        bpm = bars * 240 / max(seconds, 1e-3)
        if 70 <= bpm <= 180:
            s = abs(np.log2(bpm / 120))
            if s < score:
                best, score = bpm, s
    return float(best)


def analyse(
    x: np.ndarray,
    bpm: float = 0.0,
    first_ms: float = 0.0,
    role: str = "",
    hits_ms: list[float] | None = None,
    hits_amt: list[float] | None = None,
    notes: list[dict] | None = None,
) -> Source:
    n = len(x)
    seconds = n / SR
    if bpm <= 0:
        bpm = guess_bpm(seconds)
    bar = 240 / bpm
    bars = seconds / bar
    loop = round(bars) >= 1 and abs(bars - round(bars)) * bar < 0.03 and first_ms < 30
    src = Source(x=x, bpm=float(bpm), first=int(max(0.0, first_ms) * SR / 1000), role=role, loop=loop, sustained=False)

    if hits_ms:
        at = np.asarray([int(h * SR / 1000) for h in hits_ms], int)
        amt = np.asarray(hits_amt if hits_amt and len(hits_amt) == len(at) else np.ones(len(at)), float)
        keep = (at >= 0) & (at < n)
        at, amt = at[keep], amt[keep]
        order = np.argsort(at)
        at, amt = at[order], amt[order]
    else:
        at, amt = d.onsets(x)

    env = d.envelope(x, 20)
    loud = env > (env.max() + 1e-12) * 0.08
    # Held sounds: mostly loud, and either few onsets or a level that hardly moves.
    steady = np.percentile(env, 20) > 0.45 * (np.percentile(env, 90) + 1e-12)
    per_bar = len(at) / max(1.0, bars)
    src.sustained = bool(role == "texture" or (np.mean(loud) > 0.8 and (per_bar < 1.5 or steady)))

    if notes:
        for note in notes:
            a = int(note.get("atMs", 0) * SR / 1000)
            b = a + int(note.get("ms", 0) * SR / 1000)
            if 0 <= a < n and b > a:
                src.notes.append((a, min(n, b), float(note.get("amt", 1.0))))

    if role == "one-shot" or (seconds < 1.5 and len(at) < 3):
        # One hit: it is the whole sound.
        src.sustained, src.loop = False, False
        src.events.append(Event(0, n, 1.0, float(np.sqrt(np.mean(d.mono(x) ** 2) + 1e-20))))
    elif src.sustained or len(at) < 2:
        # Slices on the grid stand in for hits.
        step = src.beat
        starts = list(range(src.first % step, n, step)) or [0]
        for i, a in enumerate(starts):
            b = starts[i + 1] if i + 1 < len(starts) else n
            lev = float(np.sqrt(np.mean(d.mono(x[a:b]) ** 2) + 1e-20))
            src.events.append(Event(a, b, 0.0, lev))
    else:
        for i, a in enumerate(at):
            b = int(at[i + 1]) if i + 1 < len(at) else n
            head = d.mono(x[a : min(b, a + int(0.15 * SR))])
            lev = float(np.sqrt(np.mean(head**2) + 1e-20))
            src.events.append(Event(int(a), b, float(amt[i]), lev))

    top = max((e.level for e in src.events), default=1.0) or 1.0
    for e in src.events:
        in_bar = ((e.at - src.first) % src.bar) / src.beat
        on = 0.0
        for beat, w in ((0.0, 0.25), (2.0, 0.15), (4.0, 0.25)):
            if abs(in_bar - beat) < 0.12:
                on = w
        e.strength = 0.45 * e.strength + 0.55 * e.level / top + on
    return src


def _ranked(src: Source) -> list[Event]:
    audible = [e for e in src.events if e.level > 0.05 * max(x.level for x in src.events)]
    return sorted(audible or src.events, key=lambda e: (-e.strength, e.at))


def _segment(src: Source, a: int, b: int, max_len: int, in_ms: float, out_ms: float) -> np.ndarray:
    """A piece of the source starting a hair before its onset, so the attack is whole."""
    lead = int(in_ms * SR / 1000)
    start = max(0, a - lead)
    end = min(src.n, b, a + max_len)
    end = max(end, min(src.n, a + int(0.06 * SR)))
    return d.fades(src.x[start:end], max(1.0, (a - start) * 1000 / SR), min(out_ms, (end - start) * 500 / SR))


def _lead(src: Source, a: int, in_ms: float) -> int:
    return a - max(0, a - int(in_ms * SR / 1000))


def seed(src: Source, rng: np.random.Generator, v: int) -> np.ndarray:
    """One note or hit, alone, with space around it."""
    tail = int(SR * 3.0)
    buf = np.zeros((src.n + tail, 2))
    in_ms = 4.0
    if src.notes and not src.sustained:
        notes = sorted(src.notes, key=lambda t: -(t[2] * min(t[1] - t[0], src.bar)))
        a, b, _ = notes[v % min(4, len(notes))]
        max_len = min(src.bar, b - a + int(0.12 * SR))
        b = a + max_len
        in_ms, out_ms = 12.0, 120.0
    elif src.sustained:
        ranked = sorted(src.events, key=lambda e: -e.level)
        e = ranked[(v * 3) % len(ranked)]
        a, b, max_len = e.at, src.n, min(src.bar, src.n)
        in_ms, out_ms = 180.0, 600.0
    else:
        ranked = _ranked(src)
        e = ranked[v % min(4, len(ranked))]
        a, b, max_len, out_ms = e.at, e.end, src.beat * 2, 90.0
    seg = _segment(src, a, b, max_len, in_ms, out_ms)
    off = _lead(src, a, in_ms)
    # Where it sits: at its own place in the bar, so it lands with the other stages.
    period = src.bar * (2 if v % 3 != 2 else 4)
    if src.n < period:
        period = max(src.bar, src.n)
    pos = a % period
    hits = np.zeros_like(buf)
    k = 0
    while pos + k * period < src.n:
        d.place(hits, seg, pos + k * period - off, 1.0 if k % 2 == 0 else 0.8, src.n if src.loop else 0)
        k += 1
    wet = d.reverb(hits[: src.n], 2.2 + 0.4 * (v % 2), 4200, int(rng.integers(1 << 31)), 28)
    buf += hits
    d.place(buf, wet, 0, 0.42)
    return buf


def sprout(src: Source, rng: np.random.Generator, v: int) -> np.ndarray:
    """Only its strongest notes."""
    tail = int(SR * 2.0)
    buf = np.zeros((src.n + tail, 2))
    loop = src.n if src.loop else 0
    if src.sustained:
        # A held sound grows in breaths: beats one and three, swelling.
        half = src.beat * 2
        k0 = v % 2
        starts = range(src.first % half, src.n, half)
        for i, a in enumerate(starts):
            if (i + k0) % 2 and v % 3 != 2:
                continue
            seg = src.x[a : min(src.n, a + int(half * 1.5))]
            if len(seg) < SR // 20:
                continue
            seg = d.fades(seg, half * 450 / SR, half * 700 / SR)
            d.place(buf, seg, a, 1.0, 0)
    else:
        ranked = _ranked(src)
        jit = [(e.strength + float(rng.uniform(-0.09, 0.09)) * (v > 0), e) for e in ranked]
        jit.sort(key=lambda t: (-t[0], t[1].at))
        count = max(2, int(round(len(ranked) * (0.34 + 0.05 * (v % 3)))))
        count = min(count, len(ranked))
        chosen = [e for _, e in jit[:count]]
        # Every bar keeps at least its strongest hit.
        for b0 in range(src.first % src.bar, src.n, src.bar):
            if not any(b0 - src.beat // 8 <= e.at < b0 + src.bar for e in chosen):
                inside = [e for e in ranked if b0 - src.beat // 8 <= e.at < b0 + src.bar]
                if inside:
                    chosen.append(inside[0])
        for e in chosen:
            seg = _segment(src, e.at, e.end, src.beat * 2, 4.0, 70.0)
            d.place(buf, seg, e.at - _lead(src, e.at, 4.0), 1.0, loop)
    body = d.width(buf[: src.n], 0.75)
    body = d.sos_filter(body, "lowpass", 9000, 1, src.loop)
    wet = d.reverb(body, 1.4, 5000, int(rng.integers(1 << 31)))
    buf[: src.n] = body
    d.place(buf, wet, 0, 0.16)
    return buf


def _rolloff(x: np.ndarray, share: float) -> float:
    m = d.mono(x)
    step = max(1, len(m) // (SR * 20))
    nfft = 4096
    acc = np.zeros(nfft // 2 + 1)
    for a in range(0, max(1, len(m) - nfft), nfft * step):
        seg = m[a : a + nfft]
        acc += np.abs(np.fft.rfft(seg * np.hanning(len(seg)), nfft)) ** 2
    c = np.cumsum(acc)
    if c[-1] <= 0:
        return 4000.0
    return float(np.searchsorted(c, share * c[-1]) * SR / nfft)


def bud(src: Source, rng: np.random.Generator, v: int) -> np.ndarray:
    """The whole part, close, narrow and dark."""
    fc = float(np.clip(_rolloff(src.x, 0.9) * 0.45, 1100, 3600)) * (1.0, 0.82, 1.22)[v % 3]
    fc = max(fc, _rolloff(src.x, 0.3))  # hats stay hats
    y = d.width(src.x, 0.15 + 0.08 * (v % 3))
    y = d.sos_filter(y, "lowpass", fc, 2, src.loop)
    # Close: the quiet parts come up, without moving anything in time.
    env = d.envelope(y, 60, src.loop)
    ref = np.percentile(env, 90) + 1e-9
    gain = np.clip((env / ref + 0.02) ** -0.22, 0.8, 1.8)
    y = y * gain[:, None]
    # Each take breathes its own way, and one or two have a little box around them.
    at = np.arange(src.n) / max(1, src.n)
    y *= (1.0 + (0.0, 0.12, -0.12)[v % 3] * np.cos(2 * np.pi * at))[:, None]
    if v % 3 == 0:
        return y
    tail = d.reverb(y, 0.35, 2500, int(rng.integers(1 << 31)), 4)
    out = np.zeros((src.n + int(SR * 0.5), 2))
    out[: src.n] = y
    d.place(out, tail, 0, 0.07 * (v % 3))
    return out


def overgrown(src: Source, rng: np.random.Generator, v: int) -> np.ndarray:
    """Wide, doubled, extra hits, starting to distort."""
    tail = int(SR * 1.6)
    buf = np.zeros((src.n + tail, 2))
    x = src.x
    low = d.sos_filter(x, "lowpass", 160, 2, src.loop)
    high = x - low
    cycles = max(1, int(round(src.n / SR / 2.7)))
    a = d.wobble_delay(high, 14 + 2 * v, 3.0, cycles, float(rng.random()), src.loop)
    b = d.wobble_delay(high, 23 - v, 3.6, cycles + 1, float(rng.random()), src.loop)
    wide = d.width(high, 1.55)
    wide[:, 0] += 0.5 * a[:, 0] + 0.1 * b[:, 0]
    wide[:, 1] += 0.5 * b[:, 1] + 0.1 * a[:, 1]

    extra = np.zeros_like(buf)
    loop = src.n if src.loop else 0
    sixteenth = src.beat / 4
    if src.sustained:
        # A held sound grows a second voice an octave up, out of itself.
        up = high[::2]
        up = np.concatenate([up, up])[: src.n]
        ramp = min(len(up) // 4, int(0.04 * SR))
        mid = len(high[::2])
        if ramp > 0 and mid + ramp < len(up):
            up[mid - ramp : mid] *= np.linspace(1, 0, ramp)[:, None]
            up[mid : mid + ramp] *= np.linspace(0, 1, ramp)[:, None]
        up = d.fades(up, 30, 30)
        d.place(extra, d.sos_filter(up, "highpass", 500, 2), 0, 0.22)
    else:
        ranked = _ranked(src)
        taken = {int(round((e.at - src.first) / sixteenth)) for e in src.events}
        pool = ranked[: max(3, len(ranked) * 2 // 3)]
        want = max(1, int(round(src.n / src.beat * 0.55)))
        slots = [s for s in range(int((src.n - src.first) / sixteenth)) if s not in taken]
        rng.shuffle(slots)
        for s in slots[:want]:
            e = pool[int(rng.integers(len(pool)))]
            seg = _segment(src, e.at, e.end, int(sixteenth * 2), 3.0, 50.0)
            seg = d.sos_filter(seg, "highpass", 220, 2)
            pan = float(rng.uniform(-0.8, 0.8))
            seg = seg * np.array([min(1.0, 1 - pan), min(1.0, 1 + pan)])
            d.place(extra, seg, src.first + int(s * sixteenth) - _lead(src, e.at, 3.0), 0.42, loop)

    top = wide + extra[: src.n]
    peak = np.percentile(np.abs(top), 99.5) + 1e-9
    drive = 2.0 + 0.35 * v
    dirty = np.tanh(drive * top / peak) * peak / np.tanh(drive)
    mix = 0.28 if src.sustained else 0.45  # chords muddy sooner than hits
    top = (1 - mix) * top + mix * dirty
    body = low + top
    wet = d.reverb(top, 1.1, 6000, int(rng.integers(1 << 31)), 8)
    buf[: src.n] = body
    if not src.loop:
        d.place(buf, extra[src.n :], src.n, 1.0)
    d.place(buf, wet, 0, 0.13)
    return buf


def gone_to_seed(src: Source, rng: np.random.Generator, v: int) -> np.ndarray:
    """Scattered fragments and reversed tails."""
    tail = int(SR * 2.5)
    buf = np.zeros((src.n + tail, 2))
    loop = src.n if src.loop else 0
    ranked = _ranked(src)
    pool = ranked[: max(3, len(ranked) * 3 // 4)]
    eighth = max(1, src.beat // 2)
    slots = list(range(src.first % eighth, src.n, eighth))
    want = max(2, int(round(len(slots) * 0.3)))
    rng.shuffle(slots)
    frags = np.zeros_like(buf)
    for at in sorted(slots[:want]):
        e = pool[int(rng.integers(len(pool)))]
        start = e.at + (int(rng.integers(max(1, min(e.end - e.at, src.beat) // 2))) if src.sustained else 0)
        length = int(SR * rng.uniform(0.07, 0.32))
        seg = src.x[start : start + length]
        if len(seg) < SR // 100:
            continue
        flip = rng.random() < 0.4
        soft = 60.0 if src.sustained else 4.0
        seg = d.fades(seg[::-1] if flip else seg, 35.0 if flip else soft, 60.0)
        pan = float(rng.uniform(-0.9, 0.9))
        seg = seg * np.array([min(1.0, 1 - pan), min(1.0, 1 + pan)])
        d.place(frags, seg, at, float(rng.uniform(0.5, 1.0)), loop)
    # Reversed tails: the ring of a hit, run backwards into the place it was.
    marks = [e for e in ranked[:8]]
    rng.shuffle(marks)
    count = max(1, min(len(marks), int(np.ceil(src.n / src.bar / 2))))
    for e in marks[:count]:
        seg = _segment(src, e.at, e.end, src.beat, 4.0, 60.0)
        ring = d.reverb(seg, 1.6, 5000, int(rng.integers(1 << 31)), 0)
        ring = d.fades(ring[: int(1.4 * SR)], 1.0, 200.0)[::-1]
        ring = d.fades(ring, min(400.0, len(ring) * 500 / SR), 90.0 if src.sustained else 6.0)
        d.place(buf, ring, e.at - len(ring), 1.1, src.n if src.loop else 0)
    wet = d.reverb(frags[: src.n], 1.8, 3800, int(rng.integers(1 << 31)), 20)
    buf += frags
    d.place(buf, wet, 0, 0.3)
    return buf


def pressed(src: Source, rng: np.random.Generator, v: int) -> np.ndarray:
    """Flat and small, like a memory of the part."""
    lo, hi = ((280, 2900), (340, 2400), (230, 3400))[v % 3]
    lo = min(lo, max(35.0, _rolloff(src.x, 0.4) * 0.7))  # a kick is remembered as a kick
    hi = max(hi, min(9000.0, _rolloff(src.x, 0.6)))
    y = np.repeat(d.mono(src.x)[:, None], 2, axis=1)
    y = d.sos_filter(y, "bandpass", (lo, hi), 2, src.loop)
    env = d.envelope(y, 25, src.loop)
    ref = np.percentile(env, 92) + 1e-9
    gain = np.clip((env / ref + 0.04) ** -0.55, 0.6, 4.0)
    y = y * gain[:, None]
    y = np.tanh(y / (ref * 3)) * ref * 3
    cycles = max(1, int(round(src.n / SR / 1.9)))
    # Barely any drift: more would cancel against its neighbours in a crossfade.
    return d.wobble_delay(y, 0.12, 0.1, cycles, float(rng.random()), src.loop)


def roots(src: Source, rng: np.random.Generator, v: int) -> np.ndarray:
    """Only its shadow: low end and room, no direct sound."""
    tail = int(SR * 3.5)
    buf = np.zeros((src.n + tail, 2))
    low = d.sos_filter(src.x, "lowpass", 140, 4, src.loop)
    fast = d.envelope(low, 8, src.loop)
    slow = d.envelope(low, 120, src.loop)
    soften = np.minimum(1.0, (slow + 1e-9) / (fast + 1e-9))
    low = low * soften[:, None]
    low = np.repeat(d.mono(low)[:, None], 2, axis=1)
    wet = d.reverb(src.x, 2.6 + 0.4 * v, (1500, 1100, 2100)[v % 3], int(rng.integers(1 << 31)), 45)
    wet = d.sos_filter(wet, "highpass", 140, 2)
    buf[: src.n] = low
    d.place(buf, wet, 0, 0.9)
    return buf


MAKERS = {
    "seed": seed,
    "sprout": sprout,
    "bud": bud,
    "overgrown": overgrown,
    "gone-to-seed": gone_to_seed,
    "pressed": pressed,
    "roots": roots,
}


@dataclass
class Take:
    body: np.ndarray  # exactly the source's length
    tail: np.ndarray | None  # what rings past its end
    gain_db: float


def grow(src: Source, stage: str, variant: int, seed_value: int, target: float | None = None) -> Take:
    """One variant of one stage, level-matched. The same inputs give the same samples."""
    rng = np.random.default_rng([seed_value & 0x7FFFFFFF, STAGES.index(stage), variant])
    out = MAKERS[stage](src, rng, variant)
    body, rest = out[: src.n], out[src.n :][: int(MAX_TAIL * SR)]
    if src.loop:
        # In a loop the tail comes round again: what matters is how it sounds
        # on a later pass.
        steady = body.copy()
        d.place(steady, rest, 0)
    else:
        steady = out
    if target is None:
        target = d.loudness(src.x)
    have = d.loudness(steady)
    gain = 0.0
    if have > -100 and target > -100:
        gain = float(np.clip(target + LEVEL[stage] - have, -18, 18))
    g = 10 ** (gain / 20)
    body = d.soft_ceiling(body * g)
    rest = d.soft_ceiling(rest * g)
    tail = None
    if len(rest):
        loud = np.flatnonzero(np.max(np.abs(rest), axis=1) > 10 ** (-66 / 20))
        if len(loud):
            end = min(len(rest), int(loud[-1]) + 1)
            tail = rest[:end].copy()
            n = min(end, SR // 20)
            tail[end - n :] *= np.linspace(1, 0, n)[:, None]
    return Take(body, tail, gain)
