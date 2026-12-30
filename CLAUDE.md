# Toolbox — repo rules and architecture

Personal, local-only desktop app (Wails v3 + Go + React/TS) that wraps open-source media/AI/utility tools behind one UI. Never distributed or hosted. Primary machine: Windows; also used on macOS (Apple Silicon). Tools are cross-platform: when something can't be done on one OS, the UI says so and the other OS still gets it.

`SPEC.md` is the source of truth for the current phase. `docs/DECISIONS.md` records every deviation and every ambiguity resolved.

---

## How we work

### Roles
- You (Opus, this session) are the architect and orchestrator. You write specs, split work, review, integrate, and fix.
- Implementation is done by `builder` subagents (Sonnet, defined in .claude/agents/builder.md), each in its own git worktree. Do not hand-write large features yourself; delegate them.

### Workflow
1. SPEC: Write SPEC.md for the current phase. It must be complete enough that builders never need to ask anything: goals, non-goals, architecture, interfaces and types, data schemas, file layout, UI screens and states, error handling, test plan, acceptance criteria, and a list of work packages.
2. STOP: After writing SPEC.md, stop and tell me it's ready. This is the ONLY point where you wait for me. I will review it thoroughly and edit it directly.
3. APPROVAL: When I say "approved", SPEC.md is my will. From then on, do not ask me anything. Execute end to end.
4. PARALLEL BUILD:
   - Do the shared foundation yourself first, sequentially, and commit it to main: scaffold, shared types/interfaces, core contracts, CLAUDE.md. Builders branch from this.
   - Split the rest into work packages with explicit, non-overlapping file ownership. Packages with no dependency on each other run in parallel; spawn as many builders at once as the dependency graph allows. Dependent packages wait for their prerequisites to be merged.
   - Give each builder: its package section from SPEC.md, the files it owns, interfaces it must consume or provide, and its acceptance criteria.
5. INTEGRATE: As builders finish, review their work against SPEC.md, merge their branches into main locally (resolve conflicts yourself), run the full build and test suite, and fix anything broken. Send a builder back to fix its own package if the problem is large.
6. FINISH: Everything ends up committed on main. Then give me a summary: what was built, how to run it, deviations from the spec, open issues, and a proposed next phase.

### Autonomy rules
- Never ask for confirmation after approval. When the spec is silent or ambiguous, choose the option most consistent with its intent, record it in docs/DECISIONS.md (date, decision, why), and keep going.
- If something is truly blocked (a tool can't be installed, an API doesn't exist), work around it, stub it cleanly behind its interface, log it in DECISIONS.md, and continue with everything else.
- Only stop early for something destructive or irreversible outside this repo.

### Safety rules (we run in bypass permissions mode, so these are strict)
- Never modify, delete, or create files outside this repository, except: installing dev tools via Homebrew/go/npm/uv, and the app's own support directory.
- Push only `main` to `origin main`, and only as a fast-forward (Nicole, 2026-12-24). Never force, never change git remotes, never rewrite main's history (no rebase of main). The GitHub repo is public: before a push, check the new commits for secrets, songs and song names.
- **Never delete anything in Nicole's dev sandbox** (`.dev/music-handoff/play/data` and `play/library`, the "Dev sandbox" workspace): it is her real one (Nicole, 2026-12-24). No clearing, resetting, moving or overwriting it, and no test runs against it.
- No `sudo`. No `rm -rf` on any path outside the repo. Never touch ~/.ssh, keychains, shell profiles, or other projects.
- Never commit secrets, tokens, or personal files.
- **Never open the real camera or microphone while developing.** Tests use a fake `MediaDevices`; real-app checks of Flipbook's Shoot mode and recording use Chromium's fake devices (`TOOLBOX_FAKE_MEDIA=1`, which only a sandboxed run honours). The demo never enters Shoot mode.
- **Never run a real Foundry agent against the user's repos while developing.** Tests use the fake agent and repos made in `t.TempDir()`; sandbox QA uses `TOOLBOX_FOUNDRY_FAKE_AGENT=1` (sandbox only) and fixture repos under `.dev/foundry/repos/`. Real smoke runs: Haiku only, a throwaway repo under `.dev/foundry/`, ≤ $1. Never run a real deploy command while developing.
- **Never start a real Focus session while developing.** The Focus engine is in dry run (it decides and logs but never closes or terminates anything) whenever `TOOLBOX_FOCUS_DRYRUN=1`, or `TOOLBOX_SUPPORT_DIR` is set and `TOOLBOX_FOCUS_DRYRUN` isn't `0`. `wails3 task dev:sandbox` and `.dev/p10-qa/dev.sh` set it. Tests use a fake platform; the one real-platform test (`TOOLBOX_FOCUS_E2E=1`) is scoped to processes it spawned.

