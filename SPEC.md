# Toolbox — Phase 24 Spec: Outside tools (CHAOS first)

Status: **draft for your review** (2026-11-29). Nothing is built yet. Phase 22 (Flipbook) is archived in `docs/specs/phase-22.md`. Every earlier rule still holds unless §0 changes it. That includes every tool standing on its own, every sidebar tool being a pipeline step, the file contract (`ResultRow`, Reveal/Open/Save a copy), accessibility, 960 × 600, light/dark, the performance rules and workspace isolation.

**What you asked for:** "the general ability to use any tool as a tool within Toolbox", starting with CHAOS (`C:\Users\nickb\repos\CHAOS`, Counter-Strike highlight analysis).

**The answer in one paragraph:** Toolbox gets a third kind of tool next to built-in modules and placeholders, an **outside tool**. It is described by a small JSON manifest. Toolbox registers it like a module, with a sidebar entry, palette, drop routing, jobs, Library outputs, Send to and a pipeline step, and renders a generic view for it. An outside tool can work at one of three levels:
- **launch**: open the program in its own window;
- **command**: run a command line per job, described entirely by the manifest;
- **protocol**: run a program that speaks a small stdio JSON-lines protocol, the same shape as the AI engine's.

CHAOS joins at the **protocol** level, through an adapter script that lives in Toolbox and drives CHAOS's own pipeline code without changing CHAOS.

---

## 0. Rule amendments (need your OK)

**0.1 Toolbox runs programs you register.** Today Toolbox runs only binaries it manages (`core/deps`, pinned and verified) plus apps you name in "Open in app". New rule:
- An outside tool runs **only after you add it** in Settings → Outside tools.
- Adding it shows the **exact command** Toolbox will run, with the folder it runs in, and you confirm. Changing a manifest's command later asks you again.
- Outside tools run as you, with your rights. Toolbox can't sandbox them; the consent screen says so in one line.
- They still go through `core/proc`: hidden window, whole-tree kill on cancel, logs captured. Launch-level tools go through `core/proc.Launch` like "Open in app".

**0.2 Outside tools keep their own homes.** Workspace isolation (Phase 21 §A6b) binds Toolbox's own data. An outside tool's installation stays where you put it: CHAOS's `venv/` (about 5.4 GB), its model caches in `~/.cache/whisper` and EasyOCR's folder, and its `config.yaml`. Toolbox never moves, copies or edits them. What Toolbox controls lives in the workspace:
- the registration and manifest: `<support>/outside-tools/`;
- the tool's working data, where the tool allows it: `<support>/outside-tools/<id>/data/`;
- its outputs: `<library>/<OutputSubdir>/`.

**0.3 Not every sidebar tool is in a pack.** The rule "every non-hidden, non-placeholder, non-built-in module belongs to exactly one pack" gets a third exemption: outside tools. They have no pack; their "installed" state is their own checks (§3.4).

**0.4 Every tool is a pipeline step, generically.** Outside tools become steps through one generic `core.Chainable` and one generic step editor driven by the manifest's options. `TestEveryToolIsAPipelineStep` and `everyTool.test.tsx` cover them with a sample manifest.

**Not amended:**
- **No new listener in Toolbox.** Toolbox doesn't host an outside tool's own web UI in v1 (§1, non-goals).
- **Inputs are never modified.** The manifest can't prove that, so the protocol makes it a contract (§4), and the CHAOS adapter only reads videos and writes clips elsewhere, which is how CHAOS works anyway.

---

## 1. Goals and non-goals

**Goals**
1. **Any program can become a Toolbox tool** through a manifest. No Go or TS code is needed per tool.
2. **The three levels** (launch, command, protocol), so a tool can join with as little as its path and grow into richer integration.
3. **A first-class generic view** that passes the "stands on its own" review:
   - add files;
   - options from the manifest;
   - Run, progress and Cancel;
   - results as `ResultRow`s with Reveal/Open/Save a copy;
   - an optional results table;
   - past results in the Library;
   - a completion toast.
