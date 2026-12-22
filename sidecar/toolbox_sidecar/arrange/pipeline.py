"""arrange.prepare: a file, or the stems of one song, into Track records."""

from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass
from typing import Any

import numpy as np

from ..grid import analyse, onsets
from ..grid.onsets import SR
from ..registry import Context, HandlerError
from . import audio, body, features, turns, voice

TRACK_VERSION = 1
MELODY_ROLES = {"lead-vocal", "backing-vocal", "lead"}
UNPITCHED_ROLES = {"drums", "fx"}
NO_CHORD_ROLES = {"drums", "fx", "lead-vocal", "backing-vocal", "one-shot"}
ROLES = MELODY_ROLES | UNPITCHED_ROLES | {"", "bass", "music", "texture", "one-shot", "instrumental", "full-mix"}


@dataclass
class Item:
    path: str
    role: str
    out_dir: str
    file_key: str
    words: list[dict[str, Any]]
    audio: audio.Audio | None = None
    onsets: onsets.Onsets | None = None
    spectra: features.Spectra | None = None
    chroma: np.ndarray | None = None


def _words(v: Any) -> list[dict[str, Any]]:
    out = []
    for w in v or []:
        if isinstance(w, dict) and isinstance(w.get("text"), str):
            out.append({"text": w["text"], "startMs": float(w.get("startMs", 0)), "endMs": float(w.get("endMs", 0))})
    return out


def parse(params: dict[str, Any]) -> tuple[list[Item], float]:
    files = params.get("files")
    if files is None:
        files = [params]
    if not isinstance(files, list) or not files:
        raise HandlerError("validation", "files is required")
    items = []
    for f in files:
        if not isinstance(f, dict):
            raise HandlerError("validation", "each file must be an object")
        path, out_dir = f.get("path"), f.get("outDir")
        if not isinstance(path, str) or not os.path.isfile(path):
            raise HandlerError("validation", "Input file not found", str(path))
        if not isinstance(out_dir, str) or not out_dir:
            raise HandlerError("validation", "outDir is required")
        role = f.get("role") or ""
        if role not in ROLES:
            raise HandlerError("validation", f"Unknown role {role!r}")
        items.append(Item(path, role, out_dir, str(f.get("fileKey") or ""), _words(f.get("words"))))
    bpm = params.get("bpm") or 0
    if isinstance(bpm, bool) or not isinstance(bpm, (int, float)) or bpm < 0 or bpm > 400:
        raise HandlerError("validation", "bpm must be a number up to 400")
    return items, float(bpm)


def _pad_sum(signals: list[np.ndarray]) -> np.ndarray:
    n = max(len(s) for s in signals)
    out = np.zeros(n, dtype=np.float32 if signals[0].dtype != np.float64 else np.float64)
    for s in signals:
        out[: len(s)] += s
    return out


def _stack_sum(cs: list[np.ndarray]) -> np.ndarray:
    n = max(c.shape[1] for c in cs)
    out = np.zeros((12, n), dtype=np.float32)
    for c in cs:
        out[:, : c.shape[1]] += c
    return out


def shared_grid(items: list[Item], bpm: float) -> analyse.Grid:
    """One grid for the stems of a song, from the best material."""
    live = [i for i in items if not i.audio.silent and i.role != "one-shot"]
    if not live:
        return analyse.Grid()
    duration = max(i.audio.duration for i in live)
    pitched = [i for i in live if i.role not in UNPITCHED_ROLES] or live
    chroma = _stack_sum([i.chroma for i in pitched])
    drums = next((i for i in live if i.role == "drums" and len(i.onsets) >= 16), None)
    mix = next((i for i in live if i.role == "full-mix"), None)
    parts = [mix] if mix else live
    fps = min(p.spectra.fps for p in parts)
    power = _pad_sum([
        np.interp(np.arange(int(len(p.spectra.power) / p.spectra.fps * fps)) / fps,
                  np.arange(len(p.spectra.power)) / p.spectra.fps, p.spectra.power)
        for p in parts
    ])
    role = live[0].role if len(live) == 1 else "full-mix"
    kw = dict(bpm=bpm, chroma=chroma, chroma_fps=features.CHROMA_FPS, power=power, power_fps=fps)

    def fit(o: onsets.Onsets, d: float, r: str) -> analyse.Grid:
        return analyse.fit_grid(o, d, role=r, **kw)

    def whole() -> analyse.Grid:
        if len(parts) == 1:
            return fit(parts[0].onsets, duration, role)
        return fit(onsets.detect(_pad_sum([p.audio.mono for p in parts])), duration, role)

    if drums is None:
        return whole()
    g = fit(drums.onsets, duration, "drums")
    covered = (drums.onsets.times[-1] - drums.onsets.times[0]) / duration if duration else 0
    if len(parts) > 1 and (g.bpm <= 0 or (not g.steady and covered < 0.8)):
        other = whole()
        if other.bpm > 0 and (g.bpm <= 0 or other.median_ms <= g.median_ms):
            return other
    return g