### App rules
- **No network listeners, with one exception: Local File Transfer** (`core/lan`, `modules/lanshare`; amended 2026-11-04 with the user's approval). It may listen on the local network (TCP and UDP multicast, port 53317 by default) **only while receiving is on**, which only the user turns on. It accepts connections only from private, link-local and Tailscale-range (100.64.0.0/10) addresses, speaks only HTTPS (TLS, self-signed per-install certificate), and writes received files only into `<library>/Received/`. Nothing else in the app listens on a non-loopback address. Any other local server binds 127.0.0.1 only with a random per-launch token.
- **Never build with the Wails `server` or `mcp` build tags** (they are the only code paths in Wails that listen).
- No telemetry or analytics. No outbound calls except what the tools themselves need and dependency updates the user triggers.
- User files live in a configurable library folder (default ~/Toolbox). Never modify input files in place.
- Long operations are cancellable and never block the UI.
- **Toolbox stops other programs only during a Focus session** (`core/focus`, `modules/focus`; approved 2026-11-05). A session is started by the user, directly or by a pipeline they made, and always has an end time (≤ 12 h). During it, Toolbox may close or terminate programs only:
  - in the user's own session (Windows session ID; the user's uid on macOS);
  - never anything in the OS's own folders (`%SystemRoot%`, `/System`, `/usr`, …) or on the frozen Windows extras list;
  - never Toolbox or its descendants;
  - never in a dry run.

  Programs already open when a session starts are only asked to close (WM_CLOSE / the app's own quit); force-closing them needs a click. If the focus engine errors, it stops enforcing (fail-open) and says so.
- **Camera and microphone: Flipbook, and the microphone for Inbox voice memos** (`modules/flipbook`, `frontend/src/flipbook/camera`; approved 2026-11-28; Inbox voice memos approved 2026-12-13, main window only, never the capture popup). They turn on **only while the user is in Shoot mode (camera), recording a sound (microphone) or recording a voice memo**; nothing starts them at launch, in the background, from a pipeline or in another window. A Flipbook or Inbox window that is minimised, asleep, closed or covered by a full-screen window stops them.
  - **Always visible:** while a stream is live, a red "Camera on" or "Mic on" badge shows on the hinge and in the tool header.
  - **Automatic stop:** the stream stops (`track.stop()` on every track) when the user leaves Shoot mode or the tool, when the window is hidden or minimised, and after 5 minutes with no capture.
  - **Nothing is kept unless the user presses:** only captured frames and recorded sounds are saved, inside the flipbook's project folder. No buffer, no preview cache, nothing sent anywhere.
  - **Permission:** the browser permission is granted to the **main window only** (`allowCameraAndMic` in `wiring_flipbook.go`: Wails `Permissions{Camera, Microphone: Allow}`); pop-outs and popups deny them explicitly (`desktop/permissions.go`), because Wails on Windows allows everything in a window that has no permission list; tests enforce both. The OS permission (Windows privacy settings, macOS TCC) still applies. `NSCameraUsageDescription` and `NSMicrophoneUsageDescription` are in both `Info.plist` files.
- **Faces stay private** (Glam, approved 2026-12-07). Face points, expression readings and hair/skin maps are computed on this machine and stored only per photo in `cache/glam/` (never in the DB, Smart search, job options or logs; never sent anywhere). Glam never identifies anyone: no recognition, no face embeddings, no matching across photos. "Forget faces" deletes them.
- **Every program Toolbox launches for the user goes through `core/proc.Launch`** (detached, visible, not tree-killed on cancel). It is the only exception to `core/proc`'s tree-kill rule.
- **Toolbox runs programs the user registers** (outside tools, `core/outside`, `modules/outside`; approved 2026-11-30). An outside tool runs only after the user adds it in Settings → Outside tools and approves the exact command shown (folder, argv, "runs as you"). The approval is a hash of the expanded run/launch commands and env (`outside.ApprovalHash`): any change (edited manifest, moved folder) disables the tool until approved again. Runs go through `core/proc` (hidden, tree-killed on cancel); launches through `core/proc.Launch`. Never a shell string, never a bare program name.

---

## Toolchain

| Tool | Version | Notes |
|---|---|---|
| Go | ≥ 1.27 | `go.mod` says `go 1.27` |
| wails3 | v3.0.0 | `go install github.com/wailsapp/wails/v3/cmd/wails3@v3.0.0`; check with `wails3 doctor` (never `wails3 setup`, it's interactive) |
| Node | ≥ 22.12 (24 LTS used) | Vitest 5 requires it |

On the Windows dev box, Go lives in `%LOCALAPPDATA%\Programs\go1.27.3` and Node 24 comes from `fnm` — put both on PATH for a shell:
`export PATH="$APPDATA/fnm/node-versions/v24.22.1/installation:$LOCALAPPDATA/Programs/go1.27.3/go/bin:$HOME/go/bin:$PATH"`.

### Commands

```sh
wails3 task dev:sandbox     # wails3 dev with support/library dirs under .dev/ (preferred)
TOOLBOX_VIEW=settings ...   # optional: open on a view (library, settings, or a module id)
TOOLBOX_SHOW_POPUP=1 ...    # optional: open the clipboard popup 2 s after start (visual QA)
TOOLBOX_DEVTOOLS_PORT=9222 ...  # sandbox only: WebView2 DevTools on 127.0.0.1 for automated UI checks (CDP)
TOOLBOX_FOCUS_DRYRUN=1 ...      # Focus Lock decides but never stops programs (set by dev:sandbox; forced by a sandbox support dir)
wails3 dev                  # dev against the real support dir and ~/Toolbox
wails3 build                # production binary in bin/
wails3 task installer       # Windows: the app, then bin/Toolbox-Setup-<version>.exe (Inno Setup 6; per user, keeps all data on uninstall)
wails3 generate bindings -clean=true -ts -i   # regenerate frontend/bindings (architect only)

go build ./... && go vet ./... && go test -race ./...   # backend checks (-race needs cgo; omit on Windows without a C toolchain)
go test -tags integration ./integration/ ./modules/downloader/ ./modules/converter/ ./modules/exif/ ./modules/upscale/  # real tools + network (upscale needs a Vulkan GPU, else skips)
TOOLBOX_PDF_SAMPLES=1 go test -run TestSamples -v ./modules/pdf/   # every PDF action on the research PDFs in .dev/p4-research/pdf/inputs
go run ./build/icongen/main.go && wails3 task common:generate:icons  # regenerate app/tray icons from the shapes in build/icongen
TOOLBOX_ENGINE_E2E=1 go test -tags integration -run TestEndToEndAudioEngine -timeout 40m ./integration/  # fresh engine install + all engine tools
gofmt -l .                                             # must print nothing
cd frontend && npm run check                           # typecheck + vitest + check:any
```

`frontend/bindings/` is generated and committed. **Only the architect regenerates it** (after merging Go signature changes). Builders never edit it.

---

## Architecture

```
frontend (React, TS strict)          shell/ tools/<module>/ views/ components/ state/ lib/
   │ generated TS bindings (calls) + typed Wails events
api/       thin Wails services; error marshalling; event registration      (Wails allowed)
desktop/   tray, close-to-tray, login item, global hotkeys, popup window   (Wails allowed)
core/      registry · jobs · jobcontext · errors · types · events · paths · settings
core/proc  subprocess runner with whole-tree kill and hidden windows
core/store SQLite (modernc.org/sqlite, no CGO): jobs, logs, outputs, tags, settings
core/deps  external tool detection + managed installs (yt-dlp, uv, ExifTool, upscaler, FFmpeg, Deno, llama.cpp)
core/packs tool packs: catalog, status, install/remove, tools-folder move
core/pipeline Runner: pipelines, runs (items × steps), manual/check pauses, watch folders
core/pdfium shared PDF page renderer (go-pdfium WebAssembly, no FS mounts)
core/imaging  pure-Go image sizes + scaled previews (jpg/png/gif/webp/bmp/tiff; no HEIC)
core/media ffprobe probing, keyframes, webview playability, FFmpeg progress, ASS writer, fonts, preview copies
modules/   one folder per module (downloader, placeholders, …)
frontend/src/editor/  the multitrack Video Editor core; tools/edit-studio is the music layer on it (Phase 10)
frontend/src/blocks/  shared building blocks several tools compose (visual designer, Song Map, source grid); never import a tool (Phase 11)
frontend/src/workspace/  defineWorkspace: store-backed panels + preview parts + rail/bars/studio layout for workspace tools (Phase 11)
sidecar/   Python "AI engine" (stems, BPM/key, MIDI, transcription, background removal, CPU upscaling, HEIC decoding) over stdio JSON lines
```

Rules:
- `core/**` never imports Wails or `modules/**`. Modules import `core`. Only `main.go`, `api/` and `desktop/` import Wails.
- The UI only knows **modules**, **jobs**, **outputs**, **deps** and **settings** — never which binary or language does the work.
- Every slow operation is a **Job**. Every subprocess goes through `core/proc`.
- All user-facing errors are `*core.AppError` (`code`, `message`, `hint`, `fields`). Wrap everything else with `fmt.Errorf("doing x: %w", err)`.
- Go returns non-nil slices where possible, but generated TS types are `T[] | null`; the `state/` layer normalises them (`normalizeJob`, etc.).
- Times on the wire are Unix milliseconds (`int64`, 0 = unset).

### Module contract (`core/module.go`, `core/jobcontext.go`)

```go
type Module interface {
    Descriptor() core.Descriptor                         // id, name, icon, accepts, requires, outputSubdir, …
    Validate(inputs []string, options json.RawMessage) error // sync, at submit; return core.ValidationError(...)
    Run(ctx context.Context, job *core.JobContext) error     // honour ctx; report via job
}

// JobContext gives Run: ID, Inputs, Options (raw JSON), Attempt, OutputDir, TempDir and
//   job.Progress(pct 0..1 | core.IndeterminateProgress, msg)
//   job.Log(stream, line) / job.Logf(...)
//   job.SetTitle(title)
//   job.Output(path) (core.Output, error)   // registers a finished file in the library
//   job.Tool(depID) (path, error)           // resolves yt-dlp/ffmpeg/… or CodeDependencyMissing
// core.DecodeOptions[T](job) decodes options strictly.
```

The job manager creates `OutputDir` and `TempDir` before `Run`, deletes `TempDir` after, maps the returned error to job status, throttles progress, batches logs, and persists everything.

---

## How to add a module

1. **Backend** — create `modules/<id>/`:
   - `options.go`: an exported `Options` struct (+ typed string enums) and `DefaultOptions()`.
   - `module.go`: a `Module` type implementing `core.Module`, a `const ModuleID = "<id>"`, and `func Register(reg *core.Registry, …) error`. Fill in the `Descriptor` (icon is a lucide name; `Requires` lists dep IDs from `core/deps`; set `OutputSubdir`).
   - `service.go`: a typed Wails service with `Defaults() Options` and `Enqueue(inputs []string, opts Options) ([]core.Job, error)` that marshals opts and calls `jobs.Submit`. This keeps option types in the TS bindings (no `any`).
   - Tests next to the code (pure logic table-tested; `Run` tested against a fake tool via the re-exec helper pattern).
   - If it needs a new external tool, add a `Spec` to `core/deps` catalog.
2. **Wire it** in `main.go`: call `<id>.Register(reg, …)` and add `application.NewServiceWithOptions(<id>.NewService(jobs), opts)` to `Services`. If it was a placeholder, delete its entry in `modules/placeholders`.
3. **Regenerate bindings**: `wails3 generate bindings -clean=true -ts -i`. Re-export the service and option types from `frontend/src/lib/api.ts`.
4. **Frontend** — create `frontend/src/tools/<id>/<Name>View.tsx` (default export, props `ToolViewProps`) and add one line to `frontend/src/tools/index.ts`. Use `components/` primitives, `useCommands` for palette entries, `useUI().takeHandoff(id)` to receive dropped/pasted inputs, and `SettingsService.SetModuleState` to remember options.
5. Run all checks; add a DECISIONS.md entry if anything diverged from the spec.

---

## AI engine (Python sidecar)

The audio tools, transcription, background removal, CPU upscaling and HEIC decoding run on a local Python 3.12 engine managed by **uv**. Full design: `docs/specs/phase-2.md` §4. Users see it as **"AI engine"**; in code it is still `sidecar.DepID = "audio-engine"` (renaming the ID would churn stored state).

- **Source:** `sidecar/` (pyproject + `uv.lock` + `toolbox_sidecar/`). Go embeds it (`sidecar/embed.go`, package `sidecarfiles`, `Hash()`); the app writes it into `<support>/sidecar/` and runs `uv sync --frozen --no-dev` there. Changing any embedded file changes the hash, so installed engines show as **outdated** until the user clicks Update.
- **Paths:** venv `<support>/sidecar/.venv`, CPython `<support>/python`, models `<support>/models`, numba cache `<support>/cache/numba`. Nothing goes to `/tmp`, `~/.cache` or the home dir.
- **Protocol:** JSON Lines on stdio only (never HTTP). Requests `{id, method, params}`; events `{id, event: progress|log|output, data}`; exactly one `{id, result}` or `{id, error:{code,message,hint}}`; `$cancel`, `$shutdown`; a `ready` event on start. stdout is protocol-only — Python's `print` goes to stderr.
- **Go side:** `core/sidecar.Manager` (implements `Caller`) starts the engine lazily, multiplexes calls, maps cancellation (`$cancel`, then kill+restart after 3 s), restarts after crashes, stops after 10 idle minutes and recycles after results with `rssBytes` > 3 GiB.
- **Lock changes:** edit `sidecar/pyproject.toml`, then run `uv lock` in `sidecar/` and check `uv.lock` still has `macosx_14_0_arm64` wheels for torch and onnxruntime. Keep `exclude-dependencies`/`override-dependencies` (basic-pitch needs them).
- **Tests:** `cd sidecar && uv run --group dev pytest` (set `UV_CACHE_DIR`/`UV_PYTHON_INSTALL_DIR` to a dir under `.dev/` when running locally). Slow model tests need `TOOLBOX_SLOW=1`.

### How to add a sidecar handler

1. Add `sidecar/toolbox_sidecar/handlers/<area>.py` with `@handler("<area>.<name>")` functions taking `(ctx: Context, params: dict) -> dict`; import the module in `handlers/__init__.py`.
2. Validate params → `raise HandlerError("validation", "…")`; report with `ctx.stage()/ctx.progress()/ctx.log()/ctx.output()`; call `ctx.check_cancelled()` between expensive steps.
3. Add pytest tests with generated signals (see `tests/conftest.py`).
4. In the Go module's `Run`: `job.Tool(sidecar.DepID)` (fails fast with an install hint), then `caller.Call(ctx, "<area>.<name>", params, onEvent)` mapping progress→`job.Progress`, log→`job.Log`, output→`job.Output`; decode the result and `job.SetResult(...)` if the module returns data.
5. New Python deps: add to `pyproject.toml`, `uv lock`, and note the size impact in DECISIONS.md.

## Desktop shell, popup windows and hotkeys (Phase 3)

- `desktop.Shell` (built in `main.go` after the Wails app) owns the tray, the main window's close hook (close → hide when `keepInTray`), start-at-login, global hotkeys and the popup window. The app never quits because a window closed; it quits from the tray menu, Cmd+Q, or closing with `keepInTray` off.
- **Popup windows** load `/?window=popup&view=<id>`; `App.tsx` renders `PopupShell` and `bootstrapPopup()` (settings, modules, desktop state only). Add a popup view in `frontend/src/tools/index.ts` → `popupViews`. Each window is its own JS context; Go events reach every window.
- **Adding a global hotkey:** add an action constant + default in `core` (`HotkeyActions`, `DefaultHotkeys`), handle it in `desktop` (hotkey manager action table), and give it a label in Settings → General. Accelerators use Wails syntax (`CmdOrCtrl+Alt+V`) and must include CmdOrCtrl/Ctrl/Alt/Super (`core.CanonicalAccelerator`). Registration failures are reported via `hotkeys:status`, never fatal.

## Clipboard history privacy rules

- Recording is **off by default** and only starts when the user enables it; the tray and the tool header always show whether it is recording.
- Never store copies marked sensitive by the OS/password managers (`Data.Sensitive`); skip text > 1 MiB and images > 20 MB.
- History lives only in the app DB (`clip_items`) and `<support>/clipboard/*.png`; deleting/clearing/pruning removes the image files too. Nothing leaves the machine.
- The app sends a keystroke **only** for opt-in auto-paste: exactly one paste chord (Ctrl+V / Cmd+V) after the user picks an item in the popup with `clipboard.autoPaste` on, into the app that was focused before the popup opened. Never otherwise.
- **Automated checks must not disturb the user's clipboard:** write only test strings you created, read the previous text first and restore it afterwards. No keystroke injection.

## Image tools and PDF Toolkit (Phase 4)

- **Previews:** use `FilesService.ImageThumb(path, maxDim)` (cached in memory and in `<support>/cache/thumbs/` (30 days, 1 GB), bounded, works for huge outputs, EXIF-oriented) for thumbnails; `ImageDataURL` only for small originals.
- **HEIC:** Go has no decoder, so `core/heic` converts HEIC/HEIF to an upright cached PNG (`<support>/cache/heic/`): FFmpeg stitches the iPhone tile grid (`xstack` over the "Tile Grid" stream group + crop + the display-matrix rotation), and the AI engine's `image.convert` is the fallback. main.go registers it with `imaging.SetHEICConverter`; any code that reads a photo calls `imaging.ToReadable(ctx, path)` first (`imaging.Size`/`Thumbnailer` already do). FFmpeg also ignores EXIF orientation on stills: pre-orient JPEGs with `imaging.Orient` before handing them to FFmpeg.
- **Upscaler:** `upscayl-bin` (AGPL-3.0) is only ever run as a separate process; its install (`<bin>/upscaler/`) is pinned by version + sha256 in `core/deps` (managed archive v2 with a `VERSION` file).
- **PDF:** all PDF work stays in Go. pdfcpu must never write its config dir: `api.DisableConfigDir()` once, and always a `model.NewStatelessConfiguration()`. go-pdfium runs as WebAssembly with **no filesystem mounts** (documents are opened from bytes). Passwords are never stored in job options or the DB — only in the PDF module's in-memory secret store, referenced by `passwordRef`.
- **Engine model downloads** (background removal, CPU upscaling) are verified against pinned sha256 values from the Go presets and live under `<support>/models/{bg,upscale}/`.

## Local Chat, Vault, OCR and tool packs (Phase 5)

- **The chat engine is the app's only listener.** `llama-server` binds `127.0.0.1` only, on a random port (`--port 0`), behind a random per-launch key passed with `--api-key-file` (file in `<support>/tmp`, 0600, deleted once the server is ready). The port is never sent to the UI. Ollama is opt-in, loopback URLs only, and labelled as having no access control.
- **Vault:** the unlocked age identity lives only in Go memory; lock clears it. Adding files copies them (originals untouched). Temporary open copies live in `<support>/tmp/vault-open/` and are wiped on lock and at app start. Never log names, passphrases or keys.
- **OCR models** are sha-verified downloads in `<models>/ocr/`; the engine is always given explicit model paths and never self-downloads.
- **Tool packs** (`core/packs`): the catalog is frozen data with sizes measured on the pinned versions; bump a pin → update its size. Every non-hidden, non-placeholder, non-built-in module belongs to exactly one pack. Model downloads go through `core.ModelProvider`; pack installs run dep installer modules inside one job via `JobContext.Scoped`.
- **Tools folder:** `Paths.ToolsDir` holds `bin/`, `python/`, `sidecar/`, `models/`; the DB, logs, tmp and caches stay in the support dir. It comes from `$TOOLBOX_TOOLS_DIR` or `<support>/tools-location`. Never write tool files outside `ToolsDir`.
- **FFmpeg and Deno** are pinned managed archives with `AllowSystem`: the managed copy wins, a system copy still counts and is never "outdated".

## Media tools (Phase 6)

- **Local media reaches the webview only through `/media/<token>/<name>`**, served by `api.MediaMiddleware` inside Wails' asset handler: **no socket**. Tokens are 128-bit random, held in a 512-entry in-memory LRU, and only `MediaService` creates them. Every response is capped at 4 MiB (the Windows webview buffers whole bodies); range requests answer 206. Never serve a path that didn't come through `MediaService`.
- **Preview copies** (`media-proxy` job, `<support>/cache/media/proxy/`) exist only to play files the webview can't. Tools always read the original for outputs. The media cache is capped at 5 GB, oldest first.
- **Rendered text** (burned-in subtitles, lyric videos) goes through `core/media` ASS files rendered by libass. Write the ASS into the job's TempDir and run FFmpeg with that as its working directory (`ass=subs.ass`), so filtergraphs never contain Windows paths. Fonts come from `media.Fonts()`.
- **`core.TextGenerator`** (implemented by `modules/chat`) is how a tool uses the local chat model. A background completion holds the generation slot for one request at a time; interactive chat has priority. Nothing is stored as a conversation.
- **Model files** for Redact, Object Eraser and voice denoise follow the bgremove pattern: Go pins `{file, url, sha256}`, `FetchModel` calls the engine's `<area>.prefetch`, run handlers get explicit paths and never download.
- **Caches with pruning at start:** `cache/media` (5 GB), `cache/cleanup-preview` (1 day), `cache/lyric-video` (7 days), `cache/redact` (7 days); `tmp/eraser` masks are deleted after each job and at start.

## Visualizer (Phase 7)

- **Rendered video reaches Go over raw messages, never a socket.** The export worker (`frontend/src/viz/worker/`) renders with the same `Engine` as the preview, encodes H.264 with WebCodecs, and the main thread sends `vz1|<token>|<kind>|…` strings with `System.invoke`. `core/viz.RenderBroker` (wired to `application.Options.RawMessageHandler`) accepts a message only with an active render's token from the app's own origin. WebView2 reports the full page URL as the origin, so it is reduced to scheme://host. Don't send video through `fetch` POSTs (WebView2 caps request bodies at ~4 MB/s).
- **Engine determinism** (`frontend/src/viz/`): a frame is a function of (show, analysis, size, seed, time). Layers never use `Math.random`, `Date` or `performance.now`. Use `ctx.rng(key)`, cumulative signals (`analysis.cum`) for accumulated motion, and events in a lookback ≤ 8 s for spawned things. A layer reading the previous frame sets `stateful: true`, and the engine warms it up for 1 s after a seek.
- **Mod amounts are fractions of a parameter's range** (max − min), so the same amount means the same thing on every parameter.
- **How to add a layer:** a file in `viz/layers/` that calls `registerLayer({type, label, group, icon, params, create})`, plus its type in `LAYER_TYPES` (`viz/types.ts`) and an import in `viz/layers/index.ts`. Draw premultiplied colour multiplied by `f.opacity`. Use `QuadBatch` (`viz/gl/quads.ts`) for SDF shapes and `GLSL_COMMON`/`GLSL_PALETTE` (`viz/gl/glsl.ts`) in shaders. Check it in VizLab.
- **How to add a preset:** a file in `viz/presets/` exporting a `Preset`, listed in `viz/presets/index.ts`. It must pass `validateShow` and have ≥ 3 `controls`.
- **VizLab:** `TOOLBOX_VIZLAB=1 TOOLBOX_VIEW=vizlab bin/toolbox.exe` (with the sandbox env vars) renders every preset at five moments into `<support>/tmp/vizlab/*.png`, plus `fps.json` and `hash.json`. `TOOLBOX_VIZLAB_ONLY=<preset>` limits it to one preset; `TOOLBOX_VIZLAB_LAYER=<type>` renders one layer type with its defaults; `TOOLBOX_VIZLAB_KEY=<analysis key>` uses a real analysis instead of the synthetic fixture; `TOOLBOX_VIZLAB_ARGS=<query>` passes extra lab parameters. `TOOLBOX_VIZ_FORCE_JPEG=1` adds `vizjpeg=1` to the main window URL so renders take the JPEG path; `TOOLBOX_VIZ_FIXTURE=1` adds `vizfixture=1` so the Visualizer can use the synthetic analysis (dev only).
- **Shared lyrics logic** lives in `core/lyrics` (Lyric Video's `LyricLine`/`LyricWord` are aliases of it).
- **Caches:** `cache/visualizer/<file key>/` holds analyses (`s<0|1>.json` + `.bin`, `t-….json`, `instrumental.flac`), pruned at start after 30 days or above 3 GB. Previews (`cache/visualizer/preview-*.mp4`) are pruned after a day.
- **Saved designs** are a JSON file, `<support>/visualizer/designs.json` (≤ 50 designs), behind `VisualizerService.Designs/SaveDesign/RenameDesign/DeleteDesign`.
- **The mood reader** (`<models>/mood/`) is a pinned, sha-verified download (Music and Speech packs): the arm64 file on Apple Silicon, the avx2 file elsewhere.

## Pipelines (Phase 8)

- **A run isn't a job.** The `core/pipeline` Runner is one event loop that submits tagged jobs (`Jobs.SubmitFor`, `Job.PipelineRunID/PipelineStepID`) and follows them with `Jobs.Observe`. Never block in an observer. Pipelines, runs and watch-folder state live in `pipelines`, `pipeline_runs` and `pipeline_watch_seen` (migration 0005).
- **How to make a module a pipeline step:** implement `core.Chainable` in `modules/<id>/pipeline.go`:
  - `StepDefaults`;
  - `DescribeStep`: Accepts, Produces with stable roles, Vars, Summary, and `Templates` (JSON pointers of option fields that take `{vars}`);
  - `PrepareStep`: grouping into jobs; expand `{vars}` with `core.ExpandVars(tpl, item.Vars, core.FileVars(file))`; return `core.ErrWaiting(...)` to wait for a condition;
  - `StepOutputs`: files with roles, and variables;
  - then add a `StepShape()` service method if its step options are a new type, and its `StepUI` to a `frontend/src/pipelines/steps/*.tsx` group.
- **Manual steps** ("I'll do this myself") need nothing from a module: the runner adopts untagged jobs of that module whose inputs include the waiting files.
- **Human in the loop (2026-11-29):** a step that fails waits for the person (`WaitProblem`, cell keeps the error; the steps after it stay pending) unless its `PipelineStep.FailFast` is on; cancellations always fail. The person picks Try again (`RetryStep`), Do it myself (`DoItMyself` → `WaitManual`, then adoption as above), Skip step or Stop this file. A tool that waits on the person (Picks "ask") returns `core.ErrWaitingForYou` (`WaitYou`, retried like `ErrWaiting`), not `ErrWaiting`. Every cell waiting for the person (manual, check, you, problem) counts in `NeedsYou` and shows on Pipelines → **Needs you** (`tools/pipelines/NeedsYouPanel.tsx`); use `waitsForYou()` (`state/pipelines.ts`), never a list of wait kinds.
- **Built-in steps** (rename, chat, table, zip, copy) are actions of the `pipelines` job module; Check is the runner's own. Built-in files go to `<library>/Pipelines/<pipeline name>/`.
- **Secrets** (PDF passwords) are asked at run start, live only in Runner memory and the PDF module's secret store, and are never in the DB or job options (only a `passwordRef`).
- **Temporary files:** clean-up only deletes the run's own registered outputs inside the Library, never inputs, and only when a run ends `done` or the user asks.
- **Variables:** `{name}` syntax, `[a-z][a-z0-9_]{0,31}`; `core.ExpandVars` and `frontend/src/pipelines/vars.ts` share the vectors in `core/testdata/vars.json`.

## Creator tools (Phase 8 Part B)

- **Three projects tools:** Photo Composer (`photo-composer`), Video Editor (`video-editor`), Post Builder (`post-builder`). Their documents are typed Go structs (`modules/<pkg>/document.go`, in the bindings) stored as JSON in the `projects` table (migration 0006) through `core/projectdocs` (CRUD, names, duplicate, delete; per-project files in `<support>/projects/<id>/`: `thumb.jpg`, `render.*`, `preview.mp4`). They set `Descriptor.NotAStep` (never pipeline steps).
- **Compositions render in the webview** with `frontend/src/composer/render.ts` — the editor and the export draw with the same function. Every Save stores a 1× render (`ComposerService.SaveRender`), so Post Builder's export never needs the UI. Images reach the canvas through `ComposerService.LoadImage` (orientation applied, HEIC via the engine, cached in `<support>/cache/composer/`).
- **Videos render in Go with FFmpeg** (`videoeditor` jobs; `Module.RenderProject` is also called by Post Builder's export inside its own job). Titles are ASS files in the job TempDir, burned with FFmpeg run there (as Lyric Video).
- **Photos are oriented by EXIF** (`imaging.Orientation` / `imaging.Orient`) everywhere these tools read them; Go has no HEIC decoder, so HEIC goes through the engine's `image.convert`.
- **Instagram limits** live only in `modules/posts/limits.go`. Exports strip location and metadata unless the post keeps them. Never modify source files.
- **Handoffs:** `Handoff.postSlide` opens Composer or Video Editor for a post's slide; the first save links the project to the slide.

## Edit Studio (Phase 9)

- **The engine never reads camera files.** Video reaches it only as **edit streams**: Annex-B H.264 + `.idx.json` (`modules/editstudio` makes them with FFmpeg: CFR at the project fps, GOP 10, no B-frames, an AUD per frame, SPS/PPS on every keyframe), in `cache/editstudio/src/<fileKey>/` (two tiers: preview ≤ 540 short side, export). Frames are decoded with WebCodecs `VideoDecoder` in `viz/frames/`. **Never use `<video>` seeking for rendered frames.**
- **Close every `VideoFrame` exactly once**, as soon as it is converted or dropped (decoders stall otherwise).
- A frame is a function of (project, analysis, markers, size, seed, time). `viz/edit/` and `viz/frames/` follow the engine's determinism rules; the preview (`EditCanvas`) and the export (`viz/edit/worker.ts`, plan kind `"edit"` through the same `RenderBroker`) run the same `EditEngine`. Only the stream tier differs.
- **Time units:** song ms (analysis, derived marker ids `"<lane>:<songMs>"`, custom markers, caption lines), timeline ms (clips, playhead, `Marker.ms`), source ms (`InMs`, matte ranges). `songMs = song.startMs + timelineMs`.
- The Go document (`modules/editstudio/document.go`) holds the frontend's shapes as JSON strings (`speed`, `transform`, `masks`, `effects`, `in`, `look`, `captions.style/lines`); parse them only with `viz/edit/schema.ts`. Edit the document only through `useEditStudio().edit(next, key)`; any edit to an `auto` clip clears `auto`.
- Effects use `EditParam`/`EditMod` (keyframes + marker signals `marker.<lane>` with `every`/`sections`). Visualizer types stay unchanged; a new post pass goes in `POST_TYPES` + `post/index.ts`. Output effects (bloom/vignette/grain) are project-wide (the Look) only; stateful posts (`feedback`) aren't offered.
- **Mattes** are per clip, in `<support>/projects/<id>/mattes/`, made by `matte.*` engine handlers that never download (models pinned in `modules/editstudio/models.go`, `<models>/matte/`). One matte job at a time. SAM 2 comes from the official repo at a pinned commit (`[tool.uv.sources]`), never the PyPI `sam2` package (not Meta's).
- Caches: `cache/editstudio/` (30 days, 10 GB) pruned at start.
- **How to add an auto-fill recipe:** a `Recipe` in `tools/edit-studio/autofill/recipes.ts` with golden tests on `viz/edit/fixture.ts`.
- **Part B FX** (SPEC §23):
  - **How to add an effect:**
    - a file in `viz/post/` that calls `registerPost` (kind `"pass"`, deterministic, an exact identity at defaults, `simplePass` for one-pass shaders);
    - its id in `POST_TYPES`;
    - an import in `post/fx1.ts` or `fx2.ts`;
    - a catalog entry in `inspector/effectCatalog.ts` (typecheck fails without it).
  - **One-click stacks** go in `inspector/FxStacks.ts`.
  - **Generated clips** (kinds `text`, `visual`) register with `viz/edit/generated.ts` and draw a full-frame premultiplied picture; the engine treats it like a photo.
  - **Track mattes:** `Track.Matte` makes the track above the matte. That track isn't drawn by itself, so titles go on their own track.
  - **Blend modes** beyond normal/add/screen/multiply use `BLEND_FS`.

## Composable tools and pop-outs (Phase 10)

- **Baselines and variants.** `Descriptor.Base` names the tool a variant is built on (Edit Studio → `video-studio`, Subtitles → `transcribe`); `Descriptor.Parts` lists the tools it's made of. The sidebar nests variants under their base; the top bar's `CompositionBar` shows "Built on" / "Variants" / "Uses" chips.
- **The editor** lives in `frontend/src/editor/` and is the **Video Editor** (`video-studio`, works without a song). **Edit Studio** is `editor/` + the music layer in `tools/edit-studio/`, plugged in through `EditorProfile` (`editor/profile.ts`). **Nothing in `src/editor/` imports `src/tools/`** (a test enforces it); add music features as profile slots. Both tools share one `useEditStudio` store and one document kind (`edit`). The old sequence editor is `video-editor` ("Sequence Editor", hidden; Post Builder's video slides).
- **Pop-outs:** any tool (`popOutTool`) or part (`popOutPart`, `<PartFrame>`) can open in its own window (`lib/windows.ts`, `DesktopService.PopOut`). Windows talk only through `DesktopService.Relay` → `windows:relay` (no sockets). Only the main window mounts `RenderHost`, shows job toasts, handles `app:navigate` and persists `useUI`. Drops carry `window` (the pop-out key, `""` = main) and only that window routes them.
- **Store bridge** (`state/bridge.ts`): a host window mirrors picked store values to replica windows and runs the actions they forward. Bridged values must be JSON-serialisable; load heavy data (analyses) locally in the replica.
- Tools register `useBeforePopOut(moduleId, flush)` (`lib/popout.ts`) so a pop-out never loses unsaved work. Tools of one family (base + variants) are popped out together because they share a store.
- **Minimal surfaces (SPEC §7b, §13):** a tool's top level is its input, one or two primary settings, the preview/result and the primary action. Everything else is a `ClickIn` (`components/ClickIn.tsx`; the tool root is a `ClickInHost`) with a one-line summary of its state. Bars never wrap (measure with `useElementSize`, overflow to "More…"), rails never scroll, show file names not paths, never repeat the shell's title. File tools put secondary options in the kit's `advanced` slot.
- **Editor layout:** `editor/EditorShell.tsx` (header, `Rail`, preview in a `WorkspacePreviewFrame`, one-line `selection/` bar, tracks). The editor is a workspace: `defineEditorWorkspace(profile)` (`editor/workspace.tsx`, called from `tools/video-studio/workspace.ts` and `tools/edit-studio/workspace.ts`) gives each module its `<moduleId>.panel`/`<moduleId>.preview` parts over the family bridge channels (`editor`, `editor-focus`). Panels are `ToolPanel`s that take no props: `EDITOR_PANELS` (`editor/panelDefs.tsx`) plus the profile's `panels` (Edit Studio's `MUSIC_PANELS` in `tools/edit-studio/panels.tsx`).
- **Opening another tool with inputs:** `openTool(moduleId, inputs, extra, { window })` / `openToolItems(...)` in `lib/openTool.ts` — never call `handOff` directly for a new hand-off.
- **Icons:** add any new lucide icon to `components/Icon.tsx`; `components/iconNames.test.ts` fails on unregistered names.
- **Dev handles for QA:** `window.__ui` and `window.__edit` (dev builds only).

## Composable everything (Phase 11)

- **Tools never import each other.** Shared pieces live in `blocks/` (never import a tool); a variant may import its base; composition roots (`tools/index.ts`, `parts/index.ts`, `shell/`, `views/`, `pipelines/`) may import tools. `src/architecture.test.ts` enforces it. Cross-tool actions go through `lib/toolActions.ts` (register in `tools/index.ts`); tool views are looked up with `getToolView(id)`.
- **Constituents open inside their host**: `<ToolClickIn host module inputs onUse useLabel />` (components) renders the constituent's own view in a drawer and pops it out with the same handoff; results return through `onUse` (also from the popped-out window, over the `embed` relay channel). Tool views take hand-offs only through `useToolHandoff(moduleId, cb)` (`lib/embed.ts`), never `useUI().takeHandoff` directly, and check `useEmbed()` to render compactly. Hosts report what each part would get with `useCompositionInputs(host, {...})` so the CompositionBar's "Uses" chips open the part inside the host.
- **Workspaces** (`src/workspace/`): a workspace tool keeps its document in a zustand store and calls `defineWorkspace({moduleId, store, bridge, isOpen, panels, preview, useReplica})` in `tools/<id>/workspace.ts(x)` (auto-discovered by `parts/index.ts`); its view calls `ws.useHost()` and lays out with `StudioLayout`, `WorkspaceRail`, `WorkspacePanel`, `OneLineBar`, `WorkspacePreviewFrame`. Panels take no props; replicas (`ws.isReplica()`) never save or submit jobs; bitmaps/analyses load locally in `useReplica`.
- **Every result row can be sent on**: the kit's `FileActions` offers Send to (tools that accept the file, also in a new window) and Use when embedded.
- **Click-ins inside a drawer stack over it** (their own width); `useClickIn()` inside a drawer addresses the drawer's own host. Panels that pick files or submit jobs are `poppable: false`.
- **Big local images in an `<img>`**: use `wholeImageUrl(path)` (`lib/wholeImage.ts`), never a bare media URL (media responses stop at 4 MiB and `<img>` never asks for the rest); `FilesService.ImageThumb` for previews.
- **One-time window state** (a tool window's start-up handoff, a parked session) must survive React StrictMode's double effects in dev: take it once per page, not once per effect run.

## Documents (Phase 12)

- **Document Converter** (`modules/documents`, `tools/documents/`) runs **Pandoc** with **Typst** as the PDF engine (`--pdf-engine=<managed typst>`); **Web Archiver** (`modules/archiver`, `tools/archiver/`) runs **monolith**. All three are pinned managed archives in `core/deps` (`pandoc.go`, `typst.go`, `monolith.go`; monolith is a `Raw` single-file part) in the **Documents** pack (`docs`; the OCR pack is "Text recognition").
- **Pandoc always runs with cwd = the job's TempDir** (it writes Typst's temp `.typ` and media into the cwd), with an empty `--data-dir`, `--resource-path=<input dir>` and `+RTS -M1024M -RTS`. Never `pandoc server`, never user Lua filters. Typst gets `TYPST_PACKAGE_CACHE_PATH` under the tools dir; never `typst watch`/`update`. A system Typst older than 0.12 doesn't count (`Spec.MinVersion`).
- **Render JavaScript / Also PDF** use the installed Edge/Chrome headless with a temporary `--user-data-dir` in the job's TempDir and **never a `--remote-debugging-*` flag** (tests assert it). Local/private addresses are refused unless `AllowLocal`.
- Outputs: `<library>/Documents/`, `<library>/Web Archive/<host>/<title> <date>.html`.

## Every tool composes (Phase 14)

- **Every tool is a pipeline step.** `TestEveryToolIsAPipelineStep` (root) and `pipelines/everyTool.test.tsx` fail if a sidebar tool has no automatic step type or no `StepUI`. **There is no exemption list**: a new tool ships with its `core.Chainable` and step editor. Job-less tools become steps through `core.StepProvider` (a hidden companion module; Clipboard's "Copy to clipboard"); Local Chat's step id is `llm-chat` (`pipelines.chat` is an alias); "Run another pipeline" is the built-in `pipelines` (cycles refused at save).
- **Steps that render in the webview** (Photo Composer "Fill a template", Video Editor "Assemble", Edit Studio "Cut to the beat") go through `core/viz.RenderBroker` → the main window's `RenderHost` (`vz1|host|up/down`); without a window they wait with `ErrWaiting("Open Toolbox to render")`. Pure auto-fill code lives in `editor/autofill/` so `viz/` may use it.
- **Clipboard trigger** (`Pipeline.Clip`): only after the recorder stored a copy (recording on, never sensitive); a text trigger needs a pattern; the pipeline's own copies never re-trigger.
- **Drag and drop:** `lib/fileDrag.ts` is the contract. Every file row is a drag source (`startPathsDrag`; `ResultRow`, Library rows, export rows); any in-app drop on a `[data-file-drop-target]` routes exactly like an OS drop (`installInAppDrops`); sidebar tools are drop targets and tool drag sources; the pipeline graph adds a step for a dropped tool. Drags don't cross windows.
- **Adding files from the Library:** every native media pick (`FilesService.Pick/PickWith`) has a Library counterpart: `pickFromLibrary` / `<FromLibraryButton>` (`blocks/library-picker`) with the same extensions and single/multiple mode, feeding the same code as the native pick; palette commands get a sibling "… from Library…". Kit tools get it from `useFileInputs().pickLibrary`.
- **Results:** use the kit's `ResultRow` (draggable, double-click opens, Send to incl. **Pipeline: …**, Reveal/Open on hover); exports of workspace tools end in `editor/export/LastExport`. A job module that writes files needs an `OutputSubdir` (or `job.OutputDir` is empty).
- **Shell:** sidebar grouped by category with Pinned/Recent and Mod+1…9; palette matches `shell/keywords.ts` + taglines; tools register `tool.addFiles` for Mod+O (the kit does); "?" opens the shortcuts overlay; completion toasts are batched and skipped when the tool is on screen; disabled buttons use `aria-disabled` so their tooltip explains why.

## New tools (Phase 15)

- **Text to Speech** (`modules/tts`, engine `tts.speak`, Kokoro int8 ONNX + `voices-v1.0.bin`, pinned sha in `modules/tts/models.go`, `<models>/tts/`, component `kokoro-voices` in the Speech pack). The handler never downloads; previews go to `cache/tts-preview` (1 day), pasted text to `tmp/tts-text` (7 days).
- **Scene Splitter** (`scenes`), **GIF & Contact Sheet** (`gif`), **Silence Cutter** (`silence`): FFmpeg jobs run with TempDir as the working directory (no Windows paths in filters; long graphs via `-/filter_complex <file>`). Contact-sheet timecodes and Image Batch text go through ASS/libass like subtitles.
- **Image Batch** (`imagebatch`): pure Go for resize/crop/pad/JPEG/PNG/logo; FFmpeg only for WebP and text watermarks. **Organizer** (`organize`, built in): **copies only**, never into or above an input; exact duplicates by SHA-256, look-alikes by 64-bit dHash; `report.csv`.
- **Local File Transfer** (`lan-share`) became a real tool in Phase 13 (see "Local File Transfer (Phase 13)").

## Focus Lock and pipeline timing (Phase 18)

- **`core/focus`** is the engine: a polling loop over `Platform` (Windows: one `NtQuerySystemInformation` snapshot per tick, ~4.5 ms, every 1 s plus an immediate tick on a window-shown kick; macOS: `kern.proc.all` sysctl, no cgo) and a pure `Decide` policy (other sessions ignored → Toolbox and descendants → OS folders, which don't confer → Windows extras → allow rules → nearest conferring seen ancestor → unknown path allowed → block). Each (PID, created) is decided once. Persistence goes through `focus.Store` (`core/store/focus.go`, migration 0008); settings key `focus`.
- **Sessions are snapshots** (profile + Always allowed at start); only one at a time; they resume after a restart and end on wake when their time passed. Weakening (end early, allow mid-session, quit) costs the strength's friction, and countdowns live in the engine. Quitting Toolbox during a real session goes through `desktop.Shell.ShouldQuit` (never during OS shutdown).
- **Pipelines learn time:** `core.ErrWaitingUntil` makes a cell wait with `Wait = time` and a persisted `RunCell.Until`, retried at that moment and on a 30 s wall-clock check (Go's timers don't count sleep on Windows), on `Runner.Resumed()` and on `Runner.WakeTimeWaits()` (called on every focus change). `StepRequest.Until` keeps a deadline fixed; `SkipWait` is Continue now. The Wait step (`pipelines.wait`) and Focus wait return zero jobs when done (files pass through).
- **Runs without files:** a pipeline where no step reads `From: "input"` (`PipelineCheck.TakesFiles` false) starts with one item and no inputs; merged items are `MergedAt != ""`, never `Input == ""`. **Schedules** (`Pipeline.Schedule`) fire only such pipelines, with catch-up, overlap skip and DST rules; last fires in `pipeline_schedule_state`.
- **Open in app** (`pipelines.open`) launches through `proc.Launch`, records the app in the focus session (`Engine.NoteLaunch`) and only ever closes politely (`focus.AskToClose`). `App` is never a template or a bind. Close-when is tracked in memory (`Launcher.Subscribe/Current`, `Runner.OnRunFinished`), never across restarts. On macOS `open -a` gives no PID, so closing goes by bundle path.
- **Every terminate or close goes through the engine's last-line check** (`safeToStopLocked`: dry run, learn mode, other sessions, Toolbox and descendants, OS folders, Windows extras, `Options.Scope`). Never call `Platform.Terminate` around it.
- **Shell:** `state/focus.ts` (`subscribeFocus`, called by the shell) is the one focus store; the top-bar pill, sidebar dot, tray label and "Stopped …" toasts read it. `desktop.Shell.ShouldQuit` refuses quit during a real session (it opens Focus with the quit friction, or Emergency unlock at Strict) and always allows OS shutdown: Windows `SM_SHUTTINGDOWN`; macOS the quit Apple event's `kAEQuitReason` (log-out, restart, shut down), read during `applicationShouldTerminate:` (`desktop/shutdown_darwin.go`, cgo).
- **Templates 29–32** (Music session, Pomodoro ×4, Morning deep work, Sample then make something) ship with the profile/app empty and the schedule off.

## Compress to Size (Phase 17)

- **`compress`** (`modules/compress`, `tools/compress/`): any file in, the same thing out under a byte limit. Kinds by extension (`KindOf`): video/audio (FFmpeg, two-pass H.264/H.265, MP3/Opus, optional split into parts), photos (pure Go JPEG/PNG, WebP via FFmpeg), animated GIF (FFmpeg palette), PDF (`pdf.CompressImages` ladder), Office (`.docx/.pptx/.xlsx` pictures recompressed, other zip entries byte-identical), anything else zipped.
- **Estimate = run.** Each kind has a pure planner shared by `estimate<Kind>` (probe only, `CompressService.Estimate`) and `run<Kind>`, so the preview is what the job does. Runs aim at `Budget(limit)` (97%), measure, retry ≤ `MaxAttempts`, and fail with `overLimit` rather than output a file over the limit. Files that already fit are copied unchanged.
- **Targets** (Discord, Gmail, …) are frozen data in `modules/compress/targets.go`, decimal MB, with `TargetsAsOf`; update the date when you change a limit. The frontend's step choices mirror the IDs.

## Parameters as inputs (Phase 16)

- **Every scalar option of a step is a parameter** (`pipelines/params.ts`: `deriveParams` walks the defaults; `StepUI.params` overrides in `pipelines/steps/paramDefs.ts` give labels, types, choices, primaries, hidden). A new option shows up by itself; `steps/params.test.ts` makes every visible one carry a deliberate label.
- **A wire into a parameter is a bind** (`PipelineStep.Binds`: option pointer → variable). The runner writes the variable into a copy of the options before `PrepareStep`, converting to the option's JSON type; an empty variable keeps the option's value. Step variables declare a `Type` (`pipeline_vars_test.go` lists them all). **Run parameters** (`Pipeline.Params`) are asked at start and become variables.
- **Value colours** are tokens `--type-files|file|text|number|toggle|choice|color|any` (files are orange; every file wire is orange). Use `valueTypeVar()`; never colour a value type any other way.

## Local File Transfer (Phase 13)

- **`core/lan`** is the protocol (LocalSend v2 in HTTPS mode + Toolbox pairing at `/api/toolbox/v1/pair`): identity (`<support>/lanshare/identity.pem`, fingerprint = lowercase hex SHA-256 of the cert DER), settings and known devices (`settings.json`, `devices.json`), discovery (multicast 224.0.0.167/ff12::167:53317 + an outbound subnet scan), the HTTPS server and the pinned client. It never imports Wails or modules; accepted sessions go to a `SessionSink`.
- **Listening** happens only while receiving is on: mode `always`, or `open` with a live window hold (`LanShareService.Hold`, renewed every 10 s, 30 s TTL). Sending and scanning never need a listener. Turning receiving off closes every socket.
- **Trust:** Toolbox peers present their identity cert as a TLS client cert, so a paired device is verified and may auto-accept; LocalSend senders are never verified and always ask. Never auto-accept on a claimed fingerprint.
- **Received files** go to `<library>/Received/<device>/` through `lan-receive` jobs (hidden module), names sanitised in `core/lan/names.go`, never overwriting, never opened. No download API (browser share), no plain-HTTP peers.

## Every tool stands on its own (2026-11-06)

Composition is extra, never the only way. Send to, Use, pipelines, embeds and pop-outs come **on top of** a tool that is completely usable by itself. A tool opened alone, with no other tool in mind, must let the user:
- **see where its result went**: the file (or folder) name on screen, the full path on hover, and which library folder it went to;
- **get to the result**: Show in folder, Open in its default app and **Save a copy…** to a place they choose. These are visible without hovering anywhere except inside a dense result *row*;
- **keep what they made**: text and data results (transcripts, OCR text, chat answers, tables, colours, hashes, …) can be copied *and* saved to a file. Project tools save, and their exports name the file with Reveal;
- **find past results again**: the tool's own list, or the Library filtered to the tool;
- **know when something finished**: a job the tool doesn't show a result for gets the completion toast with Reveal even while the tool is on screen (`announceWhenDone(jobId)` in `state/jobs`).

How: use the kit's `FileActions` (inside `ResultRow` / `ResultTable` / `ResultCards`, or alone in a result bar) or `LastExport`. **Never render Send to without Reveal, Open and Save a copy next to it**, and never drop a standalone action because a pipeline or another tool "can do it". A polish pass may move an action, but never hide it out of reach. Reviewing a tool means checking all five points with no other tool open.

## Bespoke tools (approved 2026-11-06)

A tool may have **its own design language** when its spec says so. **Paint+, Flipbook, Glam, Foundry, Horizon, Overprint, Jam and Cabinet** (Flipbook approved 2026-11-28: the "sketchbook on a desk" look, `tools/flipbook/ui/tokens.css`; the four music tools approved 2026-12-22).
- **What it may do:**
  - own tokens scoped to its root (`[data-design="<id>"]`, e.g. `tools/paint/ui/tokens.css`, `tools/flipbook/ui/tokens.css`);
  - own components (`tools/<id>/ui/**`);
  - own layout and motion;
  - a **Studio mode** that hides the shell's sidebar and top bar.
- **What it keeps:**
  - accessibility (tooltips, `aria-*`, keyboard, visible focus), 960 × 600 and light/dark;
  - colours from tokens (its own);
  - the kit's file contract (`ResultRow`/`FileActions`/`LastExport`, restyled, never replaced);
  - the global affordances (job tray, toasts, palette, Show in Library).
- **Scope:** the polish rules below apply to every other screen.

## Paint+ and the Library (Phase 19)

- **Paint+** (`modules/paint`, `frontend/src/paint/`, `frontend/src/tools/paint/`).
  - **Storage:** projects are `projectdocs` kind `paint` (migration 0009). Pixels are 512 px PNG tiles in `<support>/projects/<id>/layers/<layer>/<tx>_<ty>.png` (absent = transparent), saved dirty-only, atomically, tiles before the document.
  - **`Source` is never written.**
  - **Engine:** `frontend/src/paint/` is the engine (WebGL2, no React). It never imports `src/tools/` (architecture test) and follows the determinism rules: seeded RNG per stroke, no `Math.random`/`Date`/`performance.now` in brush, Lab or compositor math.
  - **Frozen contracts:**
    - `paint/engine/types.ts`
    - `paint/brushes/schema.ts`
    - `paint/lab/types.ts`
    - `paint/ai/types.ts`
- **The Lab.**
  - Every Lab tool declares `predictability` (exact | seeded | wild) and an origin.
  - Perception tools run as jobs of the hidden **quiet** module `paint-ai` (`Descriptor.Quiet` → `Job.quiet`: no toasts, out of the tray's finished list). They work on crops written to `<support>/tmp/paint/<jobID>/`, and models are resolved through their owners (eraser, bgremove, editstudio matte, upscale), never downloaded by a handler.
  - **No text-to-image model and no model trained on artwork, ever.** Enhance uses Real-ESRGAN x4plus (photos), never the anime model. Origin cards live in `modules/paint/origins.go`.
- **Engine conventions:**
  - **Colour:** `RGBA` is plain sRGB 0..1, with no gamma expansion.
  - **Coloured tips:** a tip `"stamp:<layerId>"` paints its own RGBA. `tip.hardness` is its tint toward the current colour (0 = its own colours).
  - **Canvas sizing:** the engine sizes the canvas drawing buffer to CSS size × devicePixelRatio in `setViewport`. Call it on every resize.
  - **Zoomed out:** the view is presented trilinear (a mipmapped composite).
- **Brushes.**
  - **Bundled:** our own (generated by `frontend/scripts/brushgen.ts`), plus open sets confirmed redistributable: MyPaint brushes (CC0), Krita's default brush tips (CC BY 3.0, credit David Revoy / Blender Foundation), David Revoy's CC0 packs (credit him anyway). Every bundled brush carries `credit`/`license`.
  - **Not bundled:** Krita's patterns (unclear licence, except the CC BY-SA DITH patterns) and anything "personal use only". Users import those.
  - **Importers** (`modules/paint/brushimport/`) read only PNG/plist/JSON, with capped, path-sanitised zips. Test fixtures are synthetic, never third-party brush files.
- **PaintLab** (`frontend/src/paint/paintlab/`, dev only; `paintlab.go` is its raw-message sink).
  - **Run:** `TOOLBOX_PAINTLAB=1 TOOLBOX_VIEW=paintlab bin/toolbox.exe` with the sandbox env vars (like VizLab). `TOOLBOX_PAINTLAB_ONLY=<preset id>` renders one preset. `TOOLBOX_PAINTLAB_MODE=sheets|fps|all` selects what runs. `sheets` is the default, `fps` is the probe only, and `all` adds one PNG per preset.
  - **Output** goes to `<support>/tmp/paintlab/`: `sheet-<set>.png`, `hash.json` (a hash of every preset's pixels, so two runs diff as goldens), `fps.json` (frame time at 120 Hz synthetic input on 3840×2160; acceptance is p95 under 8 ms) and `done.json`.
  - **Presets** are the built-ins plus every preset JSON found under `paint/brushes/library/`. `lib:<file>` tips resolve to the PNG with that file name anywhere under `library/`.
  - **Engine pieces for other packages:**
    - `createPaintEngine({backend?, resolver?, codec?, budget?})` returns the contract plus `PaintEngineExt` (`engine/engine.ts`).
    - `attachPointer(canvas, opts)` (`input/pointer.ts`) wires the input.
    - `registerLabTool`/`getLabTool` live in `engine/lab-registry.ts`; the algorithmic tools are registered when the engine module loads.
    - GL code sits behind `GLBackend` (`engine/gl.ts`), with `createGLBackend` and `createCpuBackend` (the vitest reference).
    - `engine/testing.ts` has the CPU-engine helpers for tests.
- **Library** (`views/library/`, `api/library.go`).
  - **Lineage:** `output_inputs` (migration 0009), filled by `JobContext.Output` (default rule `core.LineageInputs`) or `JobContext.OutputFrom(path, inputs...)` in multi-input jobs. Use `OutputFrom` when a job has several inputs.
  - **Safety:** `ListDir`/`Rename`/`Trash` refuse anything outside the library and never follow links. Delete goes to the OS trash (`core/trash`).

## Smart search and Caption Writer (Phase 20)

- **Smart search lives in the Library** (no sidebar tool).
  - `core/mediaindex.Index` is the index: SigLIP 2 vectors + auto/user/hidden labels + text chunks in FTS5, migration 0011, settings key `search`.
  - The hidden quiet modules do the work: `media-index` (one batch, ≤ 32 files: pictures, OCR, PDF/document text) and `media-speech` (one file).
  - The scheduler submits a batch **only when no other non-quiet job is queued or running**.
  - It covers the library and project thumbnails only. It **never** covers the support dir, clipboard history, the Vault, hidden files or symlinks.
- **Scoring:** `p = sigmoid(scale·cos + bias)` with the model's pinned constants (`modules/mediaindex/models.go`). The calibrated cut-offs live only in `core/mediaindex/labels.go` (Strong 0.01, Good 0.001, Maybe 0.0003, labels 0.001 and ≥ 2 % of the best, text gate 0.0003; photo-style labels 0.05 via the vocabulary's threshold column). Concept hits rank on `ConceptScore(p)` (log-scaled). Labels and Strong/Good/Maybe cut-offs are probabilities, so a query with nothing like it returns nothing. User labels and hidden labels survive re-indexing.
- **Text in files:**
  - OCR runs only on pictures that pass the text gate.
  - PDF text layers and `core/doctext` (pure Go) run first.
  - Speech reuses existing transcripts (through lineage) before running Whisper, and is capped at `speechMaxMin` per file unless the user asks.
  - Snippets use `0002`/`0003` markers. The UI bolds between them and never uses `innerHTML`.
- **The engine's `search.*` handlers never download** except `search.prefetch` (pinned sha256). Query vectors are cached in `media_text_vectors`.
- **Caption Writer** (`modules/captions`, `tools/captions/`) reads pictures through `core.VisionGenerator` (Local Chat's engine with `--mmproj`; no new listener).
  - The model **never identifies people**: names come only from the user's context.
  - Batches are `<library>/Captions/<name> <date>/captions.json` (+ csv).
  - "Write into copies" (ExifTool XMP/IPTC alt text and description) and "Rename copies" only write copies. Inputs are never modified.
  - Saved captions go to Smart search via `core.MediaTextSink`.
- **Hidden steps:** `Descriptor.HiddenStep` makes a hidden module a pipeline step (the step catalogue uses `Registry.ListAll`).

## Performance rules (2026-11-17)

- **Fan-out** over independent inputs uses `core/par` (`ForEach`/`Map`, bounded, results by index, first error cancels). Bounds: probes/subprocess-light work ≈ 6, pure-Go image work `par.CPUHalf()`, FFmpeg encodes 1 (already multi-threaded). Naming (`UniquePath`), moves and `job.Output` stay in input order.
- **Jobs a user is waiting on** set `Descriptor.Interactive` (or implement `core.InteractiveJobs` per job): they start ahead of queued batch jobs with one slot beyond the limit.
- **Start-up stays light:** nothing slow before the window (no subprocesses, no prunes); chores go in main.go's deferred chores goroutine. Boot calls never run tool version checks (use `deps.Known`, not `Resolve`, outside jobs). Don't add eager imports of tools/workspaces to `App.tsx`, the shells or `parts/index.ts` (startup JS ≈ 0.4 MB).
- **Store reads** use `d.ro` (read-only pool); writes and reads inside a write transaction use `d.sql`.
- **Frontend:** thumbnails go through `lib/thumbs.ts` (bounded, visible-only); select narrowly from `useJobs` (progress ticks are batched per frame, but a selector over `byId` still re-renders on every tick).

## Workspaces, editor parity, calm visuals, Color Grader and the demo (Phase 21)

- **Workspaces** (`core/workspace`, `api/workspaces.go`, hidden module `workspace`). A workspace is `<root>/Library` plus `<root>/.toolbox` (its support dir).
  - **Shared and fixed:** all workspaces share one tools folder. Personal is the old layout and never moves.
  - **Boot order:** `main.go` opens what `workspace.Resolve` returns: `TOOLBOX_SUPPORT_DIR` > `TOOLBOX_WORKSPACE` > `--workspace` > `workspaces.json` > Personal.
  - **Sandboxed runs:** env-launched runs get a Focus dry run, DevTools, their own lock, and never write the global support dir.
  - **One process per workspace:** `main.go` takes `workspace.LockInstance(<support>)` right after `paths.Ensure`. A second launch hands over (`handOver`: a bare `application.New` with the same single-instance ID) before anything touches the workspace. Never add start-up work with side effects (job recovery, tmp clean-up, logs, prunes) above that lock.
- **Every piece of app data lives in the workspace** (SPEC §A6b): chat history, jobs and logs, pipelines, projects, settings, clipboard, Vault, search index, LAN identity, caches, tmp and WebView storage.
  - Never use `os.UserHomeDir/UserConfigDir/UserCacheDir/TempDir`, `core.DefaultLibraryDir` or `%TEMP%`-style env vars in new code; `workspace_isolation_test.go` fails on them.
  - `TMP`/`TEMP`/`TMPDIR` point at the workspace's tmp dir.
  - **Hide personal details** (`Present`): show paths through `lib/displayPath.ts` (frontend) or `workspace.Presenter` (Go). Tooltips are rewritten centrally by `TooltipLayer`; file text a view displays (Library text previews, search snippets, tag values) goes through `displayText`. Copy and Save keep the real text.
- **Editor document v2** (`modules/editstudio/document.go`). The new fields are `omitempty`, so v1 loads unchanged:
  - audio tracks and clips, `Gain` dB keys, fades, `Link`, `Depth`;
  - `Export` settings;
  - `Size` (in-memory renders only).
- **Preview audio** (`editor/audio/`). The clock runs on `AudioContext` time and is registered as the `PlayerController`. A song is optional.
- **Visualizer motion** (`viz/`):
  - Anything that moves at a speed uses `f.integral(param)` / `f.beatIntegral(param)`, **never `param × time`**.
  - Signal envelopes default by class (`SIGNAL_CLASS_DEFAULTS`).
  - `f.intensity` (`show.reactivity`) scales every reaction.
  - Presets follow the motion grammar (Breath / Groove / Accent), enforced by `presets/grammar.test.ts`.
  - VizLab's motion mode writes `motion.json` (`viz/lab/motionTypes.ts`).
- **Color Grader** (`modules/grade`, `frontend/src/grade/`, `tools/grade/`):
  - **Looks:** a look is a `GradeRecipe` (frozen); Go and TS share `core/testdata/grade-recipes.json`. `compileRecipe` turns it into editor effects, with the colour ops in one `gradelook` pass.
  - **Rendering:** it all renders on the editor's engine.
    - Pictures go through a `RenderPlan.Still` (≤ 8192 px).
    - Videos render as an in-memory edit; the host compiles `RenderPlan.Grade`.
  - **Region maps:** `viz/edit/clipAux.ts` defines `u_depth`/`u_subject`/`u_people`.
    - Depth comes from the `depth.*` handlers: Depth Anything V2 Small fp32 in `<models>/depth/`, from the Color pack.
    - Maps are cached in `cache/grade/`.
  - **Selective Color** (`selective-color`, a variant of `grade`; docs/specs/selective-color.md): up to 3 clicked selections per picture, each with its own colour on top of the look.
    - **Go owns the geometry** (`modules/grade/spots*.go`, quiet job `grade-spots`): object masks are SAM 2.1 tiny (`paint.segment`) on a crop that starts small and grows until the object stops touching its edge; colour pieces are OKLab distance; the result is one RGB spot map (R, G, B = selections 0..2, ≤ 2048 px) in the picture's cache folder with `spots.json`. Paths from the UI are never trusted.
    - **The map reaches a clip as the EditFiles image `s:<clip id>`** (`u_spots`, `spotsAt`); table rows use region `{kind: "spot", slots}` (code 9; recipes never hold it). `compileGrade` (`grade/spots.ts`) wraps a look: stash, look, restore (`restoreMode` `color` or `pixels`), treatments. Grade jobs on pictures use the saved selections unless `spotsMode` says otherwise.
- **Demo** (`demo/`):
  - **Capture:** a CDP screencast of the production binary in a sandboxed capture workspace (`.dev/workspaces/demo-capture`), with a cursor the harness injects. It records only the page, never the desktop, and never opens native dialogs.
  - **Media:** from `demoAssets/` (git-ignored), mapped in `demo/roles.json`.
  - **Output:** footage goes to `workspaces/demo/Library/Demo Footage/`.

## Proofs to picks (Phase 23)

- **Three built-in tools:** Contact Sheet Splitter (`sheet-split`, `modules/sheetsplit`), Watermark Remover (`unwatermark`, `modules/unwatermark`, hidden quiet companion `unwatermark-estimate`), Picks (`picks`, `modules/picks`, hidden quiet companion `picks-analyze`; sessions are projectdocs kind `picks`, migration 0012).
- **Private material:** the user's own contact sheet is never copied into the repo, a fixture, a test, a committed screenshot or the demo. Tests use `core/contactsheet/fixture` (synthetic sheets generated at test time: embedded JPEG per cell, captions as text, drawn column by column, a see-through logo layer). `go run ./core/contactsheet/fixture/gen <dir>` writes them for UI QA (into `.dev/`, never the repo).
- **`sheet.json`** (`core/contactsheet`) sits next to split pictures; `contactsheet.Lookup`/`CameraName` give any tool the cell and camera name (`DSC09967.ARW`) of a split picture.
- **PDF pictures** come from `pdfium.PageImages` (raw embedded streams; a `DCTDecode`-only stream is written unchanged) and captions from `pdfium.PageWords` (top-left origin, points). A small image drawn inside a bigger one, or a repeated alpha image, is a **layer** (a watermark in the PDF), never a picture.
- **Watermark Remover** copies metadata unchanged, including copyright/creator fields; it removes only the visible mark. Un-blend is pure Go; only solid parts go to the engine's `eraser.inpaint` (through `Deps.Inpaint`). Saved logos live in `<support>/watermarks/<id>/`.
- **Engine hooks** (OCR, inpaint, image vectors, faces) are functions in each module's `Deps`, built in `wiring_proofs.go`; the modules never import each other or other modules.
- **Picks never edits pictures.** `PicksService.Save` merges: analysis fields from a newer analysis win over the UI's copy.
- **Picks grouping** (calibrated on a real 1,284-picture shoot): with SigLIP vectors, setups are cuts where the mean cosine across a 6-picture window has a local minimum under 0.905; bursts need dHash ≤ 10 or cosine ≥ 0.97 with dHash ≤ 16. Look-only grouping (no vectors) keeps dHash ≤ 12 and the colour layout.
- **Never decode every image of a PDF page:** list with `pdfium.PageImages`, then `DecodeImages` only what you write (proof sheets carry huge overlay layers).
- **Template "Proofs to picks":** Splitter → Picks (Ask, `{edits}`) → Copy to clipboard (`{list}`).
- **"This or this?" ranking** (`tools/picks/rank.ts`, `Doc.Rank`): binary insertion with a gallop from where recent pictures landed; the document keeps the order, first guesses, `exact` and one token per answer (`b`/`w`/`s`, a round `<base-36 card order>` of 2–24 cards, a setup switch `@<g>;`), and `replay` rebuilds the search, so Undo drops the last token. Change the search only with a new `RANK_VERSION` (now 3; an old version keeps its `ranked` and carries on afresh). Known orders (carried and learned from rounds) narrow a picture newest round first, skipping only the bound that disagrees; below an exact top they only say "below the top". Go only validates it and orders exports by `ranked` (`Doc.PickedInOrder`).
- **Dev QA while a Toolbox runs from `bin/`:** `wails3 dev` can't replace a running `bin/toolbox.exe`; build a dev binary elsewhere (`go build -o .dev/<dir>/toolbox-dev.exe .`) and run it with the sandbox env vars plus `FRONTEND_DEVSERVER_URL=http://localhost:9245` against `npm run dev -- --port 9245`. Never stop the user's own Toolbox.

## Flipbook (Phase 22)

- **Flipbook** (`modules/flipbook`, `frontend/src/flipbook/` engine, `frontend/src/tools/flipbook/` UI): a two-screen stop-motion studio. The Stage is the truth (what it shows is what exports contain), the Desk is where you draw, the hinge holds the transport. Projects are projectdocs kind `flipbook` (migration 0013); the `flipbook` job module runs imports, exports and the pipeline step ("Make a stop-motion"). Originality: no name, look or file format of the product it takes ideas from; Go and vitest originality tests enforce it.
- **Ink model:** crisp indexed pixels, 16 ink slots (inks are references: recolouring changes every frame), three layers (`c` bottom, `b`, `a` top), no opacity or blending. **Composite rule** (Go `Composite` in `ink.go`, TS `composite/cpu.ts`): backdrop = the frame's photo pixel else its paper, then each visible layer bottom to top replaces the pixel with `Inks[index-1]` where the index is non-zero. Stage, thumbnails and every export use it; onion skin and guides are Desk-only. The GL compositor must match the CPU one.
- **`.ink` files** (`frames/<frameId>/<layerId>.ink`): `INK1`, w u16, h u16, flags 0, zlib stream of w×h bytes 0..16. TS uses `CompressionStream("deflate")` (it is zlib format), Go `compress/zlib`; both decode with limits (never inflate past w×h).
- **Shared vectors** in `core/testdata/flipbook-{ink,composite,timing,palette}.json` (Go writes them: `go test ./modules/flipbook/ -run TestWriteVectors -update`; `flipbook-ink-ts.json` comes from `node frontend/scripts/flipbook-ts-ink.mjs`). Go and vitest read the same files. Timing (`timing.go` / `timing.ts`): tick = 1000/FPS ms, MP4 rate = smallest multiple of FPS ≥ 24, GIF delays by cumulative rounding with a 2 cs floor.
- **Save order:** inks first, then the document (a document never references a missing file); `SaveDoc` never deletes files (undo can bring a frame back), `Compact` on close and load does. Project docs are small (≤ 4 MiB): frames carry IDs, holds and flags only.
- **FFmpeg frame timing (spike d):** a concat list needs `option framerate 1000` after every `file` line, a repeated last `file`, and the filter `fps=<rate>:round=near` with `-fps_mode cfr -t <total>`; plain `-r` and the default PNG timebase (1/25 s) mis-time frames. Run FFmpeg with cwd = TempDir.
- **Tokens only:** the UI's colours come from `[data-design="flipbook"]` tokens (`--fb-*`). Ink and paper colours are document data and exempt. Engine code (`src/flipbook/`) has no React and never imports `src/tools/`.
- **Camera and microphone:** see App rules. Only Flipbook, only in Shoot mode / while recording, a red badge, automatic stops, and tests use a fake `MediaDevices`.
- **The Stage window** is the part `flipbook.stage` (`WorkspacePreview.name`); a replica never saves and loads inks and photos itself.

## Outside tools (Phase 24)

- **An outside tool** is a manifest (`toolbox-tool.json` v1, `core/outside/types.go`) registered in `<support>/outside-tools/tools.json`; its module ID is `ext-<id>` and `Descriptor.Outside` is set. Kinds: `launch` (open the program), `command` (argv per job from the manifest), `protocol` (TTP 1: one process per job, a `run` request on stdin, JSON-line events on stdout, `$cancel` then a 10 s grace before the tree-kill).
- **Never at start-up:** outside modules are registered by `Manager.Load` in main.go's deferred chores (JSON only). Checks (`exists`/`runs`/`version`) run when the tool, its step editor or Settings opens and before each job, never at boot. `Registry.Live()` is called once built-ins are registered; later `Register/Replace/Unregister` emit `modules:changed` and the UI reloads its module list.
- **Templates are argv arrays** (`{tool_dir}`, `{adapter_dir}`, `{data_dir}`, `{temp_dir}`, `{output_dir}`, `{input}`, `{inputs}` as a whole word, `{opt_<id>}`, pipeline `{vars}`); the program must expand to an absolute path.
- **Files:** a tool writes only under `outputDir`, `tempDir` and `dataDir` (`<support>/outside-tools/<id>/data`); outputs reported outside `outputDir` are refused. Inputs are never modified. Its own install (venv, model caches, config) stays where it is and is never moved, copied or edited.
- **The catalogue** (`outside/`, package `outsidefiles`) holds known tools' manifests (with `detect` files) and adapters, written to `<support>/outside-tools/<id>/adapter/`. CHAOS joins through `outside/chaos/chaos_adapter.py`, which drives CHAOS's `desktop_app.workers.pipeline.PipelineRunner` with a temp config (data and clips folders overridden); **nothing in the CHAOS repo is ever edited**, and its Python never writes bytecode there (`PYTHONDONTWRITEBYTECODE=1`).
- **Frontend:** `getToolView` falls back to `tools/outside/OutsideToolView` and `stepUI` to `pipelines/steps/outside.tsx` for `ext-*` ids (`registerToolViewFallback`, `registerStepFallback`); options come from `descriptor.outside.options`.

## Glam (Phase 25)

- **Glam** (`modules/glam`, `frontend/src/glam/` engine, `frontend/src/tools/glam/` UI, bespoke "Candy" design `[data-design="glam"]`): cute looks for photos you already have. No camera, no video, no AI engine.
- **Faces are found in the webview** by MediaPipe Tasks (`@mediapipe/tasks-vision`, pinned exact; its module WebAssembly is bundled by Vite and loaded lazily). The two models are pinned sha-verified downloads in `<models>/glam/` (`modules/glam/models.go`, pack **Glam**, component `glam-faces`), read through `GlamService.ModelURLs`. Nothing self-downloads.
- **Face data** per photo: `cache/glam/<photo key>/faces.json` + `parts.png` (RGB masks: R hair, G skin 1 face / 0.5 body, B person) + `stage.<ext>`. `faces.json` is frozen (`glam/types.ts` StoredFaceData, `glam/track/format.ts`, `modules/glam/facedata.go`, vectors `core/testdata/glam-faces.json`).
- **A look** (`glam/types.ts` GlamLook, frozen; vectors `core/testdata/glam-looks.json`) compiles with `compileGlam` into editor effects: the nine `viz/post/glam*.ts` passes (in `POST_TYPES`, hidden from the editor's picker) plus the Color Grader's `gradelook`. Renders go through the editor's engine like Color Grader (`RenderPlan.Glam` + `Still`; "Make it move" as a stream). `applyGlamPlan` (`glam/plan.ts`) is the one place a plan's look is compiled.
- **Pass payloads:** each glam pass gets its layer and the faces' points (already warped by `glamshape`) as JSON in its `layer` param (`*Payload` in `glam/types.ts`; `glam/payload.ts` parses once per string). Only the parts map is a texture (`ClipAux.parts`, EditFiles image `g:<clip id>`, `partsUniforms` + `GLSL_PARTS`). Moving things use `f.integral("rate")`.
- **Headless:** `glam-faces` (find faces in a staged photo) and `glam-mix` (a mixed look) are single-JSON RenderHost requests (`RenderBroker.FindFaces/MixLook`); without a window they wait ("Open Toolbox to render").
- **Art** (`glam/art/**`) is drawn by our own code (Path2D/procedural, registry interfaces in `glam/art/types.ts`); never emoji fonts or third-party art. Originality test: no other apps' names or their branded effects in Glam's code.
- **Skin tone is never changed**: no lighten/whiten/tan control; smoothing and evening keep the person's own mean colour; contour/highlight are relative to their own skin.
- **GlamLab** (dev only): `node frontend/scripts/glam-qa-fixtures.mjs` puts the public-domain QA portraits in `.dev/glam-qa/`; then a sandboxed dev build with `TOOLBOX_GLAMLAB=1 TOOLBOX_VIEW=glamlab TOOLBOX_GLAMLAB_PHOTOS=<dir>` (`TOOLBOX_GLAMLAB_ONLY=<look or collection id>`) renders every look into `<support>/tmp/glamlab/`: `sheet-<collection>-<photo>.jpg`, `hash.json`, `times.json`, `tone.json` (acceptance 4) and `done.json`. A full run of 174 looks takes about 10 minutes per photo.

## Foundry (Phase 26)

- **Foundry** (`core/foundry` engine, `core/foundry/agent` runner, `core/pty`, `modules/foundry` service + steps, `frontend/src/foundry/` store + markdown, `frontend/src/tools/foundry/` UI, bespoke "Obelisk" design `[data-design="foundry"]`): a headless software factory. Items flow queued → speccing (Opus) → spec-review (you) → building (Sonnet) → verifying (tests, then Haiku only on failure) → fixing → your-check (you) → reworking → ready → deploying → done. Types in `core/foundry/types.go` are frozen.
- **Agents are Claude Code headless** through `core/proc`: `claude -p --input-format stream-json --output-format stream-json --verbose` with the slim flag set (`--strict-mcp-config --disable-slash-commands --setting-sources project,local --exclude-dynamic-system-prompt-sections`), `--permission-prompts none`, structured output via `--json-schema` (`core/foundry/schema/*.json`). Never `--permission-mode plan` (see DECISIONS); read-only runs use `--tools Read,Grep,Glob`. `foundry.AlwaysDenied` goes in `--disallowedTools` on every run, whatever the project's mode: Foundry alone does git on the shared branch.
- **One branch, many agents:** the Toolbox binary is the PreToolUse hook (`toolbox foundry-hook`, checked first thing in `main()`; never touches the workspace, DB or Wails). It denies edits to files another item has claimed and holds edits while a project is quiet (verify/deploy). Claims are files in `<support>/foundry/claims/`.
- **Git:** Foundry commits only an item's touched files on the checked-out branch, never switches branches, pushes, stashes or rewrites history; revert is a new commit on the user's click.
- **Billing:** the CLI's login (Max plan) first: `ANTHROPIC_API_KEY` is removed from a run's env; when the plan rests (rate_limit_event `rejected`) runs get the stored or env API key. The key lives only in `<support>/foundry/secrets/api-key` (0600) and process env; never in the DB, settings, logs, transcripts or events.
- **Wiring:** `wiring_foundry.go` builds the engine (started in the deferred chores, stopped on quit), finds Claude Code at each run (`agent.Find`), and uses the fake agent only in a sandboxed run with `TOOLBOX_FOUNDRY_FAKE_AGENT=1`. Long system prompts go through `--append-system-prompt-file` (Windows command-line limit).
- **Checks with the real CLI** (Haiku, `.dev/` only, cents): `TOOLBOX_FOUNDRY_REAL=1 go test -run TestRealClaudeSmoke ./core/foundry/agent/` and `TOOLBOX_FOUNDRY_REAL=1 TOOLBOX_FOUNDRY_SMOKE_DIR=<repo>/.dev/foundry/smoke [TOOLBOX_FOUNDRY_HOOK_EXE=<a toolbox build>] go test -run TestRealFactorySmoke -v ./core/foundry/` (set `TMP`/`TEMP` under `.dev/` too). Sandbox UI QA: `go run ./core/foundry/fixture/gen .dev/foundry/qa/repos`, then a dev build run with the sandbox env vars plus `TOOLBOX_FOUNDRY_FAKE_AGENT=1`.

## Picks Rounds (Phase 27)

- **Rounds** is Picks' four-round funnel (Sweep ≤ two thirds of the photos liked → Good enough, per set, only what you mark goes on → Flaws, per set, cut → Final ≤ Target, then a Report; SPEC §15). The order is deliberate (the user: "good enough, then find flaws and be critical"). It's `Doc.Funnel` (`modules/picks/funnel.go`; `Doc.Rounds` is the older narrow history): a log of votes `{r, i, v, t}` that Go (`ReplayFunnel`) and TS (`tools/picks/rounds.ts`, `replayRounds`) replay with the same rules. Go migrates older funnels on load (`migrateSplitSets`, `FunnelVersion` 3); TS never migrates. The set on screen in rounds 2 and 3 is saved (`Set2/Set3`). The shared vectors are in `core/testdata/picks-rounds.json` (`go test ./modules/picks -run TestWriteRoundsVectors -update`). Change the rules on both sides and regenerate.
- **Sets** are the analysis setups (`FunnelSets`/`setsOf`): "Not grouped" is key −1; without setups, plain chunks of 30 (keys −1000 − n).
- **The wall** (`tools/picks/wall/`): justified rows (`layout.ts`, pure), virtualised, one thumbnail tier per wall (`TIERS`) through `lib/thumbs.ts`, with `PicksService.WarmThumbs` warming the disk cache in wall order. Rounds screens use Studio mode (the only non-bespoke tool that does, SPEC Phase 27 §0).
- **The report** is computed only in Go (`BuildReport`, `FunnelReport`). The UI, `Markdown()` and `CSV()` render the same struct.
- **Super likes and turning** (SPEC §17): a super like is a like event with `s: 1` (far-left strip, Q), starred from its round on (`FunnelState.Super`/`stars`); turning is `Item.Rot`, display only (top-middle ↺ ↻, R / Shift+R). Never rotate or rewrite the files.
- **Mass operations come first** (SPEC §13). Drag to paint, Shift+click ranges and Shift+A/D/S (everything on screen) are each one batch (`FunnelEvent.b`, `voteMany`), and Undo pops a whole batch. Picks opens on the wall; the loupe is only where you left a session. Any new picking or sorting screen starts as a dense wall with mass gestures, never one item at a time.

## The Desktop (Phase 28)

The main window is a **desktop** (`frontend/src/desktop/`): **Home** (every app in groups, Shortcuts, widgets) and a taskbar; an app opens **alone**, filling everything above the taskbar (SPEC §24, 2026-12-14: no free windows, nothing drags or resizes). The old `shell/Shell.tsx` and sidebar are deleted (`App.tsx` mounts `DesktopShell`); OS pop-outs (`ToolWindowShell`, `PartWindowShell`) are unchanged.
- **App manager:** `desktop/store.ts` (`useDesktop`; types frozen in `desktop/types.ts`, still called windows). One app on screen: focusing one minimises (hides) the rest; Home is `focused === null`; closing or sleeping the app on screen goes Home. Modes are `maximized` (a page with its app bar) or `fullscreen` (a tool's Studio mode / lease); `toggleMaximize`, `snap` and `snapStep` are no-ops. Select narrowly (`useWindow(id)`, `useOrder()`, `useFocused()`); never subscribe to the whole store. Frames use `left/top`, never `transform` (fixed-position popovers inside tools keep their viewport maths).
- **One window per shared-store family** (`familyRoot`: Video Editor + Edit Studio); variants with their own store get their own window.
- **`useUI` is the compatibility layer:** `navigate(view)` and `handOff(h)` open or focus the window (`setNavigator`); `useUI.view` is the focused window's app, or `"desktop"`.
- **The window contract** (SPEC §11), for every tool:
  - `useAppWindow()` (`desktop/window/context.ts`) gives `{id, app, focused, visible, resizing, mode, size, root}`; OS windows provide the same through `OsWindowProvider`.
  - **Keys reach only the focused window:** `useShortcut` scopes itself (shell shortcuts pass `global: true`); raw listeners use `useWindowKey` (`lib/shortcuts`); non-React code uses `windowFocusChecker(id)`. `desktop/contract.test.ts` fails on new raw `addEventListener("keydown"|"keyup")`.
  - **Layout follows the window:** `useMediaQuery` evaluates width/height against the window; CSS uses `@container app (...)` and `cqw/cqh`, never width/height `@media` or `vh/vw` (`npm run check:css`). Clamp popovers with `viewportRect(el)` (`lib/viewport.ts`). Full-cover overlays use `inset: var(--win-inset, 0)`.
  - **Commands are scoped** to their window (`Command.scope`); `currentCommand(id)` finds the focused window's.
  - `useBeforePopOut` (alias `useBeforeLeave`) also runs before a window sleeps or closes; `useWindowDocument(name, dirty)` and `useKeepAwake(reason)` tell the desktop about the tool's document and anything that must not sleep.
- **Sleep:** windows out of the way unmount (their jobs keep running) and wake on click; the camera and microphone stop when Flipbook's window is minimised, asleep, closed or covered by a full-screen window.
- **Studio mode is full screen:** `setMode(id, "fullscreen")`; `leaseStudio(id)` leases it. The app bar (Home, app menu, title, header slot, Close) is hidden then.
- **Window shortcuts** (`desktop/shortcuts.ts`) are never bound by tools.

## The look: a shadow board (2026-12-24)

- **Home is the workshop wall, the bars are the box, windows are the bench.** Chrome (title bar, taskbar, Home, widgets) carries the class `on-shell` (machine green, `--shell*`); a tool's own area is neutral (`--bg-*`) and stays quiet. Light and dark both.
- **Type:** `--font-hand` for names, headings, buttons and labels; `--font-ui` for reading; `--font-mono` for figures. No uppercase labels, no letterspacing, no serif italics.
- **Every tool has a drawing** in `components/glyphs/drawings.ts` (a real object, 40-unit square, layers p/r/q paint, s/w steel, d/x ink) and a family paint (`--paint-<category>`). Show a tool with `<ToolGlyph id size>`, never a line icon. New tool: add a drawing.
- **Flat paint only:** no gradients, glows, bevels, blur or drop shadows for decoration. `--accent` is for the one primary action and what is on.
- **The only animations** are the classes in `styles/forge.css`: `forge-pulse` (needs you), `forge-run` (working), `forge-flow` (moving A→B), `forge-flare` (done; `flare(el)` in `forge/light.ts`). Reduced motion and hidden pages are handled there.
- **Empty pages show the tool:** `EmptyState`, or `<DropZone tool="<id>">` for a page waiting for its first file.

## Second brain (Phase 28 Part B)

- **Seven tools, category Mind:** Inbox (`inbox`), Notebook (`notes`; hidden `notes-job`, step-only `notes-make`), Workbench (`workbench`; hidden `workbench-log`, `workbench-timelapse`), Later (`later`; hidden `later-add`), Boards (`boards`), Atlas (`atlas`) and Recall (`recall`, a variant of `llm-chat`). All are built in (`packs.BuiltIn`) except Recall, which the Local Chat pack unlocks. Each is a pipeline step with a step editor; the root proof tests build them through `wireMind` (`registerMindForTest` in `wiring_mind_test.go`), so a new `wiring_mind_<tool>.go` is covered automatically.
- **Wiring:** each tool registers itself from `init()` in `wiring_mind_<tool>.go` (`registerMindWiring`); `wireMind` runs `mindFirst` (notes, boards, later) then the rest by name. Tools that lean on another use the package vars it sets (`mindNotebook`, `mindBoards`, `mindLater`), never an import: Inbox's To Later / To board (`wiring_mind_route.go`: Later items and tiles on the "Inbox" board, run before the items are marked sorted, so a failure leaves them open), and the appends of Inbox, Recall and Workbench go through `mindNotebook.Append` so history and the index stay consistent. A module takes the hook as an optional field of its `Deps`/`Config` and falls back to writing the file itself.
- **Where notes live:** plain `.md` files in `<library>/Notes/` (daily notes in `Daily/`, Workbench logs in `Projects/`, reviews in `Reviews/`). The index (`notes`, `note_links`, `note_tags`, migration 0015) is rebuilt from the files, which are the truth. Notebook (`core/notes`) only ever edits inside `Notes/`: paths are cleaned and refused outside it, saves are atomic, a changed-on-disk file is a conflict the user resolves, rename rewrites `[[links]]`, trash goes to the OS trash.
- **History:** saves keep the previous version (at most one per `SnapshotEvery`, so autosave does not flood it) in `<support>/notes-history/<note path>/<UTC stamp>.md` (`Notebook.snapshot`); versions older than 30 days are pruned by a start-up chore (`mindPruneNotesHistory`, in main.go's deferred chores) and the first time a Notebook or Atlas window holds the watcher.
- **Capture:** the global hotkey `capture` (`CmdOrCtrl+Alt+N`, `core.HotkeyCapture`) opens the capture popup window (never records anything by itself). **Inbox voice memos** use the microphone under the App rule above: main window only, never the popup, stops on leave/minimise/sleep. Capture never reads the clipboard unless the user presses its chip.
- **Recall** answers only from notes, transcripts, OCR text, captions, PDF/document text and Inbox items (Smart search's FTS5 chunks and vectors), with citations. It never browses, and never reads the Vault, clipboard history or the support dir (Smart search's exclusions). **It isn't streaming:** the local model's answer arrives whole (`TextGenerator.Complete`), so the answer area glows Aurora while it thinks. Saving an answer appends to today's note.
- **Atlas** (`frontend/src/atlas/` engine, `tools/atlas/` UI): the engine never imports React, bindings or a tool (`src/atlas/architecture.test.ts`; `/^atlas\//` is in `SHARED` of `src/architecture.test.ts`). The layout is deterministic: a seeded PRNG (mulberry32) and a Barnes-Hut force simulation in a worker, so the same graph and seed give the same positions. The renderer draws only while `active` (its window is visible) and pauses otherwise; no `Math.random`, `Date` or `performance.now` in layout. Graph building is Go (`modules/atlas`), over the notes tables, outputs and projects; it reads no files outside the library.
- **Desktop:** the widgets Inbox (Pulse while items wait), Next actions, Continue (id `later`, Later's item in progress; `continue` is "Pick up again") and Resurface (one note or board older than 30 days, picked by the date, dismissible for the day) say nothing when empty (`desktop/widgets/MindWidgets.tsx`). A handoff with `project.id` opens a board, a Workbench project, or (for `notes`) a note by its path.
- **Templates** (schedules off): Inbox zero, Voice memo to note, Archive what I read, Weekly review, Progress timelapse (`modules/pipelines/templates_mind.go`).

## The music tools: Horizon, Overprint, Jam, Cabinet (Phase 29)

- **Spec and contracts:** `SPEC.md`; package ownership, conventions and frozen interfaces in `docs/specs/phase-29-build.md`. Frozen: `core/arrange/{types,analysis,sound}.go`, `modules/{horizon,overprint,jam,cabinet}/document.go`, `frontend/src/blocks/live-audio/types.ts`, `frontend/src/blocks/cabinet/types.ts`.
- **Bars, never milliseconds.** Horizon and Overprint store positions in bars. Jam stores moves in session time, because its tempo can be played.
- **One mixer.** `blocks/live-audio` BoardCore is plain TypeScript: it plays live in an AudioWorklet and renders in a Worker (`SoundPlan`, twin of `core/arrange/sound.go`), so an export is what was heard. Go builds plans (`core/arrange/render`) and renders through `arrange.AudioHost` (the viz broker and the main window's RenderHost, no socket). No `Math.random`, `Date` or `performance.now` in the core or in any device.
- **How to add a DSP device:** `blocks/dsp/<id>/dsp.ts` with a default-exported `DspDef`. That's all: the worklet, the render worker and the page find it by glob. `blocks/dsp/devices.test.ts` checks every device.
- **How to add a Cabinet effect:** its DSP device plus `blocks/cabinet/effects/<id>/index.ts` with a default-exported `EffectDef` (scene, knobs, ≥ 12 presets, one big button, `surprise(seed)`). A scene draws only from `SceneFrame`: nothing loops on its own. The Thing in the Well is realistic and frightening, never a cartoon.
- **Background work** is the hidden quiet module `arrange-work` (`modules/arrangework`): one file per action (`registerAction`), typed service methods in `service_<action>.go`. Caches live in `cache/arrange/` by file key.
- **Bloom stages are files.** `arrange.bloom` renders a part's stages from the part alone; a Bloom curve is a crossfade between neighbouring stages in the mixer. Dial 3 is the original, bit for bit. **Leave as is** allows only fades and level.
- **The craft floor** (`core/arrange/floor`) is the only judge, and it never judges shape: no check for a build, a drop, a chorus or a climax, ever. `OnPurpose` switches a promise off. Never treat the user's own exports as models of structure.
- **Everything is seeded.** Same document and seed, same print.
- **No generated audio**, except a drum pattern computed and played with supplied one-shots. Ask (the local model) is optional and may only suggest edits.
- **Songs of many tracks** (Overprint): a DAW's multitrack export (≥ 3 equal-length files of one folder) is one song (`modules/overprint/session.go`), and stretches are chosen for how full they are (`mash/fill.go`: tracks playing, weighed by loudness). Never judge a part by its first stem; use `partShare`/`fullness` over all of them.
- **Real songs never enter the repo**, a fixture, a screenshot or a test: tests use `core/arrange/fixture` (`go run ./core/arrange/fixture/gen .dev/music-fixtures`).
- **MIDI controllers** (Jam): Web MIDI, main window only, never SysEx, asked for only when Controllers is opened or bindings exist (`wiring_midi.go`). Macs start with mouse and keyboard.
- **Taste** (`core/arrange/taste`) is one local model in `<support>/arrange/taste.json`, shared by Horizon and Overprint, readable, pausable and resettable. One in three options ignores it. Breeding ignores it always, so the same parents and seed give the same children.
- **Workflows** live in `modules/pipelines/templates_music.go`; their steps are `loop-kit`, `living-page` and `print-fold` plus the four tools. Pages they write load nothing from the internet.
- **Wiring:** `wiring_music.go` + one `wiring_music_<tool>.go` each.

## Crate and direct downloads (2026-12-28)

- **Crate** (`crate`, `modules/crate`, `tools/crate/`; spec `docs/specs/crate.md`): built in, pure Go. Opens RAR (`nwaples/rardecode/v2`, multi-volume, passwords), ZIP, 7z (`bodgit/sevenzip`), tar and gz/bz2/xz/zst, found by their first bytes; lists, tests and unpacks; packs zip or tar.gz only (no RAR or 7z writing).
- **Unpacking rules:** never outside the destination (paths cleaned and re-checked), no links or special files, never over an existing file (`name (2)`), names made valid for the OS (reported), a declared-size bomb guard and a free-space check. The archive is never changed. Crate never opens a program inside an archive (`Entry.Program`); Peek copies other single files to `<support>/tmp/crate/` to open them.
- **Passwords** for archives live only in Crate's in-memory store (refs, like the PDF module); never in options, the DB, logs or errors.
- **Mark of the Web** (`core/motw`): the Downloader's file mode marks every download as from the internet, and Crate copies an archive's mark onto what it unpacks.
- **Downloader file mode** (`ModeFile`): HTTPS only, public addresses only (checked on the dialed IP), no yt-dlp, resumable with `If-Range`, SHA-256 always shown and checked when given, a web page is refused (never scrape file-hosting sites), the file's real kind is named and programs get a "scan it first" line.

## Versions of every project (2026-12-29)

- `core/projectdocs` keeps earlier documents in `<support>/project-history/<id>/` (spec `docs/specs/project-history.md`): automatically on save (10 min), before a save its kind's `Docs.Loses` says loses work, before delete and restore, and `Rescue` for a refused save. Never write a project document around `Docs.Save`/`Delete`, and give a new kind a `Loses` when one save can throw away hours of work. Picks shows them (Versions…, `PicksService.Versions/RestoreVersion`).

## Polish rules (every screen)

Full list in docs/specs/phase-12.md §13.1. In short:
- **One header row.** A tool's header (name, save state, undo/redo, More, primary action) goes through `<ToolHeader>` (`components/ToolHeader.tsx`), which portals into its desktop window's title bar (or an OS tool window's title bar) and renders inline when embedded or full screen. `StudioLayout` and `EditorShell` already do. With a tool header present the shell shows Search and the composition chips as icons. Don't give a header class its own `container: toolbar-compact` (ToolHeader sets it when the window is narrow).
- **No frames around a page, never a border inside a border**; one `--line` divider between regions. Canvases run edge to edge with floating toolbars. Bottom click-in bars are one line.
- **Never repeat a title**; taglines only in empty states; dense lists (≈ 32 px rows, secondary actions on hover/focus); form pages use their width with `--space-4` padding.
- One `DepsGate` banner names what's missing and carries the pack buttons. Check every change at 1180×720 and 960×600 (baseline shots in `.dev/polish/`).
- Source files are UTF-8 (a builder once wrote a cp1252 `§`, which broke the production build but not the tests).

## Conventions

- **Go**: idiomatic, context-aware, wrapped errors, stdlib `testing` only (no testify), table tests, `t.TempDir()` for files. No goroutine leaks: everything stops on ctx cancel.
- **TS**: strict + `noUncheckedIndexedAccess`; no `any` in `src/**` (enforced by `npm run check:any`). Import bindings only through `@/lib/api`. Zustand stores in `state/`; selectors must return stable references (use the provided hooks or `useMemo`, never build new arrays inside a selector).
- **CSS**: CSS Modules (`*.module.css`) + tokens from `styles/tokens.css`. No component libraries, no CSS frameworks. Every colour comes from a token.
- **Small windows**: every app works in a desktop window at its minimum size (`desktop/apps.ts`, default 900 × 540 content) and maximised in a 960 × 600 main window. Workspace tools set `height: 100%` on their root so the shell's `<main>` never scrolls them (form tools may scroll as pages). Use `useMediaQuery(NARROW_QUERY | SHORT_QUERY)` from `lib/media.ts`, `useElementSize` for container-driven columns, and `collapsible` buttons inside a `container: toolbar-compact / inline-size` toolbar. Check with the survey scripts (`QA_W=960 QA_H=600`).
- **Commits**: small and descriptive, one concern each. Finished, checked work is merged into `main` on this computer and `main` is pushed to `origin main` (Nicole, 2026-12-24); her uncommitted changes and untracked files are left as they are.