4. **Pipelines:** an outside tool is a step. Its files and variables flow on like any step's.
5. **CHAOS works end to end:**
   - drop ShadowPlay recordings onto CHAOS in Toolbox;
   - get highlight clips in `Library/CHAOS/` and a ranked highlights table;
   - Cancel stops it;
   - a re-run skips finished videos;
   - "Open CHAOS" opens its own window for the things only its UI does.
6. **A template pipeline** "Session to highlights": watch the captures folder → CHAOS → Compress to Size (Discord).

**Non-goals (v1)**
- **Embedding an outside tool's own UI** inside a Toolbox view (an iframe to its local server). CHAOS's web UI is tied to pywebview's JS bridge and has no headless server, so this needs CHAOS changes; it also means a loopback listener per tool. Proposed for a later phase if you want it (§10).
- **Installing outside tools.** Toolbox doesn't run `setup.bat`, create venvs or download a tool's models. It checks they're there and says what's missing (with "Open the tool's folder").
- **GPU scheduling across tools.** v1 only caps an outside tool to one job at a time. It doesn't hold Toolbox's own engine jobs while CHAOS uses the GPU (§10).
- **Changing CHAOS.** Nothing in `C:\Users\nickb\repos\CHAOS` is edited (§0.2, §6.1).
- **macOS for CHAOS.** CHAOS is Windows-first (ShadowPlay, WinGet paths). The outside-tool system itself is cross-platform.

---

## 2. Concepts and words

