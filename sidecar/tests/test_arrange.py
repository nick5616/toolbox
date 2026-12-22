"""arrange.prepare: every field of a Track, groups, and awkward files."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from toolbox_sidecar.arrange import audio, pipeline, turns, voice
from toolbox_sidecar.registry import HANDLERS, HandlerError

from tests.test_grid import SR, beat_pattern

FIELDS = {
    "version", "fileKey", "durationMs", "grid", "key", "keyConf", "loudness", "peakDb", "silent", "chroma", "chords",
    "bands", "energy", "notes", "phrases", "words", "hitsMs", "hitsAmt", "turns", "body",
}
BODY = {
    "version": 0, "durationMs": 0, "envelope": 512, "brightness": 128, "noise": 128, "pitch": 128, "low": 128,
    "high": 128, "onsets": -1, "strengths": -1, "gait": 16, "hue": 0, "bestMs": 0, "loudness": 0, "seed": 0,
}
BEAT = 0.5  # 120 BPM


def tone(midi: float, seconds: float, amp: float = 0.3) -> np.ndarray:
    t = np.arange(int(seconds * SR)) / SR
    f = 440 * 2 ** ((midi - 69) / 12)
    y = np.sin(2 * np.pi * f * t) + 0.4 * np.sin(4 * np.pi * f * t)
    ramp = np.minimum(1, t / 0.01) * np.minimum(1, (seconds - t) / 0.02)
    return (amp * y * ramp).astype(np.float32)


def place(y: np.ndarray, at: float, v: np.ndarray) -> None:
    i = int(at * SR)
    n = min(len(v), len(y) - i)
    y[i : i + n] += v[:n]


def write(path: Path, y: np.ndarray, sr: int = SR) -> str:
    sf.write(str(path), y, sr)
    return str(path)


def prepare(cap, tmp_path: Path, files: list[tuple[str, str]], **kw) -> tuple[list[dict], dict]:
    spec = [{"path": p, "role": r, "outDir": str(tmp_path / f"out{i}"), "fileKey": f"k{i}"} for i, (p, r) in enumerate(files)]
    res = pipeline.run(cap.ctx, {"files": spec, **kw})
    docs = [json.loads(Path(f["track"]).read_text("utf-8")) for f in res["files"]]
    return docs, res


def check_shape(doc: dict) -> None:
    assert set(doc) == FIELDS
    assert set(doc["body"]) == set(BODY)
    for k, n in BODY.items():
        if n > 0:
            assert len(doc["body"][k]) == n, k
    assert len(doc["body"]["onsets"]) == len(doc["body"]["strengths"])
    assert len(doc["hitsMs"]) == len(doc["hitsAmt"])
    assert all(len(r) == 12 for r in doc["chroma"])
    assert all(len(r) == 5 for r in doc["bands"])
    assert len(doc["bands"]) == len(doc["energy"])
    assert set(doc["grid"]) == {"bpm", "firstMs", "steady", "barsMs", "confirmed", "confidence", "medianErrMs", "problem"}


def test_handler_is_registered():
    import toolbox_sidecar.handlers  # noqa: F401

    assert "arrange.prepare" in HANDLERS


def test_stems_share_one_grid_and_fill_every_field(cap, tmp_path: Path):
    bars = 24
    total = bars * 4 * BEAT + 1
    first = 0.25
    drums = beat_pattern(first + np.arange(bars * 4) * BEAT, seconds=total)
    chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]  # Am F C G
    music = np.zeros(int(total * SR), dtype=np.float32)
    voice_y = np.zeros_like(music)
    for bar in range(bars):
        t = first + bar * 4 * BEAT
        if bar >= 8:  # the chords enter at bar 8
            for m in chords[bar % 4]:
                place(music, t, tone(m, 4 * BEAT - 0.02, 0.12))
        if bar >= 8 and bar % 2 == 0:  # a sung line with a pickup
            for k, m in enumerate([67, 69, 72, 71]):
                place(voice_y, t - BEAT / 2 + k * BEAT, tone(m, BEAT * 0.9, 0.35))
    files = [
        (write(tmp_path / "drums.wav", drums), "drums"),
        (write(tmp_path / "other.wav", music), "music"),
        (write(tmp_path / "vocals.wav", voice_y), "lead-vocal"),
    ]
    docs, res = prepare(cap, tmp_path, files)
    for d in docs:
        check_shape(d)
        assert d["grid"] == docs[0]["grid"]
    g = docs[0]["grid"]
    assert g["steady"] and abs(g["bpm"] - 120) < 0.05 and abs(g["firstMs"] - 250) < 6
    d, m, v = docs
    assert d["key"] == "" and d["chroma"] == [] and d["chords"] == []
    assert m["key"] in ("A minor", "C major")
    assert m["chords"][32] == "Am" and m["chords"][36] == "F"
    assert len(m["energy"]) == bars + 0 or len(m["energy"]) == bars + 1
    assert m["energy"][2] == 0 and m["energy"][10] > 0.5
    assert [n["pitch"] for n in v["notes"][:4]] == pytest.approx([67, 69, 72, 71], abs=0.3)
    assert len(v["phrases"]) == 8
    p = v["phrases"][0]
    assert p["bar"] == 8 and p["startMs"] < 250 + 8 * 2000 and p["gapMs"] > 1000
    assert not v["chords"]
    assert any(t["kind"] == "enter" and abs(t["bar"] - 8) <= 1 for t in d["turns"])
    assert d["turns"] == m["turns"] == v["turns"]
    gait = d["body"]["gait"]
    assert min(gait[0], gait[4], gait[8], gait[12]) > 0.4 and gait[1] < 0.1
    assert d["body"]["hue"] > m["body"]["hue"]
    assert cap.events("progress")[-1]["pct"] == 1.0
    assert res["timings"]["total"] > 0


@pytest.mark.parametrize("name,sr,y", [
    ("silent", SR, np.zeros(5 * SR, dtype=np.float32)),
    ("one-second", SR, tone(62, 1.0)),
    ("quiet", SR, tone(57, 8.0, 0.0006)),
    ("tiny", SR, tone(57, 0.01)),
    ("mono22", 22050, tone(45, 4.0)),
    ("hi96", 96000, np.sin(2 * np.pi * 220 * np.arange(4 * 96000) / 96000).astype(np.float32) * 0.4),
])
def test_awkward_files(cap, tmp_path: Path, name: str, sr: int, y: np.ndarray):
    docs, _ = prepare(cap, tmp_path, [(write(tmp_path / f"{name}.wav", y, sr), "")])
    check_shape(docs[0])
    assert docs[0]["silent"] == (name == "silent")
    assert docs[0]["durationMs"] == pytest.approx(len(y) / sr * 1000, abs=1)
    if name == "silent":
        assert max(docs[0]["body"]["envelope"]) == 0 and docs[0]["hitsMs"] == []
    if name in ("hi96", "mono22"):
        assert docs[0]["key"].startswith("A ")


def test_ten_minutes(cap, tmp_path: Path):
    y = beat_pattern(np.arange(1200) * 0.5, seconds=600)
    docs, _ = prepare(cap, tmp_path, [(write(tmp_path / "long.wav", y), "drums")])
    g = docs[0]["grid"]
    assert g["steady"] and abs(g["bpm"] - 120) < 0.01
    assert len(docs[0]["energy"]) == 300


def test_a_one_shot_and_a_loop_at_a_known_tempo(cap, tmp_path: Path):
    kick = write(tmp_path / "kick.wav", beat_pattern(np.array([0.0]), seconds=0.4))
    loop = write(tmp_path / "loop.wav", beat_pattern(np.arange(16) * BEAT, seconds=8))
    docs, _ = prepare(cap, tmp_path, [(kick, "one-shot")])
    assert docs[0]["grid"]["bpm"] == 0 and docs[0]["energy"] == [] and docs[0]["body"]["gait"] == [0.0] * 16
    docs, _ = prepare(cap, tmp_path, [(loop, "drums")], bpm=120)
    assert docs[0]["grid"]["confirmed"] and docs[0]["grid"]["firstMs"] == 0 and len(docs[0]["energy"]) == 4


def test_words_are_kept(cap, tmp_path: Path):
    p = write(tmp_path / "v.wav", tone(60, 2.0))
    res = pipeline.run(cap.ctx, {"path": p, "outDir": str(tmp_path / "o"), "role": "lead-vocal",
                                      "words": [{"text": "hi", "startMs": 100, "endMs": 300}, {"nope": 1}]})
    doc = json.loads(Path(res["files"][0]["track"]).read_text("utf-8"))
    assert doc["words"] == [{"text": "hi", "startMs": 100.0, "endMs": 300.0}]
    assert doc["notes"][0]["pitch"] == pytest.approx(60, abs=0.2)


@pytest.mark.parametrize("params", [
    {}, {"path": "/nope.wav", "outDir": "/tmp/x"}, {"files": []}, {"files": ["a"]},
])
def test_bad_params(cap, params: dict):
    with pytest.raises(HandlerError):
        pipeline.run(cap.ctx, params)


def test_unreadable_file(tmp_path: Path):
    p = tmp_path / "bad.wav"
    p.write_text("not audio")
    with pytest.raises(HandlerError):
        audio.load(str(p))


def test_loudness_follows_bs1770(tmp_path: Path):
    # a full-scale 997 Hz sine in both channels reads about 0 LUFS
    t = np.arange(5 * 48000) / 48000
    y = np.sin(2 * np.pi * 997 * t).astype(np.float32) * 0.1
    a = audio.load(write(tmp_path / "s.wav", np.stack([y, y], axis=1), 48000))
    assert a.loudness == pytest.approx(-20.0, abs=0.2)
    assert a.peak_db == pytest.approx(-20.0, abs=0.1)


def test_notes_split_on_pitch_change():
    midi = np.array([60.0] * 20 + [64.0] * 20 + [np.nan] * 10 + [62.0] * 2)
    voiced = np.isfinite(midi)
    notes = voice.notes_from(midi, voiced, np.ones(len(midi)), 50)
    assert [n["pitch"] for n in notes] == [60, 64]


def test_turns_name_what_happened():
    n = 16
    energy = np.concatenate([np.full(8, 0.5), np.full(8, 0.9)])
    bands = np.tile(np.array([0.0, 0.2, 0.5, 0.3, 0.1]), (n, 1))
    part = np.concatenate([np.zeros(8), np.ones(8)])
    got = turns.turns(bands, energy, np.zeros((n, 12)), [np.ones(n), part])
    assert got and got[0]["bar"] == 8 and got[0]["kind"] == "enter"
