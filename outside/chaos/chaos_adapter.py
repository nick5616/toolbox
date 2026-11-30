"""Toolbox <-> CHAOS adapter (TTP 1, see SPEC.md section 4 and 6.2).

Run with CHAOS's own venv python and cwd = the CHAOS folder. stdout carries
protocol lines only (one JSON object each); library prints go to stderr.
"""
import json
import os
import subprocess
import sys
import threading

# Everything up to main() also runs in CHAOS's analysis workers: with the
# spawn start method they re-import this file as __mp_main__ (as CHAOS's own
# run_desktop_app.py relies on).
# 1. The CHAOS folder (the working folder) on the path.
sys.path.insert(0, os.getcwd())
# 2. Streams: a worker may have none; its prints go to the job's worker log
#    (TOOLBOX_CHAOS_LOG, set by main()), never into the CHAOS folder.
if sys.stdout is None or sys.stderr is None:
    _log = os.environ.get("TOOLBOX_CHAOS_LOG") or os.devnull
    sys.stdout = sys.stderr = open(_log, "a", buffering=1, encoding="utf-8", errors="replace")
# 3. numba before anything loads torch or cv2 (CHAOS's Windows DLL-order rule).
try:
    import numba  # noqa: F401
except ImportError:
    pass
# 4. Toolbox runs this without a console window: hide the windows of the
#    console tools CHAOS starts (ffmpeg, nvidia-smi, ...), as CHAOS does.
if os.name == "nt":
    import ctypes
    if not ctypes.windll.kernel32.GetConsoleWindow():
        _popen_init = subprocess.Popen.__init__

        def _popen_init_no_window(self, *args, creationflags=0, **kwargs):
            _popen_init(self, *args, creationflags=creationflags | subprocess.CREATE_NO_WINDOW, **kwargs)

        subprocess.Popen.__init__ = _popen_init_no_window

_REAL_OUT = sys.stdout
_LOCK = threading.Lock()
MAX_ROWS = 5000
CHANNELS = ("log_message", "error_occurred", "finished", "job_started",
            "job_finished", "pipeline_count", "clips_found")


def emit(obj):
    line = json.dumps(obj, ensure_ascii=False)
    with _LOCK:
        _REAL_OUT.write(line + "\n")
        _REAL_OUT.flush()


def log(level, line):
    emit({"event": "log", "level": level, "line": str(line)})


def fail(code, message, hint=""):
    ev = {"event": "error", "code": code, "message": message}
    if hint:
        ev["hint"] = hint
    emit(ev)
    return 1


def build_config(base, params):
    opts = params.get("options") or {}
    cfg = json.loads(json.dumps(base or {}))
    cfg["data_folder"] = params["dataDir"]
    cfg["final_clips_folder"] = params["outputDir"]
    try:
        workers = max(1, int(opts.get("workers", 1)))
    except (TypeError, ValueError):
        workers = 1
    sub = cfg.setdefault("subtitles", {})
    mode = opts.get("subtitles", "off")
    if mode == "srt":
        sub.update(enabled=True, write_srt=True, burn_in=False)
    elif mode == "burn":
        sub.update(enabled=True, burn_in=True, write_srt=True)
    else:
        sub["enabled"] = False
    mom = cfg.setdefault("moments", {})
    if opts.get("moments", True):
        if mom.get("mode", "off") == "off":
            mom["mode"] = "conversations"
    else:
        mom["mode"] = "off"
    return cfg, workers


def scan(out_dir):
    found = set()
    if not os.path.isdir(out_dir):
        return found
    for n in os.listdir(out_dir):
        p = os.path.join(out_dir, n)
        if os.path.isfile(p) and n.lower().endswith((".mp4", ".srt")):
            found.add(os.path.abspath(p))
    for root, _dirs, files in os.walk(os.path.join(out_dir, "conversations")):
        for n in files:
            found.add(os.path.abspath(os.path.join(root, n)))
    return found


def speech_of(h, limit=3):
    """Up to `limit` lines said during a highlight, from its events (when CHAOS heard any)."""
    out = []
    for e in h.get("events_in_window") or []:
        if not isinstance(e, dict):
            continue
        d = e.get("details")
        text = ""
        if isinstance(d, dict):
            text = d.get("text") or d.get("transcript") or ""
        elif isinstance(d, str) and e.get("type", "").startswith(("voice", "speech", "chat")):
            text = d
        text = " ".join(str(text).split())
        if text:
            out.append(text[:160])
        if len(out) >= limit:
            break
    return out


