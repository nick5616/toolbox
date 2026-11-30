"""Tests for chaos_adapter.py against a stub CHAOS (no numpy/torch/yaml needed)."""
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

ADAPTER = Path(__file__).resolve().parent.parent / "chaos_adapter.py"

STUB_PIPELINE = '''
import json, os, sys, threading, time
from desktop_app.gui.utils.config_manager import ConfigManager


class Channel:
    def __init__(self):
        self.fns = []

    def connect(self, fn):
        self.fns.append(fn)

    def emit(self, *a):
        for f in self.fns:
            f(*a)


class PipelineRunner:
    def __init__(self, stages, config_path=None, file_list=None, requested_workers=1):
        mode = os.environ.get("STUB_MODE", "ok")
        names = ["log_message", "error_occurred", "finished", "job_started", "job_updated",
                 "job_finished", "pipeline_count", "clips_found", "progress_updated"]
        if mode == "nochannel":
            names.remove("clips_found")
        for n in names:
            setattr(self, n, Channel())
        self.args = dict(stages=stages, config_path=config_path, file_list=file_list,
                         requested_workers=requested_workers)
        self.config = json.load(open(config_path, encoding="utf-8"))
        self.stopped = threading.Event()
        self.gaming = False
        rec = os.environ.get("STUB_RECORD")
        if rec:
            json.dump({"args": self.args, "config": self.config}, open(rec, "w"))

    def set_gaming_mode(self, on):
        self.gaming = on
        rec = os.environ.get("STUB_RECORD")
        if rec:
            d = json.load(open(rec))
            d["gaming"] = on
            json.dump(d, open(rec, "w"))

    def stop(self):
        mark = os.environ.get("STUB_STOPMARK")
        if mark:
            open(mark, "w").write("stopped")
        self.stopped.set()

    def run(self):
        mode = os.environ.get("STUB_MODE", "ok")
        clips = self.config["final_clips_folder"]
        data = self.config["data_folder"]
        os.makedirs(clips, exist_ok=True)
        files = self.args["file_list"]
        if mode == "print":
            print("library noise on stdout")
            sys.stdout.write("more noise\\n")
        if mode == "cancel":
            self.pipeline_count.emit(0, len(files))
            open(os.path.join(os.environ["STUB_READY"]), "w").write("1")
            self.stopped.wait(20)
            self.finished.emit(False)
            return
        total = len(files)
        self.pipeline_count.emit(0, total)
        hl = []
        for i, f in enumerate(files):
            stem = os.path.splitext(os.path.basename(f))[0]
            self.job_started.emit(stem)
            self.log_message.emit("working on " + stem)
            clip = "1_9.5_%s.mp4" % stem
            open(os.path.join(clips, clip), "w").write("x")
            if self.config["subtitles"].get("write_srt"):
                open(os.path.join(clips, stem + ".srt"), "w").write("1")
            os.makedirs(os.path.join(clips, "conversations", "sub"), exist_ok=True)
            if mode == "ok" and i == 0:
                open(os.path.join(clips, "conversations", "sub", "talk.mp4"), "w").write("x")
            self.clips_found.emit(stem, 1)
            self.job_finished.emit(stem + ".mp4", True)
            self.pipeline_count.emit(i + 1, total)
            hl.append({"score": 9.46 + i, "kind": "kill", "tags": ["3k", "headshot"],
                       "source_video": "D:\\\\Captures\\\\" + os.path.basename(f), "clip_filename": clip})
        if mode == "fail":
            self.error_occurred.emit("boom: out of memory")
            self.finished.emit(False)
            return
        if mode == "nohighlights":
            hl = []
        else:
            hl.append({"score": 3, "kind": "banter", "tags": "funny", "source_video": f,
                       "clip_filename": "missing.mp4"})
        os.makedirs(data, exist_ok=True)
        json.dump(hl, open(os.path.join(data, "ordered_highlights.json"), "w"))
        self.finished.emit(True)
'''

