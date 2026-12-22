"""arrange.bloom: every stage comes from the sound, fits it sample for sample and
keeps its level; neighbours on the dial crossfade without holes."""

from __future__ import annotations

import io
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from toolbox_sidecar.arrange import bloom, bloom_dsp as d
from toolbox_sidecar.protocol import Writer
from toolbox_sidecar.registry import Context, HandlerError
from toolbox_sidecar.handlers.arrange_bloom import arrange_bloom

SR = 44100
BPM = 120.0
BEAT = SR // 2
BAR = BEAT * 4
DIAL = ["seed", "sprout", "bud", "bloom", "overgrown"]


def _hit(kind: str, rng: np.random.Generator) -> np.ndarray:
    if kind == "kick":
        t = np.arange(int(0.3 * SR)) / SR
        return 0.8 * np.sin(2 * np.pi * (50 * t + 60 * (1 - np.exp(-t * 40)) / 40)) * np.exp(-t * 14)
    if kind == "snare":
        t = np.arange(int(0.2 * SR)) / SR
        return 0.45 * (rng.standard_normal(len(t)) * 0.6 + np.sin(2 * np.pi * 190 * t)) * np.exp(-t * 22)
    t = np.arange(int(0.05 * SR)) / SR
    return 0.2 * np.diff(rng.standard_normal(len(t) + 1)) * np.exp(-t * 90)


def drums(bars: int = 4) -> np.ndarray:
    rng = np.random.default_rng(1)
    x = np.zeros((bars * BAR, 2))
    for b in range(bars):
        for step in range(8):
            at = b * BAR + step * BEAT // 2
            for kind, on in (("kick", step in (0, 4, 5)), ("snare", step in (2, 6)), ("hat", True)):
                if on:
                    s = _hit(kind, rng)[:, None]
                    n = min(len(s), len(x) - at)
                    x[at : at + n] += s[:n]
    return x * (0.9 / np.abs(x).max())


def pad(bars: int = 4) -> np.ndarray:
    t = np.arange(BAR) / SR
    out = []
    for root in (220.0, 196.0, 174.6, 196.0)[:bars]:
        y = sum(np.sin(2 * np.pi * root * r * t) for r in (1, 1.25, 1.5)) / 6
        y *= np.minimum(1, t / 0.05) * np.minimum(1, (t[-1] - t) / 0.05)
        out.append(y)
    y = np.concatenate(out)
    return np.stack([y, y], axis=1)


def melody(bars: int = 4) -> np.ndarray:
    x = np.zeros(bars * BAR)
    for i in range(bars * 4):
        t = np.arange(int(BEAT * (0.9 if i % 3 else 0.5))) / SR
        f = 440 * 2 ** ([0, 3, 5, 7, 10, 7, 5, 3][i % 8] / 12)
        y = 0.4 * np.sign(np.sin(2 * np.pi * f * t)) * np.exp(-t * 4) * np.minimum(1, t / 0.005)
        x[i * BEAT : i * BEAT + len(y)] += y * (1.0 if i % 4 == 0 else 0.55)
    return np.stack([x, x], axis=1)


SOUNDS = {"drums": drums, "pad": pad, "melody": melody}


def _band(x: np.ndarray, lo: float, hi: float) -> float:
    spec = np.abs(np.fft.rfft(d.mono(x))) ** 2
    f = np.fft.rfftfreq(len(x), 1 / SR)
    return float(spec[(f >= lo) & (f < hi)].sum())


@pytest.fixture(scope="module", params=list(SOUNDS))
def grown(request: pytest.FixtureRequest):
    x = SOUNDS[request.param]()
    src = bloom.analyse(x)
    takes = {s: [bloom.grow(src, s, v, 9) for v in range(3)] for s in bloom.STAGES}
    return request.param, src, takes


def test_every_stage_fits_the_source(grown) -> None:
    name, src, takes = grown
    assert src.loop and abs(src.bpm - BPM) < 0.01
    for stage, vs in takes.items():
        for t in vs:
            assert t.body.shape == src.x.shape, stage
            assert np.isfinite(t.body).all() and np.abs(t.body).max() <= 1.0, stage
            if t.tail is not None:
                assert len(t.tail) <= bloom.MAX_TAIL * SR and np.abs(t.tail[-1]).max() < 0.01


def test_levels_read_as_the_same_loudness(grown) -> None:
    name, src, takes = grown
    want = d.loudness(src.x)
    for stage, vs in takes.items():
        for t in vs:
            y = t.body.copy()
            if t.tail is not None:
                d.place(y, t.tail, 0)
            got = d.loudness(y) - want
            assert abs(got - bloom.LEVEL[stage]) < 1.5, f"{name} {stage}: {got:+.1f} dB"


def test_variants_differ_and_seeds_repeat(grown) -> None:
    name, src, takes = grown
    for stage in bloom.STAGES:
        a, b = takes[stage][0].body, takes[stage][1].body
        assert np.sqrt(np.mean((a - b) ** 2)) > 0.002, f"{name} {stage} variants are the same"
        again = bloom.grow(src, stage, 0, 9).body
        np.testing.assert_array_equal(again, a)