def write_listing(out_dir, listed):
    """A plain-text list of the highlights for the next steps (Local Chat reads it): one block per clip."""
    if not listed:
        return ""
    import time
    name = "CHAOS highlights %s" % time.strftime("%Y-%m-%d %H-%M")
    path = os.path.join(out_dir, name + ".txt")
    k = 2
    while os.path.exists(path):
        path = os.path.join(out_dir, "%s (%d).txt" % (name, k))
        k += 1
    lines = ["CHAOS highlights: one block per clip, best score first.", ""]
    for h, clip, score, tags in listed:
        try:
            length = float(h.get("clip_end")) - float(h.get("clip_start"))
        except (TypeError, ValueError):
            length = 0.0
        lines.append("clip: %s" % os.path.basename(clip))
        lines.append("  score %.1f · %s · %s" % (score, h.get("kind") or "highlight", ", ".join(str(t) for t in tags) or "no tags"))
        src = os.path.basename(str(h.get("source_video") or "").replace("\\", "/"))
        if src:
            at = h.get("clip_start")
            lines.append("  from %s%s%s" % (src, " at %ds" % int(float(at)) if isinstance(at, (int, float)) else "",
                                            " · %.0f s long" % length if length > 0 else ""))
        for said in speech_of(h):
            lines.append('  said: "%s"' % said)
        lines.append("")
    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write("\n".join(lines))
    except OSError as e:
        log("warning", "Couldn't write the highlights list: %s" % e)
        return ""
    return os.path.abspath(path)


def load_base(cm_cls, tool_dir):
    path = os.path.join(tool_dir, "config.yaml")
    cm = cm_cls(path)
    if os.path.exists(path):
        return cm.load_config()  # read-only: it only writes when the file is missing
    return dict(getattr(cm, "default_config", {}) or {})


