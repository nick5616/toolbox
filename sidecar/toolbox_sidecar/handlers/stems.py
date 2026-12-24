"""stems handlers: source separation via audio-separator (SPEC.md §4.6)."""

from __future__ import annotations

import logging
import os
import re
import threading
from typing import Any

from ..registry import Context, HandlerError, handler

FORMATS = ("wav", "flac", "mp3")

#: Stem names models are known to emit (matched case-insensitively by audio-separator).
KNOWN_STEMS = (
    "vocals", "instrumental", "drums", "bass", "other", "guitar", "piano",
    "no_vocals", "no vocals", "no_drums", "no_bass", "no_other", "no_guitar", "no_piano",
    "synthesizer", "strings", "woodwinds", "brass", "wind inst", "lead vocals", "backing vocals",
    "male", "female", "reverb", "no reverb", "echo", "no echo", "noise", "no noise",
    "dry", "crowd", "kick", "snare", "toms", "hh", "ride", "crash", "karaoke",
)

# (model, outputFormat, outputDir) → Separator; one at a time to bound memory.
_state: dict[str, Any] = {"key": None, "sep": None}

# Requests run on their own threads, and audio-separator keeps per-file state on the
# Separator (a second separation's cleanup cleared the first one's input path:
# "At least one of (y, sr), S, or path must be provided"). Separations run one at a time.
_lock = threading.Lock()


def _acquire(ctx: Context) -> None:
    """Waits for the separator, staying cancellable."""
    first = True
    while not _lock.acquire(timeout=0.5):
        if first:
            ctx.stage("Waiting for another separation")
            first = False
        ctx.check_cancelled()


def _models_dir() -> str:
    root = os.environ.get("TOOLBOX_MODELS_DIR")
    if not root:
        raise HandlerError("tool_failed", "TOOLBOX_MODELS_DIR isn't set", "Reinstall the AI engine")
    path = os.path.join(root, "audio-separator")
    os.makedirs(path, exist_ok=True)
    return path


def _title(stem: str) -> str:
    return stem.replace("_", " ").strip().title()


def _is_download_error(e: BaseException) -> bool:
    text = f"{type(e).__name__} {e}".lower()
    return any(w in text for w in ("download", "connection", "urlopen", "urlerror", "timed out", "resolve", "ssl", "http"))


def _on_gpu() -> bool:
    """Whether torch can use an NVIDIA card (only with a CUDA build of torch)."""
    try:
        import torch

        return bool(torch.cuda.is_available())
    except Exception:  # a broken driver must not stop the slow way
        return False


def _card_of(sep: Any) -> str:
    """The NVIDIA card this separator really runs on ("" = the processor)."""
    if getattr(getattr(sep, "torch_device", None), "type", "") != "cuda":
        return ""
    try:
        import torch

        return str(torch.cuda.get_device_name(sep.torch_device)) or "NVIDIA"
    except Exception:
        return "NVIDIA"


def _out_of_memory(e: BaseException) -> bool:
    return "out of memory" in f"{type(e).__name__} {e}".lower()


def _new_separator(fmt: str, out_dir: str, cpu: bool = False) -> Any:
    import gc

    gc.collect()
    from audio_separator.separator import Separator

    gpu = _on_gpu() and not cpu
    sep = Separator(
        model_file_dir=_models_dir(),
        output_dir=out_dir,
        output_format=fmt.upper(),
        log_level=logging.WARNING,
        # audio-separator goes over every song twice, moved a little, and averages
        # (shifts=2). Demucs's own default is once: half the time, for a little
        # less averaging (its authors measured about 0.2 dB for ten shifts). A
        # graphics card is quick enough for both.
        demucs_params={"segment_size": "Default", "shifts": 2 if gpu else 1, "overlap": 0.25, "segments_enabled": True},
    )
    if cpu:
        import torch

        sep.torch_device = torch.device("cpu")
    logging.getLogger(__name__).info("stems run on the %s", "graphics card" if gpu else "processor")
    return sep


