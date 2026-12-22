"""Melody notes (pYIN) and sung phrases."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import numpy as np

from ..grid.onsets import SR

MIN_NOTE_MS = 70.0


def melody(y: np.ndarray, check: Callable[[], None] | None = None) -> list[dict[str, Any]]:
    """Notes of one voice. pYIN only runs where something is sounding."""
    from ..viz import pitch

    if len(y) < 2048 or float(np.max(np.abs(y), initial=0)) < 1e-4:
        return []
    y16 = pitch.prepare_signal(y, SR, True)
    sr, hop = pitch.PYIN_SR, pitch.PYIN_HOP
    n = len(y16) // hop + 1
    rms = np.array([np.sqrt(np.mean(np.square(y16[max(0, i * hop - hop) : i * hop + hop + 1]))) for i in range(n)])
    top = float(np.percentile(rms, 99))
    active = rms > max(top * 0.02, 1e-5)
    # join runs closer than 0.3 s
    idx = np.flatnonzero(active)
    if not idx.size:
        return []
    cuts = np.flatnonzero(np.diff(idx) > int(0.3 * pitch.PYIN_FPS))
    runs = zip(idx[np.concatenate([[0], cuts + 1])], idx[np.concatenate([cuts, [len(idx) - 1]])])
    midi = np.full(n, np.nan)
    voiced = np.zeros(n, dtype=bool)
    for a, b in runs:
        if check:
            check()
        a, b = max(0, int(a) - 4), min(n - 1, int(b) + 4)
        m, v = pitch.run_pyin(y16[a * hop : (b + 1) * hop + 1024], check=check)
        k = min(len(m), b + 1 - a)
        midi[a : a + k], voiced[a : a + k] = m[:k], v[:k]
    voiced &= active
    return notes_from(midi, voiced, rms / max(top, 1e-9), pitch.PYIN_FPS)


def notes_from(midi: np.ndarray, voiced: np.ndarray, level: np.ndarray, fps: float) -> list[dict[str, Any]]:
    """Voiced frames into notes: a new note where the voice stops or moves off its pitch."""
    notes: list[dict[str, Any]] = []
    n = len(voiced)
    i = 0
    while i < n:
        if not voiced[i]:
            i += 1
            continue
        j = i + 1
        while j < n and voiced[j]:
            centre = np.median(midi[max(i, j - 12) : j])
            ahead = midi[j : j + 3][voiced[j : j + 3]]
            if abs(midi[j] - centre) > 0.7 and np.all(np.abs(ahead - centre) > 0.7):
                break
            j += 1
        ms = (j - i) / fps * 1000
        if ms >= MIN_NOTE_MS:
            notes.append({
                "atMs": round(i / fps * 1000, 1),
                "ms": round(ms, 1),
                "pitch": round(float(np.median(midi[i:j])), 2),
                "amt": round(float(np.clip(level[i:j].mean(), 0, 1)), 3),
            })
        i = j
    return notes


def phrases(notes: list[dict[str, Any]], duration: float, first: float, bar: float) -> list[dict[str, Any]]:
    """Lines separated by a breath. `bar` of a phrase is its first stressed note's."""
    if not notes:
        return []
    beat = bar / 4 if bar > 0 else 0.5
    breath = max(0.28, 0.75 * beat)
    groups: list[list[dict[str, Any]]] = [[notes[0]]]
    for prev, cur in zip(notes, notes[1:]):
        gap = (cur["atMs"] - prev["atMs"] - prev["ms"]) / 1000
        long_line = bar > 0 and (prev["atMs"] - groups[-1][0]["atMs"]) / 1000 > 4 * bar and gap > breath * 0.6
        if gap > breath or long_line:
            groups.append([])
        groups[-1].append(cur)
    out = []
    for i, g in enumerate(groups):
        start = g[0]["atMs"]
        end = g[-1]["atMs"] + g[-1]["ms"]
        nxt = groups[i + 1][0]["atMs"] if i + 1 < len(groups) else duration * 1000
        out.append({
            "startMs": start,
            "endMs": round(end, 1),
            "bar": stressed_bar(g, first, bar),
            "gapMs": round(max(0.0, nxt - end), 1),
        })
    return out


def stressed_bar(g: list[dict[str, Any]], first: float, bar: float) -> float:
    """The bar of the first note that lands: on beat one or three, or held clearly
    longer than the rest. Notes before it are the pickup."""
    if bar <= 0:
        return 0.0
    head = g[:5]
    lengths = float(np.median([n["ms"] for n in g]))
    at = [(n["atMs"] / 1000 - first) / bar for n in head]  # in bars
    pick = None
    for note, pos in zip(head, at):
        on_strong = abs(pos * 2 - round(pos * 2)) * 2 < 0.3  # within 0.15 beat of one or three
        if on_strong or note["ms"] >= 1.4 * lengths:
            pick = pos
            break
    if pick is None:  # off the beat throughout: the first note past a bar line
        pick = next((pos for pos in at if np.floor(pos + 0.02) > np.floor(at[0] + 0.02)), at[0])
    return float(np.floor(pick + 0.08))