STUB_CONFIG_MANAGER = '''
import json
from pathlib import Path


class ConfigManager:
    def __init__(self, config_path=None):
        self.config_path = Path(config_path)
        self.default_config = {"defaults": True}

    def load_config(self):
        return json.loads(self.config_path.read_text(encoding="utf-8"))
'''

USER_CONFIG = {
    "player_names": ["PlayerOne"],
    "moments": {"mode": "funny", "threshold": 3},
    "subtitles": {"enabled": True, "burn_in": True, "write_srt": False},
    "data_folder": "data", "final_clips_folder": "clips",
}


def make_tool(tmp_path, pipeline=True, user_config=USER_CONFIG):
    tool = tmp_path / "chaos"
    pkg = tool / "desktop_app"
    (pkg / "workers").mkdir(parents=True)
    (pkg / "gui" / "utils").mkdir(parents=True)
    for d in (pkg, pkg / "workers", pkg / "gui", pkg / "gui" / "utils"):
        (d / "__init__.py").write_text("")
    (pkg / "gui" / "utils" / "config_manager.py").write_text(STUB_CONFIG_MANAGER)
    if pipeline:
        (pkg / "workers" / "pipeline.py").write_text(STUB_PIPELINE)
    (tool / "config.yaml").write_text(json.dumps(user_config))
    return tool


class Job:
    def __init__(self, tmp_path, tool, options=None, n=2, mode="ok", inputs=None, extra_env=None):
        self.tmp = tmp_path
        self.out = tmp_path / "out"
        self.data = tmp_path / "data"
        self.temp = tmp_path / "temp"
        if inputs is None:
            inputs = []
            for i in range(n):
                p = tmp_path / ("rec%d.mp4" % i)
                p.write_text("video")
                inputs.append(str(p))
        self.inputs = inputs
        self.record = tmp_path / "record.json"
        env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", PYTHONIOENCODING="utf-8",
                   STUB_MODE=mode, STUB_RECORD=str(self.record))
        env.update(extra_env or {})
        params = {"inputs": inputs, "options": options if options is not None else {},
                  "outputDir": str(self.out), "tempDir": str(self.temp),
                  "dataDir": str(self.data), "vars": {}}
        self.req = json.dumps({"v": 1, "method": "run", "params": params}) + "\n"
        self.proc = subprocess.Popen([sys.executable, "-u", str(ADAPTER)], cwd=str(tool),
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.PIPE, env=env, text=True, encoding="utf-8")

    def start(self):
        self.proc.stdin.write(self.req)
        self.proc.stdin.flush()

    def finish(self, timeout=60):
        self.start()
        out, err = self.proc.communicate(timeout=timeout)
        return parse(out), self.proc.returncode, out, err


def parse(out):
    return [json.loads(l) for l in out.splitlines() if l.strip()]


def run(tmp_path, options=None, mode="ok", **kw):
    tool = kw.pop("tool", None) or make_tool(tmp_path)
    job = Job(tmp_path, tool, options, mode=mode, **kw)
    events, code, out, err = job.finish()
    rec = json.loads(job.record.read_text()) if job.record.exists() else None
    return job, events, code, rec


def of(events, kind):
    return [e for e in events if e["event"] == kind]


def test_config_overrides_and_args(tmp_path):
    job, events, code, rec = run(tmp_path, {"workers": 3})
    assert code == 0
    cfg = rec["config"]
    assert cfg["data_folder"] == str(job.data)
    assert cfg["final_clips_folder"] == str(job.out)
    assert cfg["player_names"] == ["PlayerOne"]
    assert rec["args"]["requested_workers"] == 3
    assert rec["args"]["file_list"] == job.inputs
    assert rec["args"]["stages"] == ["ingest", "analyze", "correlate", "clip", "summary"]
    assert rec["args"]["config_path"] == str(job.temp / "config.yaml")
    assert json.loads((job.temp / "config.yaml").read_text())["data_folder"] == str(job.data)


@pytest.mark.parametrize("mode,expect", [
    ("off", dict(enabled=False)),
    ("srt", dict(enabled=True, write_srt=True, burn_in=False)),
    ("burn", dict(enabled=True, write_srt=True, burn_in=True)),
])
def test_subtitles_modes(tmp_path, mode, expect):
    _, _, code, rec = run(tmp_path, {"subtitles": mode})
    assert code == 0
    for k, v in expect.items():
        assert rec["config"]["subtitles"][k] is v


