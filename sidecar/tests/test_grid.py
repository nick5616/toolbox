"""The beat grid: tempo, first downbeat, metre, drift and file-to-file offsets."""

from __future__ import annotations

import numpy as np
import pytest

from toolbox_sidecar.grid import analyse, onsets, register, tempo

SR = onsets.SR


def _hit(y: np.ndarray, at: float, kind: str, amp: float = 1.0, seed: int = 0) -> None:
    n = int(0.12 * SR)
    t = np.arange(n) / SR
    if kind == "kick":
        v = np.sin(2 * np.pi * (50 * t + 4 * (1 - np.exp(-t * 30)))) * np.exp(-t * 30)
    elif kind == "snare":
        v = np.random.default_rng(seed).uniform(-1, 1, n) * np.exp(-t * 40) * 0.7 + 0.4 * np.sin(2 * np.pi * 200 * t) * np.exp(-t * 30)
    else:
        v = np.diff(np.random.default_rng(seed + 1).uniform(-1, 1, n + 1)) * np.exp(-t * 120) * 0.3
    i = int(round(at * SR))
    m = max(0, min(n, len(y) - i))
    y[i : i + m] += (amp * v[:m]).astype(np.float32)


def beat_pattern(times: np.ndarray, per_bar: int = 4, seconds: float | None = None) -> np.ndarray:
    """Kick on beat one (and three in 4/4), snare on the others, hats on the halves."""
    y = np.zeros(int((seconds or times[-1] + 1) * SR), dtype=np.float32)
    for i, t in enumerate(times):
        pos = i % per_bar
        _hit(y, t, "kick" if pos == 0 or (per_bar == 4 and pos == 2) else "snare", 0.9 if pos == 0 else 0.7, i)
        if i + 1 < len(times):
            _hit(y, (t + times[i + 1]) / 2, "hat", 0.8, i)
    return y


def grid_of(y: np.ndarray, **kw) -> analyse.Grid:
    return analyse.fit_grid(onsets.detect(y), len(y) / SR, **kw)


def test_onsets_are_timed_at_audio_rate():
    y = np.zeros(10 * SR, dtype=np.float32)
    want = np.arange(0.5, 9.5, 0.5137)
    for t in want:
        _hit(y, t, "kick")
    got = onsets.detect(y).times
    assert len(got) == len(want)
    assert np.max(np.abs(got - want)) < 0.004


@pytest.mark.parametrize("bpm,first", [(100.0, 0.18), (128.0, 0.42), (173.0, 0.05), (92.0, 1.3)])
def test_steady_tempo_and_downbeat(bpm: float, first: float):
    beat = 60 / bpm
    y = beat_pattern(first + np.arange(int(70 / beat)) * beat)
    g = grid_of(y)
    assert g.steady and not g.problem
    assert abs(g.bpm - bpm) < 0.02
    bar = 4 * beat
    err = (g.first_ms / 1000 - first + bar / 2) % bar - bar / 2
    assert abs(err) < 0.005
    assert g.median_ms < 3


def test_a_drummer_who_wanders_gets_a_grid_per_bar():
    rng = np.random.default_rng(3)
    t, times = 0.4, []
    for i in range(200):
        times.append(t + rng.normal(0, 0.004))
        t += (60 / 95) * (1 + 0.025 * np.sin(i / 17))
    times = np.array(times)
    g = grid_of(beat_pattern(times))
    assert not g.steady and g.problem == ""
    assert len(g.bars_ms) >= 48
    downs = times[::4]
    err = [np.min(np.abs(np.array(g.bars_ms) / 1000 - d)) for d in downs[2:-2]]
    assert np.median(err) < 0.012


def test_tempo_that_runs_away_is_called_drift():
    t, times = 0.2, []
    for i in range(220):
        times.append(t)
        t += 60 / (80 + 60 * i / 220)
    g = grid_of(beat_pattern(np.array(times)))
    assert g.problem == "drifts"


def test_three_four_is_detected():
    beat = 60 / 112
    g = grid_of(beat_pattern(0.1 + np.arange(150) * beat, per_bar=3))
    assert g.problem == "not-4-4"


def test_noise_and_silence_have_no_beat():
    y = (np.random.default_rng(1).normal(0, 0.1, 30 * SR)).astype(np.float32)
    assert grid_of(y).problem == "no-beat" or grid_of(y).confidence < 0.3
    assert grid_of(np.zeros(20 * SR, dtype=np.float32)).bpm == 0


@pytest.mark.parametrize("bpm", [120.0, 136.0, 87.0])
def test_a_whole_bar_loop_is_exact_and_confirmed(bpm: float):
    beat = 60 / bpm
    y = beat_pattern(np.arange(16) * beat, seconds=16 * beat)
    g = grid_of(y)
    assert g.confirmed and g.steady
    assert g.first_ms == 0
    assert abs(g.bpm - bpm) < 0.01


def test_a_known_tempo_is_kept():
    beat = 60 / 140
    g = grid_of(beat_pattern(0.3 + np.arange(64) * beat, seconds=40), bpm=140.0)
    assert g.confirmed and abs(g.bpm - 140) < 1e-6
    assert abs(g.first_ms - 300) < 5


def test_one_shots_have_no_grid():
    y = np.zeros(int(0.4 * SR), dtype=np.float32)
    _hit(y, 0.0, "kick")
    assert grid_of(y).bpm == 0


def test_half_and_double_time_need_no_stretch():
    assert tempo.match_tempo(85, 170) == (2.0, 1.0)
    assert tempo.match_tempo(174, 87) == (0.5, 1.0)
    f, stretch = tempo.match_tempo(100, 128)
    assert f == 1.0 and stretch == pytest.approx(1.28)


@pytest.mark.parametrize("shift", [0.0, 0.0137, -0.212, 1.5])
def test_register_finds_the_offset(shift: float):
    rng = np.random.default_rng(5)
    times = np.sort(rng.uniform(2, 28, 90))
    a = np.zeros(32 * SR, dtype=np.float32)
    b = np.zeros(32 * SR, dtype=np.float32)
    for i, t in enumerate(times):
        _hit(a, t, "kick", seed=i)
        _hit(b, t - shift, "snare", seed=i)
    r = register.register(a, b, max_offset=3.0)
    assert abs(r["offsetMs"] - shift * 1000) < 3
    assert r["confidence"] > 0.5