- **Outside tool.** A registered manifest. Module ID `ext-<id>` (`<id>` matches `[a-z][a-z0-9-]{1,30}`), so it can never collide with a built-in.
- **Tool folder** (`{tool_dir}`). Where the program lives, chosen when you add it (for CHAOS, the repo folder).
- **Manifest.** `toolbox-tool.json`. It is found in the tool folder, written by you, or supplied by Toolbox's **catalogue** of known tools (§6). CHAOS's manifest comes from the catalogue because CHAOS has none.
- **Adapter.** Toolbox-owned files that make a tool speak the protocol (CHAOS's `chaos_adapter.py`). They are embedded in Toolbox and written to `<support>/outside-tools/<id>/adapter/` on add and on update, like the AI engine's sidecar files.
- **Checks.** Conditions the tool needs (a file exists, a command answers). They show as the tool's "not set up" banner with the tool's own hint, in place of a pack's install button.

---

## 3. The manifest (`toolbox-tool.json`, version 1)

```jsonc
{
  "v": 1,
  "id": "chaos",
  "name": "CHAOS",
  "tagline": "Counter-Strike highlights from your recordings",
  "description": "Finds kills, headshots, smokes, laughs and banter in CS2 recordings and cuts them into ranked clips.",
  "icon": "crosshair",                 // a registered lucide name; unknown → "box"
  "category": "video",                 // a core.Category
  "kind": "protocol",                  // "launch" | "command" | "protocol"

  "accepts": { "extensions": [".mp4", ".mkv", ".mov"], "maxInputs": 500, "perFile": false },
  "outputSubdir": "CHAOS",             // <library>/CHAOS/
  "concurrency": 1,                    // jobs at once (1..4)

  "run":    ["{tool_dir}/venv/Scripts/python.exe", "-u", "{adapter_dir}/chaos_adapter.py"],   // protocol, command
  "cwd":    "{tool_dir}",
  "env":    { "PYTHONIOENCODING": "utf-8" },
  "launch": ["{tool_dir}/venv/Scripts/pythonw.exe", "{tool_dir}/run_desktop_app.py", "--web"],  // optional "Open CHAOS"

  "options": [
    { "id": "workers",   "label": "Videos at once", "type": "number", "default": 1, "min": 1, "max": 8, "step": 1, "primary": true,
      "help": "More is faster but each one needs about 1 GB of graphics memory" },
    { "id": "subtitles", "label": "Subtitles", "type": "choice", "default": "off",
      "choices": [["off", "None"], ["srt", "Subtitle file"], ["burn", "Burned in"]] },
    { "id": "moments",   "label": "Funny moments and banter", "type": "bool", "default": true },
    { "id": "gaming",    "label": "Gaming mode (low priority)", "type": "bool", "default": false }
  ],

  "checks": [
    { "exists": "{tool_dir}/venv/Scripts/python.exe", "message": "CHAOS isn't set up", "hint": "Run setup.bat in the CHAOS folder" },
    { "exists": "{tool_dir}/desktop_app/workers/pipeline.py", "message": "This CHAOS version isn't supported", "hint": "Update CHAOS" }
  ],

  "produces": [ { "role": "clip", "label": "Highlight clip", "kind": "video", "exts": [".mp4"] },
                { "role": "subtitles", "label": "Subtitles", "kind": "text", "exts": [".srt"] } ],
  "vars": [ { "name": "clips", "type": "number", "label": "Clips made" },
            { "name": "top_score", "type": "number", "label": "Best score" } ]
}
```

### 3.1 Command-level fields (kind `command`)

```jsonc
"kind": "command",
"run": ["{tool_dir}/bin/thing.exe", "--in", "{input}", "--out", "{output_dir}", "--quality", "{opt_quality}"],
"accepts": { "extensions": [".wav"], "perFile": true },     // perFile: one job per input; else {inputs} expands to every path
"progress": { "regex": "(\\d+(?:\\.\\d+)?)%", "scale": 100 },  // or { "regex": "(\\d+)/(\\d+)" } for done/total; optional
"outputs": { "glob": "*.wav" },                               // files new in {output_dir} after the run are outputs (default "*")
"ok": [0]                                                     // exit codes that mean success (default [0])
```

### 3.2 Templates

- Templates are written as **argv arrays, never a shell string**, so no quoting or injection is possible. A word that is exactly `{inputs}` expands to one argument per input.
- **Variables:**
  - `{tool_dir}`, `{adapter_dir}`, `{data_dir}` (`<support>/outside-tools/<id>/data`), `{temp_dir}`, `{output_dir}`;
  - `{input}` (per-file jobs), `{inputs}`;
  - `{opt_<option id>}`;
  - in pipelines, the run's `{vars}`, through `core.ExpandVars`.
- `/` in templates becomes the OS separator.

### 3.3 Validation (Go, `core/outside`)

- `v` must be 1.
- `id` matches the pattern, and no two tools share an `id`.
- `kind` is known.
- `run` is a non-empty array whose first word, once expanded, is an absolute path to a file. Bare program names are refused, so the PATH can't pick something else.
- Options:
  - at most 24;
  - ids match `[a-z][a-z0-9_]{0,31}`;
  - types are `number | text | bool | choice | file | folder`;
  - defaults have the right type and lie within min/max or the choices.
- Lists: at most 64 extensions, at most 8 checks, at most 12 produces entries and at most 12 vars.
- Text lengths are capped.
- An invalid manifest is listed in Settings with its error and doesn't register.

### 3.4 Checks

The kinds are `exists` (a file or folder), `runs` (an argv that must exit 0 within 10 s) and `version` (an argv whose output matches a regex). They are evaluated:
- when the tool is added;
- when you open the tool, its step editor or Settings;
- before each job.

They are **never evaluated at start-up**: the performance rule says no subprocesses before the window. A failing check:
- shows in the tool's banner;
- makes `Validate` refuse a submission with that message;
- makes the pipeline step wait with `ErrWaiting(message)`, like a missing model.

---

## 4. The protocol (kind `protocol`, "TTP 1")

It is one process per job, speaking JSON Lines over stdio. It has the shape of the AI engine's protocol (CLAUDE.md, "AI engine"), simplified because there is no multiplexing.

**Toolbox → tool (stdin).**

```json
{"v": 1, "method": "run", "params": {
  "inputs": ["D:/Captures/…DVR.mp4"], "options": {"workers": 2, "subtitles": "off", "moments": true, "gaming": false},
  "outputDir": "…/Library/CHAOS", "tempDir": "…/tmp/jobs/01M…", "dataDir": "…/outside-tools/chaos/data",
  "vars": {"name": "…"}}}
```

Later, the single line `{"method": "$cancel"}`.

**Tool → Toolbox (stdout, one JSON object per line).**

| Line | What Toolbox does |
|---|---|
| `{"event":"progress","pct":0.42,"msg":"Analysing 3 of 7"}` | `job.Progress`. `pct` −1 means indeterminate |
| `{"event":"log","level":"info"\|"warning"\|"error","line":"…"}` | `job.Log` |
| `{"event":"title","text":"CHAOS — 7 recordings"}` | `job.SetTitle` |
| `{"event":"output","path":"…","role":"clip","from":["…input"]}` | `job.OutputFrom`. The path must be inside `outputDir`; anything else is refused and logged |
| `{"event":"result","data":{…}}` | Exactly once, then the process exits 0 |
| `{"event":"error","code":"validation"\|"missing"\|"failed","message":"…","hint":"…"}` | Then exit non-zero. Mapped to `core.AppError` |

**The result object** (all fields optional; it is stored with `job.SetResult` and shown by the generic view):

```jsonc
{ "summary": "34 highlights from 7 recordings",
  "vars": {"clips": "34", "top_score": "9.5"},                       // become step variables
  "table": { "columns": [{"id":"score","label":"Score","type":"number"}, {"id":"kind","label":"Kind"},
                         {"id":"tags","label":"Tags"}, {"id":"clip","label":"Clip","type":"file"}],
             "rows": [ {"score": 9.5, "kind": "kill", "tags": "3k, headshot", "clip": "…/Library/CHAOS/1_9.5_….mp4"} ] } }
```

The table is limited to 5,000 rows and 12 columns. A `file` cell must point inside `outputDir` and renders as a file link with Reveal.

**Rules**
- Anything on stdout that isn't a JSON line is kept as a log line, so a chatty library doesn't break the run. stderr is logged as warnings.
- A process that exits without a `result` or an `error` fails with its last 20 log lines.
- **Cancel:** Toolbox sends `$cancel` and waits **10 s** for the process to exit, then tree-kills it (`core/proc`). Either way the job ends "cancelled". Outputs already reported stay in the Library.
- Inputs are read-only by contract. Tools write only under `outputDir`, `tempDir` and `dataDir`; the adapter is written to obey this.

---

## 5. Architecture

```
core/outside/            manifest types + validation, template expansion, checks, the registry file,
                         the command runner and the protocol runner (pure Go, no Wails, no modules)
modules/outside/         Module (one instance per tool), generic core.Chainable, the hidden companion
                         "outside" job module for checks; embedded adapters + catalogue (outside/catalog/*)
api/outside.go           OutsideService (Settings: list, add, remove, enable, relocate, check, consent)
frontend/src/tools/outside/   OutsideToolView (the generic view), result table, options form
frontend/src/pipelines/steps/outside.tsx   the generic step editor
frontend/src/views/settings/OutsideTools.tsx   Settings → Outside tools
outside/chaos/           the CHAOS adapter (Python) + manifest + adapter tests (embedded by modules/outside)
```

### 5.1 Go types (frozen after Wave 0)

```go
// core/outside
type Manifest struct {
    V int; ID, Name, Tagline, Description, Icon, Category, Kind string
    Accepts  Accepts;  OutputSubdir string; Concurrency int
    Run, Launch []string; Cwd string; Env map[string]string
    Options  []Option; Checks []Check; Produces []core.StepProduct; Vars []core.StepVar
    Progress *ProgressRule; Outputs *OutputRule; OK []int          // command only
}
type Option struct { ID, Label, Type, Help string; Default any; Min, Max, Step *float64; Choices [][2]string; Primary bool }
type Registration struct {
    ID string; Dir string                  // tool folder
    Source string                          // "folder" (its own toolbox-tool.json) | "catalog:<name>" | "file:<path>"
    Enabled bool; Added int64
    Approved string                        // sha256 of the expanded run+launch argv you approved
}
type CheckResult struct { OK bool; Message, Hint string }
```

- The registry file is `<support>/outside-tools/tools.json`, written atomically and capped at 50 tools.
- **Consent is stored as a hash** of the expanded `run` and `launch` commands. If the manifest's command changes (an edited manifest, or a moved folder), the tool stays listed but **disabled until you approve the new command**.

### 5.2 Registry and descriptor changes

- `core.Registry` gains `Unregister(id)` (outside tools only) and an `OnChange` hook. `api` emits `modules:changed`; `state/modules` reloads.
- `core.Descriptor` gains `Outside *OutsideInfo` (`json:"outside,omitempty"`): kind, options, the launch flag and check results. The frontend uses it to pick the generic view and step editor.
- Outside modules are registered **in the deferred chores goroutine after the window shows** (reading JSON only, no subprocesses). Adding or removing a tool registers or unregisters it live.

### 5.3 Jobs

- **The `Module` per tool:**
  - `Validate`: extensions, `maxInputs`, options against the manifest, and the checks.
  - `Run`: the command or protocol runner.
  - `SplitInputs` = `perFile`, `MaxConcurrent` = `concurrency`.
  - `OutputSubdir` from the manifest.
  - Lineage through `OutputFrom`.
- **The generic `core.Chainable`:**
  - `StepDefaults` = the option defaults.
  - `DescribeStep`: Accepts, Produces and Vars from the manifest. `Templates` holds the pointers of `text` options, so `{vars}` work in them. The summary shows the primary options.
  - `PrepareStep`:
    - one job per item, or one per file when `perFile` is set;
    - waits with `ErrWaiting` while a check fails;
    - **waits with `ErrWaitingForYou` while the tool is disabled** (needs approval);
    - CHAOS's wait reads "Approve CHAOS's command in Settings".
  - `StepOutputs`: the files with their roles, plus the result's `vars`.

### 5.4 Frontend

- **`getToolView(id)`** falls back to `OutsideToolView` when `descriptor.outside` is set. The kit file tool layout:
  - **Header:** the name, More (Open the tool's folder; Open <name> when `launch` is set; Settings for this tool) and the primary action **Run**.
  - **Inputs:** drop, Add files…, From Library.
  - **Options:** primary options inline; the rest in the kit's `advanced` slot.
  - **Results:** the job's `ResultRow`s, the result **summary**, and the **table** (sortable, ≈ 32 px rows, file cells draggable with Reveal, virtualised).
  - **Past runs:** the Library filtered to the tool.
  - **Banners:** a check that fails shows its message and hint with "Open <tool> folder" and "Check again". A tool waiting for approval shows "Approve in Settings".
- **`StepUI` fallback:** `pipelines/steps/outside.tsx`, an options form from `descriptor.outside.options`. Params come from the same list (labels from the manifest), so `params.test.ts` needs no per-tool entries.
- **Settings → Outside tools:**
  - the list, with each tool's status: Ready, Not set up (check message), Needs approval, or Invalid manifest;
  - **Add a tool…**:
    1. choose a folder;
    2. Toolbox finds its `toolbox-tool.json`, or offers the catalogue entry whose `detect` matches (§6);
    3. the consent card shows the command, the folder and "runs as you";
    4. **Add**.
  - Each tool also has Remove (its data folder too, if you say so), Disable, Change folder…, Check now and Show manifest.

---

## 6. CHAOS

### 6.1 Why protocol, and why an adapter in Toolbox

CHAOS has three ways in (survey of the repo, 2026-11-29):

1. **The CLI `main.py`.**
   - It reads videos only from the config's `captures_folder`; you can't pass a file list.
   - It always exits 0, even when a stage fails.
   - It prints free text.
   - It runs an **older pipeline** than the app does.
   - It creates `./data` and `./final_clips` relative to the working directory.
2. **The pywebview UI.** It is bound to its own window and JS bridge; there is no headless server.
3. **`desktop_app.workers.pipeline.PipelineRunner`**, the pipeline both CHAOS UIs use.
   - It has no Qt dependency.
   - It takes an explicit **file list** and a **config path**.
   - It reports through callback channels: `job_started`, `job_finished`, `clips_found`, `pipeline_count`, `progress_updated`, `log_message`, `error_occurred`, `finished`.
   - It is resumable through per-video caches.
   - `stop()` is cooperative.

**The choice:** a Toolbox-owned adapter, `outside/chaos/chaos_adapter.py`, drives (3) and speaks the protocol. **Nothing in the CHAOS repo changes.** (The alternative is to add the adapter to CHAOS itself. That's cleaner long-term, since it would version with CHAOS, but it means editing another project; see question Q1.)

### 6.2 The adapter (run with CHAOS's own venv python, cwd = the CHAOS folder)

1. **Setup.** Guard everything under `if __name__ == "__main__":` (CHAOS uses `spawn` multiprocessing). Import `numba` before anything that loads torch or cv2 (CHAOS's Windows DLL-order rule). Put `{tool_dir}` on `sys.path`.
2. **Read the request.** Read the one `run` line from stdin. Start a reader thread that turns `$cancel` into `runner.stop()`.
3. **Build a job config without touching CHAOS's own.**
   - Load `{tool_dir}/config.yaml` **read-only** as the base, so your player name, killfeed region and tuning carry over.
   - Override `data_folder` = `dataDir`, `final_clips_folder` = `outputDir`, plus the options: workers, `subtitles.*`, `moments.mode`, gaming mode.
   - Write the result to `{temp_dir}/config.yaml`.
   - `dataDir` persists between runs, so CHAOS's per-video caches make re-runs skip finished videos.
4. **Run.** Call `PipelineRunner(stages=<analyze+clip>, config_path=<temp config>, file_list=inputs, requested_workers=workers)`, connect the channels and `run()`. The channels map as follows:

   | Channel | Event |
   |---|---|
   | `pipeline_count(done, total)` | `progress` (done / total, "Analysing 3 of 7") |
   | `job_started`, `job_finished(name, ok)` | `log`; a failed video is a warning, the run goes on |
   | `log_message` | `log` |
   | `error_occurred` | `log` at level error |
   | `clips_found` and every new file in `outputDir` | `output` with role `clip` or `subtitles`, `from` its source video. The adapter diffs `outputDir` after each `job_finished`, and its folder `conversations/` too |
   | `finished(success)` | as below |

5. **Finish.**
   - **Success:** read `dataDir/ordered_highlights.json` and send `result` with the summary, the highlights table (score, kind, tags, source, clip) and vars (`clips`, `top_score`).
   - **Not success:** send `error`.
   - **Stopped:** exit after `stop()` returns. Toolbox tree-kills after 10 s if CHAOS's spawned workers keep going (§4).
6. **Unsupported CHAOS.** If `PipelineRunner` or its channels aren't there, send `error` "This CHAOS version isn't supported" with the hint naming what is missing.

### 6.3 CHAOS facts this design depends on (to verify in spike S1)

| Fact | Status |
|---|---|
| `PipelineRunner` runs without Qt from a plain script | Survey says yes |
| Channels can be connected with plain callables | `.connect(fn)` |
| `final_clips_folder` and `data_folder` in a config outside the repo are honoured as absolute paths | Survey: relative paths resolve against the project root, absolute ones are used as they are |
| No console windows flash when ffmpeg and the worker processes start under Toolbox's hidden window | `core/proc` gives the adapter a hidden console that children share; to confirm |
| Model files are found where CHAOS's own app put them | The adapter doesn't change `XDG_CACHE_HOME` |

**Spike S1 (before anything else):** run the adapter by hand from `.dev/`, on two short **synthetic or your-chosen** recordings, with `dataDir` and `outputDir` under `.dev/`. Check every fact above. Your real captures are never copied into the repo or fixtures; the spike only reads them where they are, if you name some.

### 6.4 What you'll see

- **Sidebar:** Video → **CHAOS**. Drop recordings onto it, or onto the sidebar entry. Run.
- **While it runs:** the job reads "Analysing 3 of 7". Cancel stops it within about 10 s.
- **When it's done:** "34 highlights from 7 recordings", a sortable table (click a row's clip to play it in its default app; drag it to Video Editor), and the clips in `Library/CHAOS/`.
- **More → Open CHAOS** opens CHAOS's own app for the killfeed region editor, the highlights player and its Watch/export.

**Pipeline template 33 "Session to highlights"** (schedule off, folder unset):
1. Watch folder (your captures folder, `.mp4`; you pick it);
2. CHAOS;
3. Compress to Size (Discord), clips only;
4. Copy to clipboard: `{clips} highlights, best {top_score}`.

---

## 7. Other tools as examples (tests and docs only)

- **Launch:** any `.exe` (manifest: `kind: "launch"`, `launch: ["C:/Program Files/…/app.exe", "{inputs}"]`). It shows in the sidebar, opens with the files dropped on it, and works with Focus Lock's allow rules.
- **Command:** a test fixture tool (`core/outside/testdata/fake`, the re-exec helper pattern), with per-file and batch modes, a progress regex, an output glob and a non-zero exit.
- **Protocol:** a fake protocol tool in Go tests, and the CHAOS adapter's own Python tests (a stub `desktop_app.workers.pipeline` module in `outside/chaos/tests/`).

---

## 8. Errors and edge cases

| Case | What happens |
|---|---|
| Tool folder moved or deleted | The `exists` check fails. Banner "CHAOS isn't found in <folder>", with Change folder… |
| Manifest command changed | Disabled; "Needs approval" in Settings and the view; steps wait for you |
| Tool exits without a result | The job fails with the last 20 log lines; the hint names the tool |
| Output outside `outputDir` | Refused, logged as a warning, not registered |
| Two tools with one `id` | The second is refused at add: "A tool called chaos is already added" |
| Huge stdout line (> 1 MiB) | Cut and logged; a JSON line that big is an error |
| Toolbox quits while a job runs | Jobs are tree-killed as today; CHAOS's caches make the re-run resume |
| Invalid catalogue manifest after a Toolbox update | Caught by a Go test (the catalogue is validated in CI) |

---

## 9. Tests and acceptance

- **Go (`core/outside`, `modules/outside`):**
  - manifest validation table;
  - template expansion (argv, `{inputs}`, vars, separators);
  - checks;
  - registry file and consent hash;
  - command runner (fake tool: progress, outputs by glob, exit codes, cancel);
  - protocol runner (events, non-JSON lines, outputs outside `outputDir` refused, result, error, `$cancel` with grace then kill);
  - generic Chainable (Describe, Prepare: per-file and items, waits);
  - live register and unregister;
  - the CHAOS catalogue manifest is valid.
- **Python (`outside/chaos/tests`, pytest under the sidecar's uv setup):** the adapter against a stub runner (config overrides, the channel-to-event mapping, output diffing, result table, cancel). With `TOOLBOX_CHAOS_DIR` set, an opt-in integration test runs the real CHAOS on a fixture clip you provide outside the repo.
- **TS:**
  - `OutsideToolView` (inputs, options, Run, results, table, banners);
  - the generic step editor;
  - Settings → Outside tools (add flow with consent, needs-approval, invalid manifest);
  - `getToolView` fallback;
  - `everyTool.test.tsx` covers a sample outside tool;
  - the architecture test (no tool imports `tools/outside`).
- **Acceptance (in the sandbox app):**
  1. Add CHAOS from its folder and approve the command.
  2. Drop two recordings and run: clips appear in the Library, plus the table.
  3. Cancel mid-run, and the processes are gone within 10 s.
  4. Re-run, and finished videos are skipped.
  5. Run the template pipeline once.
  6. Check the view at 1180×720 and 960×600, light and dark.

---

## 10. Later (not in this phase)

- **Embedding a tool's own UI** (`kind: "web"`):
  - the tool serves its UI on 127.0.0.1 with a per-launch token;
  - Toolbox shows it in a view or a pop-out;
  - it needs CHAOS to add an HTTP transport next to pywebview's bridge.
- **GPU-aware scheduling:**
  - a `heavy: "gpu"` manifest flag;
  - the job manager runs one heavy job at a time across Toolbox's engine and outside tools.
- **Outside tools on macOS** (manifests with per-OS `run` blocks).
- **A shared tools catalogue** (other people's manifests). Not planned for a personal app.

---

## 11. Work packages

| WP | Owner | Depends on | Files |
|---|---|---|---|
| **S1 CHAOS spike** | architect | — | `.dev/` only; findings into DECISIONS |
| **W0 Foundation** | architect | S1 | `core/outside/types.go` (types, validation), `core.Descriptor.Outside`, `Registry.Unregister/OnChange`, `OutsideService` signatures, bindings, CLAUDE.md section |
| **W1 Runners** | builder | W0 | `core/outside/{template,checks,command,protocol}.go` + tests |
| **W2 Module, step, registry** | builder | W0 | `modules/outside/**`, `api/outside.go`, main.go wiring (deferred registration) + tests |
| **W3 Frontend** | builder | W0 | `tools/outside/**`, `pipelines/steps/outside.tsx`, `views/settings/OutsideTools.tsx`, `getToolView`/StepUI fallbacks + tests |
| **W4 CHAOS adapter** | builder | S1, W0 | `outside/chaos/**` (adapter, manifest, pytest), catalogue entry |
| **W5 Template + QA** | architect | W1–W4 | template 33, sandbox QA, DECISIONS |

W1–W4 run in parallel after W0.

---

## 12. Questions for you

- **Q1. Where the CHAOS adapter lives.** In Toolbox (proposed; CHAOS untouched), or in CHAOS as `toolbox_adapter.py`? In CHAOS it versions with its pipeline and other tools could copy the pattern, but it means editing that repo, which my rules forbid without your say-so.
- **Q2. Where CHAOS's clips go.** `Library/CHAOS/` (proposed: Library, Send to and pipelines all work), or CHAOS's own `final_clips_folder` (`D:/CHAOS Clips`) so they sit with clips you made in CHAOS? The second means Toolbox registers files outside the Library, which nothing does today.
- **Q3. CHAOS's working data.** A separate `dataDir` in the workspace (proposed: Toolbox runs don't mix with CHAOS-app runs, but videos already analysed in the CHAOS app get analysed again once), or CHAOS's own `data/` (shares its caches, but Toolbox then writes inside the CHAOS repo)?
- **Q4. Trust.** Should adding a tool from any folder with a `toolbox-tool.json` be allowed (proposed, with the consent card), or only catalogue entries plus manifests you write in Settings?
- **Q5. Launch-level tools in the sidebar.** Should a plain "open this app" tool get a sidebar entry (proposed), or only appear in the palette and as a pipeline step, so the sidebar stays Toolbox's own tools?