def build_track(item: Item, grid: analyse.Grid, song_turns: list[dict[str, Any]] | None, ctx: Context) -> dict[str, Any]:
    a, o, s = item.audio, item.onsets, item.spectra
    duration = a.duration
    one_shot = item.role == "one-shot" or duration < analyse.ONE_SHOT_SEC or grid.bpm <= 0
    g = analyse.Grid() if one_shot and (item.role == "one-shot" or duration < analyse.ONE_SHOT_SEC) else grid
    beats = g.beat_times(duration)
    pitched = item.role not in UNPITCHED_ROLES and not a.silent

    key, key_conf = features.key_of(item.chroma) if pitched else ("", 0.0)
    bc = features.beat_chroma(item.chroma, beats, duration) if pitched and len(beats) else np.zeros((0, 12))
    chords = features.chords(bc, beats, duration) if item.role not in NO_CHORD_ROLES and len(bc) else []

    bars = features.bar_edges(beats[::4], duration) if len(beats) else []
    bands, energy = features.per_bar(s, bars)

    bar_sec = 240.0 / g.bpm if g.bpm > 0 else 0.0
    first = g.first_ms / 1000.0
    notes: list[dict[str, Any]] = []
    if item.role in MELODY_ROLES and not a.silent:
        ctx.stage("Following the voice")
        notes = voice.melody(a.mono, ctx.check_cancelled)
    phrases = voice.phrases(notes, duration, first, bar_sec) if item.role != "lead" else []

    if song_turns is None:
        song_turns = turns.turns(bands, energy, _bar_chroma(bc, len(bars)), [])

    return {
        "version": TRACK_VERSION,
        "fileKey": item.file_key,
        "durationMs": round(duration * 1000, 2),
        "grid": g.json(),
        "key": key,
        "keyConf": round(key_conf, 3),
        "loudness": round(a.loudness, 2),
        "peakDb": round(a.peak_db, 2),
        "silent": a.silent,
        "chroma": [[round(float(x), 3) for x in row] for row in bc],
        "chords": chords,
        "bands": [[round(float(x), 3) for x in row] for row in bands],
        "energy": [round(float(x), 3) for x in energy],
        "notes": notes,
        "phrases": phrases,
        "words": item.words,
        "hitsMs": [] if a.silent else [round(float(t) * 1000, 1) for t in o.times],
        "hitsAmt": [] if a.silent else [round(float(x), 3) for x in o.strength],
        "turns": [t for t in song_turns if t["bar"] < len(bars)],
        "body": body.body(a, s, o, bar_start=first, bar_sec=bar_sec),
    }


def _bar_chroma(bc: np.ndarray, n: int) -> np.ndarray:
    out = np.zeros((n, 12))
    for i in range(n):
        seg = bc[i * 4 : i * 4 + 4]
        if len(seg):
            out[i] = seg.mean(axis=0)
    return out