@pytest.mark.parametrize("opts,base_mode,expect", [
    ({"moments": True}, "funny", "funny"),
    ({"moments": True}, "off", "conversations"),
    ({"moments": False}, "funny", "off"),
])
def test_moments(tmp_path, opts, base_mode, expect):
    cfg = dict(USER_CONFIG, moments={"mode": base_mode})
    tool = make_tool(tmp_path, user_config=cfg)
    _, _, code, rec = run(tmp_path, opts, tool=tool)
    assert code == 0
    assert rec["config"]["moments"]["mode"] == expect


def test_gaming_and_user_config_untouched(tmp_path):
    tool = make_tool(tmp_path)
    before = (tool / "config.yaml").read_bytes()
    _, _, code, rec = run(tmp_path, {"gaming": True}, tool=tool)
    assert code == 0 and rec["gaming"] is True
    assert (tool / "config.yaml").read_bytes() == before
    _, _, _, rec2 = run(tmp_path, {}, tool=tool)
    assert "gaming" not in rec2


def test_events_outputs_and_result(tmp_path):
    job, events, code, rec = run(tmp_path, {"subtitles": "srt", "workers": 2}, n=2)
    assert code == 0
    assert of(events, "title")[0]["text"].startswith("CHAOS")
    prog = of(events, "progress")
    assert prog[0]["msg"] == "Analysing 1 of 2" and prog[0]["pct"] == 0
    assert any(p["msg"] == "Analysing 2 of 2" and p["pct"] == 0.5 for p in prog)
    assert prog[-1]["msg"] == "Finishing"
    logs = of(events, "log")
    assert any("working on rec0" in l["line"] for l in logs)
    assert any(l["line"].startswith("Finished rec0") for l in logs)

    outs = of(events, "output")
    listing = [o for o in outs if o["role"] == "highlights"]
    assert len(listing) == 1
    text = open(listing[0]["path"], encoding="utf-8").read()
    assert "clip: 1_9.5_rec0.mp4" in text and "missing.mp4" not in text
    assert os.path.dirname(listing[0]["path"]) == str(job.out)
    outs = [o for o in outs if o["role"] != "highlights"]
    paths = [o["path"] for o in outs]
    assert len(paths) == len(set(paths))
    assert len(outs) == 5  # 2 clips, 2 srt, 1 conversations clip
    by = {os.path.basename(o["path"]): o for o in outs}
    assert by["1_9.5_rec0.mp4"]["role"] == "clip"
    assert by["1_9.5_rec0.mp4"]["from"] == [job.inputs[0]]
    assert by["rec1.srt"]["role"] == "subtitles"
    assert by["rec1.srt"]["from"] == [job.inputs[1]]
    assert by["talk.mp4"]["role"] == "clip"
    assert all(os.path.isabs(p) for p in paths)

    res = of(events, "result")
    assert len(res) == 1 and events[-1] is res[0]
    data = res[0]["data"]
    assert data["summary"] == "3 highlights from 2 recordings"
    assert data["vars"] == {"clips": "3", "top_score": "10.5"}
    cols = [c["id"] for c in data["table"]["columns"]]
    assert cols == ["score", "kind", "tags", "source", "clip"]
    rows = data["table"]["rows"]
    assert rows[0] == {"score": 9.5, "kind": "kill", "tags": "3k, headshot",
                       "source": "rec0.mp4", "clip": str(job.out / "1_9.5_rec0.mp4")}
    assert rows[2]["clip"] == ""  # file missing
    assert rows[2]["tags"] == "funny"


def test_existing_outputs_are_not_reported(tmp_path):
    out = tmp_path / "out"
    out.mkdir()
    (out / "old.mp4").write_text("x")
    _, events, code, _ = run(tmp_path, n=1)
    assert code == 0
    assert "old.mp4" not in [os.path.basename(o["path"]) for o in of(events, "output")]


