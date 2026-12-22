"""arrange.bloom (Phase 29): a sound at every stage of its life, made only from itself.

``arrange.bloom {input, outputDir, ffmpeg?, bpm?, firstMs?, role?, hitsMs?, hitsAmt?, notes?,
seed?, variants?, stages?}`` writes ``<stage>-<v>.wav`` (44.1 kHz stereo, exactly as long
as the source) and, where something rings on, ``<stage>-<v>.tail.wav``; then
``manifest.json``, which it also returns. ``bloom`` is the source itself: no file.
"""

from __future__ import annotations

import json
import os
import subprocess
from typing import Any

import numpy as np

from ..registry import Context, HandlerError, handler

MANIFEST_VERSION = 1
#: Longer than this, a sound doesn't get repeated: one take of each stage is enough.
LONG_SECONDS = 45.0
MAX_SECONDS = 900.0


def _read(path: str, ffmpeg: str) -> np.ndarray:
    """(n, 2) float64 at 44.1 kHz."""
    import soundfile as sf

    try:
        x, sr = sf.read(path, dtype="float64", always_2d=True)
        if sr != 44100:
            from scipy import signal

            g = int(np.gcd(sr, 44100))
            x = signal.resample_poly(x, 44100 // g, sr // g, axis=0)
    except (RuntimeError, OSError) as err:
        if not ffmpeg:
            raise HandlerError("validation", "This file can't be read as audio", str(err)) from err
        p = subprocess.run(
            [ffmpeg, "-v", "error", "-nostdin", "-i", path, "-map", "0:a:0", "-ac", "2", "-ar", "44100", "-f", "f32le", "-"],
            capture_output=True,
            check=False,
        )
        if p.returncode != 0 or not p.stdout:
            raise HandlerError("tool_failed", "This file can't be read as audio", p.stderr.decode(errors="replace")[-400:]) from err
        x = np.frombuffer(p.stdout, dtype="<f4").reshape(-1, 2).astype(np.float64)
    if x.shape[1] == 1:
        x = np.repeat(x, 2, axis=1)
    return np.ascontiguousarray(x[:, :2])


def _num(params: dict[str, Any], key: str, default: float, lo: float, hi: float) -> float:
    v = params.get(key)
    if v is None:
        return default
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi:
        raise HandlerError("validation", f"{key} must be a number between {lo:g} and {hi:g}")
    return float(v)


def _write(path: str, x: np.ndarray, seed: int) -> None:
    import soundfile as sf

    rng = np.random.default_rng(seed & 0x7FFFFFFF)
    dither = (rng.random(x.shape) - rng.random(x.shape)) / 32768.0
    y = np.where(x == 0, 0.0, x + dither)
    tmp = path + ".part"
    sf.write(tmp, np.clip(y, -1, 32767 / 32768), 44100, subtype="PCM_16", format="WAV")
    os.replace(tmp, path)


@handler("arrange.bloom")
def arrange_bloom(ctx: Context, params: dict[str, Any]) -> dict[str, Any]:
    from ..arrange import bloom
    from ..arrange import bloom_dsp

    path, out_dir = params.get("input"), params.get("outputDir")
    if not isinstance(path, str) or not os.path.isfile(path):
        raise HandlerError("validation", "Input file not found", str(path))
    if not isinstance(out_dir, str) or not os.path.isabs(out_dir):
        raise HandlerError("validation", "outputDir must be an absolute path")
    stages = params.get("stages") or bloom.STAGES
    if not isinstance(stages, list) or any(s not in bloom.STAGES for s in stages):
        raise HandlerError("validation", "stages must name Bloom stages other than bloom")
    seed = int(_num(params, "seed", 1, -(2**62), 2**62))

    ctx.stage("Reading the sound")
    x = _read(path, params.get("ffmpeg") or "")
    seconds = len(x) / 44100
    if seconds > MAX_SECONDS:
        raise HandlerError("validation", "This sound is longer than 15 minutes")
    if len(x) < 441 or not np.any(np.abs(x) > 1e-4):
        raise HandlerError("validation", "This sound is silent, so there's nothing to grow")
    variants = int(_num(params, "variants", 1 if seconds > LONG_SECONDS else 3, 1, 8))
    for key in ("hitsMs", "hitsAmt", "notes"):
        if params.get(key) is not None and not isinstance(params[key], list):
            raise HandlerError("validation", f"{key} must be a list")

    src = bloom.analyse(
        x,
        bpm=_num(params, "bpm", 0.0, 0.0, 400.0),
        first_ms=_num(params, "firstMs", 0.0, -1e7, 1e7),
        role=str(params.get("role") or ""),
        hits_ms=params.get("hitsMs"),
        hits_amt=params.get("hitsAmt"),
        notes=params.get("notes"),
    )
    os.makedirs(out_dir, exist_ok=True)
    manifest: dict[str, Any] = {
        "version": MANIFEST_VERSION,
        "sampleRate": 44100,
        "frames": src.n,
        "durationMs": src.n * 1000 / 44100,
        "bpm": src.bpm,
        "loop": src.loop,
        "sustained": src.sustained,
        "seed": seed,
        "stages": {},
    }
    target = bloom_dsp.loudness(src.x)
    total, done = len(stages) * variants, 0
    for stage in stages:
        takes = []
        for v in range(variants):
            ctx.check_cancelled()
            ctx.progress(done / total, f"Growing {stage.replace('-', ' ')}")
            take = bloom.grow(src, stage, v, seed, target)
            name = f"{stage}-{v}.wav"
            _write(os.path.join(out_dir, name), take.body, seed + done)
            # How alike it is to the source: the mixer picks its crossfade law from this.
            corr = float(np.sum(take.body * src.x) / (np.sqrt(np.sum(take.body**2) * np.sum(src.x**2)) + 1e-12))
            entry: dict[str, Any] = {"file": name, "tail": "", "tailSec": 0.0, "gainDb": round(take.gain_db, 2), "corr": round(corr, 3)}
            if take.tail is not None:
                entry["tail"] = f"{stage}-{v}.tail.wav"
                entry["tailSec"] = len(take.tail) / 44100
                _write(os.path.join(out_dir, entry["tail"]), take.tail, seed + done + 1000)
            takes.append(entry)
            done += 1
        manifest["stages"][stage] = takes
    tmp = os.path.join(out_dir, "manifest.json.part")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(manifest, f)
    os.replace(tmp, os.path.join(out_dir, "manifest.json"))
    return manifest