def main():
    first = sys.stdin.readline()
    try:
        req = json.loads(first)
        params = req["params"]
        inputs = params["inputs"]
        for k in ("outputDir", "tempDir", "dataDir"):
            if not isinstance(params.get(k), str) or not params[k]:
                raise ValueError("missing " + k)
    except Exception as e:
        return fail("validation", "The request to the CHAOS adapter was not understood", str(e))
    if not isinstance(inputs, list) or not inputs or not all(
            isinstance(i, str) and os.path.isfile(i) for i in inputs):
        return fail("validation", "Pick at least one recording that exists")

    tool_dir = os.getcwd()
    try:
        from desktop_app.workers import pipeline as pl
        from desktop_app.gui.utils.config_manager import ConfigManager
        Runner = pl.PipelineRunner
    except Exception as e:
        return fail("missing", "This CHAOS version isn't supported",
                    "Update CHAOS (could not load its pipeline: %s)" % e)

    out_dir, data_dir, temp_dir = params["outputDir"], params["dataDir"], params["tempDir"]
    for d in (out_dir, data_dir, temp_dir):
        os.makedirs(d, exist_ok=True)
    # Analysis workers' own prints land here (see the top of this file).
    worker_log = os.path.join(temp_dir, "workers.log")
    os.environ["TOOLBOX_CHAOS_LOG"] = worker_log
    opts = params.get("options") or {}
    try:
        base = load_base(ConfigManager, tool_dir)
        cfg, workers = build_config(base, params)
        cfg_path = os.path.join(temp_dir, "config.yaml")
        with open(cfg_path, "w", encoding="utf-8") as f:
            json.dump(cfg, f)
        runner = Runner(["ingest", "analyze", "correlate", "clip", "summary"],
                        config_path=cfg_path, file_list=list(inputs), requested_workers=workers)
    except Exception as e:
        return fail("failed", str(e), "Check CHAOS's config.yaml")
    missing = [c for c in CHANNELS if not hasattr(runner, c)]
    if missing:
        return fail("missing", "This CHAOS version isn't supported",
                    "CHAOS's runner has no: " + ", ".join(missing))

    state = {"cancelled": False, "err": "", "counted": False, "success": None}
    seen = scan(out_dir)
    reported = set()
    by_name = {os.path.splitext(os.path.basename(i))[0]: i for i in inputs}

    def report(source=None):
        for p in sorted(scan(out_dir) - seen - reported):
            reported.add(p)
            ev = {"event": "output", "path": p,
                  "role": "subtitles" if p.lower().endswith(".srt") else "clip"}
            if source:
                ev["from"] = [source]
            emit(ev)

    def joined(a):
        return " ".join(str(x) for x in a)

    def on_count(done, total):
        state["counted"] = True
        if done >= total:
            emit({"event": "progress", "pct": 1.0, "msg": "Finishing"})
        else:
            emit({"event": "progress", "pct": done / total if total else -1,
                  "msg": "Analysing %d of %d" % (min(done + 1, total), total)})

    def on_job_finished(name, ok=True, *rest):
        log("info" if ok else "warning", "%s %s" % ("Finished" if ok else "Failed:", name))
        if not ok:
            try:
                with open(worker_log, encoding="utf-8", errors="replace") as f:
                    for line in f.read().splitlines()[-15:]:
                        log("warning", "worker: " + line)
            except OSError:
                pass
        report(by_name.get(os.path.splitext(os.path.basename(str(name)))[0]))

    def on_error(*a):
        state["err"] = joined(a)
        log("error", state["err"])

    def on_progress(pct, msg=""):
        if state["counted"]:
            return
        try:
            p = float(pct)
            p = p / 100.0 if p > 1 else p
        except (TypeError, ValueError):
            p = -1
        emit({"event": "progress", "pct": p, "msg": str(msg)})

    runner.pipeline_count.connect(on_count)
    runner.job_started.connect(lambda *a: log("info", "Started " + joined(a[:1])))
    if hasattr(runner, "job_updated"):
        runner.job_updated.connect(lambda *a: log("info", joined(a)))
    runner.job_finished.connect(on_job_finished)
    runner.log_message.connect(lambda *a: log("info", joined(a)))
    runner.error_occurred.connect(on_error)
    runner.clips_found.connect(lambda name, n=None, *r: log("info", "%s: %s clips found" % (name, n)))
    if hasattr(runner, "progress_updated"):
        runner.progress_updated.connect(on_progress)
    runner.finished.connect(lambda ok=True, *r: state.update(success=bool(ok)))

    # The $cancel reader keeps its own copy of the request pipe, and the
    # process's standard input becomes NUL: on Windows a thread blocked
    # reading a synchronous pipe blocks every other use of that handle, and
    # starting CHAOS's worker processes touches the standard handles (they
    # hung, or died at start).
    control = None
    try:
        control = os.fdopen(os.dup(sys.stdin.fileno()), "r", encoding="utf-8", errors="replace")
        nul = os.open(os.devnull, os.O_RDONLY)
        os.dup2(nul, 0)
        os.close(nul)
        sys.stdin = open(os.devnull, "r")
    except (OSError, ValueError):
        control = control or sys.stdin

    def reader():
        for line in control:
            try:
                m = json.loads(line)
            except ValueError:
                continue
            if isinstance(m, dict) and m.get("method") == "$cancel":
                state["cancelled"] = True
                try:
                    runner.stop()
                except Exception as e:
                    log("warning", "stop failed: %s" % e)
    threading.Thread(target=reader, daemon=True).start()

    emit({"event": "title", "text": "CHAOS — %d recording%s" % (len(inputs), "" if len(inputs) == 1 else "s")})
    try:
        if opts.get("gaming") and hasattr(runner, "set_gaming_mode"):
            runner.set_gaming_mode(True)
        runner.run()
    except Exception as e:
        return fail("failed", str(e), "See the log for details")
    report()

    if not state["success"]:
        if state["cancelled"]:
            return 1
        return fail("failed", state["err"] or "CHAOS didn't finish", "Open the job log for details")

    highlights = []
    try:
        with open(os.path.join(data_dir, "ordered_highlights.json"), encoding="utf-8") as f:
            highlights = json.load(f)
        if isinstance(highlights, dict):
            highlights = highlights.get("highlights", [])
    except (OSError, ValueError):
        highlights = []
    if not isinstance(highlights, list):
        highlights = []
    rows, best, listed = [], 0.0, []
    for h in highlights:
        if not isinstance(h, dict):
            continue
        try:
            score = float(h.get("score") or 0)
        except (TypeError, ValueError):
            score = 0.0
        best = max(best, score)
        tags = h.get("tags") or []
        if isinstance(tags, str):
            tags = [tags]
        clip = ""
        fn = h.get("clip_filename")
        if fn:
            c = os.path.abspath(os.path.join(out_dir, fn))
            if os.path.isfile(c):
                clip = c
        rows.append({"score": round(score, 1), "kind": str(h.get("kind") or ""),
                     "tags": ", ".join(str(t) for t in tags),
                     "source": os.path.basename(str(h.get("source_video") or "").replace("\\", "/")),
                     "clip": clip})
        if clip:
            listed.append((h, clip, score, tags))
    n = len(rows)
    listing = write_listing(out_dir, listed)
    if listing:
        emit({"event": "output", "path": listing, "role": "highlights"})
    emit({"event": "result", "data": {
        "summary": "%d highlights from %d recordings" % (n, len(inputs)),
        "vars": {"clips": str(n), "top_score": str(round(best, 1)) if best else "0"},
        "table": {"columns": [
            {"id": "score", "label": "Score", "type": "number"},
            {"id": "kind", "label": "Kind"},
            {"id": "tags", "label": "Tags"},
            {"id": "source", "label": "Recording"},
            {"id": "clip", "label": "Clip", "type": "file"}],
            "rows": rows[:MAX_ROWS]}}})
    return 0


if __name__ == "__main__":
    sys.stdout = sys.stderr
    try:
        code = main()
    except BaseException as e:  # noqa: BLE001
        code = fail("failed", str(e), "")
    try:
        _REAL_OUT.flush()
        sys.stderr.flush()
    finally:
        # ExitProcess can hang in CUDA/torch DLL teardown while CHAOS's pool
        # threads still run; TerminateProcess skips it (Toolbox has the result).
        if os.name == "nt":
            import ctypes
            k = ctypes.windll.kernel32
            k.TerminateProcess(k.GetCurrentProcess(), code or 0)
        os._exit(code or 0)