def test_what_each_stage_does(grown) -> None:
    name, src, takes = grown
    x = src.x
    body = {s: v[0].body for s, v in takes.items()}
    active = lambda y: float(np.mean(d.envelope(y, 20) > 0.03 * np.abs(x).max()))  # noqa: E731
    # Bud: darker and narrower.
    assert _band(body["bud"], 3000, 20000) / _band(body["bud"], 0, 3000) <= _band(x, 3000, 20000) / _band(x, 0, 3000) + 1e-12
    side = lambda y: np.sum((y[:, 0] - y[:, 1]) ** 2) / np.sum(y**2)  # noqa: E731
    assert side(body["overgrown"]) > side(body["bud"]) + 0.01
    if name != "pad":
        assert active(body["seed"]) < 0.6 * max(active(x), active(body["bud"])), "seed should be mostly space"
        assert active(body["seed"]) < active(body["sprout"]) + 0.01
    # Overgrown brings more treble or density than it was given.
    assert np.sqrt(np.mean((body["overgrown"] - x) ** 2)) > 0.01
    # Roots has no direct sound: the top is much weaker than in the source.
    assert _band(body["roots"], 4000, 20000) / _band(body["roots"], 0, 4000) <= _band(x, 4000, 20000) / _band(x, 0, 4000) + 0.02


def test_sprout_keeps_the_strongest_hits_in_place() -> None:
    src = bloom.analyse(drums())
    t = bloom.grow(src, "sprout", 0, 4)
    env, ref = d.envelope(t.body, 10), d.envelope(src.x, 10)
    # Every downbeat (the kicks) survives, at its own time.
    for bar in range(4):
        a = bar * BAR
        assert env[a : a + 2000].max() > 0.5 * ref[a : a + 2000].max()
    c = np.sum(t.body * src.x) / np.sqrt(np.sum(t.body**2) * np.sum(src.x**2))
    assert c > 0.7, "what's kept is in step with the original"


def test_dial_neighbours_crossfade_without_holes(grown) -> None:
    """The mixer picks its fade law from the two takes' likeness (the manifest's
    ``corr``). That only works if neighbours never cancel: they must correlate
    positively or not at all, and the low end above all must survive the middle."""
    name, src, takes = grown
    bodies = {s: takes[s][0].body if s != "bloom" else src.x for s in DIAL}
    power = lambda y: 10 * np.log10(np.mean(y**2) + 1e-20)  # noqa: E731
    for a, b in zip(DIAL, DIAL[1:]):
        A, B = bodies[a], bodies[b]
        c = float(np.sum(A * B) / np.sqrt(np.sum(A * A) * np.sum(B * B)))
        assert c > -0.1, f"{name} {a}->{b} cancels: corr {c:.2f}"
        g = 1 / np.sqrt(2 * (1 + max(0.0, c)))
        mid = g * (A + B)
        lo, hi = sorted((power(A), power(B)))
        assert lo - 1.0 < power(mid) < hi + 1.0, f"{name} {a}->{b}: {power(mid):.1f} not between {lo:.1f} and {hi:.1f}"
        low = lambda y: power(d.sos_filter(y, "lowpass", 180, 4))  # noqa: E731
        if name == "drums":
            assert low(mid) > min(low(A), low(B)) - 3.0, f"{name} {a}->{b}: the low end hollows out"


def _ctx() -> Context:
    return Context("t", Writer(io.StringIO()))


def test_handler_writes_files_and_manifest(tmp_path: Path) -> None:
    p = tmp_path / "drums.wav"
    sf.write(p, drums(2), SR)
    out = tmp_path / "bloom"
    res = arrange_bloom(_ctx(), {"input": str(p), "outputDir": str(out), "seed": 5, "variants": 2, "role": "drums"})
    assert res == json.loads((out / "manifest.json").read_text())
    assert res["frames"] == 2 * BAR and res["loop"] and sorted(res["stages"]) == sorted(bloom.STAGES)
    for stage, vs in res["stages"].items():
        assert len(vs) == 2
        for v in vs:
            y, sr = sf.read(out / v["file"])
            assert sr == SR and y.shape == (2 * BAR, 2)
            assert -1 <= v["corr"] <= 1
            if v["tail"]:
                assert abs(len(sf.read(out / v["tail"])[0]) / SR - v["tailSec"]) < 1e-3
    assert not list(out.glob("*.part"))


def test_given_grid_and_hits_are_used(tmp_path: Path) -> None:
    x = drums(2)
    src = bloom.analyse(x, bpm=120, hits_ms=[0, 1000, 2000, 3000], hits_amt=[1, 0.2, 0.9, 0.1])
    assert [e.at for e in src.events] == [0, SR, 2 * SR, 3 * SR]


def test_handler_refuses_bad_input(tmp_path: Path) -> None:
    sil = tmp_path / "s.wav"
    sf.write(sil, np.zeros((SR, 2)), SR)
    for params in (
        {"input": str(sil), "outputDir": str(tmp_path / "o")},
        {"input": str(tmp_path / "no.wav"), "outputDir": str(tmp_path / "o")},
        {"input": str(sil), "outputDir": "rel"},
        {"input": str(sil), "outputDir": str(tmp_path / "o"), "stages": ["bloom"]},
    ):
        with pytest.raises(HandlerError):
            arrange_bloom(_ctx(), params)


def test_one_shot_grows() -> None:
    x = np.zeros((int(0.4 * SR), 2))
    k = _hit("kick", np.random.default_rng(0))
    x[: len(k)] = k[:, None]
    src = bloom.analyse(x, role="one-shot")
    assert not src.loop
    for stage in bloom.STAGES:
        t = bloom.grow(src, stage, 0, 1)
        assert t.body.shape == x.shape and np.abs(t.body).max() > 0.01, stage


def test_reads_m4a_through_ffmpeg(tmp_path: Path) -> None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        pytest.skip("no ffmpeg")
    wav, m4a = tmp_path / "d.wav", tmp_path / "d.m4a"
    sf.write(wav, drums(1), SR)
    subprocess.run([ffmpeg, "-v", "error", "-i", str(wav), str(m4a)], check=True)
    res = arrange_bloom(_ctx(), {"input": str(m4a), "outputDir": str(tmp_path / "o"), "ffmpeg": ffmpeg, "stages": ["bud"], "variants": 1})
    assert abs(res["durationMs"] - 2000) < 120