@handler("stems.separate")
def stems_separate(ctx: Context, params: dict[str, Any]) -> dict[str, Any]:
    path = params.get("input")
    if not isinstance(path, str) or not path:
        raise HandlerError("validation", "input is required")
    if not os.path.isfile(path):
        raise HandlerError("validation", "Input file not found", path)
    out_dir = params.get("outputDir")
    if not isinstance(out_dir, str) or not out_dir:
        raise HandlerError("validation", "outputDir is required")
    model = params.get("model")
    if not isinstance(model, str) or not model.strip():
        raise HandlerError("validation", "model is required")
    fmt = params.get("outputFormat", "wav")
    if fmt not in FORMATS:
        raise HandlerError("validation", "outputFormat must be wav, flac or mp3")
    base = params.get("baseName") or os.path.splitext(os.path.basename(path))[0]
    if not isinstance(base, str):
        raise HandlerError("validation", "baseName must be a string")
    out_dir = os.path.abspath(out_dir)
    os.makedirs(out_dir, exist_ok=True)
    models_dir = _models_dir()

    key = (model, fmt, out_dir)
    _acquire(ctx)
    try:
        return _separate_locked(ctx, path, out_dir, model, fmt, base, models_dir, key)
    finally:
        _lock.release()


def _separate_locked(ctx: Context, path: str, out_dir: str, model: str, fmt: str, base: str, models_dir: str, key: tuple[str, str, str], cpu: bool = False) -> dict[str, Any]:
    try:
        if _state["key"] != key or _state["sep"] is None:
            # Importing torch/audio-separator and probing hardware takes seconds.
            ctx.stage("Preparing")
            _state.update(key=None, sep=None)
            sep = _new_separator(fmt, out_dir, cpu)
            present = os.path.exists(os.path.join(models_dir, model))
            ctx.stage("Loading model" if present else "Downloading model")
            # audio-separator downloads inside load_model; the tqdm shim reports its progress.
            sep.load_model(model_filename=model)
            _state.update(key=key, sep=sep)
        sep = _state["sep"]
        ctx.check_cancelled()

        card = _card_of(sep)
        if card:
            ctx.card(card)
        ctx.stage("Separating")
        names = {s: f"{base} - {_title(s)}" for s in KNOWN_STEMS}
        files = sep.separate(path, custom_output_names=names)
    except HandlerError:
        raise
    except Exception as e:
        _state.update(key=None, sep=None)
        if not cpu and _out_of_memory(e) and _on_gpu():
            import torch

            torch.cuda.empty_cache()
            ctx.card("")
            ctx.stage("The graphics card is full, using the processor")
            return _separate_locked(ctx, path, out_dir, model, fmt, base, models_dir, key, cpu=True)
        logging.getLogger(__name__).exception("stems.separate failed")  # the traceback goes to the app log
        if _is_download_error(e):
            raise HandlerError("tool_failed", f"Model download failed: {e}", "Check your connection") from e
        raise HandlerError("tool_failed", f"Separation failed: {e}", "Check the model name and try again") from e

    stems: list[dict[str, str]] = []
    for f in files:
        full = os.path.abspath(f if os.path.isabs(f) else os.path.join(out_dir, f))
        if not os.path.isfile(full):
            continue
        stem = os.path.splitext(os.path.basename(full))[0]
        m = re.search(r"_\((.+?)\)_", stem)
        name = m.group(1) if m else stem.rsplit(" - ", 1)[-1]
        stems.append({"name": _title(name), "path": full})
        ctx.output(full)
    if cpu:
        _state.update(key=None, sep=None)  # the next song tries the graphics card again
    if not stems:
        raise HandlerError("tool_failed", "The model produced no output files")
    return {"stems": stems, "model": model}


@handler("stems.prefetch")
def stems_prefetch(ctx: Context, params: dict[str, Any]) -> dict[str, Any]:
    """Downloads a separation model without separating anything (tool packs, SPEC §7.8)."""
    model = params.get("model")
    if not isinstance(model, str) or not model.strip() or os.path.basename(model) != model:
        raise HandlerError("validation", "model must be a plain model file name")
    models_dir = _models_dir()
    _acquire(ctx)
    try:
        return _prefetch_locked(ctx, model, models_dir)
    finally:
        _lock.release()


def _prefetch_locked(ctx: Context, model: str, models_dir: str) -> dict[str, Any]:
    try:
        ctx.stage("Downloading model")
        # audio-separator downloads inside load_model; the tqdm shim reports its progress.
        sep = _new_separator("wav", models_dir)
        sep.load_model(model_filename=model)
        del sep
        import gc

        gc.collect()
        ctx.check_cancelled()
    except HandlerError:
        raise
    except Exception as e:
        if _is_download_error(e):
            raise HandlerError("tool_failed", f"Model download failed: {e}", "Check your connection") from e
        raise HandlerError("tool_failed", f"Couldn't prepare the model: {e}", "Check the model name and try again") from e
    return {"model": model}