def test_no_highlights(tmp_path):
    _, events, code, _ = run(tmp_path, mode="nohighlights", n=1)
    assert code == 0
    data = of(events, "result")[0]["data"]
    assert data["summary"] == "0 highlights from 1 recordings"
    assert data["vars"] == {"clips": "0", "top_score": "0"}
    assert data["table"]["rows"] == []
    assert not [o for o in of(events, "output") if o["role"] == "highlights"]


def test_failure(tmp_path):
    _, events, code, _ = run(tmp_path, mode="fail", n=1)
    assert code == 1
    assert not of(events, "result")
    err = of(events, "error")[0]
    assert err["code"] == "failed" and "out of memory" in err["message"]
    assert any(l["level"] == "error" for l in of(events, "log"))


def test_validation(tmp_path):
    tool = make_tool(tmp_path)
    for inputs in ([], [str(tmp_path / "nope.mp4")]):
        job = Job(tmp_path, tool, inputs=inputs)
        events, code, _, _ = job.finish()
        assert code == 1 and of(events, "error")[0]["code"] == "validation"


def test_missing_module(tmp_path):
    tool = make_tool(tmp_path, pipeline=False)
    _, events, code, _ = run(tmp_path, tool=tool, n=1)
    assert code == 1
    err = of(events, "error")[0]
    assert err["code"] == "missing"
    assert err["message"] == "This CHAOS version isn't supported"


def test_missing_channel(tmp_path):
    _, events, code, _ = run(tmp_path, mode="nochannel", n=1)
    assert code == 1
    err = of(events, "error")[0]
    assert err["code"] == "missing" and "clips_found" in err["hint"]


def test_stdout_is_protocol_only(tmp_path):
    job = Job(tmp_path, make_tool(tmp_path), mode="print", n=1)
    events, code, out, err = job.finish()
    assert code == 0
    for line in out.splitlines():
        json.loads(line)  # every stdout line is JSON
    assert "library noise" in err
    assert of(events, "result")


def test_cancel(tmp_path):
    tool = make_tool(tmp_path)
    ready, mark = tmp_path / "ready", tmp_path / "stopmark"
    job = Job(tmp_path, tool, mode="cancel", n=1,
              extra_env={"STUB_READY": str(ready), "STUB_STOPMARK": str(mark)})
    job.start()
    deadline = time.time() + 30
    while not ready.exists() and time.time() < deadline:
        time.sleep(0.05)
    assert ready.exists()
    job.proc.stdin.write(json.dumps({"method": "$cancel"}) + "\n")
    job.proc.stdin.flush()
    out, _ = job.proc.communicate(timeout=30)
    assert job.proc.returncode == 1
    assert mark.read_text() == "stopped"
    events = parse(out)
    assert not of(events, "result") and not of(events, "error")


@pytest.mark.skipif(not (os.environ.get("TOOLBOX_CHAOS_DIR") and os.environ.get("TOOLBOX_CHAOS_CLIP")),
                    reason="needs TOOLBOX_CHAOS_DIR and TOOLBOX_CHAOS_CLIP")
def test_real_chaos(tmp_path):
    tool = Path(os.environ["TOOLBOX_CHAOS_DIR"])
    py = tool / "venv" / "Scripts" / "python.exe"
    if not py.exists():
        py = tool / "venv" / "bin" / "python"
    clip = os.environ["TOOLBOX_CHAOS_CLIP"]
    params = {"inputs": [clip], "options": {"moments": False, "workers": 1},
              "outputDir": str(tmp_path / "out"), "tempDir": str(tmp_path / "temp"),
              "dataDir": str(tmp_path / "data"), "vars": {}}
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", PYTHONIOENCODING="utf-8")
    p = subprocess.Popen([str(py), "-u", str(ADAPTER)], cwd=str(tool), stdin=subprocess.PIPE,
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, text=True,
                         encoding="utf-8")
    out, _ = p.communicate(json.dumps({"v": 1, "method": "run", "params": params}) + "\n", timeout=3600)
    events = parse(out)
    assert p.returncode == 0, out
    assert of(events, "result")