def _group_turns(items: list[Item], grid: analyse.Grid) -> list[dict[str, Any]]:
    duration = max(i.audio.duration for i in items)
    beats = grid.beat_times(duration)
    bars = features.bar_edges(beats[::4], duration) if len(beats) else []
    if not bars:
        return []
    live = [i for i in items if not i.audio.silent]
    parts, total_b, total_p = [], np.zeros((len(bars), 5)), np.zeros(len(bars))
    for i in live:
        raw_p = np.zeros(len(bars))
        for k, (a, b) in enumerate(bars):
            x = int(min(a * i.spectra.fps, len(i.spectra.power) - 1))
            y = int(min(max(b * i.spectra.fps, x + 1), len(i.spectra.power)))
            seg = i.spectra.power[x:y]
            if a < i.audio.duration and seg.size:
                raw_p[k] = seg.mean()
                if i.role != "full-mix" or len(live) == 1:
                    total_b[k] += i.spectra.bands[:, x:y].mean(axis=1)
                    total_p[k] += seg.mean()
        if i.role != "full-mix":
            top = raw_p.max()
            db = 10 * np.log10(raw_p / top + 1e-12) if top > 1e-9 else np.full(len(bars), -120.0)
            parts.append(np.clip((db + 30) / 30, 0, 1))

    def scale(x: np.ndarray, span: float) -> np.ndarray:
        if x.max(initial=0) <= 1e-12:
            return np.zeros_like(x)
        db = 10 * np.log10(x + 1e-15)
        return np.clip((db - db.max() + span) / span, 0, 1)

    pitched = [i for i in live if i.role not in UNPITCHED_ROLES]
    bc = features.beat_chroma(_stack_sum([i.chroma for i in pitched]), beats, duration) if pitched else np.zeros((0, 12))
    return turns.turns(scale(total_b, 48), scale(total_p, 36), _bar_chroma(bc, len(bars)), parts)


def _write(path: str, doc: dict[str, Any]) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".part"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, separators=(",", ":"), allow_nan=False)
    os.replace(tmp, path)


def run(ctx: Context, params: dict[str, Any]) -> dict[str, Any]:
    items, bpm = parse(params)
    started = time.monotonic()
    timings: dict[str, float] = {}

    def lap(name: str, t0: float) -> float:
        now = time.monotonic()
        timings[name] = round(timings.get(name, 0) + now - t0, 3)
        return now

    n = len(items)
    for k, item in enumerate(items):
        ctx.check_cancelled()
        ctx.stage("Listening")
        ctx.progress(0.55 * k / n, "Listening")
        t = time.monotonic()
        item.audio = audio.load(item.path)
        t = lap("read", t)
        item.onsets = onsets.detect(item.audio.mono)
        t = lap("onsets", t)
        item.spectra = features.spectra(item.audio.mono)
        t = lap("spectra", t)
        ctx.check_cancelled()
        if item.role in UNPITCHED_ROLES and n == 1:
            item.chroma = np.zeros((12, 1), dtype=np.float32)
        else:
            item.chroma = features.chroma(item.audio.mono)
        lap("chroma", t)

    ctx.stage("Finding the beat")
    ctx.progress(0.55, "Finding the beat")
    t = time.monotonic()
    grid = shared_grid(items, bpm)
    song_turns = _group_turns(items, grid) if n > 1 else None
    lap("grid", t)

    out = []
    for k, item in enumerate(items):
        ctx.check_cancelled()
        ctx.stage("Drawing the sound")
        ctx.progress(0.62 + 0.36 * k / n, "Drawing the sound")
        t = time.monotonic()
        doc = build_track(item, grid, song_turns, ctx)
        path = os.path.join(item.out_dir, "track.json")
        _write(path, doc)
        lap("track", t)
        out.append({
            "path": item.path,
            "track": path,
            "bpm": doc["grid"]["bpm"],
            "firstMs": doc["grid"]["firstMs"],
            "steady": doc["grid"]["steady"],
            "confirmed": doc["grid"]["confirmed"],
            "problem": doc["grid"]["problem"],
            "medianErrMs": doc["grid"]["medianErrMs"],
            "key": doc["key"],
            "durationMs": doc["durationMs"],
            "silent": doc["silent"],
        })
    timings["total"] = round(time.monotonic() - started, 3)
    ctx.progress(1.0, "Ready")
    return {"files": out, "timings": timings}


__all__ = ["run", "parse", "build_track", "shared_grid", "SR"]
