# Decisions

Newest last. Format: date — decision — why.

## Made in SPEC.md (Phase 1, approved 2026-10-27)

- 2026-10-27 — Pin Wails **v3.0.0** (stable, released 2026-10-26) and `@wailsio/runtime 3.0.0`. — First stable v3; nightlies are v3.1.
- 2026-10-27 — Module contract: `Descriptor` value + `Validate` + `Run(ctx, *JobContext)`; options as `json.RawMessage` decoded by the module; one typed Wails service per module for submission. — Serializable metadata for the UI, fail-fast validation, and no `any` across the TS boundary.
- 2026-10-27 — `core` never imports Wails; `api/` adapts. — Keeps the core unit-testable.
- 2026-10-27 — SQLite via `modernc.org/sqlite` v1.61.0, single connection, WAL; in-house embedded migrator. — Pure Go (no CGO), no extra migration dependency.
- 2026-10-27 — Job IDs and output IDs are ULIDs (`oklog/ulid/v2` v2.1.2). — Time-sortable, maintained.
- 2026-10-27 — Retry keeps the same job ID (attempt++). — One row per logical task in the tray.
- 2026-10-27 — Only yt-dlp is app-managed (downloaded from GitHub releases with SHA-256 verification); ffmpeg/ffprobe/deno/node/exiftool are detected with install hints. — Scope; yt-dlp changes fastest.
- 2026-10-27 — Dependency resolution checks well-known dirs (Homebrew etc.) after PATH. — GUI apps launched from Finder don't inherit the shell PATH.
- 2026-10-27 — yt-dlp gets an explicit `--js-runtimes` (deno, else node). — Full YouTube support now requires a JS runtime; only deno is enabled by default.
- 2026-10-27 — Command palette built in-house instead of `cmdk`. — `cmdk` has had no release for over a year.
- 2026-10-27 — CSS Modules + design tokens; Geist / Geist Mono bundled via fontsource. — No component-library look; no network fonts.
- 2026-10-27 — `wails3 dev` runs Vite on `127.0.0.1:9245`. — Accepted dev-only exception to "no listeners"; the production binary serves assets through the webview scheme and opens no ports (verified: no LISTEN sockets on the built app).
- 2026-10-27 — Never build with `-tags server` or `-tags mcp`; removed the template's server/docker tasks. — Those are the only Wails code paths that open listeners.
- 2026-10-27 — Playlist toggle (default off) included in the downloader. — Cheap with the progress template; common need.

## Made during the build

- 2026-10-27 — Node 24 installed per-user via **fnm** instead of upgrading the global Node 20 with winget. — The global Node is a machine-wide MSI install (needs admin/UAC, which the no-sudo rule forbids) and other repos depend on it. This was the alternative the spec offered.
- 2026-10-27 — Go 1.27.3 installed from the official zip (checksum-verified) into `%LOCALAPPDATA%\Programs\go1.27.3` instead of `winget install GoLang.Go`. — The winget package has no per-user installer; machine-wide install needs elevation.
- 2026-10-27 — Bindings generated as TS **interfaces** (`-ts -i`), the template default, rather than classes. — Plain data objects; no class instances to construct when calling services.
- 2026-10-27 — Event names in `api/events.go` are string literals (mirroring `core/events.go` constants). — The binding generator's static analysis documents only direct constant arguments; literals are the safe form.
- 2026-10-27 — `downloader.Register(reg, cacheDir)` drops the `resolve` parameter from the spec. — Tools are resolved through `JobContext.Tool`, so the module doesn't need its own resolver.
- 2026-10-27 — `frontend/dist/.gitkeep` is committed (and re-copied by Vite from `public/`). — `//go:embed all:frontend/dist` must match a file for `go build ./...` to work in fresh worktrees.
- 2026-10-27 — Removed the template's `frontend/.npmrc` (`minimum-release-age`). — npm 11 warns on every command because it doesn't support the key.
- 2026-10-27 — No native application menu on Windows. — Standard frame without a menu bar matches the spec's "native frame"; Ctrl+, etc. are handled in the frontend.
- 2026-10-27 — Builders run as `general-purpose` agents pinned to Sonnet with worktree isolation, with the rules of `.claude/agents/builder.md` pasted into each brief. — The architect session was started from the home directory, so the repo's `builder` agent type wasn't loaded. Behaviour is equivalent.
- 2026-10-27 — No `go test -race` on the Windows dev box; concurrency suites run with `-count=20` instead. — `-race` needs cgo and there is no C toolchain here (installing one needs admin). Run `go test -race ./...` on the Mac.
- 2026-10-27 — Light-theme accent darkened from `#DD6416` to `#BD5310` (accent-soft to match). — White button text on the spec value was 3.55:1; the new value is 4.76:1 (AA) and also raises accent-on-panel contrast to 4.45:1. Contrast test now enforces AA for `--accent-fg` on `--accent`.
- 2026-10-27 — `shell/JobRow.tsx` stub with frozen props added before Wave 2. — The downloader view (WP-G) reuses the tray row component built in parallel by WP-F.
- 2026-10-27 — `DefaultTheme` is a `var`, not a const. — Typed consts are emitted into the TS enum by the binding generator; it showed up as a duplicate `Theme` member.
- 2026-10-27 — A job that succeeds keeps its module's last progress message (spec said clear it). — Lets "Already up to date (2026.10.26)" / "Done" stay visible in the tray.
- 2026-10-27 — Backend end-to-end tests live in `integration/` behind the `integration` build tag (real yt-dlp download through store+settings+deps+jobs, and a real yt-dlp install from GitHub). — Not part of default `go test ./...` because they need network.
- 2026-10-27 — Windows window uses the dark native title bar (`WindowsWindow.Theme = Dark`). — Matches the default dark UI. Known gap: it stays dark when the app theme is Light.
- 2026-10-27 — Downloader strips yt-dlp's Python `(caused by …)` suffix from error messages and hints "Check that the link is correct…" for HTTP 404 / unreachable pages. — Found during smoke testing; raw messages were noisy.
- 2026-10-27 — Settings → Dependencies shows each tool's path under its name instead of in a separate column; the table uses fixed column widths. — The six-column table overflowed the 720px layout and caused horizontal scrolling.
- 2026-10-27 — `TOOLBOX_VIEW` env var opens the app on a given view (dev aid, used for visual QA). — No UI automation is available without opening a debug port; screenshots were taken with passive window capture.

## Phase 2 (approved 2026-10-27)

### Made in SPEC.md
- 2026-10-27 — Audio engine = one uv-managed CPython **3.12** sidecar over stdio JSON Lines; installed on demand (~1 GB) into the support dir. — 3.13 imported 10× slower in testing; no network listeners; explicit opt-in for the large download.
- 2026-10-27 — audio-separator 0.47.1 `[cpu]` everywhere (MPS/CoreML on Apple Silicon per upstream docs); basic-pitch 0.4.0 via its bundled ONNX model with uv `exclude-dependencies` (TF/coremltools) and `override-dependencies` (`resampy>=0.4.3`). — basic-pitch's TF pin can't install on 3.12; the ONNX path works unpatched.
- 2026-10-27 — uv is the second app-managed binary (same verified-download flow as yt-dlp, generalised as `InstallManagedBinary`).
- 2026-10-27 — Engine recycled after any result with `rssBytes` > 3 GiB; idle stop after 10 min; hard kill + restart if a cancel isn't honoured within 3 s. — MDX separation memory grew 2.9 → 3.9 GB and wasn't released.

### Made during the build
- 2026-10-27 — Job results (`Job.ResultJSON`, migration 0002) instead of a results table. — Results belong to the job; one nullable column keeps the schema simple; verified upgrading a real Phase 1 database.
- 2026-10-27 — `core.UniquePath`/`StemName` added to core for collision-free outputs. — Converter and MIDI both needed it.
- 2026-10-27 — The sidecar's selftest reports `packages["toolbox-sidecar"]`. — The Go setup step reads it for the engine version string.
- 2026-10-27 — **Sidecar protocol uses private dups of stdin/stdout; fd 0 → NUL, fd 1 → stderr.** — Found by the end-to-end test: on Windows a synchronous read pending on the stdin pipe stalled first-run numba/librosa work (a job hung 18 min; isolated repro: 96 s blocked vs 6 s). Also keeps child processes from writing into the protocol.
- 2026-10-27 — `proc` caps lines at 1 MiB, so engine replies ≥ 1 MiB fail that call (spec said 16 MiB). — Results are kilobytes; raising the cap wasn't worth the memory risk.
- 2026-10-27 — Shared tool-view helpers (`submitJobs`, `FileActions`, `runLabel`, result styles) live in `tools/_kit`. — The views builder had put them under `tools/stems/shared`; moved at integration.
- 2026-10-27 — BPM & Key "Copy CSV" uses the table's columns (`File,BPM,Key,Camelot,Confidence,Analyzed`). — Spec listed five lowercase columns; the kit builds CSV from visible columns.
- 2026-10-27 — Converter select labels are prefixed ("Audio · MP3 · 320 kbps") instead of `<optgroup>`s. — The Select component has no group support; not worth extending for one view.
- 2026-10-27 — Converter submits only compatible inputs when some don't fit the preset (others stay flagged). — Avoids failing a whole batch over one wrong file.
- 2026-10-27 — Downloader options now use the kit's `useModuleOptions` with static defaults mirroring Go's `DefaultOptions()`. — The hook needs defaults synchronously.
- 2026-10-27 — Stems reports a "Preparing" stage before importing torch/audio-separator. — Without it the first seconds of a job showed no message.
- 2026-10-27 — Windows title bar follows the app theme via `DwmSetWindowAttribute(DWMWA_USE_IMMERSIVE_DARK_MODE)` on `NativeWindow()`; updated on startup, settings change and OS theme change. — Wails v3 has no runtime setter.

## Phase 3 (approved 2026-10-27)

### Made in SPEC.md
- 2026-10-27 — Clipboard history via `golang.design/x/clipboard` v0.11.0 (Wails' clipboard API is text-only with no change events); opt-in, sensitive copies skipped, no auto-paste.
- 2026-10-27 — Transcription runs in the existing audio engine with faster-whisper 1.2.1 (CTranslate2, CPU int8); default model `small`; PyAV pinned `<19`. Engine 0.3.0 (+≈157 MB) → existing installs show Update.
- 2026-10-27 — ExifTool becomes the third app-managed tool, installed as an archive (`InstallManagedArchive`) from SourceForge with exiftool.org checksums; macOS runs the Perl distribution with the system perl.

### Made during the build
- 2026-10-27 — `ClipStore` gained `TouchClip(id, at)` (not in the spec). — Re-copying an item needs to bump `last_used_at` without re-hashing content.
- 2026-10-27 — `SettingsPatch.Hotkeys` merges entries into the current map instead of replacing it. — Lets the UI change one shortcut without resending the others; unknown actions are still rejected.
- 2026-10-27 — Accelerator validation lives in core (`CanonicalAccelerator`): Wails syntax, at least one of CmdOrCtrl/Ctrl/Alt/Super, duplicates compared case- and alias-insensitively. — Rejects shortcuts that would swallow normal typing before the OS is asked.
- 2026-10-27 — Windows/Linux `DisableQuitOnLastWindowClosed` and macOS `ApplicationShouldTerminateAfterLastWindowClosed: false`; the desktop shell quits explicitly. — Needed for close-to-tray and the hidden popup window.
- 2026-10-27 — `MetadataView` carries `sizeBytes`, `make`, `model`, `dateTaken` and current editable `fields` in addition to the spec's fields. — The inspector header and the edit dialog need them; avoids a second call.
- 2026-10-27 — The first-hide-to-tray toast waits until the window is visible again. — The window is hidden when the event arrives.
- 2026-10-27 — Builders run with reduced test parallelism (`go test -p 2`, `vitest --maxWorkers=2`). — The dev machine had < 4 GB free RAM with six worktrees building at once.
- 2026-10-27 — Tray menu refreshes by listening to Go-side Wails events (`jobs:changed`, `library:added`, `clipboard:state`, `settings:changed`, `hotkeys:status`) with a 200 ms debounce and rebuilds the whole menu from a pure model. — Simple and testable; verified in the Wails source that Go-emitted events reach Go listeners.
- 2026-10-27 — Tray icon is a monochrome downscale of the current app icon (template variant on macOS). — There is no designed Toolbox icon yet; replace both when one exists.
- 2026-10-27 — Clipboard self-copy echo is dropped entirely (Copy already bumps and emits); for images any change within 3 s of a Copy counts as the echo. — Windows may re-encode PNGs, so hashes can differ.
- 2026-10-27 — Clipboard search is SQLite `LIKE` on the preview: case-insensitive for ASCII only. — Matches the spec's storage; good enough for a personal history.
- 2026-10-27 — Popup number keys copy the nth item only while the search box is empty; Alt+digit always works. — Otherwise digits couldn't be typed into the search.
- 2026-10-27 — Transcribe writes outputs via a temp file + hard link (no overwrite, no partial files) and numbers duplicates " (1)", " (2)" like `core.UniquePath`.
- 2026-10-27 — EXIF reads in two passes (display values, then `-n` for decimal GPS); edits use `-E` with HTML-escaped values so multi-line descriptions survive the one-arg-per-line `-stay_open` protocol. Edit targets: Title → XMP-dc:Title; Description → IFD0:ImageDescription + XMP-dc:Description; Artist → IFD0:Artist + XMP-dc:Creator; Copyright → IFD0:Copyright + XMP-dc:Rights; Keywords → XMP-dc:Subject + IPTC:Keywords; DateTimeOriginal → ExifIFD:DateTimeOriginal.
- 2026-10-27 — EXIF writes only jpg/jpeg/png/webp/gif/heic/tif/tiff; RAW and `.bmp` are read-only. Windows arm64 uses the 64-bit ExifTool build (no native arm64 release).
- 2026-10-27 — `DepsService.UpdateExiftool` stops the EXIF tool's `-stay_open` ExifTool process before queueing the update. — Windows locks a running exe, so the swap failed while it was alive.
- 2026-10-27 — ExifTool install/update lives in the shared `DepsGate` (like the audio engine) instead of a view-specific banner. — The view showed two overlapping "missing" banners.
- 2026-10-27 — `TOOLBOX_SHOW_POPUP=1` dev aid opens the clipboard popup 2 s after start. — Visual QA without pressing the global hotkey (no keystroke injection).
- 2026-10-27 — Kbd renders multi-letter keys as written ("Alt", "Space", "Win") instead of upper-casing them.

## Phase 4 (SPEC.md approved 2026-10-27)

- 2026-10-27 — "Add all them" at approval was read as the three additions offered in that reply (HEIC input, opt-in auto-paste, upscaler CPU fallback), now SPEC §13. OCR/PDF editing/forms/signatures/watermarks/PDF-A, bg-removal GPU, tool chaining and the Local Chat / Web Archiver / Vault tools stay out of Phase 4. — They were offered as the easy additions; the rest are separate phases of work.
- 2026-10-27 — Background removal uses our own ONNX Runtime pipeline (BiRefNet-lite / isnet / BiRefNet) instead of `rembg`. — rembg adds ~30 MB of deps (numba via pymatting), a 49 s cold import and a 10.7 GB RAM peak.
- 2026-10-27 — Upscaler runs `upscayl-bin` (AGPL-3.0, separate process only) with Real-ESRGAN v0.2.5.0 ncnn models, pinned by sha256. — Maintained, handles non-ASCII paths (the original Real-ESRGAN exe crashes on CJK paths), true 2× from x4 models.
- 2026-10-27 — PDF work is all Go: pdfcpu v0.16.4 (operations), go-pdfium v1.21.4 WebAssembly (rendering, no FS mounts), own JPEG recompression for Compress. — Keeps every PDF action a normal job with no engine or frontend PDF library; Ghostscript is AGPL and installer-only on Windows.
- 2026-10-27 — The Python engine keeps dep ID `audio-engine` but is shown as "AI engine". — It now also removes backgrounds and upscales; renaming the ID would churn stored state.
- 2026-10-27 — Image decoding/thumbnails live in a new `core/imaging` package (FilesService delegates to it). — The upscaler reuses the same size check in validation; keeps Wails out of the logic.
- 2026-10-27 — PDF page sizes are `pdf.PageSize{W,H float64}` (points) instead of `core.Size`. — PDF points are fractional (A4 is 595.28×841.89); `core.Size` stays integer pixels.
- 2026-10-27 — The pdf module's `Info` also reports `hasBookmarks`, and `pdf.Result.bookmarksDropped`. — Needed for the spec's "Bookmarks aren't kept" note.
- 2026-10-27 — Upscaler exposes `Models()` (label, hint, CPU download size, CPU seconds per megapixel) and `Limits()` instead of `PresetInfo`. — The UI needs the CPU estimate and caps; PresetInfo has no place for them.
- 2026-10-27 — Auto-paste bound API is `DesktopService.PasteAfterCopy()` (hides the popup, then pastes if enabled); the popup calls it instead of `HidePopup` after a copy. — One call from the popup; the shell decides.
- 2026-10-27 — App icon: graphite rounded tile with an orange toolbox glyph, generated by `build/icongen/main.go` (raster + SVG from one set of shapes); macOS Icon Composer source uses a solid graphite fill + the glyph layer. `Assets.car` must be regenerated on a Mac. — Replaces the Wails placeholder.
- 2026-10-27 — upscayl-bin's `-c` is a WebP compression level (0 = lossless … 100 = smallest), so WebP quality 90 is passed as `-c 10`; it has no effect on JPEG (always quality 100), so GPU JPEG outputs are re-encoded in Go at quality 90. — Verified on the real binary; keeps the spec's "quality 90" for both lossy formats.
- 2026-10-27 — The upscaler's progress parser also accepts the binary's final bare `100.00` line (no `%`). — Observed on the real binary.
- 2026-10-27 — Managed archives v2 downloads and verifies every part before unpacking anything, and `ArchiveSpec` gained `ModuleID`/`ModuleName`/`Tagline`/part `Size` so one generic updater module serves ExifTool and the upscaler. A pre-VERSION ExifTool install is still detected via `-ver`. — A bad second part must not leave a half-installed tool; one updater instead of two copies.
- 2026-10-27 — The AI engine writes CPU-upscaled images straight to the path Go chooses (via `.part` + rename); Go owns unique naming. JPEG outputs of images with alpha are flattened onto white. — Single owner for output names.
- 2026-10-27 — Settings → Models keeps the single total size + "Clear models" (no per-folder list). — The spec allowed the simple total when per-folder sizes didn't exist; not worth a new API.
- 2026-10-27 — Single-page split outputs are named `<stem> (page N).pdf`; ranges keep `(pages a-b)`. — Reads naturally; the spec only showed the range form.
- 2026-10-27 — pdfcpu v0.16.4 takes a context, so PDF actions pass the job context directly (no goroutine wrapper). — Simpler and cancellable.
- 2026-10-27 — PDF passwords: a secret is dropped when the last job of its batch succeeds; failed/cancelled jobs keep it (so Retry works) with a 24 h expiry. — The job manager has no terminal-state hook; secrets still never reach the DB.
- 2026-10-27 — Merging encrypted PDFs decrypts each to a scratch copy first (output unencrypted); protecting an already-encrypted PDF decrypts then re-encrypts. — pdfcpu refuses to merge/encrypt encrypted inputs.
- 2026-10-27 — PDF compression keeps an image's ICC colour space when the component count is unchanged and converts CMYK with a SWOP-like polynomial. — The naive conversion visibly shifted colours compared with pdfium's rendering.
- 2026-10-27 — Images → PDF: "small" margin scales the image down inside the page; A4/Letter turn landscape only when every image is landscape; EXIF-rotated JPEGs are uprighted; "fit" assumes 150 dpi. PDF → images results over 100 pages keep `outputs` empty in the stored result (64 KB cap) but every image is a registered job output. — pdfcpu import has no real margins and maps 1 px = 1 pt in full-page mode.
- 2026-10-27 — PDF Toolkit UI uses its own layout (not FileToolLayout), one password field for all selected files, and a small store (`tools/pdf/intent.ts`) so palette commands can preselect an action. — FileToolLayout can't host the action picker or ordered lists; the handoff only carries paths.
- 2026-10-27 — Upscaler UI: the "W×H → …" sizes are listed in the options area (FileToolLayout rows can't show them); DepsGate got a per-module requirement override so CPU mode gates on the AI engine instead of the upscaler. The macOS Accessibility status has a "request permission" button but no "open System Settings" link (the app has no URL opener; the OS prompt offers it). — Shared components stayed untouched.
- 2026-10-27 — Auto-paste uses `syscall.NewLazyDLL` on Windows and purego/objc on macOS in a Wails-free `desktop/paste` package (so it cross-vets); a remembered target is used at most once. — No new dependency; one pick pastes at most once.

## Phase 5

- 2026-10-28 — The setup screen and tool packs were added to the Phase 5 spec at the user's request after the first draft; the spec was approved with "ok keep going". — The user asked for a first-run install screen with packs and managed FFmpeg.
- 2026-10-28 — `modules/ocr` takes a `Renderer` interface instead of `*pdfium.Renderer`. — The foundation was written before `core/pdfium` landed; the interface also makes OCR testable with a fake renderer. `core/pdfium.Renderer` satisfies it.
- 2026-10-28 — `core/pdfium.Renderer` gained `RenderWidth` and caches open documents by sha256(bytes + password). — Thumbnails render by pixel width; the old renderer worked from paths with a cached open document.
- 2026-10-28 — The frontend's `defaultSettings().setup.done` is `true` until real settings load. — So existing installs never flash the setup screen during startup; the screen shows only when loaded settings say `false`.
- 2026-10-28 — Pinned archive tools (`VersionFile` set) no longer count a loose binary in `bin/` as managed; `AllowSystem` tools fall back to PATH/known dirs. — A loose `bin/ffmpeg` has no VERSION file and would otherwise read as an outdated managed install.
- 2026-10-28 — `Paths.Ensure` doesn't create a moved tools folder that's missing. — Creating it would hide an unplugged drive (and fail outright when the drive letter is gone); the shell shows a banner instead.
- 2026-10-28 — AI engine size in the pack catalog: 1,407,624,938 B on disk (uv 31.8 MB + CPython 65.4 MB + 0.5.0 venv 1,310 MB), measured on Windows. The download figure stays an estimate (1 GB): every wheel was already in the shared uv cache. Mac sizes for the engine, yt-dlp, ExifTool, the upscaler and llama.cpp are estimates until measured with `docs/MAC-CHECKLIST.md` step 7.
- 2026-10-28 — Chat: `--device none` works with the b11938 Vulkan build (CPU ≈13–15 tok/s on Qwen3-4B), so CPU mode is `-ngl 0 --device none`. Qwen3.5-2B and Gemma 4 E4B ship `Verified: false`: only ≈7 GB RAM was free (spec threshold 8 GB). — Spec §4.2 verification rule.
- 2026-10-28 — Chat: `Chat.Stop()` isn't terminal; the next Send restarts the server (tools-folder moves call it). GPU start failures are detected from the log and retried once on CPU. Loopback chat HTTP ignores proxy env vars. A conversation is auto-titled from its first message only while the title is still the default. — Robustness; proxies must never see local chat traffic.
- 2026-10-28 — Chat UI: conversations are created on the first Send (no empty "New chat" rows); Retry uses Regenerate; model sizes use binary units like the rest of the app. A reply that is still streaming is stored as `done` until it finishes, so reopening a conversation mid-answer shows the partial text as finished. — Kept simple; listed as an open issue.
- 2026-10-28 — Vault: Create leaves the vault locked so the recovery-key screen can't be skipped; folders are derived from entries (an empty folder exists only in the UI until a file goes in); auto-lock never fires during a vault job; damaged files are an `internal` error "This file is damaged in the vault". The `.bak` index fallback is logged but not shown in the UI (VaultState has no field for it). — Spec §6.
- 2026-10-28 — Vault UI: `List("")` returns every entry; the root view filters it client-side (the builder's first version also listed each folder, which would have duplicated entries). — Integration fix.
- 2026-10-28 — OCR: encrypted PDFs are detected by an `/Encrypt` scan plus pdfium's password error; owner-password-only PDFs are refused too (pypdf can't clone them). Original page streams are wrapped `q … Q` before the invisible text so unbalanced graphics state can't shift it. Progress: rendering 0–25%, engine 25–100%. Korean, Greek, Thai and Devanagari model sizes are estimates (modelscope.cn was unreachable); their sha256 values come from RapidOCR's model list and still verify every download. — Spec §5.
- 2026-10-28 — OCR UI: "Copy text" uses `navigator.clipboard` (no bound CopyText), so clipboard history may record it once. — No Go change in a UI package.
- 2026-10-28 — Tool packs: `packs:changed` is fed by `api.ObservePacks` (Wails event subscription to deps:changed and jobs:changed, debounced 80 ms); a plain function so it isn't bound. Any dep found on PATH counts as `system`. Tools found on the system don't make a pack "partly installed". Remove frees catalog sizes; the AI engine stays while any installed pack uses it. The FFmpeg archive cap is 600 MB (the Gyan zip unpacks to ≈330 MB). Relaunch waits ≈3 s for the single-instance lock and is a validation error under `wails3 dev`. — Spec §7.
- 2026-10-28 — Tool packs: `PackUnlock` carries each tool's component IDs so "Install what this tool needs" is exact. — The UI builder had to estimate it.
- 2026-10-28 — Setup screen: the disk bar sits in a fixed strip above the footer (it scrolled out of view at the default window height); pre-selection is Media on a fresh install, outdated packs otherwise; the reopened overlay's "Skip for now" just closes it. — Found in the real-app screenshot.
- 2026-10-28 — Sandbox instances (`TOOLBOX_SUPPORT_DIR` set) get their own single-instance lock, so they run next to the real app instead of focusing it. — Needed to smoke-test while the user's own copy was running.
- 2026-10-28 — Acceptance measurements on Windows: the Media pack (FFmpeg found on the system, so skipped) installed in 13 s with disk use equal to the catalog; Media + Image (AI engine, BiRefNet lite, upscaler, ExifTool) installed through the pack job in 2 m 48 s, measured 1.91 GB against the catalog's 1.84 GB (+3.8%, within ±10%). The engine e2e with OCR passed on a fresh install (≈4.5 min). — `integration/packs_test.go`, `TestEndToEndAudioEngine`.

## Phase 6

- 2026-10-28 — The Phase 6 spec was approved with "ok keep going" (as for Phase 5). — The user's approval phrase.
- 2026-10-28 — Go packages and frontend folders drop the hyphen: `modules/{audiocleanup,lyricvideo,eraser,devutils}` and `tools/{audiocleanup,lyricvideo,eraser,devutils}`; module IDs keep the spec's `audio-cleanup`, `lyric-video`, `object-eraser`, `dev-utils`. — Go package names can't contain hyphens; matches the `bpmkey`/`bpm-key` precedent.
- 2026-10-28 — Builders own `Validate` (in each module's `impl.go`/`run.go`); Wave 0 ships only input-extension and option-decoding checks. Modules that probe at submit get `resolve func(depID) (string, error)` in `Register`. — Keeps the frozen contract small; full validation needs each tool's logic.
- 2026-10-28 — `ClipboardService.CopyText` writes plain text through Go **without** a self-copy marker, so a copy the user asked for is recorded once. — The marker's job is suppressing echoes of re-copied history items; a tool's Copy belongs in the history. Writing one text format from Go avoids the double recording from the webview's clipboard path.
- 2026-10-28 — `media.ASSEscape` replaces `\`, `{` and `}` with their fullwidth look-alikes (＼ ｛ ｝). — libass has no reliable escape for braces; look-alikes can never start an override tag.
- 2026-10-28 — Dev Utilities has no `PickFiles`; its Hash utility uses `FilesService.Pick("dev-utils")` (no filter, since it accepts no extensions). A general `FilesService.PickWith(title, extensions, multiple)` was added for pickers outside a tool's own types (Lyric Video backgrounds, Subtitles' "use a subtitle file"). — Modules can't import Wails.
- 2026-10-28 — Palette entries for Phase 6 tools live in `tools/<dir>/commands.ts` (one per package) merged by `shell/useBuiltinCommands.ts`, instead of marked blocks in that file. — Separate files can't conflict.
- 2026-10-28 — The vocals model for Lyric Video (`stems-vocals`, UVR-MDX-NET-Inst_HQ_3) is 66,759,214 B (GitHub release Content-Length); the engine's disk size is unchanged by 0.6.0 (OpenCV was already installed). — Measured.
- 2026-10-28 — `core.ChatMessageStreaming` ("streaming") is a wire-only status for F1; `core.ChatStatus.Busy` and `core.VaultState.Notice` were added in Wave 0 so TG1 and FX1 don't touch `core`. — Shared wire types are foundation.

- 2026-10-29 — The first Wave 1 builders were interrupted (session ended) before committing; their partial work was committed as one WIP commit per worktree branch and fresh builders fast-forwarded onto it and finished it. "Frozen files" for module packages means `options.go`, `module.go`, `service.go` (and `models.go` where present). — Nothing lost; bound signatures stayed stable so bindings didn't need regenerating mid-wave.
- 2026-10-29 — Media: `MediaService.Waveform` has FFmpeg write raw s16le to a temp file (`core/proc` delivers stdout line by line); the 5 GB media cache prune also runs after filmstrip/frame/waveform writes, refreshes a preview copy's mtime on a cache hit, and never deletes a `.part-*` file younger than an hour (a running job's). — Integration review.
- 2026-10-29 — Trimmer: two-pass size-limited encodes keep audio mapped in pass 1 (to the null muxer). — With `-an` the concat filter's audio output was unbound and FFmpeg failed.
- 2026-10-29 — Chat: an interactive Send waits up to 60 s for a background completion, then fails with "Local Chat is busy: <purpose>"; a waiting Send goes before the next queued background request. — Spec §3.5 priority without starving the user.
- 2026-10-29 — Subtitles: Generate passes `transcribe.run` the parameters `modules/transcribe` actually sends (`input`, `outputDir`, `baseName`, model repo, `modelDir`), not the spec's `{path, outDir}` wording; job results carry cue count and output paths only (64 KB result cap) and the UI loads cues with `Load`; Validate caps cue text at 500 chars but doesn't enforce 2 lines; Save overwrites only a subtitle file already in the module's output folder. — Matches the real engine contract and existing caps.
- 2026-10-29 — Vault: the backup notice is delivered once on the unlock event and latched in the view until dismissed or locked. — Go delivers it once by design ("shown once").
- 2026-10-29 — Media kit: `MediaPlayer` gained optional `path` and `waveform` props (MediaSource has no path, needed for cover art/waveform), `ABToggle` gained `paths` and `onSideChange`; `index.ts` also exports `computeContentRect`, `formatMs`, `parseTimecodeMs`. Player keys use a document listener that skips text inputs. — Additive only; the spec says keys work when "the player or its tool" has focus.
- 2026-10-29 — Dev Utilities: JSON errors come from an own scanner (webview `JSON.parse` messages differ per engine and often lack a position); the diff caps the edit distance at 3000 and falls back to "all removed, then all added"; the Hash tab shows the module's latest finished hash job. Regex runs on the UI thread (matches capped at 1000) with no catastrophic-backtracking guard — open issue. — Spec §10 doesn't require a worker.
- 2026-10-29 — Lyric Video: vocals come from the engine's `stems.separate` (the spec's `stems.run` doesn't exist) with `UVR-MDX-NET-Inst_HQ_3.onnx`; word normalisation is a light NFKC stand-in (no direct `x/text` dependency); alignment over 16 M cells falls back to spreading with `matched = 0`; Validate tolerates overlapping line ends (render clamps them) so a nudge can't fail a job; lyrics are placed with `\an5\pos`. — Real engine contract; robustness.
- 2026-10-29 — Object Eraser: ONNX Runtime sessions use `ORT_ENABLE_BASIC` (LaMa ≈40% faster than the default); `Run` fetches a missing model through `eraser.prefetch` before inpainting, so the first erase works; masks of jobs cancelled while queued are removed at the next start. Cold LaMa session load is 30–45 s on the Windows box and the 12 MP target was met only marginally warm (≈9.7 s) — recheck on the Mac. — Measured.
- 2026-10-29 — Trimmer UI: choosing a frame, size limit or max height switches Fast to Precise with a toast, and Fast is disabled with a hint while any of them is set. Palette commands reach the view through a small emit/subscribe module. — The spec didn't say what picking Fast again should do; silently dropping settings would surprise.
- 2026-10-29 — Subtitles UI: the font list comes from `LyricVideoService.Fonts()` (same `media.Fonts()`); burn-preview colours (white, black, #ffe14d) are hard-coded in `CueOverlay.tsx` to match what FFmpeg burns, an exception to the tokens-only rule; "Local Chat busy" is a note plus the job's message because `TranslatorStatus` only reports ready/not ready. — No new bound calls in a UI package.
- 2026-10-29 — Audio Cleanup: "before" loudness is a separate ebur128 pass on the source; hum is detected on the original even for previews; video outputs keep the video stream and the cleaned audio only (other audio tracks, subtitles and audio covers are dropped); `.wma` outputs become `.m4a`. The voice-model install is an inline banner calling `PacksService.InstallFor` (DepsGate isn't model-aware). — Spec §6 intent; listed open issues: a probe-only `MediaService.Info`, the >4 GB staging WAV for ~2 h+ stereo files.
- 2026-10-29 — Frontend tests: vitest `testTimeout` 15 s and testing-library `asyncUtilTimeout` 5 s. — user-event flows (~2 s alone) and lazy-loaded views timed out under a full parallel run with builders active.
- 2026-10-29 — Object Eraser UI: the canvas shows JPG/PNG/WebP/BMP/GIF through `MediaService.URLFor` (spec) and TIFF through `FilesService.ImageThumb(path, 1600)` (Go decodes it; the mask only needs the aspect, the engine resizes it); HEIC can't be shown anywhere outside the engine, so it gets a "convert first" banner. Undo history stores strokes, not pixel snapshots (50 × 4096² snapshots ≈ 3 GB). — Spec §9.3 loads via URLFor, which the webview can't decode for TIFF/HEIC; found at integration.
- 2026-10-29 — Redact: YuNet's input/output dims are made dynamic by editing the model protobuf bytes in memory (no `onnx` package in the engine); large blurs run on a reduced copy (a full-size Gaussian took 841 ms per 1080p frame); video frame size comes from FFmpeg's first decoded frame and fps/duration from PyAV (apply times are `index / avg fps`, so VFR clips may drift slightly); TIFF → PNG, HEIC → JPG; non-strip EXIF drops GPS, orientation and MakerNote. Normal sensitivity found all 7 crew faces plus one galaxy blob (0.63, only at the 1920 scale) and all 3 car-park plates. Video detect measured 132 s for 1 min of 1080p30 on a loaded machine (target ≤ 90 s) — re-measure idle; fallback: plates on every other frame. — Measured.
- 2026-10-29 — Darwin cross-vet covers every package that doesn't import Wails (34 packages): Wails' own darwin files need cgo, so `main`, `api` and `desktop` can only be vetted on the Mac. — Same constraint as earlier phases.
- 2026-10-29 — Engine embed: `sidecar/embed.go` now embeds `toolbox_sidecar/redact/*.py`, and `TestEveryPythonFileEmbedded` fails when any engine `.py` on disk isn't embedded. — The engine e2e found every fresh engine install failing its self-check (`ModuleNotFoundError: toolbox_sidecar.redact`); unit tests and pytest import from the source tree, so nothing else caught it.
- 2026-10-29 — Redact video: plate detection runs at most every 140 ms (`PLATE_EVERY_MS`; every other sampled frame at the 15 fps cap). 1 min of 1080p30 with faces and plates went from 120 s to 78 s on the idle Windows box (faces alone 35–45 s); the tracker's 500 ms gap tolerance and apply's interpolation cover the skipped frames. — Spec §8.4 target ≤ 90 s; the builder's suggested fallback. Object Eraser 12 MP best measured 3.9 s warm on the idle box (cold first call ≈ 25 s with the model load).
- 2026-10-29 — Engine e2e (`integration/engine_p6_test.go`) covers voice isolation, Subtitles generate, Lyric Video align (matched 0.87 on the zoo clip), Redact image/video and Object Eraser fast/best; Subtitles translate isn't covered (needs a chat model). The packs test registers Trimmer, Redact and Object Eraser so the Image pack's new models install through their providers. — Wave 3.
- 2026-10-29 — Smoke test of the production binary in the `.dev/support` sandbox: every Phase 6 view renders; no TCP listener or UDP endpoint owned by the app in any view. The AI engine banner copy now names the Phase 6 tools. A helper (`.dev/smoke6/setdone`, untracked) marks setup done in a sandbox DB for visual QA. — §13 manual smoke.
- 2026-10-29 — Acceptance measurements on Windows: Media + Image packs installed fresh through the pack job in 5 m 6 s, measuring 2,128,664,784 B against the catalog's 2,058,180,179 B (+3.4%, within ±10%). The engine e2e passed on main from a fresh install in 7 m 39 s (engine 1 m 59 s; lyric align 1 m 18 s; Eraser best 1 m 52 s including the 208 MB download and cold load). The engine's `__version__` was stale at 0.4.0 since Phase 4; it now matches `pyproject.toml` and a test keeps them in sync. — `integration/packs_test.go`, `TestEndToEndAudioEngine`.

## Phase 7 (SPEC.md approved 2026-10-30)

- 2026-10-29 — The Visualizer is cut in line as Phase 7; Pipelines becomes Phase 8 and later phases shift by one. — The user asked for it before the next phase.
- 2026-10-29 — Renders stream H.264 from a webview worker (WebGL2 → WebCodecs) to Go over `RawMessageHandler` (postMessage) instead of `fetch` POSTs through the asset middleware. — Measured 42–46 MB/s vs 3–4 MB/s for request bodies on WebView2; no socket either way.
- 2026-10-29 — Overlays travel as one double-height H.264 frame (colour over alpha) recombined by FFmpeg `alphamerge`. — WebCodecs on WebView2 has no VP9-with-alpha encoder; H.264 is the fast hardware path.
- 2026-10-30 — Mood and imagery come from a local multilingual embedding model with anchor phrases (paraphrase-multilingual-MiniLM-L12-v2, Apache-2.0, 118 MB); Local Chat is an optional deeper reading. — Best of four tested approaches (0.86 English, multilingual, 1.5 ms/line), no new Python dependency; the user asked for simple local sentiment instead of an LLM.
- 2026-10-30 — Lyric Video's `LyricLine`/`LyricWord` became type aliases of `core/lyrics.Line`/`Word` instead of converting at the boundary (the spec's wording). — No conversion code, identical JSON; the bindings emit `LyricLine` as an alias. Moved functions kept their names (`DetectLines`, `Align`, `ParseLRC`, `ParseCues`, `FormatLRC`) with `SplitWords`/`SpreadWords`/`NeedSpace` exported; `ParseFile` returns the text for alignment too.
- 2026-10-30 — A modulation's `amount` is a fraction of the parameter's range (max − min). — The spec didn't say; this makes amounts comparable across parameters and keeps presets readable.
- 2026-10-30 — The raw-message origin check reduces WebView2's sources (full page URLs such as `http://wails.localhost/?window=vizlab`) to scheme://host. — Found by running VizLab; comparing whole URLs dropped every message.
- 2026-10-30 — VizLab's synthetic fixture (`viz/fixture.ts`) is the default lab input; a real analysis is used with `TOOLBOX_VIZLAB_KEY`. — Builders can see their layers without analysing a song first.
- 2026-10-30 — Visuals are a wizard step in Lyric Video (Quick picker / embedded full designer / classic) with instrument separation and stem saving, and a choice in Subtitles' "Make a video"; the full designer is one embedded component rather than a round trip to the Visualizer tool. — The user's direction (r3).
- 2026-10-30 — `viz.RenderVisuals` gained a `Range` parameter. — Lyric Video and Subtitles previews render 10 s; the spec's signature had no range (AN2's report).
- 2026-10-30 — `viz.CompositeOverlay` stays range-less; the Visualizer module pre-cuts the base video and audio for partial renders. — VM1's workaround keeps RB1's frozen signature; the pre-cut is frame-accurate (libx264 CRF 12).
- 2026-10-30 — The copy path of `MuxOpaque` uses `-t frames/fps` and `-avoid_negative_ts make_zero` instead of `-shortest`. — FFmpeg 8 gives a raw H.264 input no timestamps, so `-shortest` dropped all audio (RB1, found in its integration test).
- 2026-10-30 — Text analysis files are named `t-<text key>-s<0|1>-m<code>.json` (the spec had no stems flag) and carry a `warnings` list. — The emphasis and musical mood depend on the audio features, so s0 and s1 must not collide; cached text steps keep their warnings (AN2).
- 2026-10-30 — Motif thresholds are calibrated per motif on the labelled set; in 2-fold cross-validation motif precision is ~0.79 (target 0.8 met in-sample, 0.887). — The model's cosines are noisy for some languages; a wrong motif is rarer than a missed one (AN3).
- 2026-10-30 — Song analysis decodes at 32 kHz, not 22,050 Hz, and computes features on an exact i/fps grid. — At 22,050 Hz the "air" band and the spectrum above 11 kHz would be empty; a rounded hop drifts (59.92 fps) (AN1).
- 2026-10-30 — Chords compress chroma with a square root and use a sharper Viterbi emission; drop/break events are forced section-boundary candidates. — Plain cosine let a strong bass note hold the wrong chord; agglomerative segmentation missed loudness jumps, so "drop" was unreachable (AN1). Real-song tuning knobs: EMIT_SHARPNESS and the chroma compression.
- 2026-10-30 — Saved designs ("My presets") live in `<support>/visualizer/designs.json` behind `VisualizerService.Designs/SaveDesign/RenameDesign/DeleteDesign`, not in module state. — The settings store caps a module's state at 64 KB, far below 50 designs of up to 512 KiB (UI-V2's report). The last design and export options stay in module state.
- 2026-10-30 — Designer Look sliders: Glow = global bloom intensity, Grain = film grain, Intensity = the global grade's gain (added on first use); a Reactions row edits its parameter's first mod in every scene; edits within 400 ms merge into one undo step. — The spec named the controls but not their mapping (UI-V2).
- 2026-10-30 — Analysis extracts the input's first audio stream to a temporary WAV (44.1 kHz stereo with stems, else 32 kHz mono) for formats the engine's libsndfile can't open (video, m4a, aac, opus, wma). — Found in the Wave 4 end-to-end run: analysing an MP4 failed with "Format not recognised". The WAV is deleted when the analysis ends.
- 2026-10-30 — The visuals picker's designs (presets and saved designs) carry `text: null`. — Lyric Video and Subtitles draw their own words; the picker's live cards were drawing the preset's lyrics too (seen in the Wave 4 screenshots). Renders already forced text off.
- 2026-10-30 — Overlay renders follow the spec's fps rounding to 24/25/30/50/60, so a 15 fps source becomes a 24 fps output. — As specified; noted because low-fps sources gain duplicated frames.
- 2026-10-30 — Determinism is checked with the worker/preview parity mode (0 difference on every sampled frame of all 20 presets), not VizLab's preview-canvas hashes. — Back-to-back `readPixels` on the on-screen canvas raced the compositor (a few frames differed between full runs, never when frames were saved between renders); exports render in a worker with no compositor.
- 2026-10-30 — Lyric Video: the Visuals step's analysis lives in the view so Look reuses it; Classic keeps the chosen design for switching back; the Song step's instrumental prefers the Visualizer's 4-stem instrumental over Lyric Video's 2-stem cache; the lyric sheet moved into a session store (LV3).
- 2026-10-30 — Subtitles: the chosen visual design lives in view state (not module state, which is capped at 64 KB); switching between audio and video input resets it; style-card previews poll `AnalysisFor` and never submit their own analysis (SB4).
- 2026-10-30 — Presets: `showNext` defaults off (the next line overlapped two-line captions); feedback trails sit in scene post chains so captions stay sharp; motifs are drawn by the engine from `director.motifsAt` (PR1).

## Phase 8 (SPEC.md approved 2026-10-31)

- 2026-10-31 — `TextGenerator.ContextTokens()` returns `Settings.Chat.ContextSize` for both llama-server and Ollama (the spec said 8192 for Ollama). — Chat already passes that context size to Ollama requests, so it is the real window there too.
- 2026-10-31 — Wave 0 added `frontend/src/pipelines/visualizerDesigns.ts` (`presetShowJson`, `fillVisualizerDesigns`) as a frozen helper. — The template gallery (UI1) and the Visualizer step editor (AD2) are built in parallel and both need the same preset → ShowJSON rule.
- 2026-10-31 — The tray's "needs you" item navigates with the target `pipelines-runs`, which the frontend maps to Pipelines → Runs. — `app:navigate` carries one string; this avoids a second event.
- 2026-10-31 — The `pipelines` module has Order 0, an empty Accepts, and is filtered out of the sidebar's Tools group (it's the "Pipelines" item under Recent). The runner never offers it as a step. — It runs only the built-in steps' jobs.
- 2026-10-31 — A step whose PrepareStep returns no jobs while it has input files passes those files through (PDF merge of a single file). With no inputs it is done with no files. — The spec said "zero jobs → done with no files", which would have dropped the file.
- 2026-10-31 — Step options decode strictly onto the type's defaults, so partial JSON keeps the defaults (AD3; the same rule for every adapter). EXIF fields that use a variable are format-checked after expansion; an unknown variable is a Describe problem, never an empty tag at run time (AD3).
- 2026-10-31 — Trimmer, Audio Cleanup and Redact steps declare their products as "same as input" even where the extension can change (precise trims to .mp4, a chosen audio format, TIFF → PNG). — The resolver only narrows compatibility; at run time each step still filters by what the next step accepts (AD1).
- 2026-10-31 — The Trimmer step parses timecodes with the Downloader's syntax (`SS[.fff]`, `M:SS`, `H:MM:SS[.fff]`); its probe is an injectable package variable. Transcribe offers `{transcript_timed}` only with srt/vtt/json selected; OCR offers `{text}` only when a `.txt` is made; `{notes}` is the MIDI note count (AD1).
- 2026-10-31 — The Downloader step editor is its own compact panel (no trim fields) rather than the tool's `OptionsPanel`, whose trim section can't be hidden; trimming is the Trimmer step's job (AD1).
- 2026-10-31 — Built-in jobs record the files they made or carried in their job result, and their `StepOutputs` read it back. Rename and copy split into jobs of ≤ 100 files so the result stays under 64 KB. A rename's Library record is repointed with `MoveOutput` only for files the run made; a failed move is rolled back. — Moved and copied files aren't job outputs of the rename/copy job (BI1).
- 2026-10-31 — Chat steps: `Purpose` is "Pipeline · <pipeline name>" (the step label isn't in `StepRequest`); extract mode adds a short "reply with one JSON object" instruction because not every backend enforces the schema, and tolerates code fences; long text is reduced in up to 3 rounds (map requests: 1,024 tokens, temperature 0.2); `{file}` is a known variable for chat steps only; input text over 256 KiB fails Prepare (BI1).
- 2026-10-31 — Names: illegal and control characters become "-", trailing dots and spaces are trimmed (Windows), collisions are taken with an exclusive create. Copy to folder: subfolder segments are cleaned and `..` dropped; Describe needs the folder to exist, the job creates it if it went missing (BI1).
- 2026-10-31 — Templates: the Clip for social manual Trimmer step continues when its export finishes; chat and table steps read `From: "none"` (they work from variables); the Receipts extract runs at temperature 0. Packs: social-clip media + speech, podcast and lecture speech + chat, sampling media + music, karaoke and music-video music, product-photos image + media, paper-archive documents, foreign-video media + speech, receipts documents + chat, before-sharing image (BI1).
- 2026-10-31 — Editor: step reordering uses pointer events (not HTML5 drag-and-drop, which clashes with Wails' file drops) plus Alt+↑/↓; at position 0 every tool counts as compatible (the run's inputs feed it); only `pipelines.chat` and `pipelines.table` offer "No files" (`StepType` has no `noFiles` flag); "user touched Keep" is per editor session, so steps loaded from a saved pipeline count as untouched; only a new Visualizer step opens its editor at once; the source chip shows whenever a step has a filter (UI1).
- 2026-10-31 — Runs UI: Library Send to lists the pipelines after the tools without a separator (`MenuButton` has none); Continue is enabled once an adopted job is done with outputs, and "Continue with the original file" (passThrough) is offered only until then; Start in the Run sheet is disabled when the pipeline isn't ready, a password is empty, or there are over 200 files; Open on a run file needs a Library output (Reveal works for any file); "N of M files" counts items with no failed, cancelled, blocked or active cell; toasts fire only for waiting cells first seen after the initial load (UI2).
- 2026-10-31 — Runner: `Config.ProtectedDirs` (support + tools dirs, set in main.go) enforces "a watch folder isn't inside them"; a terminal run is persisted at once but its event follows the 250 ms throttle (shutdown flushes); `Temporary` is `!Keep && OutputID != ""` (copies outside the Library are never temporary); merged items are labelled "All N files" ("1 file"); keeping nothing at a check skips every later cell of the item; a manual step adopts jobs created from 1 s before the cell began waiting; retrying a job from the tray clears a cancelled run's flag so it resumes; previews on the wire are capped at 300 characters, the stored state keeps full values until the 16 MiB cap; `Duplicate` turns the copy's watch off; preflight names missing deps by ID (PR1).
- 2026-10-31 — Not done: the per-cell "unknown variable" log line (§4.3). The runner can't see adapters' expansions and `RunCell` has no log; unknown variables are caught by Describe instead, and adapters expand them to "" (PR1).
- 2026-11-01 — Subtitles auto: a translation to the language already detected (or Whisper-translated) is skipped, with no chat call; translated files are `<stem>.<lang>.srt`; an embedded track's language defaults to the cue language; a size limit swaps CRF for a single-pass target bitrate (0.97 margin, audio 128k), and visual/overlay burns re-encode only if over the limit; an audio input with no visuals design falls back to the colour background; `{subtitles}` is empty when no subtitle file is saved (AD2).
- 2026-11-01 — Lyric Video auto drops word timings from its result when it would exceed 64 KB (the render already used them); Visualizer auto takes words `none`/`detect` only; Describe returns its info together with a validation error so the UI still shows what a step makes (AD2).
- 2026-11-01 — Watch folders hold a batch while any new file is still settling (≤ 60 s), so a slow copy of many files becomes one run instead of several. — Found in the end-to-end run: files written one after another arrived as runs of 1 + 2 + 1.
- 2026-11-01 — End-to-end (real engine, `TOOLBOX_PIPELINES_E2E=1`): Sampling, Product photos, Paper to archive (Vault wait then unlock), Before sharing (check keeps one file, the zip has one), Podcast's chat warning (doesn't block), restart mid-run + Retry, watch folder and the overhead check pass. Run overhead: 0.6 ms per cell on average (2 ms max) over 20 files; the limit was 300 ms. Chat-based templates weren't run: the sandbox has no chat model.
- 2026-11-01 — Part B foundation: the three creator tools share `core/projectdocs` (CRUD over the `projects` table + per-project folders) instead of each writing its own; Photo Composer is a JobLess module (renders come from the webview, export is a copy, background removal is a Background Remover job); the Video Editor and Post Builder run one job at a time (`MaxConcurrent: 1`); all three set a new `Descriptor.NotAStep` so pipelines never offer them as steps.
- 2026-11-01 — The post-slide handoff is a separate `Handoff.postSlide` field rather than a new `seed` kind. — `ToolSeed` is used as the timed-text shape by three tools; widening it into a union would have touched all of them.
- 2026-11-01 — Post Builder reads compositions and video projects through the other modules' exported `Docs()/Get()/RenderPath()/RenderProject()` (an import of `modules/composer` and `modules/videoeditor` from `modules/posts`). — The export needs their documents and renderer inside its own job; there is no cycle.
- 2026-11-01 — Post export: clip framing is FFmpeg scale-to-cover at frame×zoom then crop at `(iw-ow)*(1+pan)/2` (the same window as photos); Rotation is clockwise after FFmpeg's metadata auto-rotate (photos: after EXIF orientation); JPEG output and compositions flatten on white, PNG (story + png composition) keeps alpha; mentions count only after a non-word character (`x@y.com` isn't one); clips get no "location removed" note; a composition with no saved render is an error; the job re-checks the post before writing and removes its folder on failure or cancel (PB1).
- 2026-11-01 — Composer engine: shadows use the 2D context's shadow properties on the layer sprite (offsets in canvas space, not rotated with the layer); background pan +1 shows the right/bottom edge; gradient angle follows CSS (0 = to top, new documents 180); Polaroids are a uniform 3 % frame plus a free caption strip in the bottom 16 %; locked layers are selectable only from the layers panel; `exportComposition(projectId, doc, scale)` takes the project ID; Save limits where the spec was silent: x/y −2..3, rotation ±3600°, image size 0.005..5, text size 0.005..1, shadow blur 0..0.5 and offsets ±0.5, outline 0..0.2. `modules/composer` imports `modules/bgremove` for its option types (CO1).
- 2026-11-01 — `cache/composer` is pruned at start (unused 30 days, then oldest above 2 GB). — CO1 left the cache unbounded.
- 2026-11-01 — Video render: clip lengths are quantised to whole 30 fps frames inside the graph (`DurationMs` stays exact, so long projects can differ by a few frames); the graph is passed as a file (`-/filter_complex graph.txt`, FFmpeg ≥ 7) to stay under Windows' command-line limit; cut runs use one `concat`, runs are joined by `xfade`/`acrossfade`; photo motion frames at 1.5× and zoompans 25 % (left/right pan at 1.2×); zoom/pan apply to fill framing only; MaxSizeMB is single-pass ABR (maxrate 1.1×), not a hard guarantee; a song shorter than the video isn't looped; Quick vlog snaps lengths to bars cumulatively, ends the last clip at the target, skips unreadable files and fails (no fallback) if beat analysis fails (VE1).
- 2026-11-01 — Creator tools end-to-end (`TOOLBOX_CREATOR_E2E=1`, real engine): a composition with a real cut-out (17 s incl. the model's first load), a beat-cut Quick vlog of 3 clips + a sideways photo (planned in 10 s with the song's first analysis, rendered at 4:5 in 16 s, duration matches the timeline), and a 5-slide 4:5 carousel exported in 6 s (1080×1350 files, clips ≤ 60 s, the EXIF-rotated photo upright, caption.txt) pass. The composition's render was a stand-in PNG: the webview renders it.
- 2026-11-01 — Composer UI: layouts apply to all unlocked, visible image layers (photos auto-select when added, so "selection only" would lay out one photo); "Restore original" drops the cut-out; crops are shape presets (Current, Original, 1:1, 4:5, 3:4, 16:9, 9:16) because `CropOverlay` has a fixed-aspect window; scaling is always uniform; drags commit one undo step on release; fonts come from the engine's `COMPOSER_FONTS`; photo drops arrive through the handoff route; Back to post forces a save and the link so the slide always has a render (CO2).
- 2026-11-01 — Post Builder UI: a slide waiting for a new composition or video carries `projectId: "pending"` (Save rejects empty IDs; Check reports it as a missing project, so Export waits until the editor links the real project by slide ID); the post is flushed before handing off; clips are framed on a still taken at the playhead; video slides are shown unframed (the export doesn't frame them); the "Post exported" toast has Open folder, and Copy caption sits in the persistent "Last export" row (toasts have one action); the Library's "Add to post…" dialog mounts its own root (PB2).
- 2026-11-01 — Video Editor UI: a post's 3:4 maps to 4:5 and 1.91:1 to 16:9 for the video; Export's follow-ups (Reveal, Add captions with Subtitles, Add to post…) sit in a banner under the header (toasts have one action); the framing overlay always drags the full pan range with Zoom/Pan sliders beside it (`CropOverlay` can't shrink for zoom); fit-blur previews with a blurred 48 px canvas copy; fonts come from `LyricVideoService.Fonts()`; "end with music" shows the shorter of timeline and song; keyed edits within 800 ms share one undo step (200 steps) (VE2).
- 2026-11-01 — HEIC works everywhere without the AI engine: `core/heic` converts HEIC/HEIF to an upright PNG with FFmpeg (FFmpeg 8 demuxes iPhone tile grids as a stream group but doesn't stitch them, so the tiles are stitched with `xstack`, cropped and rotated by the display matrix), falling back to the engine. Thumbnails, sizes, Composer, Post Builder, Video Editor, Upscaler, Converter (HEIC → JPG/WebP/PNG) and Subtitles/Lyric Video backgrounds use it; Redact and Object Eraser now preview HEIC. Thumbnails, `imaging.Size` and the Converter now also apply EXIF orientation (phone JPEGs came out sideways). — The user asked for HEIC to just work.
- 2026-11-01 — Files dropped anywhere on a tool's page go to that tool when it accepts at least one of them (the rest are skipped with a toast); the chooser opens only on pages whose tool takes no files (Library, Settings, Pipelines…) or for files the tool can't use. — The user expects a drop on a tool to be taken by it.
- 2026-11-01 — The creator tools sit together right after Downloader in the sidebar (Post Builder, Photo Composer, Video Editor; orders 11–13). — They were scattered through a long list.
- 2026-11-01 — Video stitch: a stitch handoff links the planned project to the slide at once (a freshly opened project has nothing to save); a cancelled or failed build offers "Open Quick vlog instead", prefilled; a source dropped on the timeline goes before the first clip whose midpoint is past the pointer; unknown transitions fall back to fade (VE3).
- 2026-11-01 — HEIC rotation is read from FFmpeg's stream dump (`displaymatrix: rotation of -90.00 degrees`) when ffprobe's JSON has none: ffprobe 8 prints empty side data for tile-grid groups, so portrait iPhone photos came out sideways (found on the user's IMG_3083.HEIC). The HEIC and Composer caches are versioned (v2) so old sideways conversions are not reused.
- 2026-11-01 — Composer collage build: a background that is also in the inputs isn't added as a layer; batch background removal skips layers already cut out; the "user touched layout" flag counts x/y/size/rotation changes and a manual layout choice; dropped sources fan out 3 % apart (CO3).
- 2026-11-01 — Post sources: `Sources` reads JPEG EXIF dates with 8 parallel workers (opens were the slow part on Windows; 500 files ≈ 36 ms) and skips dot-folders; dropping a folder on the Post Builder makes a 4:5 carousel named after it (subfolders off; files dropped with it become extras); Change folder clears Hidden; the strip replaces a slide's source only when released on the middle half of a photo/clip tile, else inserts; the stitch dialog's song is a file picker (the pool has photos and clips only); collage and stitch need ≥ 2 sources; build inputs keep the selection order, "Add as slides" the grid order; the Sources panel refetches after the post is saved (PB3).

## Phase 9: Edit Studio (SPEC.md approved 2026-11-03)

- 2026-11-03 — Edit Studio is cut in as Phase 9 (Documents → 10, LAN → 11) and is its own tool, `edit-studio`, not a Video Editor mode. — The documents differ (tracks at absolute times vs a sequence), and it renders on the GPU engine, not FFmpeg filtergraphs.
- 2026-11-03 — Departures from the brief (SPEC §0.2):
  - clips render in a new `EditEngine` built on the Visualizer engine's GL pieces, not as a Visualizer `clip` layer (a layer can't wait for decoded frames, and Show limits can't hold an edit);
  - adjustment tracks hold `adjust` clips;
  - output effects (bloom/vignette/grain) are project-wide only (the Look);
  - mattes are per clip in the project folder;
  - `EditParam`/`EditMod` add keyframes and `marker.<lane>` signals with `every`/`sections`, instead of `stop.pulse`/`custom.pulse`;
  - shake/zoompulse/glitch/chromatic get a `trigger` option, plus a new `punch` pass;
  - slow motion uses FFmpeg `minterpolate`, not RIFE;
  - stem rows show level curves (stems aren't cached);
  - path masks have static points;
  - clip audio only in exports;
  - edit sources are CFR at the project fps;
  - caption edits store whole lines;
  - added color clips, `fxTarget`, `flipX`, `auto`, source tags, the bar offset and a text-export job;
  - the analysis runs with mood off.
- 2026-11-03 — SAM 2 comes from the official `facebookresearch/sam2` source (commit `2b90b9f`, package `sam-2`) as a pinned archive URL in `[tool.uv.sources]`, with `no-build-isolation-package` and `SAM2_BUILD_CUDA=0`. — The PyPI `sam2` 1.1.0 sdist was uploaded by a third party (same code, but a supply-chain risk). Building against the venv's torch avoids a 140 MB build-env download, and no compiler is needed. The engine venv grows by ≈ 1.7 MB (hydra-core, iopath, portalocker, antlr4). omegaconf moves 2.4.0 → 2.3.1 (hydra's pin; rapidocr also uses it).
- 2026-11-03 — Model pins:
  - `rvm_mobilenetv3_fp32.onnx`: 14,975,696 B, sha256 `88d45312…2828`, GPL-3.0;
  - `sam2.1_hiera_tiny.pt`: 156,008,466 B, sha256 `7402e0d8…be69`, Apache-2.0.
  - GPL/AGPL code is fine for this never-distributed personal app (as upscayl-bin).
- 2026-11-03 — Measured on the Windows box (CPU, i7-11700K): SAM 2.1 tiny propagates at ≈ 2 s/frame and RVM at ≈ 70 ms/frame at 720p. Subject select therefore runs SAM on ≤ 15 frames per second of source and blends logits between them; the 60 s cap stays and the dialog shows an estimate.
- 2026-11-03 — A new tool pack, `edit` ("Music edits"): engine, ffmpeg, stems-default, whisper-default, matte-people, matte-select; it unlocks `edit-studio`. The engine component's disk size grows by the sam-2 delta.
- 2026-11-03 — Wave 0 contract changes from the spec text (SPEC §22):
  - `FrameProvider.hint` takes the frames ahead, not a time;
  - parsers return `{ok, value, problems}`;
  - `Config` has no `BgRemove` (`bgremove.SpecFor`/`ModelDir` instead);
  - `MatteState` carries the covered range;
  - empty enum strings mean the default.
- 2026-11-03 — The WebCodecs decode spike moved from Wave 0 to Wave 2. ES3 builds both upload paths behind a runtime feature check, and Edit Lab measures and picks. — The design doesn't depend on the result: the preview reads 540p streams and exports aren't real-time.
- 2026-11-03 — The Video Editor's undo history moved to `lib/history.ts` (re-exported from the old path); `viz/fixture.ts` `buildFixture` gained `sections`/`silences` options (old output unchanged); `Analysis.withText` shares the feature bytes.
- 2026-11-03 — Wave 1 choices where the spec was silent (ES1–ES10):
  - Markers are derived on the whole song, then clipped to the range (every N, first of bar and bar indices don't depend on the range). Ranged markers that overlap the range are clamped to it. In a marker signal `every` applies before `sections`. Drag-snapping a marker ignores the transport's snap toggle (Alt only).
  - Clip drags snap whichever edge is nearer; Alt bypasses snapping. Duplicate is Mod+D (to the right), not Alt-drag. A drag is one undo step even if it pauses longer than 800 ms.
  - Auto-fill: sections come from the section lane (renames apply). An empty cut lane falls back to downbeats, then beats, with a warning. An auto clip that overlaps the range is removed whole.
  - Export:
    - FFmpeg muxes into TempDir, then the file moves into the Library (cancel never leaves a half file).
    - Clip audio uses one seeked input per clip.
    - Slow-motion interp applies when the clip's slowest speed is below 1 and the range is ≤ 30 s.
    - The progress card floats bottom-right.
  - Edit sources:
    - `setsar=1` after `scale`.
    - CRF by short side (≤ 540 → 20).
    - Interp reads a ≤ 1080 stream.
    - Prepare results are trimmed to the 64 KB result cap, so the UI re-reads `Sources()` after a prepare job.
  - The edit output skips the Visualizer's ACES tone map (it dimmed video by ~20 %); glow is a single-pass ring blur.
  - Captions: TextStyleEditor was extracted from the Visualizer's LookTab (no behaviour change). The word list has its own rows (CueList is tied to CueRow).
  - Mattes:
    - every Rebuild gets a fresh matte ID;
    - the select preview uses the preview-tier stream;
    - recent `-try.png` previews survive Save for an hour;
    - Split subject mutes the copy and turns off the lower clip's cut-out;
    - SAM's tqdm output isn't forwarded as progress.
  - The Inspector keeps the selected mask in its own small store, shared with the overlays.
- 2026-11-03 — Integration fixes:
  - New edits stay in Setup until a range is chosen (`setupOpen`), and Song → Change range opens it with Cancel.
  - The document carries the padded range matte files really cover (the engine maps matte frames through `clip.matte.fromMs`).
  - Markers' Delete is owned by the lanes.
  - Add folder via `EditStudioService.ListFolder` (non-recursive, no dot files).
  - Auto-fill reads the Sources panel's selection.
- 2026-11-03 — Store migration 0007 rebuilds `projects` so `kind` accepts `'edit'`. — The CHECK constraint from 0006 rejected Edit Studio saves; found by the end-to-end run.
- 2026-11-03 — Decode bench (Windows, RTX 3070, WebView2 Chromium 156):
  - **Decode:** 540p decodes at 1,447 fps (1 stream) / 2,225 fps (4 streams) on the main thread, and 1080p at 884 / 762 fps. A random seek costs 6–18 ms at 540p and 13–39 ms at 1080p.
  - **Upload:** direct `VideoFrame` upload is only 4–13 % faster than ImageBitmap.
  - **Decoder stall:** it stalls when 16 decoded frames are held.
  - **Choice:** **bitmap** upload is the default (§16.1 rule); direct stays available behind the runtime check.
- 2026-11-03 — Edit Lab:
  - **Determinism:** two renders with fresh engines and providers give identical pixel hashes at 5 times, and both upload paths give identical pixels.
  - **Preview speed:** the preview path renders the lab project (video + matte + masks + captions) at 540 × 960 at ≈ 143 fps unthrottled, with 0 dropped frames in bitmap mode.
- 2026-11-03 — End to end (real engine and webview, `integration/editstudio_e2e_test.go`):
  - **E2E cuts:** 16 barcode segments + an EXIF-rotated photo, 32 s at 1080 × 1920 / 30, rendered in 17.2 s including the export transcodes. Every checked frame shows the planned clip and source frame (±1); the photo is upright; 960 frames. The audio is the click track (lag 5 ms, AAC priming).
  - **E2E flash:** flash ← marker.beat on black. Every click from 500 ms on has a bright frame within ±1 frame; two exports decode to identical frames (6.1 s each).
  - The click track's analysis found the drop at exactly 16,000 ms. The beat tracker's first beat is the second click (500 ms), so the sync check starts there.
- 2026-11-03 — `integration/sandbox_engine_test.go` (`TOOLBOX_UPDATE_SANDBOX_ENGINE=1`) updates the dev sandbox's engine the way Settings → Update does, so lab runs don't stop at "needs an update".
- 2026-11-03 — Edit Studio QA in the real app (after Wave 2):
  - **Beat grid:** analyses whose tracker starts late (beatless intros, outros, breaks) get a completed grid in `viz/edit/markers.ts` (`beatGrid`): the median period continued before, after and through gaps over 1.75 periods. Estimated beats count at 0.6 strength, estimated downbeats at 0.7.
  - **Stops:** a stop needs at least max(150 ms, 0.6 beat) of near-silence starting near a beat, and the music must come back; a song showed 28 false stops before.
  - **Drops:** besides the engine's drops, a stop followed by the low end (sub+bass) or, with stems, the kick returning on a downbeat counts as a drop (deduped within 500 ms).
  - **Matte readiness** (Go `matteReady`, TS `covers`) uses the clip's real source range with one frame of slack; the Go side used a max-speed bound and refused exports the UI showed as ready.
  - **Split subject** keeps the clip's effects on the copy so subject and background stay aligned.
  - **Section labels:** when no part repeats (instrumentals) and there are at least three parts, labels come from energy: loud parts are choruses (drops when a drop lands on them), the quietest late part is the bridge, the rest verses.
  - **Analyze again** lives in the Song inspector (it reopens Setup's analysis panel with a way back).
  - **Decoding:** a stream that fails three times is retried after 3 s (on the next seek or play) and its error clears when frames arrive, instead of staying dead for the session.
  - **Wheel:** over lanes/tracks a plain wheel scrolls the rows when they overflow, Shift+wheel or sideways moves along the time, Ctrl/Cmd+wheel zooms.
  - **Dev only:** `TOOLBOX_DEVTOOLS_PORT` (sandbox support dir only) opens WebView2's DevTools port on 127.0.0.1 for automated UI checks; under `wails3 dev` the render broker also accepts the dev server's origin. Production never sets either.
- 2026-11-03 — Small windows (the app's minimum is 960 × 600):
  - **Sidebar:** below 1180 px of window width the sidebar is an icon rail; its toggle opens it for the session without changing the saved preference.
  - **Toolbars:** `Button`/`MenuButton` take `collapsible`; inside an element with `container: toolbar-compact / inline-size` their labels hide below 820 px (the label becomes the tooltip and accessible name).
  - **Layouts:** Post Builder narrows its columns and turns Sources into a rail when the stage would be under 300 px (the user can still open it); the Photo Composer view is bounded to the window (its canvas was cut off) and hides the projects strip while editing on windows under 760 px tall; the Visualizer designer stays side by side (panel 300–380 px, icon tabs when narrow); file tools keep the run button in view while options scroll; dialogs keep their buttons in view when they scroll; the media player drops its volume slider when narrow.
  - **Scroll chaining:** a global `overscroll-behavior: contain` was tried and dropped: it also blocks the page from scrolling while the pointer is over an input or a box that doesn't overflow.
- 2026-11-03 — Timelines:
  - The wheel over the time area moves along the time; over the row names, or with Shift, it scrolls the rows; Ctrl zooms.
  - Middle-button drag pans every timeline (`useTimelinePan`, `lib/useDragScroll.ts`).
  - Edit Studio has a timeline scrollbar, and its ruler and song row are sticky.
  - This replaces the earlier rule "rows when they overflow", after the user asked for wheel and mouse-3 scrolling of the timeline itself.
- 2026-11-03 — Phase 9 Part B (Edit Studio FX, SPEC §23), started on the user's request ("as many cool video effect features as you can … do some research").
  - **Research:** a researcher summarised AMV / velocity / TikTok editing practice. The headline finding: these edits are mostly effects triggered by beats and kicks, so the existing `EditParam` marker mods carry them.
  - **Scope:** 22 effects, 12 transitions, text clips, visual clips (Visualizer layers), track mattes, 8 shader blend modes, mirror edges, FX stacks, velocity presets and two recipes.
  - **Process:** the foundation went on main first; six builders then ran in parallel.
  - **Not built:** echo trails, stutter, pixel sort and datamosh (non-deterministic or costly).
- 2026-11-03 — Part B integration:
  - **Text clips** go up to 30 % of the short side (captions stay at ≤ 12 %; `fontSizePx` clamps at 30).
  - **Deep glow** gets a ×3 gain, because its pyramid spreads the bright pass thin.
  - **3D swing** perspective is doubled (`invD = persp·1.6`).
  - **Letterbox** on tall and square frames draws 12 % bars (a 2.39:1 strip would leave almost nothing on 9:16).
  - **Anime-hit flash** is 0.3 with a 90 ms release; dense kick lanes washed the frame out at 0.5.
  - **Matte tracks** are drawn dashed with a matte icon. A track that is the matte of the track below isn't drawn by itself: all of its clips, not just the one over the matted clip. Put a title on its own track.
  - **Known gap:** the "Velocity edit" recipe can't write speed keys (the auto-fill draft model has none), so it suggests Velocity → Ramp into the beat per clip.
  - **Wave B (the six builders) in the real app:** all 22 effects, 12 transitions, 8 visual layers, text, text-through-video and the picker were checked in the preview. A 30 s "FX demo" export matched it.
- 2026-11-03 — Part C (SPEC §24):
  - **Accents lane:** stand-out onset peaks (mix and stems), strong off-grid hits, drops and the returns after stops. The strongest are kept, a beat apart, about one every two bars at most. A first version without the budget gave 3 per second.
  - **Footage moments:** FFmpeg scene scores of the preview stream, smoothed over 7 frames; CFR conversion duplicates frames and makes the raw score saw-toothed. Shot changes come from the detected shots, about one moment per 1.5 s.
  - **Velocity ramps** (`beatsync/velocityRamp.ts`): piecewise-linear speed keys, slow on the hit (a ~0.3 s slow-mo moment) and fast in between. They are scaled so a clip plays exactly as much footage as at normal speed (or what's left of the source), so a ramp never runs out of footage and never changes the cuts.
  - **Where velocity applies:** the clip inspector (every selected clip), Section styles, and the "Velocity edit" recipe, which now writes real ramps.

## Phase 10: Composable tools (2026-11-04, overnight; uncommitted for the user's review)

- 2026-11-04 — Ran without a spec review stop: the user asked for it overnight ("use your best judgement … don't commit any of it, I will test it in the morning"). SPEC.md was still written first so builders had a contract. Builders worked on a temporary integration branch (`compose/phase10`); the end result was squashed into `main`'s working tree **uncommitted** and the temporary branches deleted, so `main` has no new commits (all changes are staged in `main`'s index).
- 2026-11-04 — **Edit Studio is composed on the Video Editor, not the other way round.** Edit Studio's multitrack GPU editor became the baseline (`frontend/src/editor/`, tool `video-studio`, "Video Editor") with the song made optional; Edit Studio is that editor plus the music layer through `EditorProfile` slots. — The old Video Editor (FFmpeg sequence of clips) can't host tracks, effects, mattes or markers, while the Edit Studio core minus the song is a full video editor. One document kind (`edit`) means a project moves between the two tools with no conversion.
- 2026-11-04 — The old sequence editor keeps its module id `video-editor` (stored jobs and projects reference it), is renamed **Sequence Editor** and hidden from the sidebar. It stays because Post Builder's video slides, its Go export (`RenderProject`) and Quick vlog depend on it. The Video Editor's home links to its projects. No migration of `video` projects to `edit` projects in this phase.
- 2026-11-04 — The new Video Editor's module id is `video-studio` (the display name is "Video Editor"). It is a thin wrapper module running Edit Studio's jobs; jobs of projects without a song analysis are filed under it. It's in the Media pack (FFmpeg only).
- 2026-11-04 — Without a song, an edit's length D is the end of its last clip (min 1 s), mirrored in Go and TS. With music, the music range sets D (as in Edit Studio). — The simplest rule that keeps the engine's single time base.
- 2026-11-04 — Composition is descriptor data (`Base`, `Parts`), not code inheritance; variants nest under their base in the sidebar. Bases: Edit Studio → Video Editor, Subtitles → Transcribe (Subtitles runs the same `transcribe.run` engine handler). Other composites list parts only.
- 2026-11-04 — Pop-outs are ordinary Wails windows plus a Go relay event (`windows:relay`); no sockets, no `window.open` (WKWebView doesn't open them without a UI delegate, so same-context portals wouldn't work on macOS). Panels stay live through a generic zustand store bridge (host + replicas, picked values, forwarded actions).
- 2026-11-04 — Window positions are remembered per window key for the session only. — No settings schema change for a cosmetic.
- 2026-11-04 — `ProjectInfo.Flags` (`music`, `music-edit`) so both editor homes can filter and badge projects without loading documents.

- 2026-11-04 — Edit Studio's home lists every project with a song (flag `music`) in its main group, not only analysed ones, so a fresh edit that hasn't finished Setup isn't folded away.
- 2026-11-04 — WebView2 runs with `--disable-backgrounding-occluded-windows`: a pop-out preview often covers the main window, whose clock and audio drive playback; Chromium otherwise stops its frames. (macOS WKWebView has no equivalent switch; keep the main window partly visible there.)
- 2026-11-04 — Integration notes (Phase 10, checked in the real app):
  - **Edit Studio's music layer plugs in through `EditorProfile` slots** (`rail`, `songPanel`, `markersPanel`, `clipChips`, `TimelineTop`, `HeaderEnd`, `useCommands`, `markerSignals`, …). `editor/architecture.test.ts` fails on any import from `src/tools/` except a short allowlist of neutral utilities that still live there (`_kit` DepsGate/accepts, Post Builder's `sourceDrag`/`AddToPostDialog`, the Sequence Editor's `useThumbs`); the list may only shrink.
  - **The editor has no permanent inspector.** Every constituent surface is an `EditorPanel` (`editor/panels.ts`) shown in a ClickIn drawer from the rail or the one-line selection bar, and poppable into a part window (`<moduleId>.panel?panel=<id>`). Panels take no props.
  - **Selection bar and rail never wrap or scroll**: the bar measures itself (`fitChips`) and the rail (`railFit`) overflow into "More…".
  - **The editor store bridge uses one channel for the family** (`editor`, `editor-focus`): a panel popped out from the Video Editor keeps working when the main window switches to Edit Studio. Replica `history` holds placeholders so undo/redo depth renders; replicas load analyses themselves and never submit jobs.
  - **Overlapping replicas** (React StrictMode runs a part window's connect twice) used to restore the real actions over the live forwarders, so pop-out edits stayed local; forwarders now remember what they replaced and dispose restores only its own.
  - **Pop-out preview playback**: the host drives the clock; the replica extrapolates between patches. WebView2 runs with `--disable-backgrounding-occluded-windows` (see above).
  - **Pipeline graph**: wires are WebGL ribbons (bright core + two-falloff halo, shimmer, run pulses) over an SVG hit layer; `WireGL.dispose()` doesn't `loseContext()` (a StrictMode remount on the same canvas painted it white). Graph mode collapses the pipeline list into a "Pipelines ▾" switcher and has one header row. Non-step tools are listed in the store as disabled with a reason (creator tools are `NotAStep`, job-less tools produce nothing the runner can adopt); no runner changes.
  - **Sweep**: file tools share the kit's "Advanced" click-in (`FileToolLayout` `primary`/`advanced`/`advancedSummary`); every repeated tool heading under the shell title was removed; hand-offs use `lib/openTool.ts` so "…(new window)" is offered (Library, Trimmer, Visualizer constituents, Subtitles/Lyric Video → Visualizer). Post Builder slides can be edited in their own window and refresh when it closes. The Visualizer preview pops out (`visualizer.preview`).
  - **Icon guard**: `components/iconNames.test.ts` fails on any literal icon name that isn't registered (several rendered as the fallback box).
  - **End to end**: a Video Editor project with one clip and no song exported to a 4.0 s 1080p H.264 + AAC MP4 through the GPU path, filed under "Video Editor" in the job list.

## Phase 11: Composable everything (2026-11-04; uncommitted for the user's review)

- 2026-11-04 — Ran without a spec review stop: right after testing Phase 10 the user asked to "keep going for the whole app and all the tools in it". SPEC.md was written first as the builders' contract. Phase 10 is still uncommitted on `main` (the user hasn't asked for a commit), so builders work on a temporary branch (`compose/phase11`, whose first commit is the Phase 10 state) and the result is left staged and uncommitted on `main` again.
- 2026-11-04 — **Constituents open inside their host** (`<ToolClickIn>`, `lib/embed.ts`): the constituent's own view in a drawer, preloaded with the host's files, poppable with the same handoff, results back through Use. — The literal form of "constituent tools in click-in menus that can pop out", and it reuses each tool's real UI instead of re-implementing it in the host. Tool views learn they're embedded only through `useToolHandoff`/`useEmbed`.
- 2026-11-04 — **Shared building blocks moved to `blocks/`** (visual designer, Song Map, source grid/drag/thumbs, media thumbs) and **tools never import each other** (a variant may import its base); `src/architecture.test.ts` enforces it app-wide. Cross-tool actions (Add to post) and tool views are registered by `tools/index.ts` and looked up through `lib/toolActions.ts`. — Phase 10 found the editor importing Post Builder and the Sequence Editor and two tools importing the Visualizer's internals (VisualDesigner read the Visualizer's store, so Lyric Video and Subtitles silently shared its selection and playhead).
- 2026-11-04 — `VisualDesigner` takes its selection/playhead/preview part from props (optional), so each host owns its own state.
- 2026-11-04 — **The editor's panel/part/bridge pattern is extracted into `src/workspace/` (`defineWorkspace`)** for every workspace tool; the editor keeps its Phase 10 implementation (working, tested) rather than being ported in the same phase.
- 2026-11-04 — `parts/index.ts` discovers `tools/*/parts.ts` and `tools/*/workspace.ts(x)` with `import.meta.glob`, so parallel builders never conflict on it.
- 2026-11-04 — Descriptor `Parts` gained the new compositions (§3.6). Lyric Video doesn't get `Base: visualizer`: its words render through libass, not the viz engine, so it isn't "the same core with a layer"; it lists the Visualizer as a part.
- 2026-11-04 — Integration notes (Phase 11, checked in the real app):
  - **Click-ins inside a drawer stack over it** (same host area, their own width; closing shows the drawer beneath), and `useClickIn()` inside a drawer addresses the drawer's own host. Builders had flattened nested click-ins into sections or hidden launchers because a nested one closed its parent (one open drawer per host).
  - **Embedded tools render inline** (`ClickInHost mode="inline"`, inherited by the tool's own host) so a tool in a drawer never opens a drawer in a drawer; Esc closes only the innermost click-in.
  - **The studio stage's content fills it** (flex children, `min-height: 0`); Photo Composer's canvas overflowed its selection bar before. Rail captions can be short (`ToolPanel.short`).
  - **Send to** lists Post Builder only as "Add to post…".
  - **Panels that pick files or submit jobs are inline-only** (`poppable: false`): a replica must never submit jobs (Visualizer Source/Analysis/Export, Lyric Video's file panels).
  - **Popping a whole tool out keeps its session** where the document isn't saved to a project: Pipelines saves the draft, Subtitles parks its session in module state for the new window (≤ 60 s old, once).
  - **Big photos in `<img>`**: media URLs answer ≤ 4 MiB per response and an `<img>` never asks for the rest, so Object Eraser and Redact showed only the top of large photos (pre-existing). `lib/wholeImage.ts` reads the file in ranges into a blob URL.
  - **Tool windows take their start-up handoff once per page**: in development StrictMode ran the effect twice, the first take was discarded by its cleanup and the second found nothing, so windows opened from a click-in (and Phase 10's "Edit in its own window") came up empty.
  - **Lyric Video's song player is a compact transport** (`MediaPlayer compact`): the timeline under it already shows the waveform.
  - **Deviations from SPEC §5**: Visualizer and Lyric Video keep their file/job panels inline-only; Post Builder adds a Trim panel (the clip trim control had no other home); the Video Editor's Clean audio is offered on video clips (there are no audio-only clips); Upscale/Clean audio also appear in Edit Studio (shared selection bar); Clipboard History's "Open in Dev Utilities" is a toolbar action on the selected item (one drawer id per host).
- 2026-11-04 — **Phase 11 follow-ups** (SPEC §12; uncommitted, unstaged on `main`; Phases 10 + 11 are on branch `phase-10-11` and staged):
  - **The editor runs on `src/workspace/`** (`defineEditorWorkspace`); `editor/panels.ts`, the editor's own part definitions and bridge host are gone. `WorkspaceSpec` gained optional `extraBridges`, `isHosting`, `wrap`, `onConnect`, `panelTip` (the editor needs a second channel and starts hosting at project id, not at load). Ids and channels are unchanged, so open pop-outs keep working.
  - **Subtitles, Lyric Video and the Visualizer reopen the last session/source after a restart** (module state: `subtitles-last` ≤ 1 MiB, `lyric-video.session` ≤ 56 KB, the Visualizer's `lastSource` ≤ 16 KB inside its 64 KB record). A handoff wins, a missing file drops the record, replicas and embedded views never restore or save, once per page. Undo history isn't kept. A restored Visualizer source loads a cached analysis or waits for Analyze; it never starts one.
  - **Subtitles' bridge mirrors `editorView`** (cues + undo/redo counts), not the history.
  - **Photo Composer**: a layer's name follows Use unless the user renamed it (one undo step). **Pop-outs follow drags live** through a throttled (33 ms) bridged copy of the live document; no undo steps or autosaves during a drag. **Post Builder** pan is live and recorded once on release; its undo survives reloads of the same post (a changed reload is one more undo step), and leaving the tool keeps the post in memory.
  - **`components/FileList` shows file names** (path in the tooltip) everywhere. **Downloader** rows use the kit's `FileActions` (Send to); Pipelines run files get "(new window)" entries. Vault entries and chat attachments get no Send to (decrypted copies would leave the vault's rules).
  - **Photo Composer keeps its editable canvas while the Canvas window is open** (`WorkspacePreview.mirror` → `PartFrame keepWhileOut`, a small "Also in its own window" chip). The popped-out canvas is a read-only mirror, so replacing the main canvas with a placeholder left nowhere to edit (found in QA). The mirror follows drags live.
- 2026-11-04 — **Phase 12 (Documents) started** on the user's "ok keep going" right after the draft spec was presented, taking the recommended answers to its open questions (SPEC §11). Like Phases 10–11 it is left uncommitted on `main`.
- 2026-11-04 — **Phase 12 (Documents) built** (uncommitted, unstaged on `main`), checked in the sandbox app with the real tools: the Documents pack installs Pandoc 3.13, Typst 0.15.1 and monolith 2.12.0 (Windows digests and sizes confirmed); md → docx/pdf (TOC)/html/gfm/typst/odt/rtf, html → epub/docx and docx → md all work, nothing is written next to the inputs; example.com archives with and without Render JavaScript + PDF, and no headless Edge is left running.
  - The new pack's id is `docs` (the OCR pack already had id `documents`); the OCR pack is renamed "Text recognition" so the setup screen doesn't show two "Documents" packs. The download is ~64 MB on macOS, ~71 MB on Windows.
  - `ArchiveSpec` parts gained `Raw` (monolith ships bare binaries); `.tar.xz` extraction uses `github.com/ulikunitz/xz`; Pandoc's macOS symlinks are skipped and only `bin/pandoc` is installed. Pandoc's `MaxBytes` is 400 MiB (`pandoc.exe` unpacks to 239 MB).
  - Margins go through a `--metadata-file` (`-V` can't build Typst's margin map); `TYPST_FONT_PATHS` isn't set (`media.Fonts()` returns family names, not folders); extracted media folders sit next to the output but aren't registered (`core.NewOutput` rejects folders). Document Converter's `Requires` lists Typst too, so the whole pack is needed even for non-PDF targets.
  - PDF inputs can't reach the converter by drop (drop routing filters by accepted extensions); a handed-off PDF gets an OCR click-in. "Compress" on PDF results opens the PDF Toolkit without a preset (`Handoff` has no action field).
  - Web Archiver: Edge before Chrome on Windows, Chrome before Edge on macOS; the DOM dump goes through `core/proc`'s line callback; the host is resolved at Run and private results are refused unless `AllowLocal` (a public site redirecting to a private address can't be stopped); `--no-pdf-header-footer` on PDFs.
- 2026-11-04 — **Undo history survives whole-tool pop-outs and Bring back** (`lib/parkedHistory.ts`): parked in module state (≤ 60 s, ≤ 4 MiB, oldest steps dropped first), taken once per page into an empty history of the same document; tool windows park debounced (400 ms) after each change, which also covers closing with X. Editor family, Photo Composer, Post Builder, Pipelines; Subtitles keeps its own session park.
- 2026-11-04 — **Polish after Phase 12** (uncommitted):
  - **File tools keep their input list across navigation** (`tools/_kit/fileInputsStore.ts`, in memory per window; embedded instances keyed separately, last 20 kept); the test setup resets it after each test.
  - **`Handoff.action`** (tool-defined, unknown values ignored) through `openTool`/`openToolItems`, `ToolClickIn action=` and pop-outs; read with `useHandoffAction` (peeks, so it works next to `useFileInputs`). The PDF Toolkit honours it; the Document Converter's PDF results open it on Compress.
  - **Documents templates:** "Paper to archive" stays as it was; its Word branch is a separate **"Paper to Word"** template (OCR text → .docx), because the template model has no optional steps and adding a default step would make the old template need the Documents pack. New **"Archive a reading list"** (links → Web Archiver → EPUB).
- 2026-11-04 — **Polish pass** (SPEC §13; uncommitted), from the user's Pipelines screenshot ("this border is not needed since the entire page is in it… as compact as it can be… as spacious as it can be"):
  - **One header row:** `ToolHeader` portals tool headers into the shell's top bar (and tool windows'); every workspace tool and the editor lost their second 44 px row. With a header present, Search is an icon and the composition chips condense into one icon menu ("Uses"/"Related"). Per-tool header containers were removed so primary actions keep their labels on normal windows.
  - The workspace CSS referenced an undefined `--border` token, so its dividers never rendered; they use `--line` now.
  - Pipelines: no outer card, "Edit | Runs" switch, edge-to-edge graph, flush palette, one-line bottom bar. Settings: no repeated title, full width, tool packs as expandable rows, two columns above 880 px. Kit tools: one-line drop zone ("Drop files here" + Add files…), tagline only when empty, run bar pinned under a divider, flat lists. Custom tools: full-area empty drop targets (Trimmer, Redact, Object Eraser), flush PDF action rail, headers through `ToolHeader`. Workspace bodies: stages edge to edge, compact side columns, one-line CTAs, a missing-media state in Post Builder. Primitives: thinner drop zones, empty states, banners, file lists and click-in rows without borders; job tray 28 px.
  - `DepsGate` shows one banner naming what's missing with the pack buttons when everything is simply not installed (Local Chat showed buttons + a banner + an empty state saying the same thing).
- 2026-11-04 — **Phase 14 built** (approved; uncommitted, unstaged). Checked in the sandbox app: the pipeline catalog lists every sidebar tool as an automatic step; tools dragged from the palette onto the graph add wired steps; a Document Converter → Dev Utilities Checksums run, a Photo Composer "Fill a template" run (rendered headless by the main window) and a Video Editor "Assemble a video" run (crossfade, title, fit-blur) all produced correct files; an in-app drop on a DropZone adds the file.
  - Builder decisions kept as reported: job-less tools are steps through `core.StepProvider`; Local Chat's step is the built-in `llm-chat` (alias `pipelines.chat`); "Run another pipeline" waits for its sub-run inside `PrepareStep`; the clipboard trigger runs only after the recorder stored a copy; Object Eraser's automatic mode uses saved masks (same size or aspect); Post Builder "Make a post" deletes the project it made when it fails; the render host announces itself and render steps wait without it; "Cut to the beat" builds in the webview, then Go renders; slots default to every visible photo layer; Library Forget is deferred 6 s with Undo (no restore API); disabled buttons use `aria-disabled` (a test shim makes `button.disabled` report it); the composition menu shows its label only when the top bar has ≥ 1150 px; header secondaries collapse by the slot's width.
  - Found in QA: Dev Utilities had no `OutputSubdir`, so its new steps failed with an empty output dir; it writes to `<library>/Dev Utilities/` now. The sidebar's Pinned/Recent groups rendered variants nested; they don't now.
  - Left: drags don't cross windows; native drag-out to Finder/Explorer is a follow-up; `pipelines/catalogFixture.ts` is a hand mirror of the Go catalog (the Go proof test guards the real one); no slot UI beyond the per-layer toggle; Clipboard settings button doesn't scroll to its section.
- 2026-11-04 — **Phase 15** (the user's sequence: greyed-out file transfer → ideate workflows → tools for them → a pipeline for each; no separate review stop). Local File Transfer is a placeholder (`lan-share`) whose description asks to message Nicole; the listener rule is unchanged.
  - **Text to Speech:** Kokoro int8 via `kokoro-onnx` (sidecar +~10 MB of wheels: kokoro-onnx, espeakng-loader, phonemizer; torch/onnxruntime unchanged and still with macOS arm64 wheels), model 92 MB + voices 28 MB pinned by sha; English/Spanish/French/Hindi/Italian/Portuguese voices only (Japanese/Chinese need misaki); FFmpeg always required (mp3 default); pauses scale with speed; files over 8 MB refused. Changing the sidecar makes installed engines "outdated" until updated (the pack install did it in the sandbox).
  - **Scene Splitter** scores every frame (motion = mean in-scene score), merges scenes under the minimum, stream-copies when a cut is within 80 ms of a keyframe, refuses > 500 scenes; its vars are `{scene}`/`{scene_total}` (`{n}` is the built-in item number). **GIF:** two-pass palette, ≤ 30 s, ≤ 50 MB; the sheet always spans the whole video.
  - **Silence Cutter:** audio joins crossfade; video is trim/concat with micro fades, always re-encoded to MP4; no padding at file edges; cuts < 20 ms dropped. **Image Batch:** WebP and text watermarks need FFmpeg (resolved lazily; the Image pack lists no FFmpeg); metadata is kept only JPEG→JPEG with orientation reset. **Organizer** is built in (no required deps; ExifTool recommended), one job per batch, look-alike clusters greedy against each cluster's best photo, a brightness guard against flat images.
  - Checked in the sandbox app: each new tool ran on a real file with correct output (see the Phase 15 summary).
  - **Templates:** all 14 workflows are built-in templates; `PipelineTemplate.Group` ("Practical" / "Just cool") sorts all 27 in the gallery. Gaps found: a step reads one source, so `podcast-polish` doesn't zip; `highlight-reel`'s empty song only fails at run time (the step carries a note). Fixed at integration: `narrated-slideshow` couldn't pass the voice to the slideshow, so Text to Speech now outputs a `{speech_file}` variable and the slideshow's music bed is `{speech_file}`.
  - **The workflows also arrive as saved pipelines** (`tools/pipelines/seedWorkflows.ts`): the first time Pipelines opens in the main window, each workflow template not already saved is saved once (module-state flag `pipelines.seeded-workflows`), so they're in the pipeline picker to switch between; deleted ones don't come back. — "make all the pipelines i can switch between".
  - Checked end to end in the sandbox: "Read it to me" (example.com → page → text → speech → loudness-cleaned MP3) and "Reaction GIF" (a clip → burned-in subtitles → a 75-frame GIF with the words on it).
- 2026-11-04 — **Runs show as a graph by default** ("show pipeline runs as graph by default but switchable to list"): `RunGraph` draws the run's step snapshot with the editor's nodes and wires, read-only — per-step counts (done, running, waiting, needs you, failed, skipped), progress, first error, file counts; wires flow while running, dim where nothing has passed; a node click lists its cells with draggable files and Continue/Skip. Graph | List (List = the old table) is remembered. A chain too wide for the panel at a readable zoom wraps into rows (`wrapRunGraph`), and the graph area is flush (one divider, no frame).
- 2026-11-04 — **Step options never scroll sideways** (the user's screenshot of a horizontal scrollbar in Step): the Step panel is a size container; editor rows put the label above the control under 460 px, choice rows (radiogroups) wrap downwards, selects and inputs cap at the panel width, and wide grids (table fields) wrap to two columns.
- 2026-11-04 — **Phase 13 (Local File Transfer) drafted in SPEC.md, not built**: the user asked for it ("it should be able to do local file transfer actually…"), which needs the "no network listeners" rule amended. The draft proposes the exact amendment and waits for "approved" (CLAUDE.md workflow step 2). Phase 15's spec is archived in `docs/specs/phase-15.md`.
- 2026-11-04 — **Phase 16: parameters as inputs + a colour system** (the user: "expand on the parameters that each tool in the pipeline editor can take as inputs… show as inputs on the left of different colors… add a color system. orange can be input"). Spec in `docs/specs/phase-16.md`, built without a review stop because the user asked for it directly and it changes no app rule.
  - **A wire into a parameter is a bind, not a template string**: `PipelineStep.Binds` (option pointer → variable), applied by the runner to a copy of the options before `PrepareStep`, converting to the option's own JSON type. That makes every scalar option of every module wirable with no module changes, where `{vars}` only work in the option strings a module lists in `Templates`. An empty variable keeps the option's own value, so a wire never blanks a setting.
  - **"orange = input"** became: files are orange (`--type-files`), the stream every step takes in, and every file wire is orange. Media kind stopped colouring wires (it borrowed Edit Studio's lane colours); it's in the port label instead. Single values get their own colours (text mint, number sky, on/off violet, choice periwinkle, colour pink, a file path light orange). Choice isn't yellow so it can't be mistaken for a warning.
  - **Parameters come from the defaults**: every scalar leaf of a step type's defaults JSON is a parameter (`pipelines/params.ts deriveParams`), refined by the step editor's `params` overrides. A new option shows up on its own; the test makes each visible one carry a deliberate label.
  - **Run parameters** (`Pipeline.Params`) are asked at start and become variables; triggered runs use the defaults.
- 2026-11-04 — **Phase 13 approved** ("approved"). CLAUDE.md's listener rule is amended exactly as SPEC §0 proposed. Foundation choices:
  - Local File Transfer keeps its settings in `<support>/lanshare/settings.json` next to `devices.json`, not in the settings DB: they're read by `core/lan` (which can't depend on the settings service's typed groups) and nothing else uses them.
  - The send protocol lives in `core/lan` (`Runtime.Send`, with the pinned client); the `lan-share` job only expands folders, resolves the PIN ref and reports progress. Keeps every byte of protocol in one package with its tests.
  - The pre-existing placeholder list is now empty (`placeholders.Descriptors()` returns none).
- 2026-11-04 — **Receive jobs skip the job queue** (`Descriptor.Immediate`): a `lan-receive` job starts at once even when the parallel-job limit is reached, because the sender's uploads idle out after 60 s while it waits. They do no CPU work worth limiting.
- 2026-11-04 — **Run graph polish after Phase 16 QA**: a step whose parameters are wired to another step's values is laid out to the right of it (auto layout and Tidy up), so value wires never loop backwards; the Input node's file port is just "Files"; Text to Speech's variable is "Spoken file".
- 2026-11-04 — **Phase 13 integration fixes** (found in the two-instance sandbox QA):
  - `api.Emitter.Emit` has a value receiver, so `emitter.Emit` taken as a method value at start-up copied the Emitter before its App was set and every `lanshare:*` event was dropped (prompts never appeared, the sender timed out after 60 s). main.go passes a closure instead.
  - Devices are reached at their best address: a home-network IPv4 address seen in the last 2 minutes beats a Tailscale-range one, which beats IPv6 (a stored IPv6 link-local address has no interface zone and can't be dialled from another computer). "Receiving on …" shows the same best address first.
  - Device-row drops go through a custom drop-target registry (`lib/dropTargets.ts`) that the shell's drop routing asks first, for OS drops and in-app drags alike, instead of the view listening to `app:files-dropped` and de-duplicating the hand-off.
  - `SetReceiveDir` is a package function, not a service method, so it stays out of the bindings.
  - Verified on one Windows machine with two sandbox instances (the second fell back to a random port): pairing with matching codes, a 20 MB + nested Unicode folder sent and received byte-identical after Accept, auto-accept from a paired device with no prompt, a text message, and no Toolbox socket left after turning receiving off.
- 2026-11-05 — **Phase 17: Compress to Size** (the user: "build a new tool like compress anything … specify under what size you want the file to be … or write what it's for like Discord … and just know the file size limits"). Spec in `docs/specs/phase-17.md`, built without a review stop because the user asked for it directly and it changes no app rule. Left uncommitted on `main` like Phases 10–16 (builders worked from a temporary snapshot branch `compose/phase17`; their diffs are applied unstaged).
  - **Sizes are decimal MB** (1 MB = 1,000,000 bytes) everywhere, which is conservative against services that count MiB. Runs aim at 97% of the limit and measure the real file; over the limit → up to 3 attempts, then the job fails saying how small it got (a pipeline item then stops instead of carrying a file that won't send).
  - **Target limits are frozen data** (`modules/compress/targets.go`, checked 2026-11): Discord's free limit is 20 MB (raised from 10 MB in Aug 2026); Nitro is listed at 500 MB though some summaries say 1 GB; Bluesky 2 MB photos / 300 MB video; email limits are given as the file size that survives base64 (Gmail 18 MB of 25, Outlook/iCloud 14 MB of 20).
  - **A file that already fits is copied unchanged** into `<library>/Compressed/` so pipeline steps always produce a file.
  - **"p" means the short side** (a portrait 1080×1920 at 720p becomes 720×1280).
  - **Photos drop metadata** by being re-encoded; `KeepMetadata` applies to video/audio only.
  - Not in v1: folders, splitting PDFs/other files, AV1.
- 2026-11-05 — **Stuck "Drop files" overlay fixed** (the user: "this showed up and i cant get rid of it"). On Windows the Wails runtime ignores the `dragleave` of an OS file drag that leaves the window (`relatedTarget === null`, a rule meant for macOS/Linux), so `file-drop-target-active` stayed on `#app-root` and the full-window hint stayed up until the next drop. `installInAppDrops` now clears every marked element when an OS drag leaves a WebView2 window, and on the next `pointermove`/`pointerdown` (pointer events never fire during a drag), which also covers a cancelled drag. Reproduced and verified in the sandbox with CDP `Input.dispatchDragEvent`.
- 2026-11-05 — **Phase 18 (Focus Lock + pipeline timing) drafted in SPEC.md, not built.** Nicole's spec was reconciled with the code: 25 mismatches are listed in SPEC.md §R. The biggest:
  - runs need at least one input today, so runs without files are added;
  - `{date}`/`{time}` already exist, so only `{weekday}` is new;
  - zero-job cells already complete, so no no-op job is needed;
  - the snapshot uses `NtQuerySystemInformation`, not Toolhelp;
  - feature error codes live in their package.

  The Phase 13 spec moved to `docs/specs/phase-13.md`. The CLAUDE.md rule amendment (§0) waits for approval; on approval the §R items are recorded here as decisions.
- 2026-11-05 — **Phase 18 approved** (the user: "1. yes, 2. mac is not primary machine. windows is. but tbh this is to be cross-platform, though if something cant be done on one, we just call out what cant be done and do it on the other one anyway. 3. yes. 4. open apps should close. approved"). The CLAUDE.md App and Safety rules are amended as SPEC §0 proposed. CLAUDE.md's "primary machine" line now says Windows, with tools cross-platform. Decisions:
  - **macOS enforcement is in this phase** (it was a non-goal): `platform_darwin.go`, no cgo. SPEC §1.7 lists what differs; the UI names the gaps:
    - children of `launchd` (Dock/Finder launches) can't inherit an allowance;
    - no icons, and windowed apps are guessed;
    - polite quit uses osascript and needs the Automation prompt once per app.
  - **The SPEC §R reconciliation stands as written:**
    - runs without files;
    - only `{weekday}` is new;
    - Wait and Focus wait are zero-job cells;
    - Wait is an ordinary built-in using `StepRequest.Until`;
    - `ErrWaitingUntil(message, hint, until)` with `AppError.Until`;
    - `focus_*` codes in `core/focus`;
    - migration 0008;
    - `focus.Store` implemented by `store.DB.FocusStore()` (an adapter, so `*DB` doesn't grow generic method names like `Profiles`);
    - the NtQuerySystemInformation snapshot;
    - wake via `events.Common.SystemDidWake` (both OSes) instead of the Windows APM events;
    - `Runner.WakeTimeWaits` and `OnRunFinished`, `Engine.Subscribe`;
    - `Session.Launched`;
    - templates 29–32;
    - `focusSpans` in `editorModel.ts`;
    - Focus built in;
    - hotkey `focusStart`;
    - `ShouldQuit`;
    - the scoped E2E test;
    - dry run forced by a sandbox support dir;
    - Continue now on time waits;
    - Always allowed snapshotted;
    - the Windows extras list;
    - the in-repo `.lnk` parser;
    - `windows.CreateProcess` for minimized launches.
  - **Polling budget, measured on the Windows PC:** an `NtQuerySystemInformation(SystemProcessInformation)` snapshot of 359 processes takes 4.5 ms. Toolhelp32 takes 8.3 ms and EnumProcesses 6.0 ms. `SystemBasicProcessInformation` (class 252) isn't available on 22621. Paths for all 359 take 4.9 ms (220 readable). Polling at 250 ms would cost 1.8% of a core, against the 0.5% target. So the default poll is 1 s (range 250–2000 ms), and on Windows a `SetWinEventHook(EVENT_OBJECT_SHOW)` kick ticks at once: windowed launches are stopped as their window appears, windowless ones within a second. On macOS (no kicks) the engine polls at most every 500 ms.
  - **`launch_failed` lives in `modules/pipelines`, not `core/proc`.** `core/proc` stays free of `core` imports; `proc.Launch` returns plain errors (`*ExitedEarlyError` for an early non-zero exit).
  - **`HotkeyFocusStart` is declared in Wave 0 but added to `HotkeyActions` by WP-S1**, together with the desktop hotkey test it changes.
- **2026-11-05: Commits are back on.** The user said "commit everything and continue working". The staged rounds went in as one commit (its tree is exactly the old `phase-10-11` branch, whose 50 commits were then recorded on main with an `-s ours` merge so their history isn't lost), and the unstaged rounds (Phases 13–17, the drop fix, Phase 18 Wave 0) as a second. Root `shots/` (QA screenshots) is now ignored. Builders commit on their worktree branches again and the architect merges them.
- **2026-11-05: Two more frozen seams before Wave 1.** `focus.BroadFolder(path) bool` (WP-F1 implements the §1.3/§1.7 list; WP-F2's install-root guess uses it to fall back to an exe rule) and stub `AppPicker`/`AppIcon` components exported from `blocks/app-picker/index.ts` (WP-U1 implements them; WP-U2's Open in app step imports them), so the parallel packages compile against each other.
- **2026-11-05: Phase 18 Wave 1 merged (F1, F2, T1, O1, U1, U2).** Choices the builders made where SPEC.md was silent, accepted at review:
  - **Engine (F1):**
    - every terminate or close passes a last-line check first: never in a dry run or learn mode, never another session, PID 0, Toolbox or its descendants, the OS folder, the Windows extras, or anything outside `Options.Scope`;
    - the first tick treats running processes as `existing` (OnStart applies), and a resumed session never acts on them;
    - a time end sets `EndedAt = EndsAt`;
    - at Strict, `RequestWeaken` for end/allow/quit returns a conflict, so only Emergency unlock is offered; at Soft and Firm, Emergency costs the same as End;
    - repeating a request keeps its running countdown;
    - the engine's phrase check is lenient (case, spacing, curly apostrophes), while the dialog checks exactly, so a typed phrase the dialog accepts is never refused;
    - `Extend` clamps to 12 h from the start;
    - failed stops are logged once per program per session;
    - the macOS broad-folder list (§1.7 gives none) is `broadMac` in `policy.go`: `/`, `/Applications`, `/System`, `/Library`, `/Users`, `/Volumes`, `/usr`, `/opt`, `/private`, …, plus `~` and its Applications, Library, Desktop, Downloads and Documents;
    - the engine assigns IDs to profiles and rules saved with an empty ID.
  - **Focus step and catalog (F2):**
    - Focus wait follows the session's current `EndsAt`, so an extension moves it (it ignores `req.Until`);
    - the install-root rule goes up exactly one level;
    - the Studio suggestion is a service method (`StudioSuggestion`);
    - `JobOptions.Carry` carries the run's files with their roles through the job.
  - **Runner (T1):**
    - `OnRunFinished` hooks run on a tracked goroutine, not the loop, so a hook may call back into the runner;
    - a schedule counts from the moment it's saved (enabling at 9:40 never fires 9:30);
    - a timer or the 30 s tick may fire a slot up to 90 s late even with catch-up 0;
    - days and times are normalised on save;
    - a duplicated pipeline's schedule is off;
    - `{file}`/`{files}` are allowed in templated `/args` pointers (Open in app) and still refused elsewhere.
  - **Open in app (O1):**
    - an exit 0 within 2 s counts as a single-instance hand-off (success);
    - macOS launches with `open -a` and has no PID, so closing goes by bundle path;
    - launches are remembered in memory only (13 h) and not across restarts;
    - the architect added `Launcher.Current` so close-when-focus-ends arms from the real state, and `CloseOpened` at shutdown.
  - **UI (U1, U2):**
    - a Focus step's profile is a text parameter, because choices must be a fixed list;
    - the span band covers every step from the start to its wait;
    - the pipeline list refetches once a minute while a schedule is on, because the runner doesn't emit when "next" simply passes.
  - **The resume toast has no State field.** The shell infers it: on the first state after launch, an active session that started before the app did.
- **2026-11-05: Phase 18 Wave 2 merged (S1 shell/tray/hotkey/quit, P1 templates).**
  - **Quit gate:**
    - `ShouldQuit` ignores the `RequestWeaken("quit")` error, so at Strict the quit is still refused and Focus opens for Emergency unlock;
    - once the engine sets `QuitReleased` after a refused quit, the shell quits;
    - tray and hotkey starts use `LastProfileID`, `LastMinutes` (50 if unset) and `DefaultStrength`, because Settings keeps no last strength.
  - **macOS gap (open issue):** Wails exposes no shutdown or log-out signal on macOS, so a log-out during a real session meets the quit friction. Windows uses `GetSystemMetrics(SM_SHUTTINGDOWN)` and is never blocked.
  - **Resume toast:** shown once per page when the first loaded state has an active session that started before the page did.
  - **Templates:**
    - Morning deep work ships with its schedule off, its times filled in, and no profile;
    - 29–31 need no packs;
    - the template shape test allows a Focus start first step and an Open in app last step.
  - **Open in app:** a step with a problem still says it takes no files, so the runner doesn't add a "needs files" problem next to "Pick an app".
- **2026-11-05: Phase 18 sandbox QA (dry run).**
  - **Engine and pipelines:**
    - The engine reported `dryRun: true` before any session was started.
    - A firm session ran with its friction dialog, phrase check and 30 s countdown; Confirm ended it.
    - Pomodoro ×4 ran end to end with 1-minute rounds and a test profile: start → session → wait ends with the session → Wait 1 min → next start, on time.
  - **Shell:**
    - The top-bar pill, the sidebar dot and the "Would stop …" toasts appeared.
    - Layouts checked at 1180×720 and 960×600.
  - **CPU (acceptance 6):** the Go process used 31 ms of CPU in 60 s with a session on (0.05% of a core).
  - **Fixed from QA:**
    - a band whose length is bound to a run parameter is unlabelled (it showed the default);
    - a dry run's ended line says "would have stopped";
    - a run without files counts steps in the runs list.
  - **Not run here, against the safety rule:** acceptance 2–4 need a real (non-dry-run) session, which CLAUDE.md forbids while developing. Their logic is covered by the engine's tests, the scoped real-platform E2E test and the dry-run QA. They are listed for the user with 1 and 5.
- **2026-11-05: The macOS log-out gap is closed (unverified on a Mac).** Wails calls `ShouldQuit` synchronously from `applicationShouldTerminate:`. While that runs, AppKit's current Apple event is the `quit` event, and its `kAEQuitReason` attribute says log-out, restart or shut down. A Cmd+Q or tray Quit carries no reason. `desktop/shutdown_darwin.go` (cgo, Objective-C) reads it, so a log-out is never refused. A cgo-less build falls back to the old behaviour. It couldn't be compiled here (no macOS C toolchain on the Windows PC), so the first Mac build must check it.
- **2026-11-05: Step parameters follow the options.** `StepUI.relevant(options, pointer)` leaves options off the node and panel when they don't matter, unless they're wired:
  - a Focus wait or end shows none;
  - a start or Wait shows minutes or a time, depending on the mode.
- **2026-11-05: Phase 18 audit fixes.** An audit of SPEC §1–§6 against the code found 9 gaps and 8 bugs, all now fixed with tests. Choices made along the way:
  - **Wildcard rules:** a folder rule is refused when its `*` segment is exactly `*`, or when its parent is a broad folder and the segment has fewer than 8 fixed characters. So `WindowsApps\Microsoft.WindowsTerminal_*` stays valid, while `C:\*`, `%ProgramFiles%\*` and `WindowsApps\Foo*` are refused.
  - **"Until" starts after their time:** with a session on, the step counts as reached (no extension; files pass through). With no session, tomorrow's time is used only if it's within 12 h; otherwise the step fails with a clear message.
  - **Closing windows:** WM_CLOSE goes only to unowned windows. Tool windows aren't filtered, because the spec doesn't ask for it.
  - **macOS polite closes** run off the tick (at most 4 at a time, joined on Stop), and one request is shared per bundle. Only the app's own executable in `Contents/MacOS` counts as windowed.
  - **The end-early dialog** hides on Esc or a backdrop click. Only Cancel calls `CancelWeaken`, and "Ending early in 0:23 · Show" reopens it.
  - **`subscribeFocus`** is reference-counted.
  - **The engine starts before the runner** in `main.go`.
- **2026-11-06: Result actions are reachable again.** Phase 14 made Reveal and Open hover-only, but the rule only showed them inside `[data-result-row]`. Result bars that aren't rows hid them for good: Object Eraser, `LastExport` (Photo Composer, Video/Edit Studio, Post Builder), and the Lyric Video, Subtitles and Visualizer results.
  - **Rows only:** `FileActions` hides them only inside a result row. Everywhere else they always show.
  - **Save a copy…:** a new `LibraryService.SaveCopy(outputID, path)` shows a save dialog and copies the file atomically. It never overwrites the source, and the library copy stays. It applies to library outputs, or to paths inside the library or support dir.
  - **Announced jobs:** `announceWhenDone(jobId)` (`state/jobs`) gets the completion toast even while the tool is on screen. Edit Studio's SRT and marker exports use it, because they show no result of their own.
  - **Smaller fixes:**
    - `LastExport` takes an `extra` slot, which Post Builder uses for Open folder.
    - The Downloader button says "Downloads folder" again.
    - Object Eraser names the library folder it saved to.
- **2026-11-06: Phase 19 approved and Wave 0 laid down.** The spec's defaults stand: no prompted generation (Q1), the Library rebuilt rather than a separate Artifacts tool (Q2), Delete goes to the trash (Q3), 8192 px / 40 MP (Q4), mouse pressure simulation (Q5), ORA (Q6), the bespoke design language for Paint+ only (Q9), 16:9 as both the layout target and the preset order (Q10), and all four importers (Q11).
  - **Contract changes made in Wave 0:**
    - `LibraryService.Folders()` returns the root `LibraryFolder` with `Children` rather than a slice, so the root's counts come along.
    - `Descriptor.Quiet` is mirrored onto each job snapshot as `Job.quiet`, since hidden modules aren't in the frontend's module list. Both fields are `omitempty`, so existing fixtures stay valid.
    - `ListDir` returns `LibraryListing{Entries, Truncated}`.
    - `PaintService.AIResult(jobID, index)` gives every Dissolve pass; `AIResultInfo` has no file list.
  - **Packs:** the Image pack now includes `matte-select` (SAM 2.1 tiny) for Select object. It is shared with Music edits, and components already appear in several packs (the engine does).
  - **Licences checked against primary sources (Wave 0 spike d):**
    - **MyPaint brushes:** CC0, every pack, per `Licenses.dep5`.
    - **Krita default brush tips:** CC BY 3.0, per `krita/data/README`, crediting David Revoy and the Blender Foundation.
    - **David Revoy's Krita packs:** CC0, per the article bodies. His site footer says CC BY 4.0 with "AI derivation prohibited", so he is credited and his brushes are never used as training data.
    - **Not bundled:** Krita's other patterns (no licence file) and its DITH patterns (CC BY-SA 4.0, kept out to avoid ShareAlike on a modified set).
  - **Model origins checked (spike e):** LaMa big-lama (Places-Challenge, Apache-2.0), MI-GAN (Places2, MIT), BiRefNet (photo segmentation and matting sets, MIT), SAM 2.1 (SA-1B licensed photos + SA-V + internal licensed video, Apache-2.0) and Real-ESRGAN x4plus (DIV2K/Flickr2K/OST, BSD-3). None is prompt-driven or trained on artwork.
    - The Real-ESRGAN anime model's training data isn't documented, so the Lab never uses it.
    - The IS-Net general-use weights have no stated licence or data; Select subject prefers BiRefNet presets.
    - The text is in `modules/paint/origins.go`.
  - **Spikes not run here:**
    - **(a) Pen pressure in WebView2** needs a pen on this PC, which a session can't use. P1 builds velocity pressure as the fallback, and the user checks real pressure at first use (acceptance 1).
    - **(b) Dab throughput** is measured by P1 in PaintLab.
    - **(c) MI-GAN/LaMa crop timings** are measured by P4 with the installed engine.
- **2026-11-06: Phase 19 Wave 1, Go side merged (P3, P4, L1).**
  - **Paint+ export:**
    - A frontend-flattened render goes to `<tmp>/paint/flat-<id>.png` and the job options hold `file:<path>`, so no multi-MB PNG lands in the DB. Such a job can't be retried after the file is gone.
    - JPG of a transparent canvas is refused ("background required").
    - Outputs are capped at 16384 px a side and 100 MP.
    - ORA keeps clipping as a `paintplus-clip` attribute.
  - **Paint+ tiles:**
    - Edge tiles are stored cropped (the frontend must accept tiles smaller than 512 px).
    - `saveDoc` keeps the stored `Source` whatever the client sends.
    - A step job is told from an export by its `action` key.
  - **Overlay/dissolve steps:**
    - Overlay composites without the project background.
    - Dissolve masks are binary and stretched to the photo.
    - Outputs are `<stem> painted.png` / `<stem> dissolved.png`.
  - **Lab crops:**
    - They never go in job options: `submitAI` parks them in memory under a token, and `Run` writes them to `<tmp>/paint/<jobID>/`.
    - Results are re-readable by index (the Generations strip re-reads passes); the spec said read-once.
    - Directories are pruned on failure/cancel, after an hour, and at start.
    - Enhance input is capped at 1.5 MP.
  - **New pack component `upscale-photo`** (Real-ESRGAN x4plus CPU model, 67 MB, in the Image pack) is what Enhance needs. The `upscaler` component is upscayl-bin, which Paint+ doesn't use. `upscale.Module` is now a `ModelProvider` for the `photo` preset only, fetched through `paint.prefetch`.
  - **Fill readiness:** Fill is ready with either inpaint model. MI-GAN (Fast) has no pack component; it's fetched by Object Eraser on first Fast use, as before.
  - **SAM 2.1 select:** ≈12.5 s for the first call (load + embedding), then 47 ms per extra click on the same image.
  - **Library:**
    - Cursors are tied to their sort.
    - `Chain` follows the newest same-tool child.
    - `Rename` keeps the extension unless one with a letter is typed, and refuses Windows device names.
    - `Trash` only takes regular files inside the library, refuses paths over 259 characters on Windows, and uses `FOF_WANTNUKEWARNING` (a file too big for the bin prompts instead of being deleted).
    - `core/trash`'s macOS cgo code has not been compiled yet (first Mac build).
- **2026-11-06: Phase 19 integration.**
  - **Lab devices (user request mid-build):** each Lab tool is an Ableton-style device: knobs/switches, Seed (lock/re-roll) and Rand with back/forward and per-control locks. Saved variants live in the user brush set `lab-devices`. `LabParam` gained the optional fields `rand`/`unit`/`curve` (SPEC §1.4.0).
  - **Bugs found in the real app and fixed:**
    - The editor canvas kept the default 300×150 drawing buffer, so every stroke was a blocky staircase. The engine now sizes it in `setViewport`.
    - Zoomed-out views now use a mipmapped composite.
    - Growth's leaves defaulted to the current (thin) brush and used gamma-expanded colours. They now default to the oak leaf tip with a "Leaf size" control, in sRGB.
    - Device choice groups overlapped the knobs; each choice now takes its own row.
    - The gallery's preset shapes spilled over their labels.
  - **Brush quality:** after the I2 pass (PaintLab over every preset on the real GPU), MyPaint `opaque` maps to flow, not an opacity cap, and fine MyPaint brushes are raised to ≥ 6 px (noted in `fidelity`).
  - **Known weak spots:** Watercolour has no real wet-edge pooling; Wash and Glaze are pale.
  - **Paper texture:** an undoable grain fill on a locked "Paper" layer.
  - **Not verified on this PC:**
    - real pen pressure/tilt and touch gestures (CDP only sends synthetic events);
    - the perception tools end to end (no engine models in the sandbox);
    - PNG/ORA export from the UI and Studio mode at 4K. These are covered by unit tests only.
- **2026-11-06: Post Builder slide thumbnails and Sources → From Library.**
  - **Black slide thumbnails:** `FramedMedia` reset its measured size in a `[url]` effect, and a small data-URL thumbnail could finish loading before that effect ran, so the picture stayed at `opacity: 0`. The size is now stored with its URL (no reset effect), and an image already decoded at mount is measured directly.
  - **From Library…** in the Sources panel adds things Toolbox already made to the pool's extras: Library pictures and videos in a pool format (any tool, with search and a "Made with" tool filter built from the newest 500 outputs), and saved Photo Composer compositions. A composition is exported into `<library>/Compositions/` first (`ComposerService.Export`) so the source is a real file; picking it again makes another copy. Unexported Video Editor projects aren't offered (they need a render job); Add → Existing video still links them as slides.
- **2026-11-16: Post Builder plays clip and video slides; switching slides is instant.**
  - **Playback:** clip and video slides get a play bar on the stage: play/pause, seek and time. The video plays inside the slide's frame with its pan, zoom and rotation (`FramedMedia`'s `video` layer, over the still). Nothing opens until Play is pressed, because opening can start a preview-copy job. A clip plays from In to Out and loops, muted when the slide is.
  - **Video slides:** a video slide plays its Sequence Editor project's 540p `preview.mp4`. If that file is missing or older than the project's last save (`VideoEditorService.FreshPreviewPath`), Play renders a new one. The preview job is muted (`muteWhenDone` in `state/jobs`: no "Finished" toast, failures still show). These projects have no `thumb.jpg`, so the slide's still is a frame of the up-to-date preview. Before one exists, the slide says "Press Play to make a preview".
  - **Switching:** the cost was each slide's 1280 px picture loading after the click (≈ 300–700 ms per slide, 1.4 s for a 24 MP photo, the first time). Now:
    - The view loads and decodes every slide's stage picture in the background, nearest the selection first, two at a time (`prefetchVisuals`).
    - `useSlideVisual` returns a picture that has already loaded in its first render.
    - `FramedMedia` remembers each picture's size by URL, so it lays out without waiting for `onLoad`.
    - The phone preview uses the stage's size, so it reuses the same picture.
    - Measured in the sandbox on a 15-slide post: about 20 ms (one frame) per switch.
- **2026-11-17: Post Builder: the whole slide tile is clickable; From Library loads faster.**
  - **Slide strip:** a tile's select button only covered its thumbnail, so the rest of the row did nothing (and pressing on the thumbnail couldn't start a reorder drag). The whole tile now selects on a click and reorders on a drag; only the action buttons are left out. Up/Down step through the slides and Alt+Up/Down move the selected one. A slide selected elsewhere (phone preview, Checks) scrolls into view.
  - **Why From Library was slow:** each thumbnail was built from scratch on every app start, all at once.
    - Video thumbnails ran ffprobe and then ffmpeg, about 0.5 s each on Windows, even when the frame was already cached on disk.
    - Image thumbnails were held in memory only (64 entries, 2 workers). CatmullRom on the whole photo took about 280 ms for 10 MP to 256 px.
    - Every new frame walked the whole media cache to prune it.
  - **Changes (shared by every tool):**
    - `MediaService.Frame`/`Filmstrip` look for the cached file before probing. The first frame (ms 0) is taken without a probe; the file is only probed when that fails, to say why.
    - The media cache is pruned at most once a minute after small files.
    - `core/imaging` box-averages a big photo down to about 2× the size asked for before CatmullRom: 414 → 222 ms for a 10 MP JPEG, with the same look (mean difference under 2/255 in tests).
    - Previews are also kept in `<support>/cache/thumbs/`, so they survive restarts. Unused ones go after 30 days, and the cache stays under 1 GB, pruned at start.
    - Up to 4 preview workers run at once, depending on CPU count.
    - In the picker and the Sources grid, clip frames run 4 at a time in the order the tiles asked. A thumbnail made before shows in its tile's first render.
    - The dialog shows its last listing at once and refreshes it in the background.
  - **Not measured in the app:** the sandbox dev app had been stopped for low memory, so the gains are timed in Go tests and by hand on ffprobe/ffmpeg, not in the running dialog.
- **2026-11-17: Performance pass ("make the app a lot more efficient and faster; parallelize independent work").**
  - **Process:** the user asked for the change directly, so there was no SPEC.md stop. Four read-only audits (frontend load, frontend runtime, Go start-up + SQLite, Go hot paths) measured first; eight builders then took non-overlapping packages (P1, P2a–c, P3, P4, P5a–b), merged on main.
  - **Measured in the production build** (sandbox copy of the dev DB, warm WebView2, same machine): before, the shell appeared about 1.7–1.9 s after navigation with 3.6 MB of JS (75 files) and 264 KB of CSS loaded; after, about 0.6 s with 570 KB of JS (49 files, including the restored tool's view) and 69 KB of CSS. Launch → shell went from about 2.7 s to 1.25 s.
  - **Start-up:** `parts/index.ts` no longer imports every workspace eagerly (`loadPartHost(partId)`; the two editor views import their own `./workspace`). Each window kind loads only its own shell; Library, Settings, Setup and the headless renderer load on demand. The restored tool's view loads in parallel with `bootstrap()`, and hovering a sidebar tool preloads it (`preloadToolView`). The pipelines list no longer gates the first render (it loads in parallel; failures log and the tool retries).
  - **Dependencies:** version checks are cached in `<support>/deps-cache.json` (path + size + mtime + version settings; managed archives keep reading their VERSION file; errors aren't cached) and re-checked after the window's runtime is ready (or 3 s), two at a time, single-flight per tool. Settings → Recheck still forces a full check. The pipelines list uses `deps.Known` (cache only; unknown ≠ missing) instead of running `--version` inside the call, and re-sends `pipelines:changed` when a tool's status changes.
  - **Store:** index `outputs(job_id)` (migration 0010); a 4-connection read-only pool next to the single writer (`_txlock=immediate`); `cache_size`, `temp_store`, `journal_size_limit` pragmas and `PRAGMA optimize` on close; output files are stat'ed 8 at a time; the lineage backfill runs once (`meta.lineageBackfilled`). Project saves read only the kind (`ProjectKind`).
  - **Start-up chores** (cache prunes, `tmp/paint`) run one after another in one goroutine after the window is ready instead of all at once before it.
  - **Jobs:** `Descriptor.Interactive` (and `core.InteractiveJobs` per job) lets jobs a user is waiting on start ahead of queued batch jobs, with one slot beyond the limit: preview copies (`media-proxy`), Edit Studio / Video Editor clip prepare, `clipboard-copy`, and only the quick built-in pipeline steps (rename, table, run, open; not chat, zip or copy). A new output no longer rewrites the job row, and its `jobs:changed` snapshot is coalesced to one per 250 ms per job (observers still get every output; the final snapshot always goes out).
  - **Media:** ffprobe is single-flight per file with copies out of the cache, probe results and keyframe lists are kept on disk under `cache/media/{probe,kf}/` (pruned with the media cache), waveforms check their saved file before probing, HEIC conversions run at most min(4, CPUs/2) at once.
  - **Parallel work** goes through the new `core/par` (bounded, ordered by index, first error cancels): Compress estimates (6; photos CPUs/2), Video Editor / Post Builder probes (6), Scene Splitter (keyframe scan alongside detection; exports 3 at a time, re-encodes 1), contact-sheet frames (4), Image Batch (min(4, CPUs/2); naming, moving and registering stay in input order), Organizer look-alike hashing (CPUs/2, with an uncached thumbnailer so it no longer evicts UI thumbnails) and exact hashing (2), tool pack installs (tools 3 at a time, then models 2 at a time, byte-weighted progress, `[Component]` log prefixes), Library folder listing (top-level subtrees 4 at a time; `DirEntry.Info` instead of a second `Lstat`).
  - **PDF:** pages are rendered from a `pdfium.Source` keyed by path + size + mtime (+ a hash of the password), so a cached document is neither re-read nor re-hashed; up to two renderer instances. OCR still passes bytes per page (follow-up).
  - **Frontend runtime:** job progress is buffered and applied once per animation frame (250 ms while hidden; `jobs:changed` flushes it first); the sidebar, job tray, `useOrderedJobs` users, Photo Composer, Settings, Pipelines run grid/graph and packs state no longer re-render on other jobs' progress. Thumbnails everywhere go through `lib/thumbs.ts` (6 at a time, in-flight sharing, 500-entry LRU, only near the screen). Library cards are memoised; the Folders view re-lists debounced and only for changes under the open folder. Subtitles no longer polls for an analysis every 3 s; the pipelines schedule refresh pauses while hidden. The visual designer's playhead lives in a small external store (a tick re-renders only the preview and Song Map). Paint+ decodes tiles 8 at a time, prefetches the next chunk and closes bitmaps after upload. Photo Composer loads added photos in parallel.
  - **Not done:** splitting the per-tool palette commands out of the start-up bundle (≈ 13 KB; they import tool stores); a batched multi-layer `PaintService.Tiles`; OCR on `pdfium.Source`.

- **2026-11-17: Every tool that takes media can add from the Library ("anything that interacts with media … should be able to add from library").**
  - **One picker:** Post Builder's "Add from Library" dialog moved to `blocks/library-picker/` and became `pickFromLibrary({title, exts, multiple, have, compositions})` (resolves `[]` on cancel) plus `<FromLibraryButton>`. Each window's shell (`Shell`, `ToolWindowShell`, `PartWindowShell`) mounts `<LibraryPickerHost/>`, which lazy-loads the dialog (not in start-up JS). Without a host the call toasts and resolves `[]`. Picture pickers (exts include `.png`) also offer saved Photo Composer compositions, exported to Library › Compositions as before. One-file picks: a tile replaces the pick, double-click uses it.
  - **`LibraryQuery.Exts`** filters by extension in SQL (`lower(path) LIKE '%.ext'`, escaped, ≤ 64), so a narrow picker (e.g. `.srt`) never pages through unrelated outputs. Post Builder's `Modal` moved to `components/Modal`.
  - **Rule for every pick site:** the Library pick uses the same extensions and single/multiple mode as the native dialog and feeds the same "use paths" code; placement is a sibling button where there is room, icon-only in one-line bars, a menu item in More menus, and a sibling palette command "… from Library…". The kit (`useFileInputs().pickLibrary`, `FileToolLayout`) covers every file tool. Wired: editor family (Sources, New video/edit, music bed, missing song, Edit Studio song, Sequence Editor, Post Builder new post/Add menu/stitch song), Photo Composer (photos, background), Paint+ (open, add as layer), Image Batch logo, Object Eraser, Redact, Trimmer, PDF, Visualizer, Lyric Video, Subtitles, Local File Transfer, pipeline run sheet and compound-step backgrounds.
  - **Not wired:** folder pickers; relinking a missing editor source; Vault, Document Converter's styles document, Base64 and the app picker (not media); LAN Send's fallback picker when the queue is empty (add from Library to the queue first).

## Phase 20: Smart search and Caption Writer (SPEC.md approved 2026-11-18)

- **2026-11-18: Your answers to rev 1.** SigLIP 2 (the better model), indexing starts on install, library only (project thumbnails count as library), text inside files this phase, and a new captions tool of my choosing: **Caption Writer** (SPEC §9 says why).
- **2026-11-18: Wave 0 pins (spike a, from the Hugging Face API; nothing guessed).**
  - **SigLIP 2:** `immich-app/ViT-B-16-SigLIP2__webli` at commit `5f3fc291…`: `visual/model.onnx` (371,674,292 B), `textual/model.onnx` (1,129,435,819 B), `textual/tokenizer.json`, `visual/preprocess_cfg.json`, `config.json`; 1,535,473,697 B in all. Dim 768, context 64.
  - **Scale and bias** came from the official checkpoint's safetensors (range requests, 8 bytes): `logit_scale` 4.7244535 (raw log; exp = 112.6689), `logit_bias` −16.7717247. They're identical in `timm/ViT-B-16-SigLIP2`, which Immich exported from.
  - **Tokenizer:** Gemma BPE (`tokenizer.json`, no BOS). open_clip's `canonicalize` cleaning (underscores to spaces, ASCII punctuation removed, lowercase, whitespace collapsed), then tokens + `<eos>`(1), padded with `<pad>`(0) to 64.
  - **Images:** squashed (not cropped) to 224 × 224 bicubic, mean/std 0.5.
  - The Immich repo has no licence field. The weights are Google's Apache-2.0 SigLIP 2.
- **2026-11-18: FTS5 (spike b).** modernc.org/sqlite has FTS5 with `unicode61 remove_diacritics 2` and `snippet()`, so there's no LIKE fallback.
- **2026-11-18: Caption Writer's model (spike c).**
  - **The pick: Qwen3.5 4B Q4_K_M + `mmproj-F16.gguf`** (unsloth, Apache-2.0, a native vision–language model; 3,413,361,504 B). Catalog id `qwen3.5-4b`, `VisionDefault`.
  - Qwen3.5 2B and Gemma 4 E4B, already in the chat catalog, got their mmproj pins too, so a user whose chat model is one of them doesn't need a second model.
  - Qwen3-VL 4B Instruct (Qwen/ and unsloth/, Apache-2.0) is pinned in the notes, not the catalog, as the fallback.
  - **Not done in Wave 0:** the timing and quality rubric needs the 3.4 GB download and a real llama-server, so it moved to Wave 2 integration (I1). If Qwen3.5 4B misses ≤ 8 s per image or the rubric, I1 switches the default and records it here.
- **2026-11-18: The pack shapes.**
  - **Smart search** (`search`): engine, FFmpeg, `search-default`, `whisper-default`. It unlocks no sidebar tool, because its job modules and its step are hidden and Smart search lives in the Library.
  - **Caption Writer** (`captions`): `chat-engine`, `vision-default`, ExifTool, FFmpeg. It unlocks `captions` with Needs `chat-engine` + `vision-default`.
- **2026-11-18: Hidden steps.** `Descriptor.HiddenStep` plus `Registry.ListAll()` let the hidden `search-filter` be a pipeline step ("Keep files that show…") without appearing in the sidebar. The step catalogue now enumerates hidden descriptors and skips them unless `HiddenStep` is set. `TestEveryToolIsAPipelineStep` checks it's an automatic step.
- **2026-11-18: Contract simplifications vs SPEC §3.7.**
  - `SearchService` has one `Settings`/`SetSettings(core.SearchSettings)` instead of `SetEnabled`/`SetPaused`/`SetOptions`/`SetSkip`.
  - `SaveDialog` takes (title, default name), like Paint+'s dialog.
  - `TextGenerator` is unchanged: vision is a separate `core.VisionGenerator` (TextGenerator + `Vision()`), so the existing fakes still compile. `CompletionRequest` gained `Images`, `Model` and `Seed`.
- **2026-11-18: Wiring.**
  - `captions:item` is registered in the main package (`wiring_captions.go`) because `api` never imports modules.
  - `library:added` reaches the index through `searchTee` (main.go), which wraps the app's emitter. Every emitter of that event (jobs, rename, composer, pipelines) is covered.
  - The index starts in the deferred chores. `Start` returns at once, and its first reconcile waits 60 s.
- **2026-11-18: Wave 0 scope moved.**
  - The vocabulary ships with 63 starter labels (format frozen); V1 writes the full ≈ 1,500.
  - The calibration harness goes to S2, because it needs the scoring code.
  - The acceptance sample set goes to I1.
  - The OCR/Whisper timing (spike d) goes to I1.
- **2026-11-18: The mmproj files share one name** (`mmproj-F16.gguf`) across repos. C1 stores each one under its model's own name, so two vision models never overwrite each other's projector.
- **2026-11-18: The dHash moved** from `modules/organize` to `core/imaging/dhash.go` (`DHash`, `DHashImage`, `Alike`, `Distance`). Organizer uses an alias, with no behaviour change.
- **2026-11-18: Wave 1 merge notes.**
  - Every builder worktree started at a commit before Wave 0, and each fast-forwarded to Wave 0 itself before building.
  - Parallel test files in `modules/mediaindex` collided (`fakeCaller`, `fakeWriter`, `env`, `prepared`, `videoExts`). S6's were renamed (`filterWriter`, `filterCaller`, `filterEnv`, `filterPic`, `filterVideoExts`).
  - S3's `media-speech` asks `transcribe.run` for SRT, not JSON (JSON turns word timestamps on).
  - S2 added `Index.SetExcluded`. main.go excludes the support and tools dirs.
  - Forget doesn't remove an index row: the file is still there, so it stays searchable.
  - C3's Use payload is one string, `captions:{json}`, because the embed contract carries `string[]`. Post Builder parses it with its own copy, so neither tool imports the other.
- **2026-11-18: The Immich SigLIP 2 ONNX files have a fixed batch of 1, and the text tower takes int32.**
  - The handlers now run row by row when an input's batch dim is fixed, and cast ids to the declared int type.
  - The slow real-model test (an apple beats a blue square) passes on this PC.
  - The text model costs about 50 ms per prompt on CPU at batch 1. The vocabulary's ≈ 3,100 prompts take a few minutes once, then they're cached in `media_text_vectors`.
- **2026-11-18: Calibration (I1)**, measured on 28 COCO val2017 photos, library screenshots, an IRS form page, a GIF contact sheet and logos (`.dev/p20-qa/`).
  - **Raw scale:** SigLIP 2's sigmoid probabilities for open-vocabulary prompts are small. Right answers fall between 1e-3 and 0.7, wrong ones almost always below 3e-4: "giraffe" scores 1.3e-4 on a zebra, "pizza" 2.3e-4 on a sandwich, "dog" ≤ 1.4e-5 when there's none. The query is embedded as typed; a "a photo of …" template made no consistent difference.
  - **Strengths:** Strong p ≥ 0.01, Good ≥ 0.001, Maybe ≥ 0.0003 (the spec's guesses, 0.3/0.1/0.03, would have found almost nothing).
  - **Labels:** p ≥ 0.001 **and** ≥ 2 % of the item's best label (drops "polar bear" next to a 0.47 "brown bear"), at most 8.
  - **Photo-style labels** ("overexposed photo", "motion blur", "cgi scene", … 43 of them) fired as noise everywhere. They now need p ≥ 0.05 (the vocabulary's threshold column).
  - **Text gate:** 0.0003 catches screenshots (0.03–0.04), documents (0.007), a stop sign (0.0045), a contact sheet with timecodes (0.0017) and a logo with text (0.0009). It skips almost every plain photo (≤ 0.0003).
  - **Ranking:** concept hits rank on `ConceptScore(p) = clamp((log10 p + 3.5)/3.5)`, so they interleave sensibly with text (0.15–0.45) and label (1) hits. The "% sure" shown is that score.
  - The `search-filter` step uses the same constants (`ix.StrongP/GoodP/MaybeP`).
- **2026-11-18: An outdated AI engine doesn't count as installed for Smart search** (its files predate `search.*`). The status shows "Not installed" until the engine is updated (the pack button updates it). Without this, batches would fail and burn attempts.
- **2026-11-18: `searchIdx.Start` moved ahead of the start-up cache prunes.** In the sandbox they took minutes, which delayed the first reconcile by as long.
- **2026-11-18: The end-to-end run was cut short.**
  - **Verified in the app:** engine update, migration, the 60 s reconcile (250 sandbox files incl. `QA Samples/`), and query → `search:ready` → concept results with the real engine. Also the Caption Writer pack install, after which `CaptionService.Status` reports `qwen3.5-4b` ready, plus ExifTool and FFmpeg.
  - **Stopped:** the machine ran critically low on memory (≈ 4.7 GB free of 32 GB with the user's other dev servers running; llama-server with Qwen3.5 4B took 3.5 GB, the engine with SigLIP 1.4 GB). The harness stopped the dev app's shell, and I stopped the rest of its tree.
  - **Not finished at that point:** the first index batch, and the first caption (CPU-only llama-server; the first of four photos was still running after several minutes under memory pressure).
  - **So not verified:** acceptance §8 items 1–10 in the running app, Qwen3.5 4B's ≤ 8 s per image, and the 960 × 600 screenshots. Those need a run with more free memory.
  - **Fallback if the 4B model is too slow or heavy:** Qwen3.5 2B (1.9 GB with its projector) is already in the catalog with its projector pinned, and can be picked in Caption Writer's Advanced → model.
- **2026-11-19: The acceptance run, finished.**
  - **Index:** 267 sandbox files (pictures, videos, PDFs, documents and project thumbnails) indexed in about 20 minutes, with the vocabulary vectors computed first. Queries answer in 90–180 ms; a query whose text vector isn't cached yet comes back `warming` and fills in on `search:ready`.
  - **Search results:**
    - Concept: "two cats" (Strong), "people playing sports" (5 sports photos), "food on a plate", "stop sign" (Strong).
    - Text in files: "invoice 4471" (the receipt's OCR, first), "Lisbon" (the .docx), "really long trunks" (Whisper transcript of *Me at the zoo*).
    - Labels: "zebra", "kitchen", "receipt". Nothing for "pizza" (no pizza in the library).
  - **Short videos failed to index (27 files).** Scene Splitter clips shorter than about 1.5 steps gave no frames: FFmpeg's `fps=1/step` writes nothing when less than half a step is left after the seek. Frames are now picked with `select` (the first frame, then each frame a step after the last kept one) and `-fps_mode vfr`. All 27 indexed on Retry.
  - **Caption Writer was slow because Qwen3.5 thinks first, not because of the CPU.** The 2026-11-18 note was wrong: llama-server already runs with `-ngl 99` on the RTX 3070 (Vulkan). Background completions now send `chat_template_kwargs: {enable_thinking: false}`; templates without the switch ignore it.
    - Before: 45 s for the first photo (model load included), then about 27 s per photo.
    - After: 9.7 s for the first photo, then **about 3.6 s per photo** (target ≤ 8 s).
    - llama-server's RSS is 4.6 GB (target ≤ 6 GB). The captions stayed as good or got better: specific alt text, receipt text read correctly, the zebra foal named, and the user's context used.
  - **Things view:** a portrait cover made its card taller than the rest of the row. Covers are now cropped to 4:3.
  - **Screens checked at 960 × 600 and 1180 × 720** (`.dev/p10-qa/shots/p20-*`): search results with strength dots, Things, Caption Writer, Settings → Search.
  - **Still open:**
    - Speech indexing (95 files) was still running when the app was stopped. It resumes at the next start.
    - When a speech match also wins on concept, the card shows no transcript snippet.
    - Caption Writer's own `captions.json`/`.csv` are indexed as documents, so they match file names.

## Phase 21: Workspaces, editor parity, calm visuals, Color Grader and the demo (SPEC.md approved 2026-11-19)

- **2026-11-19: Approval.** rev 1 was reviewed; the user then asked for Part E (Color Grader), put `demoAssets/` in place and said "go ahead and have at it". That's the approval of rev 2, which adds Part E, maps the demo media (§0) and adds the data audit asked for mid-turn ("make sure all application data is captured in the workspace … ai chat history, job runs …", §A6b).
- **2026-11-19: Demo media privacy (§0, §F).** All 14 iPhone photos carry GPS (Bangkok). The Demo workspace strips location from its copies. It also excludes a selfie, a home floor plan and a personal "I've sketched…" text screenshot (`exclude`, which the user can undo). Missing roles (a talk video, a noisy recording, a PDF, an article, B-roll) are generated with Toolbox itself.
- **2026-11-19: The depth model is Depth Anything V2 Small fp32** (99,060,839 B, sha256 `afb6a5c2…df10c`, HF commit `4472b736`). Spike (i7-11700K, CPU):
  - Speed: a photo takes 0.82 s at 686×518. A 1080p frame takes 1.30 s at 924×518 with fp32 and 1.98 s with fp16, so fp16 is 1.5× slower for a mean difference of 0.004.
  - Thread count: the default beats capping it.
  - Memory: RSS is 0.63–0.76 GB.
  - Video settings: inference at 266 px on the short side, every 2nd frame above 15 fps.
  - Normalisation: the output is relative inverse depth (near = large), so maps get `log1p` before p2..p98. Without it, a balcony in the foreground crushed the city to black.
- **2026-11-19: `ExportHeight` stays** (the export size, now also 2160). `ExportSettings` holds the rest. Every v2 document field is `omitempty`, so v1 documents load unchanged and the generated TS keeps old literals valid.
- **2026-11-19: The colour-chain pass is `gradelook`**, not `grade`. `grade` was already the editor's simple colour grade.
- **2026-11-19: `viz/edit/clipAux.ts`, not `aux.ts`.** `aux` is a reserved device name on Windows.
- **2026-11-19: M isn't in the shared shortcut table.** Edit Studio's Lanes own M (an existing test enforces it). The Video Editor's ruler binds M itself.
- **2026-11-19: Isolation fixes in Wave 0 (§A6b).**
  - Post Builder no longer falls back to `~/Toolbox`.
  - `core.NewJobs` refuses an empty tmp dir instead of using `%TEMP%`.
  - `TMP`/`TEMP`/`TMPDIR` point at the workspace's tmp dir for the app and every subprocess (the engine gets them explicitly too).
  - `deps-cache.json` moved to the tools folder.
  - `workspace_isolation_test.go` fails on new code reaching global folders.
- **2026-11-19: `RenderPlan` max single-file answer is 256 MB** (was 64 MB) for full-resolution stills.
- **2026-11-19: Capture-harness incident (D1).** The first smoke launch ran before W1's `TOOLBOX_WORKSPACE` support existed (the Wave 0 `Resolve` stub ignored it), so the app opened the real Personal support folder for a few seconds before the harness stopped it — a normal start, nothing written beyond what any start writes. The harness now refuses to continue unless the app's "starting Toolbox support=…" log line names a capture folder, and W1's real `Resolve` honours the env var.
- **2026-11-19: Wave 1 integration notes.**
  - **Timeline (E3).** The plain wheel now scrolls tracks; Ctrl+wheel/pinch zooms (as other editors). Drops and moves overwrite, and Ctrl inserts (Ctrl must be pressed after the drag starts, because Ctrl at pointer-down still toggles selection). Other decisions:
    - **No track volume fader.** It would need a document field; clip volume, the volume line, mute and solo cover it.
    - **Audio tracks** go at the bottom of the stack, so A1 sits next to the video.
    - **Linked clips** move sideways together, but change tracks only when they're on one track.
    - **Shortcuts** got an optional `scope`.
    - **Edit Studio's two rulers.** It now shows the new ruler as well as its Lanes ruler row; the visual pass decides whether to merge them.
  - **Preview (E2/E5).**
    - **Draft and Full.** Draft is the default. Full renders at full engine quality, and uses export-tier streams only when they exist (they're made at export time), so Full mostly sharpens effects and text rather than footage.
    - **Song and solo.** The song ignores track solo and mute.
    - **J** now plays backwards (−1×, −2×, −4×).
  - **Keys (E4).** Key distance and spill work on gamma-encoded values. Crop makes the cut area transparent and doesn't rescale. The eyedropper reads the live engine through `viz/edit/preSampler.ts`, which `EditCanvas` registers.
  - **Color Grader (G1/G2/G3):**
    - **How a look reaches the shader.** The recipe goes in as a JSON `table` param, packed into a 16 × 16 float texture.
    - **Effects outside the colour chain** that use a region or a pulse are wrapped in a `gradelook` stash/restore pair.
    - **At most 8 posts:** the weakest spatial ops are dropped first when a look would exceed that.
    - **Region maps.** Subject and people are one map (the Background Remover alpha for pictures, the people matte for videos). Video depth is made from the 540 px preview stream.
    - **Vibe in a pipeline step** runs inside the job, so the runner never waits on the model.
    - **Saved looks in steps** are referenced as `saved:<name>`; Go's typed validator refuses unknown tiers or curves that TS repairs (`tsOnly` vectors).
    - **Saved and built-in looks in the Video Editor** appear in its effect picker under "My looks" and "Looks", compiled at Bold (0.5) with no region maps.
    - **Chaos.** The tool keeps its own Chaos generator (`tools/grade/chaos.ts`, with motion for videos), alongside the engine's `grade/chaos.ts`.
  - **Workspaces (W1/W2).**
    - **Which workspace a plain launch opens.** `workspaces.json`'s `active` is never written on a switch. A switch relaunches with `--workspace`, so a plain launch (start at login) opens Personal. The last-used workspace is recorded as `lastUsed`.
    - **Switching from a sandbox** is refused, because the env var would override the switch.
    - **A switch asks the Focus quit gate first.** If friction is later released, Toolbox quits instead of switching.
    - **The palette's "Switch workspace…"** opens Settings → Workspaces, plus one command per workspace.
- **2026-11-19: Visualizer retune results (V3; `frontend/src/viz/lab/motion-after.json`).**
  - **Hard targets met.** At Balanced and Wild, all 20 presets have ≤ 3 flashes/s, p95 ≤ 50% of before (or ≤ 0.04), and hue churn ≤ 6°/s. Teleports are 0 on 19 of them; Tunnel Run went from 405 to 0, and p95 roughly halved across the worst offenders.
  - **Mood Field** keeps 1 teleport in 30 s: the storm motif's lightning, by design. It's engine-owned, so it's left as is.
  - **Soft miss: Calm ≤ 60% of Wild busyness.** Spectrum Classic (0.71), Oscilloscope Lab (0.66), Vortex (0.76) and Mood Field (0.69) miss it. Their motion comes from spectrum/motif layers that Intensity doesn't scale. Later: scale spectrum amplitude by `0.5 + 0.5·intensity`.
  - **Metric changes.** The lab measures without lyric words (a new line cut the whole frame and counted as a teleport). A teleport needs ≥ 20% of pixels to change. Hue churn is luminance-weighted and smoothed over 0.5 s.
  - **fps** is within 5% everywhere.
- **2026-11-19: Fixes found while filming (D2/D3).**
  - **WMV** counts as video everywhere (`core.VideoExtensions`), so the demo's `.wmv` clip appears in the Library and the editors.
  - **Downloader:** WebM downloads are kept as WebM (`--remux-video webm>webm/mp4`); before, they were remuxed to MP4 and some failed.
  - **Video Editor sources** accept sound files; they go on audio tracks.
  - **Job titles** pass through `displayText`, so "Hide personal details" also hides home paths in the job tray and PDF results.
  - **Color Grader:** a look that uses depth or subject prepares those maps by itself for pictures (once per file and map); videos still prepare them on request, since that's a long job.
  - **Demo artifacts live in the Demo workspace.** `node demo/run.mjs --final` films into `workspaces/demo/Library/Demo Footage/`, generated stand-in media goes to `Library/Extras/`, and scratch capture workspaces under `.dev/` are deleted afterwards.
  - **Filming runs in batches** (`--final --only …`, which merges into the shot list). One run of all 50 scenes was stopped for low memory after scene 17; each batch starts a fresh app, so the AI models' memory is released between batches.
- **2026-11-19: More fixes found while filming.**
  - **Job tray:** its counts and "new failures" now count only what its list shows. Finished quiet jobs (background indexing, Paint+'s Lab calls) never appear in the list, so an interrupted index no longer shows "1 new failure".
  - **Metadata tool:** tag values go through `displayText`, so ExifTool's "Directory" follows "Hide personal details" like every other path.
  - **Demo harness:**
    - Before each scene it marks earlier failures seen (it opens and closes the job tray, untimed).
    - Editor scenes wait for their edit streams (`t.waitPrepared`) before playing.
    - The Focus scene confirms ending its dry-run session and fails if one is left running. Sessions resume on the next launch, so one leaked into later scenes.
    - The clipboard scene copies no links, because the "Clipboard link to notes" template pipeline starts on copied links once recording is on.
- **2026-11-19: Found in the OCR privacy scan of the footage.**
  - **Library:** file text (the text thumbnails, the big text preview, Smart search snippets and the highlighted text panel) now goes through "Hide personal details". Organizer's `report.csv` lists full source paths, and its thumbnail showed the real home folder at the start of every later clip. Copy and Save still use the file's real text.
  - **Second launch of an open workspace:** `main.go` now takes `<support>/.toolbox-instance.lock` (`workspace.LockInstance`) before anything touches the workspace. Before, the second process ran `jobs.Start` (marking the running instance's jobs "Interrupted when Toolbox quit" and clearing its tmp) before Wails' single-instance check made it exit. A second launch now goes straight to `handOver`, a bare `application.New` with the same `SingleInstance` ID, which passes its arguments to the running instance and exits.
  - **Demo 42:** Dev Utilities reopens on the last panel used, so the scene picks JSON first.
  - **Tooltips:** the one tooltip layer rewrites paths in every tip through "Hide personal details". Many tools put a full path in a `data-tip` or `title` (Caption Writer's cards showed one in the footage), so the fix sits in `TooltipLayer`, not in each tool.
  - **Demo scenes 20, 35, 42:** tools reopen on their last panel or post, so refilmed takes start from the wrong place. PDF Toolkit picks Merge first, Dev Utilities picks JSON, and Post Builder deletes earlier takes' "Carousel <date>" posts (untimed) so the Demo workspace keeps one.
  - **Demo 99:** the rough cut waits for its edit streams before the harness quits the app (quitting interrupted the Prepare job). The harness's process stop tolerates processes that already exited.
  - **The OCR scan is a weak check:** Windows OCR reads most of the light-on-dark UI but skipped the small tooltip that held a path. It found the Library and Workspaces cases; the tooltip came from reviewing contact sheets.
  - **Visualizer before/after:** the "before" build (565b26a) had its engine hash pinned to the installed engine's, in the throwaway worktree only, because its older embedded sidecar marked the shared engine outdated. Both builds analysed the same excerpt with the same engine, so only the frontend motion code differs.
- **2026-11-20: Switching workspace no longer flashes a console or resets the window.**
  - **The console:** the relaunch went through `cmd.exe /C "ping … & start …"` as a 3-second sleep. `cmd` was detached, so `ping` (a console program) opened its own console window. The new process is now started directly, and it waits for the old one itself: `--after-pid=<pid>` (`desktop.WaitForExit`, up to 15 s, before the workspace lock). That also makes the switch faster.
  - **The window:** it always opened at 1180 × 760, centred. A relaunch now passes `--window=x,y,w,h` (or `--window=max`), and the new window opens in the same place at the same size. `desktop.ParseLaunch` removes both arguments before anything reads the command line, and `LaunchArgs` never carries them into a later relaunch.
  - **The default size:** it's now 1200 × 780, clamped to the screen's work area. The frontend collapses the sidebar below 1180 CSS px, and a 1180-wide window has only ~1164 px of content, so the old default always opened with the sidebar collapsed. At 1200 the content is 1184 px and the sidebar shows its names whenever the screen is wide enough. `MinWidth` stays 960, so you can still make it smaller.
  - **Still a relaunch, not a hot swap** (Phase 21 §F): every service holds the open workspace's database, paths and locks.
- **2026-11-20: More demo footage (D4) and what filming it found.**
  - **New scenes:**
    - **47–52:** Video Editor green screen, keyframes, trim tools, audio, the export dialog; the Visualizer designer.
    - **54–59, 68:** Color Grader Vibe, regions and depth, Chaos with LUT, video; Paint+ brushes and the Lab; Composer layouts.
    - **70–79:** Library views, Smart search queries, palette and shortcuts, a Send to chain, building a pipeline, templates, light theme, the job tray, chat about a transcript, transcript export.
    - **B-roll:** 66 is every Visualizer preset as a real export, into `Showcase/Visualizer`; 67 the live Visualizer; 69 is 16 real Color Grader exports, into `Showcase/Color Grader`; 90–91 the sidebar and palette.
    - **Dropped:** 53 (lyric looks). The Look panel's preview shows no text before lyrics are detected or timed.
  - **`demo/cuts.mjs`** makes ready-to-post cuts from the footage:
    - 9:16 shorts with the tool's name and voice-over line;
    - 10 s teasers with a lower third;
    - GIFs;
    - 2.5 min and 60 s sizzle reels, with and without a music bed;
    - Visualizer and Color Grader showcase reels.

    FFmpeg runs in a temp dir with the graph in a file and only relative names inside it.
  - **Fixes:**
    - **Shot list:** an unreadable `shotlist.json` was treated as "first run" and replaced by one batch's scenes, which dropped 15 earlier scenes (00–06, 09, 10, 12–17). They were rebuilt from the scene files' notes and the clips' real lengths. The list is now written atomically, and an unreadable one is kept aside.
    - **Menus** (`MenuButton`, so Send to and every "More" menu) open upwards when there's more room above, and scroll instead of running off the window. Send to's long list was cut off at the bottom, so tools near the end couldn't be reached.
    - **Video Editor In–Out exports** failed with "The renderer is set up differently from the plan": Go narrows the plan to the range, but the export worker rendered the whole edit from 0. The worker now renders the plan's range (`editFrameRange`, the same count as `core/viz` plannedFrames). Checked in the real app: a 2–8 s range exported as a 6.0 s file.
    - **Capture workspaces** created through the environment had no privacy excludes, so the excluded screenshots were seeded into scratch capture Libraries. The harness now writes `.toolbox/workspace.json` with `roles.json`'s excludes and location stripping before the first seed, and deletes excluded files from an existing capture Library (only under `.dev/workspaces/`). The real Demo workspace always had them.
    - **The footer's "1 failed":** jobs "Interrupted when Toolbox quit", left when the harness stops a capture app, are removed before each scene.
  - **The final filming run was stopped for low memory** after scenes 47–52, 54, 66 and 67. Scenes 55–59, 68–79, 90 and 91 are written and were checked by their builders, but aren't in the Demo footage yet. `.dev/film-d4.sh` films the rest, one fresh app per batch, then refreshes the cuts.
  - **Scene 66 bug:** the 4th song group rendered Vortex five times. Lyric Stage, Mood Field, Clean Captions and Frame Pulse were exported with the previous design, so those four files were deleted; 16 presets remain in `Showcase/Visualizer`. The scene should check that the clicked preset took effect before exporting.
- **2026-11-20: Demo 98, "Toolbox demo video".** A setup scene (`demo/scenes/98-demo-video.mjs`, run only with `--only 98`) builds a narrated, subtitled Video Editor project from the demo footage and renders it with the editor's own export. Net new only: an existing project of that name gets a numbered sibling, and the scene keeps the job history (`keepHistory`); setup scenes no longer rewrite the shot list.
  - **Narration** is Text to Speech (am_michael) reading one script (`Extras/<name> narration.md`, one heading per sentence, so one file per sentence in `Speech/`). The layout runs twice: cards and clips grow to fit their lines (clips get their handles back). The sentences are then mixed into one track (`Extras/<name> narration.wav`).
  - **Subtitles** are the editor's own captions, timed from the spoken lengths. Music is ducked under the narration with gain keys.
  - **Found while rehearsing (open):**
    - A Video Editor export with ~190 audio clips fails on Windows ("The filename or extension is too long"): every audio file is an FFmpeg `-i` argument. Hence the single narration track. The real fix is a mix graph that reads its inputs from a file.
    - Colour clips (a shade over a card, a fade to black) didn't show in still renders, and a bottom-track clip's opacity didn't darken it over the black background. The cards use the Exposure effect instead and the edit ends on the outro card. Not yet investigated.
- **2026-11-20: Demo 98, music in sync with the footage.** Asked for: music that matches the music on screen, and showcase cuts that don't repeat the same few seconds. The first video stays; the run makes "Toolbox demo video 2".
  - **What's in sync:** wherever the footage plays a song, the music is that song at that moment:
    - the live Visualizer B-roll (title, showcase and outro cards);
    - the Visualizer designer and Lyric Video A-roll;
    - the Edit Studio A-roll and the editor-timeline B-roll (tickle);
    - the stems B-roll (Misery Business).

    The moments are a table (`SYNC`) read off each player's clock in the footage (the A-roll has no sound to match against), so it has to be re-read if those scenes are re-filmed.
  - **Showcase:** each song's presets cut through that song's 12 s render window in order, while the song plays on under them. The windows are found by matching each render's sound against the song (`demo/capture/audiomatch.mjs`, sample cross-correlation near a known second). The renders' own sound is muted; the song is on a music track.
  - **The cold open** is now on Do I Wanna Know from 1:01. Its render shots show the moment that's heard, and it runs straight on into the title over the live Visualizer. The old opener (tickle's ending) couldn't match its Visualizer shots.
  - **Joining songs:** a synced song plays on past its footage and starts up to 30 s early before it. Two songs meet in one crossfade where their lengths allow: 2.5 s, or 0.2 s on a picture cut. The playlist fills the rest.
  - **Levels and extra songs:** every song is levelled to −18 LUFS from its measured loudness, instead of hand-set gains. Audio files in `<library>/Demo Music/` join the playlist.
  - **Not synced:** the editor scenes that play rain or speech (09–11, 47–50). Stems A-roll 03 plays the vocals stem from 0:00, which is silent.
- **2026-11-28: Phase 23 approved; order and workspace.** You approved Phase 23 (Proofs to picks) and asked for Flipbook (Phase 22) right after it, committed separately.
  - **Order:** Phase 23 is `SPEC.md`; Phase 22 waits in `docs/specs/phase-22.md` (approved). Phase 23 takes migration `0012`, Flipbook `0013`.
  - **Your sheet's results stay in Personal** ("create this in the personal workspace and just leave it there"): the split pictures and a Picks session (N = 20, nothing picked) are left in the Personal workspace for you to continue. Throwaway ground-truth checks run in `.dev/workspaces/p23-qa/` and are deleted. SPEC §0.1 says so.
  - **Phase 22's "need your OK" items** (§0.1 bespoke tool, §0.2 camera and microphone, §0.3 originality) count as approved with the phase.
- **2026-11-28: Phase 23 Wave 0 (foundation).**
  - **Fixtures are generated at test time** (`core/contactsheet/fixture`), not committed files under `core/testdata/contactsheet/` (SPEC §7.1): Go can't import a package under `testdata/`, and generating keeps binary blobs out of the repo. `fixture/gen` writes the same files for UI QA. The synthetic pictures are DeviceRGB JPEGs (no ICC profile; Go has no sRGB profile to embed), otherwise shaped like the real sheet (283 × 425, captions 12 pt Helvetica, drawn column by column, one logo image with a soft mask drawn over each cell through an ExtGState with 0.35 opacity).
  - **Spike results** (`pdfium.PageImages`/`PageWords`, go-pdfium WebAssembly): raw streams, filters, pixel sizes, transparency and text rects all work. On the real sheet every page lists 16 DCT pictures and 16 copies of one 7200 × 4800 FlateDecode RGB image with transparency (the logo); 81 pages list in 0.43 s. PDFium gives text boxes in page space (y up); `PageWords` flips them to the top-left origin like image boxes.
  - **`sheet.json` is registered as a job output** (so a pipeline can pass it on, role `manifest`).
  - **Step options** are their own types (`StepOptions`): the Splitter's leave out per-page edits; the Remover's `Watermark` is a saved logo's ID or `"learn"` (learn from the run's pictures, `Options.Learn`); Picks' are `mode`/`target`/`name`/`sheet`/`copies`.
  - **Picks export results carry `Picked`** (the originals) so the step passes the picked pictures on even without copies.
- **2026-11-28: Phase 23 integration and acceptance.**
  - **Merged:** S1 (Splitter), W1 (Watermark Remover), P1 (Picks backend), U1 (Splitter + Remover UI), U2 (Picks UI). Every builder's worktree started before Wave 0 and fast-forwarded first.
  - **Acceptance on your sheet:**
    - **1 (PDF pictures):** 1,284 files from 81 pages in 3.5 s, all byte-identical to their embedded JPEGs, named `DSC…jpg` from the captions, reading order row by row, 1,284 logo layers recorded and none written.
    - **2 (Find on page, pages 1–3 at 300 dpi, OCR):** 48 boxes, worst edge 1.2 px off the PDF's boxes; 47 of 48 captions read right (one `DSC09967..ARW` before the double-dot fix).
    - **3 (Watermark Remover against ground truth):** cells rendered with the logo at 170 dpi, then the logo learned from them and un-blended. Mean PSNR inside the logo box **32.1 dB** (24.2 dB before; the spec asked for 34). The rendering itself only matches the embedded JPEGs to 38.3 dB away from the logo, and un-blending with the PDF's *own* logo at its exact place gives ~30 dB, so the estimate is already at what this test can show. The logo is 15 % opaque white; the isolated logo matches the PDF's layer (IoU 0.88 for α > 0.02, alpha MAE 0.023). 61 of 1,284 pictures weren't found (copied unchanged, listed under "Need a look"): 95.2 % clean.
    - **4 (Picks):** analysis of 1,284 pictures in about 2 minutes with SigLIP vectors.
  - **Fixes from acceptance and app QA:**
    - **Out of memory:** the Splitter decoded every image of a page, including 16 copies of a 7200 × 4800 logo per page. `pdfium.DecodeImages` now decodes only the pictures it writes.
    - **OCR captions:** text touching the band's edge wasn't found; bands get a margin, and fragments OCR splits ("DSC09967." + "7.ARW") are merged.
    - **Picks grouping recalibrated on the real shoot:** consecutive frames sit at a median SigLIP cosine of 0.97, so "cosine ≥ 0.92" made a 90-frame burst and 3 setups. Setups are now cuts where the mean cosine across a 6-picture window drops (local minimum under 0.905, at least 8 pictures apart): 21 setups, which matched the outfit/light changes when checked by eye. Bursts need dHash ≤ 10, or cosine ≥ 0.97 with dHash ≤ 16: 571 bursts, mean 2.3.
    - **Watermark Remover:** previews failed on a missing scratch dir; a few JPEG-noise clipped pixels sent every picture through LaMa (75 s for 20). Clipped pixels are clamped unless there are solid parts or clipping is widespread (≥ 0.5 % of the logo).
    - **Picks UI:** the bar collapsed into "…", session names used the UTC date, a button inside a button in Sets, the stage height.
    - **Kit:** input lists longer than 12 files show 8 rows and "Show all N files".
    - **Picks** analyses a session that was never analysed when it's opened (once per run).
  - **Template "Proofs to picks"** is Splitter → Picks (Ask, N from the run parameter "How many edits?") → Copy to clipboard (`{list}`). The Watermark Remover isn't in it (a PDF sheet's pictures come out clean; there are no disabled steps to ship it off). It needs no pack, so the template test allows that for all-built-in templates.
  - **The Splitter's name pattern isn't a pipeline template field** (its `{sheet} {page} …` tokens aren't variables); PrepareStep still fills pipeline variables in it.
  - **Your Personal workspace:** your sheet was split into `~/Toolbox/Contact Sheets/Copy of Nicole_Contact_Sheet/` (1,284 pictures + `sheet.json`), and a Picks session **"Contact sheet picks"** (N = 20, nothing picked, already grouped: 21 setups) was added to the Personal database. The split ran with a separate job database, so the Splitter's own result list doesn't show it (the Library does). Your running Toolbox was never stopped; the database was backed up first to `.dev/backups/personal-toolbox-before-p23.db`, and migration 0012 was applied to it.
  - **Dev QA note:** `wails3 dev` can't rebuild while another Toolbox runs from `bin/toolbox.exe` (Windows locks the file). QA used a dev binary built next to it (`.dev/p23-bin/`) against its own Vite server.
  - **Open:** Find-on-page previews of scanned sheets take several seconds (OCR of every caption band); the Remover's estimate on images of mixed sizes uses only the median shape; a scanned sheet's OCR on the AI engine is the slowest step.

- **2026-11-28: Phase 22 (Flipbook) Wave 0 (foundation).**
  - **Open questions §13 chosen as the defaults, all approved:**
    - **Q1** the name is "Flipbook" (module `flipbook`);
    - **Q2** crisp indexed pixels, 16 ink slots, 3 layers, no opacity;
    - **Q3** camera and microphone allowed in Flipbook only (CLAUDE.md App rules);
    - **Q4** the bespoke "sketchbook on a desk" design;
    - **Q5** automatic layout (Side by side on landscape areas, Stacked on portrait ones);
    - **Q6** 999 frames, up to 1920 × 1080, sounds ≤ 60 s, music ≤ 10 min;
    - **Q7** tool sounds off by default;
    - **Q8** video import defaults to a tracing guide;
    - **Q9** the pipeline step works on photos plus an optional drawn overlay.
  - **Migration is `0013_project_kind_flipbook.sql`**, not 0012 (Phase 23's picks kind took 0012). The CHECK keeps every existing kind: `post, composition, video, edit, paint, picks, flipbook`.
  - **`NewDoc(preset, fps, paper)` takes named presets only** (and returns an error); `NewDocSized(w, h, fps, paper)` is the custom size. `FlipbookService.Create` picks between them. New flipbooks start with **Loop on**.
  - **`FlipDoc` TS mirror is hand-written** in `frontend/src/flipbook/types.ts` until the architect regenerates the bindings; Go's `[16]string` and `[3]FlipLayer` are plain arrays there with the invariants documented. The pipeline step's options type is hand-written in `pipelines/steps/flipbook.tsx` for the same reason.
  - **The Stage part is `flipbook.stage`**, which needed a small addition to the workspace kit: `WorkspacePreview.name` (default `"preview"`). Panels stay `flipbook.panel`.
  - **IDs:** frames, sounds, cues and photos use 8-character `[a-z0-9]` IDs (`flipbook.NewID`).
  - **`JobOptions` takes import files as the job's inputs** (photos: 1 or more, video: exactly 1, package: exactly 1 `.flipbook`), the export has none. Imports are the interactive jobs (`core.InteractiveJobs`), exports aren't. `ImportResult` also carries `Project` (set by package imports).
  - **`OpenPrivacySettings`** is real; main.go injects the opener (`application.Get().Browser.OpenURL`), the module only ever passes the four fixed URIs from `PrivacyURI(goos, kind)`.
  - **The palette tints and shades** (Pencil box slots 9–16): slots 9–12 are tints (45 % toward white) of slots 1–4, slots 13–16 are shades (35 % toward black) of slots 5–8. The Go `PencilBox` and TS `PENCIL_BOX` are compared through `core/testdata/flipbook-palette.json`.
  - **Tone patterns:** the four tones are the 8 × 8 Bayer thresholds below 8, 16, 32 and 48; the others are hand-made masks (hlines, vlines, diag, diag2, dots, grid, brick). Frozen in `ink/patterns.ts`.
  - **Spike (b), `CompressionStream("deflate")` ↔ Go `compress/zlib`: proven.** jsdom (vitest) has `CompressionStream`, `DecompressionStream` and `Response`, so the codec needs no fallback. TS decodes the `.ink` bytes Go wrote (`flipbook-ink.json`), Go decodes bytes produced by the TS primitive (`flipbook-ink-ts.json`, written by `frontend/scripts/flipbook-ts-ink.mjs`), and both refuse the same ten invalid files. `OffscreenCanvas` and `createImageBitmap` don't exist in jsdom, so `readThumb` and bitmap photos can only be tested with a fake.
  - **Spike (d), FFmpeg 9.0.2 `ffconcat` frame timing: `-fps_mode cfr -r <rate>` alone is not exact.** The PNG demuxer's timebase is 1/25 s and the concat demuxer rounds every file's start into it, so a frame can land one output frame early or late (3 of 30 random hold patterns at 30 fps; a 1 2 1 3 pattern at 8 fps gave runs `2 6 4 14` instead of `3 6 3 9`, partly from the repeated last file). What is exact in 30 of 30 random cases across all ten speeds (output rates 24 and 30; verified by run lengths of distinct frames in `framemd5`): `option framerate 1000` after every `file` line, the last file repeated once, then `-vf fps=<rate>:round=near -fps_mode cfr -t <total seconds>`. Without the `option` line the same filter was exact except at 30 fps. §6 should use this recipe (F3).
  - **Spikes (a), (c) and (e) need the running app** (`getUserMedia` under `Permissions: Allow` with fake media, `texSubImage2D` R8 throughput at 1920 × 1080, WebView2's `MediaRecorder` mime types) and are left for the architect.
  - **Not done in Wave 0 (by rule):** bindings aren't regenerated and `lib/api.ts` doesn't re-export the Flipbook types (architect only). The ROADMAP wasn't touched.
  - **Pre-existing at 1198cc6 (not from this work):** `GradeView.test.tsx` "writes a .cube only when the baker exists" fails when the frontend runs from a worktree path (it also fails for a clean `git archive` of 1198cc6 under the scratch dir) but passes in the main checkout.
- **2026-11-28: Phase 22 (Flipbook) built.**
  - **Wave 0 by a builder.** The foundation was done by one builder and reviewed and merged by the architect before Wave 1 (it is large and context had to last for two phases). The architect then froze the engine API in `frontend/src/flipbook/api.ts` so the five Wave 1 builders worked against one contract; the two UI builders worked behind single adapters (`tools/flipbook/engine.ts`, `tools/flipbook/sound/engine.ts`, `sound/docAccess.ts`) that were switched to the real engine at integration.
  - **Backend choices (F3):** Compact on Load keeps files younger than 2 minutes (another window's fresh capture); saves enforce the canvas size; import results are kept in memory (999 frames exceed the 64 KB job-result cap; after a restart a large result is gone); GIFs with photos get their delays patched in Go after FFmpeg (exact, avoids the 1/25 s timebase); MP4 with sound runs FFmpeg twice (audio, then video) so the error names the step; names collide as `name (1).ext` (`core.UniquePath`); ping-pong plays 1 2 3 4 3 2; video import always covers; music length by ffprobe, else a WAV/FLAC/MP3 header read; a `.flipbook` with an unknown path, a link or over the limits is refused whole, missing media inside it is skipped and listed.
  - **Integration:** the saver gets a copy of the document (it bumps revs in place); without WebAudio the player runs silently; the Sound drawer, Shoot mode and Export sheet edit the studio's document through `editDoc` (one undo step); the hinge badges read the live camera/mic store.
  - **Found in app QA (fake camera and microphone only):** the Stage stayed blank (its canvas mounts after it's measured, and the compositor was made only on size changes); the studio crashed when the window crossed 1100 px (a conditional `useMediaQuery`); Enter in Shoot mode went to the button that opened it. All fixed. Checked in the app: the shelf, a new flipbook, drawing on the Desk (WebGL), the Stage, frame thumbnails, reopening (inks kept), Shoot mode with the fake camera (badge on, capture by button and by Enter, badge off on exit), PNG-frames export (5 PNGs + timing.json) with its result row, playback, and the compact layout at 960 × 600.
  - **Not checked in the app (covered by tests only):** MP4 and GIF-with-photos exports (the sandbox has no FFmpeg; the backend's integration tests ran them against a real FFmpeg), the Stage pop-out window, recording, the sound drawer, the pipeline step and the "Photo stop-motion" template end to end, 2-minute ink/latency and 300-frame playback timing, the demo scenes (Wave 3).
  - **Open:** "Ghost shows ink" in Shoot mode is a no-op (the adapter's `ghostInk` isn't wired); the corrupt-`.ink` banner, "Tool sounds" and the stats overlay aren't in the UI; bin/kit sound audition and delete-from-bin are missing.


## Pipelines take a whole contact sheet (2026-11-29)

- **Why:** a "split the contact sheet → remove watermark → upscale → Picks" run failed at the first step with "This step made too many files" (1,284 pictures, cap 1,000 per step). Upscale would then have refused them too (it takes 200 files per submission).
- **Limits** (`core/pipeline/runner.go`; phase-8 §8.7 is superseded): ≤ 5,000 files per step (Picks and Watermark Remover hold 5,000), ≤ 20,000 jobs per run, ≤ 64 MiB of persisted run state. Files per run (200 inputs) is unchanged.
- **One-job-per-file tools are fed in slices:** when a step's job has more files than the module's `MaxInputs` and the module is `SplitInputs`, the runner submits it in several parts (`fitInputs`). Tools that take their files together (Picks, Image Batch, PDF) aren't cut, since cutting would change what they make; they still refuse more than their own cap.
- **Big runs update less often:** a run's whole state is saved and sent each time, so the 250 ms save/event interval stretches with the run's size (×1 up to 2,000 files and jobs, at most ×8 = 2 s).
- **Run views list 100 files or jobs per cell, then "Show all N"** (`tools/pipelines/Capped.tsx`).

## Human in the loop for pipelines (2026-11-29)

- **Why:** a contact-sheet run failed at Watermark Remover ("Couldn't isolate a logo; paint over it instead") and the whole run was over; the user asked for runs to hold for a person instead, on a dedicated approval screen, with a per-step check that is on by default.
- **A failing step waits for you** (`WaitProblem`) unless the step's new `failFast` is on. The switch in the step editor reads "Pause and ask me if it needs help" (on = `failFast` false), so existing pipelines get the new behaviour without a migration. Job failures and prepare errors pause; cancellations, "too many files", "this run is too big" and passwords lost on restart still fail. A sub-run's failure pauses the outer step too.
- **Choices on the card:** Try again (failed jobs retried, or the step prepared again), Do it myself in the tool (the failed jobs are let go, the cell becomes a manual wait and adopts the job you run on its files; the error stays on the card), Skip step (files carried on unchanged), Stop this file. "Retry failed" on a run also retries steps waiting on a problem; a failed job retried from the job tray resumes its cell.
- **Tools that wait on the person** say so with `core.ErrWaitingForYou` (`WaitYou`); Picks "ask" uses it, so "Pick 20 in Picks" now counts as needing you.
- **The Needs you tab** (Pipelines → Edit | Runs | Needs you (N)) lists every waiting cell across runs; the sidebar badge, the tray item and the toasts open it. Several cells starting to wait at once make one toast, and none while the tab is on screen. Long file lists on cards show 8 names, then "Show all N".
- **Also fixed:** the run graph counted steps that never ran (blocked) and stopped ones as "failed" (they now read "not run" and "stopped", and their wires aren't red); the job strip counts background work (Smart search indexing new files) as "N in the background" instead of "N running", which read as the failed pipeline still going.
- **Not done:** changing a step's options from the card before trying again (edit the pipeline, then Try again uses the run's own copy of the options, so a new run is needed for changed options).

## Picks: "This or this?" ranking (2026-11-29)

- **Why:** the user asked for a ranking of every photo built by an intelligent binary search: "this or this?" questions, every photo compared.
- **How it asks:** binary insertion. Pictures join one at a time, and each is placed into the ranking so far by a search; "About the same" ends the search at once, directly below the picture it was shown with. The order is fixed at start, likely best first (picked > suggested > undecided > "not this one" > rejected, then stars, then focus and exposure), so the top settles first and stopping early still leaves a useful top. The first question for a picture is where recent pictures landed; it then gallops (1, 2, 4… places) while those guesses keep landing near, and halves otherwise.
- **The honest number:** an exact order of n pictures needs about log2(n!) answers whatever the method (about 11,400 for 1,284). Simulated, the search takes about 11,600 with no useful guess and fewer the better picks and rejects match the true order; "About the same" on near-duplicates roughly halves it. So the Rank screen offers two choices up front: **every picture in exact order**, or **the top N in exact order** (N = 3 × the edits, at least 100). With the second, every picture still meets #N, and those that don't beat it go below in the order they came (1,284 pictures: about 2,500 to 3,400 questions). Both screens give their estimate before you start, and the Rank screen counts down.
- **Storage:** `Doc.Rank` (`Ranking`: version, order, first guesses, `exact`, one letter per answer, `ranked`, started). The UI replays the letters to rebuild the search (a few ms for 12,000 answers), so Undo drops the last letter and a reopened session carries on at the same question. Go only validates it and reads `ranked`: the list, CSV, picks sheet and copies now go best first when the picks are ranked (unranked picks after them, in shooting order).
- **Using it:** "Pick the top N" makes the top N picks and turns picks below them into "not this one" (unranked pictures keep their state; Ctrl+Z takes it back). The Ranking panel lists the ranking best first; the story line shows "ranked #4 of 312" for the picture in the loupe.
- **Not done:** ranking only a subset (only the picks, one setup); the existing "Narrow to N" still does the knock-out between picks.

## Selective Color (2026-11-29)

- **Why:** the user wanted a black-and-white grade with chosen parts (their nails) kept in their own, boosted colour, picked with a magic-select click, as its own tool and inside Color Grader so the untouched original is always the source. Spec: docs/specs/selective-color.md (approved up front: "don't even ask for approval").
- **Built directly by the architect** rather than by builders: one tightly coupled feature across the shader, the compiler, Go and the UI.
- **Shape:** a variant module `selective-color` (Base `grade`, Color pack, which gains `matte-select`) whose view is Color Grader's opened on the new Selective panel with Noir. Selections live per picture in the grade cache folder, not in the look, so looks stay portable and the recipe format stays frozen; spot regions exist only in the compiled table (`TableRegion`).
- **Choices:** 3 selections (one RGB map; an alpha channel would be premultiplied away on decode); a 2048 px map (the shader samples it linearly and the edges are soft anyway); "Original colour" keeps the look's light and shade with the picture's colour (so grain and vignette stay on the nails), "As shot" keeps the pixels; SAM crops start at max(512 px, long side / 8) and double while the mask touches more than 2 % of the crop's border.
- **Pipeline step "Keep a colour":** a look (Noir when none is stored) plus up to 3 colours kept everywhere, or each picture's own clicked selections when it has them.
- **Shared fixes found on the way:** a click-in drawer stays open for clicks inside `[data-click-in-keep]` (the picture while selecting); `useJobs.upsert` no longer turns a finished job back into "queued" when the Submit answer arrives after the job's own "done" event (quick jobs showed "N queued" forever).
- **Not done:** videos (selections would need tracking); a brush; a whole second look per selection. Object selection was tested with a fake engine (the sandbox has no SAM model); colour selection, the preview and the export were checked in the sandbox on a synthetic picture.

## Picks: rank within setups first, and rankings carry into new sessions (2026-11-30)

- **Why:** the user asked that pictures "first compete within their setups" and that "rankings should persist when you create a pick session".
- **Two stages** (`Ranking` version 2, `tools/picks/rank.ts`): each setup is ranked on its own (the same insertion search as before, the setup's likely best first), then the setups' rankings are merged across setups. A merge question places a picture only below the one its own setup ranked above it (Hwang–Lin block steps, then halving), so a setup's order is never asked again. With "the best K of each setup" (default max(5, ⌈3 × edits / setups⌉)), only each setup's top K meet the other setups; the rest of a setup goes below its #K after one question. Simulated on 1,320 pictures in 25 setups: every place exact ≈ 12,200 questions (log2 n! ≈ 11,800), best 5 of each ≈ 2,600, best 3 ≈ 1,900. Before the analysis finds setups, everything is one group (the old behaviour).
- **Persisting:** a new session (Picks' Start screen or the pipeline step) gets `Doc.Known`: the orders earlier sessions' rankings settled (their ranking across setups, each setup's exact top, and "below the line" pairs; `Ranking.Chains`), from the 40 most recent sessions. Pictures match by path, or else by camera frame name without extension (`DSC09967` from a sheet manifest or a cleaned copy) when the name is unique in both sessions and at least half of one session's pictures match that way, so a re-split or cleaned copy of the same proofs carries over and another shoot that reuses numbers doesn't. A ranking starts from `Known`: each picture's place is narrowed by every ranked picture it is known to beat or lose to and it goes in without a question when that settles it; orders that contradict each other are ignored for that picture. Carrying happens when the session is made (as asked), not later.
- **Old rankings:** a version 1 ranking isn't replayed; the chooser shows again and what it settled becomes part of the new ranking's `Known`, so no answer is lost.
- **UI:** the chooser offers "Every picture, in exact order" and "The best K of each setup" (a stepper for K) with estimates; the question bar names the setup ("Setup 3 (3 of 25) · placing picture 4 of 51") or "Across setups"; the Ranking panel shows "Across setups" or "By setup"; "Best of each setup" picks every setup's #1; the story line says "ranked #4 of 125 across setups · #2 in Setup 3". Export order: ranked across setups first, then ranked within a setup (setup by setup), then the rest.
- **Built directly by the architect** (one tightly coupled algorithm across Go and TS).

## Phase 24 approved; open questions settled as proposed (2026-11-30)

- **Approval:** the user approved SPEC.md (Phase 24, outside tools) with "yes approved". The §12 questions take their proposed answers: Q1 the CHAOS adapter lives in Toolbox (`outside/chaos/`), CHAOS is untouched; Q2 clips go to `Library/CHAOS/`; Q3 CHAOS's working data is a separate `dataDir` in the workspace (`<support>/outside-tools/chaos/data`); Q4 any folder with a `toolbox-tool.json` can be added, with the consent card; Q5 launch-level tools get a sidebar entry.
- **Spike S1 (read-only survey + import):** `desktop_app.workers.pipeline.PipelineRunner(stages, config_path, file_list, requested_workers)` exists at CHAOS 5c917b1 with plain `Channel` objects (`connect(fn)`, `emit`), including `progress_updated, log_message, error_occurred, finished, job_started, job_updated, job_finished, pipeline_count, clips_found, workers_count_changed`, plus `stop()` and `set_gaming_mode(on)`. Importing it with CHAOS's venv python (after `import numba`) takes about 13 s and loads no Qt. `data_folder`/`final_clips_folder` are resolved against the project root only when relative. Highlights carry `score, kind, tags, source_video, clip_filename` (relative to the clips folder; conversations go to `conversations/`). `moments.mode` is `off | funny | conversations`; subtitles are `subtitles.enabled/burn_in/write_srt`. A real run on recordings waits for W5 (no recordings were named; a run may download CHAOS's laughter model into its own cache, so W5 runs with moments off first).
- **Spec details settled for Wave 0:** catalogue manifests carry `detect` (files relative to the folder that identify the tool); `Descriptor.JobLess` is set for launch tools; `Registry.Replace` swaps an outside tool's module when its status changes; the module package is `modules/outside` (package `outsidetool`) and the Settings service is `outsidetool.Service` (bound as `OutsideService`) rather than `api/outside.go` (the module-service pattern every tool uses); the CHAOS "moments" option is a bool as in the spec: on keeps the user's own `moments.mode` (or `conversations` when theirs is off), off sets `off`; the CHAOS env adds `PYTHONDONTWRITEBYTECODE=1` so nothing is written into the CHAOS repo.


## Picks: rank 2 to 5 pictures at a time by dragging them into order (2026-11-30)

- **Why:** the user asked to control the ranking pool's size ("a or b, or a b c, or a b c d"), ordering a few pictures at once by drag and drop.
- **How:** `Ranking.Pool` (0/2 = "This or this?", 3..6; the UI offers 2–5, changeable at any time, also mid-ranking). A round shows the picture being placed, ranked pictures spread over where it can still go (they keep their order and can't be dragged), and, while there's room, the next pictures of the setup to place (draggable too, so the first rounds of a setup are a free sort). The user's order is one more known chain: the picture's range splits into up to `pool` parts and the other new pictures get bounds for later. The first merge round steps down blocks below the setup's previous picture (as the pairwise merge does). Answers are tokens: letters for pairs, `<digits>` for a round (card indexes best first), so replay and Undo (drops a whole round) stay exact; Go validates the token syntax.
- **Measured** (1,320 pictures in 25 setups, every place exact): 2 at a time ≈ 12,200 answers, 3 ≈ 8,500 rounds, 4 ≈ 6,500, 5 ≈ 5,600; best 5 of each setup: 2,600 / 1,830 / 1,610 / 1,500.
- **Keys:** ←/→ move the selected new picture, 1–5 select a card, Enter "In order", U undo. "About the same" exists only for pairs.

## Phase 24 integration and QA findings (2026-11-30)

- **CHAOS worker processes hung or died** when run through the adapter. Two causes, both fixed in `outside/chaos/chaos_adapter.py`: (1) the `$cancel` reader thread blocked on the standard-input pipe, and on Windows a pending synchronous read blocks every other use of that handle, including CHAOS starting its spawn workers; the reader now reads a duplicate of the pipe and fd 0 becomes NUL; (2) the workers re-import the adapter as `__mp_main__`, so the CHAOS folder on `sys.path`, `import numba` first, a stream fallback (to `<tempDir>/workers.log`, never the CHAOS folder) and hidden console windows for ffmpeg now happen at module level, as CHAOS's own `run_desktop_app.py` does.
- **A tool that lingers after its result** (pool threads, CUDA DLL teardown) no longer hangs the job: the protocol runner closes stdin after a result or error event, waits the grace (10 s) and then stops the process tree, keeping the result. The adapter also ends with `TerminateProcess` on Windows.
- **Shell:** the main and tool-window shells look up `toolViews[id] ?? getToolView(id)`, so `ext-*` modules reach the generic view (they showed "Not available yet").
- **`OutsideService.Enqueue(tool, inputs, options)`** was added (W3 needed a generic submit; jobs go through the module's Validate).
- **Template "Session to highlights"** is listed only while CHAOS is registered (`templatesFor(catalog)`); the built-in list stays tool-free so its describe tests don't need CHAOS.
- **Sandbox QA (1180×720 and 960×600):** CHAOS added from `C:\Users\nickb\repos\CHAOS` through Inspect → consent → Add (catalogue detect, checks Ready); two synthetic 20 s recordings ran in about 20 s (0 highlights, as expected for test patterns); a re-run logged "Skipping 2 already-finished videos" and took 5 s; Cancel during analysis left no CHAOS processes within about 6 s. Not done: a run on real recordings with highlights (none were named), and the template pipeline end to end (it was checked by tests only).
- **Process:** builder worktrees started from an older commit and fast-forwarded to Wave 0 themselves.

## Template: CHAOS session to reels and a full video (2026-11-30)

- **Why:** the user asked for "a pipeline that takes in a folder location of videos, runs chaos, does sentiment analysis with local chat and gets a flow for things, then creates a couple reels and a full-length video".
- **Steps** (`modules/pipelines/templates_chaos_reels.go`, offered once CHAOS is added): CHAOS (all recordings in one job) → Local Chat "Mood and flow" (write, Markdown: a mood per clip with a reason, the arc, the full video's order, two reels of 3–6 clips with titles; kept in the Library) → Local Chat "Clip order" (extract: `full_order`, `reel_1`, `reel_1_title`, `reel_2`, `reel_2_title`) → Video Editor "Full-length video" (16:9, fit, 0.4 s crossfades, `{full_order}`) → "Reel 1" and "Reel 2" (9:16 on a blurred background, titled, `{reel_N}`).
- **What it needed:**
  - **A folder as a run's input:** `StartRun` expands a folder into the files at its top level (sorted; hidden and temporary files left out; the usual accept filter then applies). The Run sheet has "Choose a folder", and a path without an extension counts as a folder when filtering inputs.
  - **Outside tools that take their files together are together steps** (`Together = !perFile`): CHAOS gets every recording of a run in one job, and the steps after it work on the merged item.
  - **CHAOS writes a highlights list** (`CHAOS highlights <date>.txt`, role `highlights`): one block per clip with its file name, score, kind, tags, recording, start, length and up to three lines said during it, for Local Chat to read. Session to highlights' clipboard step now reads it (it was reading clips, which Describe flagged).
  - **Assemble takes a clip order** (`AssembleRequest.Order`, "Clips to use, in order"; takes `{vars}`): file names split on commas, semicolons or new lines, with or without the extension, ignoring case, quotes, bullets and "3." numbering (not the digits CHAOS names start with). Each file is used once. When nothing matches, every clip stays as it came, so a model's odd answer never makes an empty video.
- **Checked:** Go tests describe both CHAOS templates against the real modules with no problems, and cover folder inputs and the clip order. Not run end to end: the sandbox has no Local Chat model, and the Video Editor steps need the app window open.
- 2026-12-01 — Stem Splitter: four more presets from UVR's catalogue through audio-separator 0.47.1 (no engine change; the handler already takes any model name and knows these stem names): **6 stems** (`htdemucs_6s.yaml` + `5c90dfd2-34c22ccb.th`, 55 MB, + guitar and piano), **Lead vocal (karaoke)** (`mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt`, 913 MB; "Vocals" is the lead, "Instrumental" keeps the backing vocals), **Remove echo + reverb** (`UVR-DeEcho-DeReverb.pth`, 224 MB → No Reverb / Reverb) and **Remove noise** (`UVR-DeNoise.pth`, 127 MB → No Noise / Noise). Sizes are the release Content-Lengths. All four were run for real through `stems.separate` on a 30 s clip in the sandbox engine (CPU: 47 s, 22 s, 31 s and 190 s); karaoke is marked "best" because it runs about 6× the clip's length on CPU. The tool groups its cards ("Split a song", "Clean up a recording"); a preset without a fast/best pair has no speed badge; the step summary's first part is per preset (`presetSpec.Short`). Ensembles and the rest of UVR's list aren't offered. — Asked for on 2026-12-01.
- 2026-12-01 — Picks ranking, n at a time and per setup (docs/specs/picks-rank-n.md): rounds of 2–24 pictures ("Whole setup" = 24), base-36 round tokens, `@<g>;` setup switches (setup chooser in the ranking header, "Rank this setup" in the story line, progress in the Ranking panel), a persistent instruction line and a one-time coach card (hidden after "Got it" or the first answer). Deviations found in QA on the real app and fixed: (1) **RANK_VERSION 3.** Version 2 dropped everything known about a picture when two known orders disagreed (a round vs a carried session order, or anything below an exact top, where the order isn't kept), so a 24-card round placed one picture instead of ~12–22. Version 3 applies learned orders newest first, then carried ones, skipping only a disagreeing bound, and reads places below an exact top as "below the top". Since replay changes, version 2 rankings carry on afresh from what they settled (CLAUDE.md rule), never re-asking settled orders. (2) The setup chooser is a labelled button (it rendered icon-only as a ghost MenuButton). (3) Cards under 72 px hide their tag; locked ones are dimmed. Known limit: the merge across setups still places one picture per round (its rounds have anchors only), so with "every place exact" the across-setups part is the long tail; "the best K of each setup" keeps it short.
- 2026-12-01 — Picks Elimination (docs/specs/picks-elimination.md). The first request ("American Idol rounds, cut more at first, let n through at the end, zoom on hover") was revised mid-spec ("top n overall for every set; sets as cohorts halved each round; then merge the sets into bigger rounds cutting less and less until the designated picks"), and the spec follows the second. Choices the request left open: **n is the session's target** (changeable in the final); **shares** — each set is halved until it's down to its share of about 4n (proportional to its size, ≥ 1), so the merge starts with ~4n; **merge rounds** pair neighbouring sets (2, 4, 8… per cohort) and keep ½, ⅔, ¾…; the final comes when the next round would leave only a few over n (`< n + max(2, ⌈n/4⌉)`); **sets rotate round-robin** with a chooser to pick another; **big cohorts** are judged in heats of 12–48 cards with cumulative-rounded quotas (a guide, never a lock); **result** = winners picked, the rest of the elimination "not this one" (rejected stay rejected), one Ctrl+Z; rejected pictures are left out by default. The log is replayed like the ranking (Undo drops the last entry); Go checks its consistency, never the schedule.
  Integration QA (sandbox, 208-picture synthetic shoot, 1184×741 and 960×600): 208 → 81 → 41 → 28 → 20 end to end, breaks, peek, final, result and Ctrl+Z. Fixed: (1) the grid was sized from the stage's client box including its padding, so the top row was clipped; (2) the quota, kept count and heat number moved from the header bar (where they overflowed into "More" whenever the shoot panel was open) to the line under the instructions, and the final's "Let [n] through" stepper moved there too; (3) the peek needs 180 px (was 300), so it shows with the shoot panel open instead of falling back to the in-card lens; (4) the final's count always reads "n kept" (it said "you chose 0"); (5) the final's break card never asks for more than are left.
- 2026-12-02 — Picks: rank freely, label anything, look closer, upscale the picks (docs/specs/picks-free.md). The request ("let me freely rank at all points… move stuff around and freely annotate something as a pick, a favorite, whatever, AND see the image in the greatest detail… upscale everything") keeps the guided paths and adds freedom on top of them. Choices: **one "your order"** (`Doc.Order`, a permutation, empty until the first move) that every move edits — Lineup, elimination heats and the inspector — instead of editing the "This or this?" search (whose replay can't take arbitrary moves); until the first move it is the ranking's order, and after it the ranking carries on separately (Lineup offers "Use the ranking's order"); exports follow your order. **Favorite is a built-in label** (`"fav"`, a heart, key F) and the user can make up to 9 labels of their own (name + one of 9 token colours); labels never change a picture's state, and the elimination result leaves them alone. **"Go to the final" moved from F to Shift+F** so F means Favorite everywhere. **Keys act on the picture under the pointer**, else the screen's focused one. In a heat, P picks and keeps a card, X rejects and cuts it, and picked cards start kept; the elimination still decides the result (a picked card you cut becomes "not this one"). **The inspector** draws the original on a canvas (only the visible rectangle, true pixels above 200 %) rather than a CSS-scaled `<img>`, so 24 MP pictures zoom to 1600 % without a giant layer. **Upscale** opens the Upscaler inside Picks (`ToolClickIn`, Picks' Parts gain `upscaler`) with the picks, favourites, a label or Lineup's view in your order; results stay the Upscaler's (Library → Upscaled). `picks.csv` gains a `labels` column at the end.
  Integration QA (sandbox, 208-picture synthetic shoot, 1184×741, 960×600, dark and light). Checked end to end:
  - Lineup with filters, card sizes, the place numbers and the "differs from the ranking" line.
  - Drag to move with the caret and the ghost, in Lineup and in an elimination heat.
  - F on the hovered card, the T menu with a new label, the label dots and the filter chips with their counts.
  - P, X and F on heat cards: X rejects the card and cuts it.
  - V opens the inspector; Space, the wheel to 529 %, panning, the navigator, → and Esc.
  - Export → Upscale opens the Upscaler drawer with the 20 picks in your order.
  - Card tools on This or this? round cards.

  Fixed:
  1. Space and double-click on a picture smaller than the box went "to 100 %", which is below fit, so nothing happened. They now go to 2× fit there.
  2. A zoom at or below fit (the store's "-" can't know the fit scale) snaps to fit in the inspector.
  3. Card tools showed on the mouse-focused card as well as the hovered one, overlapping its neighbour on small heat cards. They now show on hover and on keyboard focus only.
  4. The Favorite button is a filled pink heart when on, in the card tools and the inspector.

## Phase 25 approved: Glam, photos only (2026-12-07)

- **Scope:** the user narrowed the first draft ("for photos I've already taken") before approving. Out: Live camera (no camera rule change), videos, hand gestures, Video Editor face effects. All are listed under SPEC §12 "Later".
- **Q1 (name)** and **Q2 (reshaping)** were settled as proposed: "Glam"; beauty reshaping only in Glam/Doll/Funny looks and Tweak → Shape; Natural never reshapes; no skin-tone controls.
- **Reactions** to expression ("moods") stay, evaluated per face on the still. The Party collection became **Moods**.

## Phase 25 spike S1 and Wave 0 (2026-12-07)

- **Pins (S1, nothing guessed):**
  - `@mediapipe/tasks-vision` **1.3.0** (Apache-2.0, exact in package.json). It ships a module-worker WebAssembly variant (`vision_wasm_module_internal.{js,wasm}`, ≈ 15 MB) next to the classic one; `FilesetResolver.forVisionTasks(base, useModule)` picks it. Glam bundles only what it uses.
  - `face_landmarker.task` float16 v1, 3,758,596 bytes, sha256 `64184e22…bc9ff`; `selfie_multiclass_256x256.tflite` float32 v1, 16,371,837 bytes, sha256 `c6748b12…e0e0` (storage.googleapis.com/mediapipe-models; `/1/` and `/latest/` are byte-identical today). Pack size 20,130,433 bytes.
  - Canonical face model: google-ai-edge/mediapipe @ `a908d668c730`, sha256 `8bac8044…e618`: 468 vertices, 468 UVs, 898 triangles; every vertex maps to exactly one UV (OBJ `v/vt` indices differ, but consistently). `frontend/scripts/glam-mesh.mjs` generates `glam/face/mesh.ts` (888 of 898 triangles counter-clockwise from the front; the rest are near-edge slivers).
  - Whether tasks-vision runs in a WebView2 module worker with the GPU delegate is checked by W1 in the app (fallback: the main thread, as the spec allows).
- **Face geometry travels in pass params, not an aux texture** (amends SPEC §5.1): `compileGlam` bakes each pass's faces (points already warped, pose, box, angles, inter-eye distance) into the pass's `layer` JSON. Why: no async face loading inside the clip renderer, thumbnails and exports get the same data trivially, and the editor's per-post params already carry ≤ 64 KiB strings (points travel as base64 Float32 x,y: ≈ 5 KB per face, ≤ 31 KB for 6 faces).
- **parts.png holds RGB masks** (R hair, G skin with 1 face / 0.5 body, B person), not grey class numbers (amends §4.3): map textures are sampled linearly and decoded by `createImageBitmap`, so class numbers would blend into wrong classes at edges and an alpha channel would be premultiplied away. It's bound by its own `partsUniforms` (`GLSL_PARTS`) so `auxUniforms`' fixed texture units don't move.
- **Stored clips may hold 16 effects** (`MAX_STORED_EFFECTS`); the editor still lets people add 8 (`MAX_EFFECTS`). A full Glam look is up to 9 face passes plus the colour look's posts.
- **Glam passes are in `POST_TYPES` but hidden** from the editor's picker (`EffectInfo.hidden`): they need a photo's face data. Each declares `layer` (free text), `amount` (0..1.5) and `rate` (motion speed for `f.integral`).
- **`GlamPlan`** carries `FaceData` and `Parts` paths and the photo's `Date` (for a frame's `{date}`); there's no `TimeMs`: "Make it move" gets time from the edit timeline like every render.
- **`glam` doesn't split inputs** (`SplitInputs` off, `MaxInputs` 4): `GlamService.Enqueue` submits one job per photo itself, and a photo strip is one job with 2–4 inputs.
- **`GlamService` additions:** `FaceState` also returns the staged copy's size and the photo's date; `ExportLookJSON` exports any look (built-in, edited or mixed), not only saved ones.
- **Pre-existing:** `GradeView.test.tsx` "writes a .cube only when the baker exists…" fails on main before Phase 25 (checked with the Phase 25 changes stashed); `core/packs` `TestInstallSkipsPresentAndSharesComponents` is occasionally flaky.

## Phase 25 packages W1–W7 (2026-12-07)

- **W1 finder:** a module worker runs MediaPipe when it can (module WebAssembly build), the page falls back to the classic build on its own thread; GPU delegate with a CPU fallback logged once (the GPU worked in the sandbox app). Faces get score 1 (the landmarker reports none). Tile runs scale z by the tile width. The parts map is drawn from the category mask; head crops feather at 12 %. `convertToBlob` writes RGBA PNGs with opaque alpha, which samples the same as RGB.
- **Finder tiles (architect, QA):** a crew photo (STS-135, four faces at ≈ 5.5 % of the width) gave 3 faces from the whole photo. The finder now also tiles when every found face is small (< 20 % of the width; 3 × 3 tiles of 0.42, 4 × 4 of 0.32 under 9 %); nothing found → 2 × 2 then the fine grid. All 4 found (2.6 s for an 8192 px stage). Real-app timings: 0.2–0.4 s per portrait once warm, ≈ 14 s for the first photo of a session (WebAssembly and model load through the dev server).
- **W2 face passes:**
  - Skin smoothing is an edge-aware separable bilateral at half resolution (not a guided filter); "even" pulls chroma towards a per-face mean measured at ≤ 64 skin landmarks; without a parts map skin falls back to the mesh's coverage. The CPU reference keeps the face-skin mean OKLab within 2 % for four skin tones.
  - The region atlas is three RGBA8 textures; mouth/eye openings are their own landmark polygons.
  - Shape signs: positive = more of the named thing (bigger eyes/nose/lips/head/forehead/cheeks, longer chin, wider jaw, corners up, brows up), except `faceSlim` (positive = slimmer). Wobble animates the warps only; later passes keep the t = 0 points. Mirror keeps the image-side half and blends colours (coordinate blending pinched features).
  - Hair lifts/lowers lightness by a capped fraction (luminance order kept); ombre/roots from the hairline to chin level; highlights follow the head's up axis (not a structure tensor).
  - A GL harness (`glam/face/glcheck`, `TOOLBOX_GL_CHECK=1`) renders every pass and style in headless Edge/SwiftShader: identity is bit-exact at "{}" and amount 0; GLSL matches `glam/math` to ≈ 2e-6.
- **W3 art:** 74 stickers, 34 paint designs, 14 frames, 17 particle SDFs (exactly `glam/art/ids.ts`). Pair art (glasses, whiskers, freckle-hearts, panda patches) draws once at the pair's midpoint; other art on a paired anchor is mirrored. "left"/"right" anchors mean the picture's sides. `head-top` sits 0.5 face heights above the brow/hairline midpoint (0.55 from the hairline put hats above real heads). Particles are stateless (each slot has a fixed phase), ≤ 400 per item. `halation`/`lightleak`/`glow` don't export their GLSL, so glamfx has its own small light shaders.
- **W4 looks:** 174 looks (natural 12, glam 12, soft 12, doll 10, y2k 12, kawaii 14, fantasy 12, hair 12, eyes 10, funny 12, moods 12, seasons 12, dreamy 12, art 10, booth 10). Mix never takes a `shape`; Mix names are "<palette> <donor> #<4 base36>". Payload numbers are rounded to 5 decimals (six faces fit in 64 KiB; an oversized pass is dropped and named). Art and toon looks use inline grade recipes; Old Hollywood spares reds with a saturation op.
- **W5 Go:**
  - The photo's date is its file time (no cheap EXIF date reader).
  - Grid labels and strip text are drawn in pure Go with `basicfont` 7×13 scaled (ASCII only; other characters print as "?").
  - The step's `Seed` stays a number (no `{vars}`); the template's "Collections" run parameter reaches Mix through the `{collections}` variable, read by `PrepareStep`.
  - Mix in `PrepareStep` uses a throwaway folder under `cache/glam/mix-tmp/`.
  - Imported names that are taken become "Name (2)".
  - Without a window, direct jobs fail with "Open Toolbox's window to render" and steps wait (`viz.ErrNoHost`).
- **W6 UI:** Candy tokens remap the app's colour variables inside `[data-design="glam"]`, so kit controls wear them. Thumbnails show each look at 100 % on one shared offscreen engine (serial), visible cards only. Export look… asks for a folder (no save-file dialog binding) and writes `<name>.glamlook`. Favouriting a Mix look saves it to Mine first. The saved session keeps built-in/Mine looks, Amount and face pick per photo (not unsaved Tweak edits or Mix looks). Rename of saved looks and sticker offsets aren't in Tweak yet.
- **W7 step:** a Collection select then a Look select (no grouped select in `components/`); `look`/`lookJson` hidden from params; Mix disables both with a reason.
- **QA photos:** six public-domain NASA portraits pinned in `frontend/scripts/glam-qa-fixtures.mjs` (five people of different skin tones plus the STS-135 crew); none wears glasses (Wikimedia rate-limited the rest), so glasses aren't covered by the fixtures.

## Phase 26 approved: Foundry (2026-12-10)

- **Answers at approval:** name Foundry, look "Obelisk"; per-project permission mode, default **Bypass** (the user runs everything in bypass), surfaced on the project card, the arm sheet and every run header, with Accept edits and Auto offered; checkpoint commits; approved specs committed in the repo by default (`docs/foundry/F-n-<slug>.md`); real smoke runs allowed (Haiku, `.dev/`, ≤ $1); embedded PTY plus system terminal; billing = the Max plan first, then an API key (SPEC §5.10 added), budget caps count API spend only.

## Phase 26 spike S1 and Wave 0 (2026-12-10)

Spike S1 ran Claude Code 2.1.341 for real in `.dev/foundry/spike/` (Haiku, about $0.35 in all). Fixtures (paths anonymised) are in `core/foundry/agent/testdata/spike-*.jsonl`.
- **No plan mode for read-only runs.** `--permission-mode plan` in `-p` switched the model to Sonnet, wrote a plan file into `~/.claude/plans/` and then hit "ExitPlanMode is disabled"; it cost $0.31 for a two-line answer. Read-only runs (spec, critic, retro, triage) use the default mode with `--tools Read,Grep,Glob` instead (SPEC §6.3 amended in practice: "plan" means "read-only tools").
- **The slim flag set** cut a spec-like run from $0.306 to $0.009: `--tools <list>`, `--strict-mcp-config` (no MCP config = none), `--disable-slash-commands` (no skills), `--setting-sources project,local` (no user plugins/hooks; the project's CLAUDE.md still loads) and `--exclude-dynamic-system-prompt-sections`. The user's setup otherwise adds ~120 tools and 68k tokens to every run. Every Foundry run uses this set; build runs offer the CLI's default tools (no `--tools`).
- **`--disallowedTools` is enforced under `bypassPermissions`**, also when the command is prefixed (`cd … && git commit …` was denied). So the git deny list holds in Bypass.
- **PreToolUse hooks from `--settings` JSON work with `--setting-sources project,local`.** A hook exiting 2 shows its stderr to the model as "PreToolUse:Edit hook error: …" and the result's `permission_denials` lists it; the model then works around the file. Hook stdin has `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`, `tool_name`, `tool_input`.
- **Resume + fork** (`--resume <id> --fork-session`) gives a new session ID and a warm cache (120k cache-read tokens, 738 written).
- **Stream-json input:** one `{"type":"user","message":{"role":"user","content":"…"}}` line; the CLI exits when stdin closes after the result, so the runner keeps stdin open until the `result` event and then closes it. Interrupt = `{"type":"control_request","request_id":"…","request":{"subtype":"interrupt"}}` → a `control_response` (success), then a `result` with `subtype: error_during_execution`, `terminal_reason: aborted_streaming`, exit code 1.
- **Budget stop:** `--max-budget-usd` ends with `subtype: error_max_budget_usd`, `terminal_reason: budget_exhausted`, `is_error: true`.
- **Billing signals:** `system/init` has `apiKeySource: "none"` on the Max login. `rate_limit_event.rate_limit_info` has `status` ("allowed"…), `resetsAt` (unix s), `rateLimitType` ("five_hour"), `overageStatus`, `isUsingOverage` and `unifiedWindows`. The plan counts as resting when a `rate_limit_event` says `status: "rejected"` or a result errors on a usage limit; `resetsAt` is the reset. The API-key path (`apiKeySource: "ANTHROPIC_API_KEY"`) wasn't run (no key on this machine); the runner reads `apiKeySource` either way.
- **Cost on the plan:** results report `total_cost_usd` and per-model `costUSD` with `costBasis: "list"` even on the Max plan, so plan cost is notional (Ledger "on plan").
- **The CLI inherits Claude Code's own env** when Toolbox is started from a Claude session (`CLAUDECODE`, `CLAUDE_CODE_*`): the runner strips them so a run is a fresh top-level session.
- **Wave 0 layout changes:** the playbook is embedded from `core/foundry/playbook/` (not `modules/foundry/playbook/`: the engine is in core and core never imports modules). The fixture-repo generator moved to F3. `FoundryService` methods take no context (Wails services here never do). Read-only runs get `ReadOnlyTools`; verify gets Read/Grep/Glob/Bash with `EditTools` denied.

## Phase 26 build and integration (2026-12-10)

Nine packages (F1 engine, F2 runner, F3 repos/git/claims/hook, F4 PTY, F5 Obelisk shell, F6 markdown + spec review, F7 terminal/changes/runs, F8 checks/ledger/playbook/steps, F9 prompts/playbook) merged into main.
- **Real runs:** `TestRealClaudeSmoke` (runner, Haiku, $0.008) and `TestRealFactorySmoke` (the whole lifecycle on a fixture repo under `.dev/foundry/smoke/`: triage → spec → approve → build → tests → your check → ready → done; Haiku everywhere, $0.035, 31 s, one checkpoint commit with the `Foundry-Item` trailer). Both are gated by `TOOLBOX_FOUNDRY_REAL=1`; the factory one also needs `TOOLBOX_FOUNDRY_SMOKE_DIR` under `.dev/foundry/`.
- **Long system prompts go through `--append-system-prompt-file`** (written next to the run's transcript), not inline: a brief plus the playbook can pass Windows' ~32k command-line limit. The flag isn't in `claude --help` but works (checked on 2.1.341).
- **`core/proc.Spec.ReplaceEnv`** (F2): the runner needs the child's whole env (it strips `ANTHROPIC_API_KEY`, `CLAUDECODE`, `CLAUDE_CODE_*` except `CLAUDE_CODE_GIT_BASH_PATH`, which the CLI needs on Windows). Unset behaviour is unchanged.
- **Claude Code is found at run time** (`lazyClaude` in `wiring_foundry.go`): the configured path, else PATH and the usual install folders (`agent.Find`, read-only; allowlisted in the workspace isolation test). Installing it or changing the path needs no restart. In a sandboxed run `TOOLBOX_FOUNDRY_FAKE_AGENT=1` swaps in the scripted fake agent (`TOOLBOX_FOUNDRY_FAKE_SCRIPTS` = optional script folder).
- **Service additions at integration:** `OpenRepoFile`/`RevealRepoFile` (repo-relative, refused outside the project), `ReadRequestFile` (dropped `.md`/`.txt` ≤ 1 MiB from anywhere; `FilesService.ReadText` only reads the library), `RunDev` (the project's dev command in the system terminal: Checks → Run it). The opener is wired with `foundrymod.WithOpener` (a function, so it isn't a bound method).
- **Tray and job tray:** "Foundry: 3 running · 1 needs you" in the tray menu (opens Foundry); the job tray's list shows one "Foundry · …" line. Foundry's runs aren't jobs.
- **Engine start:** in main.go's deferred chores (DB state and interrupted runs); `Stop` on quit interrupts runs cleanly and closes terminals.
- **F2 decisions kept:** the git deny list is merged into every run's `--disallowedTools` by the runner too (the agent package can't import foundry); variadic `--allowedTools/--disallowedTools`; `Wait` returns the result with a nil error after an interrupt.
- **F3 decisions kept:** claims/hook logic lives in `core/foundry/claims/claimfs` (import cycle); a `.quiet` older than 45 min is ignored (a crashed engine can't freeze edits); the hook fails open on its own errors; git output is parsed line-wise (no `-z`: proc's line reader caps lines at 1 MiB), so paths ending in spaces or containing newlines aren't supported; commits and restores over ~28 KB of path arguments fail (the engine doesn't batch yet).
- **F4:** "Open in system terminal" writes a one-shot self-deleting script (PowerShell on Windows, `.command` on macOS) because `proc.LaunchSpec` has no env; on macOS it runs `/usr/bin/open -a Terminal` directly (`proc.Launch` opens bundles only). The macOS PTY and terminal paths compile but haven't run.
- **F1 decisions kept:** budgets block only runs that would bill the API; verify may use one slot beyond `MaxAgents`; Scout ignores slots; triage skipped for Quick items; `Foundry-Round` starts at 1; an interrupted deploy goes stuck (never re-runs by itself); the brief cache key includes a lessons hash.
- **QA fixes (sandbox, fake agent, 1180×720 and 960×600, dark and light):** the chamber takes the width beside a 420 px queue column; the spec's Approve / Send back moved to a footer bar (the header overflowed); the terminal header hides billing/mode/effort below 620 px; permission modes read "Bypass", "Accept edits", "Auto", "Read-only"; "S" and "Take the wheel" reach tabs that mount later (pending flags in `ui/keys.ts`); a model-copied "F-1: " prefix is dropped from titles; settings refresh with `foundry:projects`; the project shell docks under the forge.
- **Known gaps:** no backlog for an interactive PTY (re-attaching starts blank); the estimated-cost chip on specs isn't shown (no estimate yet); acceptance/manual-test cards can't be edited by hand; completion toasts aren't batched (four specs → four toasts); the fake agent's spec always titles items "Add a greeting helper"; the API-key billing path is tested with fakes only (no key on this machine).

## Phase 25 QA: GlamLab on the six photos and the Glam screens (2026-12-12)

- **Stager lock:** two renders of one photo could rename onto an open `stage.jpg` at once ("Access is denied" on Windows); `ensureStage` now holds a per-folder mutex.
- **Head-top anchor** sits 0.32 face heights above the forehead (was 0.5: hats and ears floated above the hair). **Puppy ears** are one pair sticker beside the face (they were drawn twice, once on each cheek). **Mermaid scales** stay on the temples and cheekbones (they ran over the mouth).
- **Shapes you can see:** Funny looks barely moved (Bobblehead +0.7 % face width, Bug Eyes +17 %). Radial warps now scale evenly inside 40 % of their radius and ease out to the rim (`RADIAL_FLAT`, same curve in `glamshape`'s GLSL), with stronger head, face-slim, jaw, chin and forehead strengths. On the synthetic face: Bug Eyes ×1.37, Bobblehead ×1.25, Tiny Face ×0.81, Big Nose ×1.31. The no-fold rule still holds: gradient ≤ 0.6 at Amount 1, and a new floor keeps the area ratio ≥ 0.1 at the top Amount (1.5), so two compressions can't meet.
- **Big Nose** uses a new round `clown-nose` sticker (75 stickers); the red button nose read as a heart. **Music Box**'s notes float beside the head, not over the face.
- **Moods:** a mood look on a photo where no face shows the mood draws nothing (as specified). The stage now says so ("Waits for wink — set it in Tweak", opens Tweak).
- **Skin tone (acceptance 4):** `tone.json` judges each Natural look with its face and skin layers: all 72 (12 looks × 6 photos) move the face skin's mean OKLab ≤ 0.93 % L and ≤ 0.001 a/b. Four Natural looks also add whole-picture light (Sun-Kissed's and Golden Hour's warm grade, Morning Light's light leak, Soft Focus's halation). That changes the whole photo alike, as §0 allows ("colour looks apply to the whole picture"), and moves the face skin by up to 20 % L. `tone.json` reports it as `whole`. Taking those four to Dreamy is a one-line change per look if Natural should mean "nothing but the face".
- **GlamLab:** `TOOLBOX_GLAMLAB_ONLY` also takes a collection id.
- **Not Glam:** the sandbox job tray's "4 new failures" are old `grade-spots`/`unwatermark` jobs from earlier phases' QA in the shared sandbox.

## Phase 27 approved: Picks Rounds (2026-12-12)

- Approved with "ok go". Q1–Q5 settled as proposed: in Round 2 everything starts as going on and you cut; Round 2 shows only the set's likes, with the rest of the set read-only for context; the older modes stay; dislike stays (it marks "seen, no" and feeds the report); Finish replaces earlier picks after a confirmation that says how many.
- **Named `Doc.Funnel`, not `Doc.Rounds`:** `Doc.Rounds` already holds the narrow history (`[]Round`), so the type is `Funnel`/`FunnelEvent`/`FunnelReport`; the UI still calls it Rounds (SPEC §3.1 edited to match).
- **W0 did more than stubs:** the architect wrote the replay (`ReplayFunnel`), `normalize` and `FunnelSets` in Go, together with the 28 shared vectors, so W2 matches real vectors from the start. `Cap3` follows `Doc.Target` in `Normalize`. When going back revives more than Cap3 Round 3 likes, the replay keeps the ones liked earliest (by their latest like event).

## Phase 27 build and QA: Picks Rounds (2026-12-12)

- **W1 (Go):**
  - The report, Finish, FillSizes, WarmThumbs, the report export (`ExportResult.Report`/`ReportCSV`) and the fixture generator (`modules/picks/fixture`, library + `gen` command) are built.
  - Warm-up state lives in a package map keyed by `*Module`. Deleting a session stops its warm-up, and `WarmThumbs(id, tier, [])` cancels one.
  - A median of an even count averages the middle two.
  - Regroup (`mergeAnalysis`, `adoptAnalysis`) clears `Visited2`.
- **W2 (TS):** the replay and vote caching cost 0.006 ms per vote at 1,300 photos and 3,000 events; a justified layout of 1,300 photos takes 0.25 ms. Tiles may be off their exact aspect by ≤ 1 px (rounded edges).
- **W3 (UI):**
  - The strip collapses its secondary counters into "More…" below 1,040 px; `container-type` would clip the set popover. Cap1 and Target sit in a "Limits" dialog.
  - Tiles are `role="group"` with two `aria-pressed` half buttons.
  - Not done: the low-priority prefetch of the next 2 screens (overscan and the Go warm-up cover it), the "liked before, over the cap" label, and the analysis progress in "Grouping your photos…".
- **Studio as a lease (deviation from §0's wording):** Rounds doesn't flip the saved `studio` preference (Paint and Foundry share it, and a reload mid-Rounds left the Picks start screen without the shell). It borrows Studio with `useUI.leaseStudio("picks")`, which is never saved; the shell hides its chrome while the leasing tool is shown.
- **Fit (Rounds 2 and 3):** justified rows jump in height as photos move between rows, so whole rows per screen left up to half the screen empty. `fitLayout` tries rows per screen from 1 to 8 in steps of 0.02, shrinks a too-tall layout to the screen (narrower and centred), and keeps the one with the most photo area. A set's 5 likes now fill the screen.
- **Liked most = picks first:** sets rank by final picks, then the score (picks × 9 + went on × 3 + liked), then like rate. QA showed a 100-photo set with 24 likes and no picks named "your favourite" with the score alone.
- **One cap toast at a time:** repeated clicks at the cap replace the toast instead of stacking them.
- **QA** (sandbox, 1,300 synthetic photos in 32 themed sets, 38 setups found):
  - The whole flow ran through the real buttons at 1180×720 dark and 960×600 light: confirm dialogs, set navigation, cuts, the 20-pick cap, Finish (making exactly those the picks) and Save report (`.md` and `.csv` in the Library).
  - Vote to paint: 14 ms median including two animation frames. Scroll at 100+ fps with no long tasks; ≤ 60 tiles in the DOM.
  - The generator's numbers now fit portrait photos.
- **Dev handle:** `window.__picks` (the Picks store, dev builds only) for QA scripts. Vite serves modules with `?t=` stamps after hot updates, so a plain `import("/src/…")` from a script can get a second copy of a store.

## Phase 27 amendment: mass operations (2026-12-12)

- **Why:** you saw Rounds and asked to "mass operate": one click per photo was still too slow. SPEC §13 adds drag to paint, Shift+click ranges and whole-screen actions (Shift+A/D/S; the whole set in Round 2), each one undo step through the batch number `FunnelEvent.b`. It also makes the walls denser (`defaultRows` = clamp(round(h/180), 3, 10), up to 12 rows) and makes Picks open on the wall.
- **Builder notes:**
  - Drag hit-testing is layout math sampled every 4 px along the pointer path. Marks show at once and are applied as one `voteMany` on release. `voteMany` on 400 photos takes 0.07 ms.
  - The wall no longer remounts on the first like (its key included the Round 2 set key) or relays out on every vote (its aspect memo depended on `doc`).
  - A session left in the loupe or grid reopens there; otherwise it opens in Rounds (finished sessions on the Report).
- **QA (sandbox, 1,300 photos):**
  - A sweep across a row liked all 6 photos, a fast diagonal sweep liked 5 across two rows, and one Ctrl+Z took each back.
  - Shift+A liked the 25 on screen at 1180×720 and the 15 at 960×600, and one Ctrl+Z undid it.
  - Shift+click disliked a range of 8.
  - Open: the very first drag on a brand-new session, while `FillSizes` was still re-laying out the wall, marked nothing.

## Round 1 cap: two thirds of the photos (2026-12-12)

- You asked for Round 1 to keep up to "2/3 of the set". I read "the set" as the whole session (1,300 photos → 867), because "per setup" would make the cap change with every setup the analysis finds. `DefaultCap1(n)` = ceil(2n/3) in Go and `defaultCap1` in TS; `FunnelVersion` 2.
- Sessions already started at the old default (400) are raised on load; a cap set by hand to anything else is kept (SPEC §14).

## Rounds: "Good enough" then "Flaws" (2026-12-13)

- **Why:** you said the order of analysis matters: first pick what's good enough, then look for flaws. The sets round is now two: Round 2 **Good enough** (only what you mark goes on) and Round 3 **Flaws** (the old cut round, on the good-enough photos). The final is Round 4; the Report is screen 5 (SPEC §15). `FunnelVersion` 3; `cap3` is now `cap4`.
- **Your session is safe:**
  - Before any change, the whole database (an online `VACUUM INTO` copy) and every Picks session as JSON were copied to `<support>/backups/picks-2026-12-13/`.
  - The migration never touches Round 1 votes. A dry run on that copy kept all 1,316 Round 1 events unchanged (744 liked), Round 2, and the 21 visited sets.
- **Migration rules:**
  - Old Round 2 events become Round 3 events and old Round 3 events become Round 4. The screens move up one from the old final on.
  - A funnel that had passed the old Sets round gets one synthetic "good enough" batch, so everything that went on still does. It goes before the first non-Round-1 event, plus a follow-up after each later Round 1 like.
  - The set on screen was never saved before version 3, so a funnel that was in the old Sets round starts Round 2 at its first set. Your session was on set 2: `set2` is put on that set by hand, once, with Toolbox closed, after a fresh backup.
- **The set you're on is saved now** (`Funnel.Set2/Set3`), so quitting comes back to it.
- **Report:** a "good enough" column, score `picks × 9 + went on × 3 + good enough × 2 + liked`, and a "Flaws cut …" finding (at most 7 findings).

## Report: names box and folders (2026-12-13)

- **Names** are camera names (what a photographer's contact sheet calls them), else file names, in the order you picked them: the same names as `picks.txt`.
- **Folders** are copies in child folders of one export folder (SPEC §16). I chose eight collections from what Rounds records. Five tiers by how far a photo got (picks, close calls, finalists, cut for flaws, liked in the sweep) never overlap. Three cut across them: second thoughts (any mark changed or taken back), the best photo of each set, and your favourite set.
- They come from the funnel, not the picked state, so they work before Finish.
- **Leaving a set round early:** the next round's tab now works before it's reached. It asks the same question as the main button, as SPEC §4.4's "Next round → any time" intended. The main button stays "Next set →" until the last set.
- **QA** (sandbox, 400 synthetic photos, 14 setups, 1180×720 dark and 960×600 light): Round 2 left/right halves gave good/not; Shift+A marked a whole set and one Ctrl+Z took it back; the set was saved in `set2`. Leaving Round 2 asked about the 100 unanswered photos. Flaws showed only the good-enough photos and cut with the right half. Finish made the 4 likes the picks. The names box listed them, and Make folders wrote the six non-empty folders, the report and `About these folders.txt`.

## Rounds: super likes and turning photos (2026-12-13)

- **Super like is a flag on a like event** (`FunnelEvent.S`), not a new vote value, so every `v == 1` rule (caps, eligibility, report, collections) stays as it was and Ctrl+Z/redo work unchanged. In Go and TS, a like on a photo that is already liked in round 1 now updates the star instead of being ignored; with S = 0 that gives the same state as before, so existing sessions replay identically. Go's normalize clears S on anything but a like.
- **Where it shows:** the star belongs to the round it was given and every round after (the user: "the rest of the rounds going forward"), not to earlier rounds.
- **The far-left strip is 22 % of the photo**, so the like half shrinks to the next 28 %. A narrower strip was hard to hit on small tiles.
- **Turning is display only** (`Item.Rot`), as "Picks never edits pictures" requires. Exported copies aren't turned: that would mean re-encoding or writing EXIF orientation into copies, which can come later if wanted. A turn changes the wall's layout, but the wall no longer re-anchors its scroll for that, only for size changes, so tiles don't jump under the pointer.
- **QA** (sandbox, 120 synthetic photos, 1180×720 dark and 960×600 light): ↺ ↻ appear only at the top middle. Turning laid the photo out on its side without scrolling. The far-left click, a drag across the strip and Q all gave stars, while a plain like click kept only the heart. All five stars carried over to Good enough, and the sticky peek showed the star.

## Phase 28 foundation (W0, 2026-12-13)

- **Approved** with Q1–Q7 as proposed ("yes this is wonderful").
- **`container-type: size` doesn't trap fixed-position children.** Checked in headless Edge 158: a `position: fixed` child of a `container-type: size; isolation: isolate` box stays at viewport coordinates, and `inset: 0` covers the viewport. So the window content root is the `app` container directly, and full-cover overlays are kept inside their window with `--win-inset`. WebKit (macOS) is assumed to match the spec change that removed layout containment from `container-type`.
- **A family is a shared-store family, not `Descriptor.Base`.** Only Video Editor + Edit Studio share a store (`registerSharedStoreFamily`); Subtitles and Selective Color have their own stores, so they get their own windows, as their pop-outs already do. SPEC §3 was corrected.
- **`DesktopService.SetMainTitle(app)` takes the app's name**, and Go composes `"<app> — Toolbox[ — <workspace>]"` (`desktop.MainTitle`), so the workspace suffix the title already had is kept.
- **`useUI` stays the compatibility layer.** `navigate`/`handOff` call a navigator the desktop registers (`setNavigator`); without one (OS windows, tests) they behave as before. `view` is the focused window's app, or `"desktop"`.
- **Commands are keyed `<window>\u0000<id>`** when registered inside a window; `currentCommand(id)` prefers the focused window's.
- **Enforcement starts with allow-lists:** `desktop/contract.test.ts` (33 files with raw key listeners) and `scripts/check-css-viewport.mjs` (39 CSS files) list today's offenders; W4a/W4b empty them, and both checks fail if an entry is stale. The Toaster, BootError and the Library picker stay screen-relative: they are app-wide.
- **Pre-existing test failures** (not from this phase): `GradeView.test.tsx` "writes a .cube only when the baker exists" fails on main without these changes; `flipbook/frames/saver.test.ts` is timing-flaky under a full parallel run and passes alone.
- **Two localStorage keys, not one.** Preferences (pins, shortcuts, widgets, wallpaper, auto-hide, restore, sleep minutes, reduce motion) live in `toolbox.desktop.prefs` (`desktop/prefs.ts`, W0, shape frozen); the window session (open windows, frames, focus) lives in `toolbox.desktop` (W1's `persist.ts`). Two owners, no shared file. The first run migrates `toolbox.ui`'s pinned and recent tools into pins and shortcuts.
- **`useWindowDocument` / `useKeepAwake`** live in `desktop/window/hooks.ts` (W0), so the tool sweeps can adopt them while W1 builds the frame.

## Phase 28 build and QA (2026-12-13)

- **Six packages merged** (W1 frame, W2 taskbar/Start/Activity, W3 surface/widgets/drops, W4a–c tool sweeps). Both contract allow-lists (raw key listeners, viewport CSS) are empty: every tool routes keys through its window and lays out by its window.
- **Start replaces the palette:** `shell/CommandPalette.tsx` re-exports Start; `useUI.paletteOpen` opens it and `useUI.trayOpen` opens Activity, so every existing caller keeps working.
- **Native drops carry no pointer position** (`FilesDropped` has only a target id): window contents carry `id="window-drop:<id>"`, taskbar buttons `tool-drop:<app>`, and a document-level `dragover` tracker covers the rest for 1.5 s.
- **Undo across sleep:** `lib/parkedHistory` gained a sleep park (`parkForSleep`, adopted up to 7 days later; pop-out parks keep their 60 s limit).
- **Title bars never repeat a document name** the tool's own header already shows (the frame watches its header slot); the taskbar, previews and the switcher still name the document.
- **Job rows** drop their message column below 560 px (a container query), so they fit the Activity flyout.
- **Vault:** closing its desktop window locks it (the keep-awake says so first). **Foundry's "Open in Studio mode"** asks for full screen once per page load; the window's remembered mode wins after that.
- **Fast Refresh:** `Taskbar.tsx` and `ShortcutsOverlay.tsx` export non-components, so Vite reloads them fully; harmless.
- **QA** (sandboxed dev build, your own Toolbox untouched): 1600 × 900 and 960 × 600 dark. Windows open, cascade, snap to edges (left/right halves), the switcher (Ctrl+`) cycles most-recent first, sleep shows the card and wakes on focus, session restore brings windows back asleep except the focused one, 960 × 600 opens tools maximised with the taskbar auto-hidden. A window drag with 4 awake windows (Library, Downloader, Pipelines, Video Editor) ran at p50 6.9 ms / p95 7.0 ms per frame.
- **Full suite:** 6,970 tests pass; the only failure is the pre-existing Color Grader `.cube` test.

## Desktop: one-click controls, groups, Forge (2026-12-13)

- **The two-click bug** was the windows layer re-ordering its DOM children on focus (`order.map`): the window under the pointer was detached and re-inserted mid-click, so the click (or the pointer capture of a drag) was lost. Windows now render in a stable order (when they opened) and stack by z-index from `order`. Verified in the sandbox: one click minimises a background window; a drag started on a background window moves it.
- **Part B:** "do the new look too" approves §B1 (Forge) and §B3 (Pipelines in light) with Q5–Q7 as proposed; §B2 (the second-brain tools) still waits for Q1–Q4.
- **Forge tokens:** surfaces rebased to a blue-grey metal ramp (dark) and brushed steel (light). `--fg-subtle`/`--fg-muted` were raised (dark) and lowered (light) to keep every text pair ≥ 4.5:1 on the new hover/active surfaces. The vocabulary is global CSS (CSS Modules would rename keyframes). The sheen uses a fixed-attachment gradient, so every chrome surface reads one pointer position written at most once per frame.

## Second-brain integration (Phase 28 Part B, 2026-12-14)

Collected from the seven builders' commits and code comments, plus the integration pass.

- **Built-ins and packs:** inbox, notes, workbench, later, boards and atlas are `packs.BuiltIn` (no download); Recall is in the Local Chat pack (`chat-engine`, `chat-default`), so it appears with Chat.
- **Proof tests wire the real tools:** `registerMindForTest` calls `wireMind` with a temp DB, `core.NewJobs` and a nil text generator, so the pipeline-step, step-variable and pack tests cover every `wiring_mind_*.go` tool. `varTypes` gained `note_path`, `note_name`, `board`, `added`, `related`, `answer`, `sources`. **Inbox's `{added}` became a number** (it was text) because Boards' `{added}` is a number and `varTypes` is keyed by name.
- **Wiring order:** `wireMind` ran alphabetically, which put Inbox before Notebook, Boards and Later. It now runs `notes, boards, later` first, then the rest by name, so later wirings can use `mindNotebook`/`mindBoards`/`mindLater` at wiring time (the hooks still read the vars lazily).
- **Inbox routing:** `Deps.Later` / `Deps.Board` run before `RouteInboxItems`, so a failed hook leaves items open. Later skips links and files already waiting and the hook skips thoughts already there, so retrying never doubles. "To board" adds tiles to the board named `Destination.Board` (new, optional field), default the board called "Inbox" (made if missing): links as link tiles, pictures/videos/audio/notes as file tiles, other files and thoughts as text cards, a voice memo's transcript as a text card beside its sound. One board save, so it is all or nothing.
- **Notebook as the one writer:** Inbox's daily-note append, Recall's "Save to today's note" and Workbench's log entries use `Notebook.Append` (history, index and change events stay consistent) when wired; without it each falls back to its own atomic write. Notes made as new files by Inbox are still written directly (the watcher/rescan indexes them).
- **History prune** runs in main.go's deferred chores (a directory walk, no start-up cost); Notebook's own prune on first `Hold` stays as the backstop.
- **Widget ids:** the spec's "Continue (Later)" is id `later`, because `continue` already means "Pick up again" (projects). Existing users get the four new widgets appended, on (`parsePrefs`). All four render nothing when empty (not even a header), unlike the older five. Resurface keeps its day's dismissal in `localStorage["toolbox.desktop.resurface"]`; Notebook opens a note from `Handoff.project.id` (the note's path).
- **Templates are honest about what steps exist.** No step reads Inbox or Later items, so: **Inbox zero** asks Recall (scope all) to list Inbox items older than 7 days with a suggestion for each and appends the answer to `Notes/Reviews/Inbox zero.md` (daily schedule, off); sorting stays a click in the Inbox. **Archive what I read** takes links (not "Later items marked done") through the Web Archiver and appends a line to `Reading/Archive`. **Voice memo to note** takes audio files (drop them, or watch `<library>/Inbox`; the watch ships off and empty). **Weekly review** (Sunday 18:00, off) uses Recall's "week" scope and makes a note in `Reviews/`. **Progress timelapse** turns pictures into a GIF with Flipbook's step (the GIF & Contact Sheet tool takes video only) and logs it with "Log to project"; the project is the user's choice, shown as a warning like other unset choices. Packs: chat, speech, docs, chat, media. A Recall-first template reads no files (`From: none`).
- **Test harness:** the template describe test accepts a user-choice flagged as a step warning as well as a problem, and ignores "Download a model in Local Chat first" (no model in the harness).
- **Frontend fixture:** `pipelines/catalogFixture.ts` lists the seven tools with their hidden step modules (`notes-job`, `workbench-log`, `later-add`) and the step-only `notes-make`; defaults are the Go dump. Window sizes: Inbox and Recall small (720 x 560), Atlas and Boards heavy.
- **Architecture:** `/^atlas\//` is shared code; `src/atlas/architecture.test.ts` stays because it also forbids React and bindings.

## Home and one app at a time (SPEC §24, 2026-12-14)

- 2026-12-14 — The desktop no longer has windows: Home shows every app; an app opens alone, filling the desktop area above the taskbar. — Your call after Picks' Flaws round stopped taking votes in your app (not reproducible in a sandbox, with your session or a synthetic copy); the window frame's pointer handling was the suspect, and windows weren't earning their complexity.
- 2026-12-14 — Implemented inside the existing window store rather than a new one: every window is `maximized` (or `fullscreen` when a tool asks), focusing one minimises the rest, Home is `focused === null` with everything minimised. — Keeps the frozen types, session restore, sleep, keyboard routing (`setKeyTarget`), the window contract hooks and Flipbook's camera stops (a hidden app is "minimised") working unchanged.
- 2026-12-14 — The taskbar stays (Start, pins, open apps, status). — It's where jobs, Focus and receiving show; on short screens it auto-hides while an app is open, so the app is effectively full screen. The app bar's Home button and Mod+Backslash go back to Home.
- 2026-12-14 — Background apps read "Open" (taskbar, previews), not "Minimised"; the switcher shows only "Asleep". — Every app but the one on screen is minimised now, so the word carried no information.
- 2026-12-14 — Sleeping or closing the app on screen goes Home (not to the next app). — Matches "click an app, use it, go back Home"; the taskbar and Mod+` bring back another.
- 2026-12-14 — `resetDesktop()` (desktop/testing.ts) clears the saved session. — A mounted DesktopShell restored an earlier test's session over the current test's windows.


## Phase 29 foundation (2026-12-22)

- **Approved** by Nicole on 2026-12-22, all four tools as bespoke tools. SPEC.md is the approved spec; `docs/specs/phase-29-build.md` holds the interfaces and package ownership.
- **One mixer, in TypeScript** (`blocks/live-audio` BoardCore), instead of a Python `arrange.render` beside a Web Audio live graph. The spec asks for a render that matches the live take to −60 dBFS, and for Cabinet's effects in every tool and in pipelines. Two mixers would have to be kept identical by hand; one can't disagree with itself. It runs in an AudioWorklet live and in a Worker offline, so renders need Toolbox's window open (as Edit Studio's do) but not the AI engine. The Python engine still does analysis and Bloom.
- **Stems live in the worklet as 16-bit PCM**: eight five-minute stereo stems are 420 MB that way and 850 MB as float.
- **`arrange-work`** is one hidden quiet module for all background work, so the three tools share caches and results.
- **Four `ProjectKind`s became three**: Cabinet's racks are small JSON in `<support>/arrange/racks.json`.
- **Migration 0017** adds the kinds `horizon`, `overprint` and `jam`.
- **Packs:** Horizon and Overprint are in the Music pack; Jam and Cabinet are built in (they need no download).
- **Bindings were generated** with the generator from wails v3.0.0 itself (its CLI doesn't build from the packages available in the cloud workspace); it reproduced the committed bindings byte for byte before any change.
- **Linux baseline before any change:** Go tests fail in core, core/deps, core/focus, core/mediaindex, core/pipeline (`TestRetryFromJobTrayResumesItem`, timing), desktop (test build), modules eraser, foundry, paint and trimmer. All are platform differences.

## Phase 29 wave A (2026-12-22)

- **Looks chosen** (reasons in `docs/specs/phase-29-looks.md`): Horizon is the handscroll, Overprint is the wall of nine prints, Jam is the creature. The other six studies stay in the lab (`/?window=musiclab`).
- **Event time:** `SoundPlan.events[].sec` is output time; clips, curves and windows use timeline time. Stop and play are logged as `master` `play` 0/1.
- **Master inserts** apply only to a mix rendered without stems; with stems, the mix is the exact sum of the lanes. The live safety limiter (−0.5 dBFS) is on the live output only.
- **Fair loudness** holds an effect between −24 and +3 dB of its dry input, and holds still on silence.
- **Files are keyed by content** (`tracks.FileKey`: size and samples of the file), so moving or copying a sound keeps its analysis, Bloom stages and warps. Everything made from a file lives in `cache/arrange/<key>/`.
- **Bar 0 of a Track is its first downbeat.** Anything before it isn't in the per-beat and per-bar arrays. Stems of a song share one grid.
- **Low end:** one bass and one drum kit own the range below 120 Hz; cutting the kick whenever a bass plays would wreck drum loops.
- **Finish loudness:** clean −14, club −10, hyperpop −8 LUFS, true peak at or below −1 dBTP.
- **Alignment is measured per stem** (its typical offset from the 16th grid in four-bar windows), because matching single hits between two different rhythms flags good music.
- **Beat This! wasn't compared:** its weights can't be downloaded from the cloud workspace, and the ten hand-checked songs aren't there. The finer grid is exact on generated songs (≤ 0.3 ms); real songs are measured by onset fit only (`docs/specs/phase-29-grid.md`).

## Phase 29 wave B (2026-12-22)

- **Rubber Band 4.0.0** is a pinned managed tool in the Music pack, run as a separate process (GPL). The Windows checksum comes from Scoop's manifest, because the project's own site can't be reached from the cloud workspace; the install checks it against the real download, so a wrong one fails safely. **The Mac archive isn't pinned**: a system `rubberband` 3.0 or later on PATH works there.
- **Warps** align bar 0 to the sample. Click tracks at 100 and 128 BPM warped together stay within 3.7 ms over 4 minutes (limit 5). Playback uses tape speed until a warp is ready.
- **Half and double time** are handled by re-counting a grid ("folding"); block offsets are in folded source bars. A grid set by hand is marked `gridFrom: "hand"` and listening never overwrites it.
- **Exact split** in Blueprint: a loop cut mid-pass becomes three blocks; splits through a stutter, chop, tape stop, fog or saved move are refused with a sentence.
- **Jam:** Go turns the raw log into moves and versions back into events (one source of truth). `session.json` on disk is the truth for sessions. A touch starts a session but not playback; a take ends by itself after two minutes stopped. An unedited map renders bit-exact.
- **Horizon** gathers sounds as real 128-bar loop blocks, so mute, level, undo and export work from the first second. Redrawing keeps the old land as an untaken trail. A path doesn't store the stroke that grew it.
- **`Module.Saved`:** moves saved from Jam reach Horizon and Overprint through `arrangework.Config.Saved`, set by the wiring, so no tool imports another.
- **Test builds for Nicole** live in `.dev/music-handoff/play/` with their own data, library and tools folder.

## Phase 29 wave C (2026-12-22)

- **Every render gets its own folder** inside the job's TempDir. Stems are named by lane, so the dry render used to write over the wet one and exports with dry stems came out dry.
- **Planner:** versions are built on a 4-bar phrase grid; only `floor.Legal` blocks are written; nine are picked for being unlike each other (nearest pair ≥ 0.5 of 1 in tests). Every third pick ignores taste. Nothing judges shape.
- **Overprint pulls prints from angle recipes, not from `plan.Grow`**: angles need fragments shorter than 4 bars. It uses the planner's distance to keep a wall's prints apart. The default angle is a plain one, "Straight over".
- **Fifteen angles** ship: Straight over, the spec's eight, and six of our own (voicemail, last one standing, stuck record, walking backwards, thrown to the echo, lighthouse).
- **Forks:** a path you walk into is cut loose from its parent, so bars before the split stay editable. Splits snap to a 4-bar line and never cut a sung line.
- **The Jam creature grows from the stems** (body plan, limbs, plates, palette from sound traits and a content seed), so each song has its own animal.
- **Tension releases on the next bar** whatever Snap says; **What next?** is a rule list; **Density** and **Groove steal** learn from the live sound, so they need a bar heard first.
- **The Cabinet stress test** takes 48 random settings per effect in the everyday suite; the acceptance run is `STRESS_RUNS=1000` (minutes per effect).
- **Built-in loops** moved to `blocks/loops` so Jam and Cabinet share them.

## Phase 29 wave D (2026-12-22)

- **Pop-outs and popups deny the camera, microphone, location and MIDI explicitly.** Reading Wails v3.0.0 showed that a Windows window without a permission list is allowed everything, so "pop-outs keep the defaults" broke the main-window-only rule since Phase 22. Reading the clipboard stays allowed there, as before.
- **MIDI** uses Web MIDI in the main window, never SysEx. WebView2 reports it as permission kind 11. Not yet run on Windows or with a real controller.
- **Launchkey Mini MK4:** the layout is a preset with its sources in `tools/jam/controllers/preset.ts`; the mod strip and middle pads are unconfirmed and can be relearned.
- **Taste** is shared by Horizon and Overprint. Breeding ignores it.
- **The Deep End** ships the spec's eight instruments plus Undertow and Washing Line, with Black Hole and Weather on the same shelf. The blind comparison is still to do by ear (`docs/specs/phase-29-deep.md`); the first to cut is Washing Line, then the Familiar.
- **Fourteen workflows** ship (`docs/specs/phase-29-workflows.md` has the 20 concepts). Three new steps: Cut a loop kit, Make a living page, Print and fold.
- **Stem Splitter** can leave ready stems alone (`skipReady`), so a workflow takes songs or stems.
- **The Ableton Live Set writer** fills a set the person saved from their own Live 12 (chosen once, shared by the tools). It is experimental and hasn't been opened in Live yet.
- **Master instruments aren't in stem exports** (Tension, Freeze, Memory, instruments on the whole mix); the export says so.
- **A running job is never overwritten by a stale "queued" copy** of itself in the window's job list.
- 2026-12-23 — **Overprint makes whole records** (Nicole: "sparse trash that doesnt actually use everything"). Every print that is not a hand-picked angle comes from `modules/overprint/mash`: 2:30–4:00, every stem, whole sung sections over a backing chosen by harmony. Keep defaults to 1 (no limit) and only rations hand-picked angles, which now last at least a minute and use every song. The wall is seven or more records and at most two strange ones.

## Phase 29 round 2 (2026-12-23, from Nicole's own session)

- **No built-in sounds, anywhere.** No loops, no filling from the Library, nothing written to the Library by itself. This replaces the spec's "three sounds from the Library already moving". An empty tool invites a drop; the last piece reopens as it was.
- **Overprint arranges whole songs from every stem by default** (`modules/overprint/mash`): 2:45-3:40, whole vocal sections, both songs' bands, every stem used or a sentence saying why not. This replaces the spec's Keep of 15 % and its rule that a remix holds no more than 15 % of the original: she built this for mashups and remixes that sound good. Keep defaults to 1 and only applies to strange angles picked by hand. A wall is seven records and two strange ones.
- **Stretched stems are 16-bit FLAC** (the mixer's own precision), not 32-bit WAV: eight of them load as about 200 MB instead of 800.
- **Wall previews are kept in the window's IndexedDB** (240 newest), so a reopened sheet answers the first hover.
- **Test with full songs.** The media server answers 4 MiB at a time; every earlier check used files small enough to hide a reader that forgot to ask for the rest.
- **Panic leaves the crossfader alone** (the spec says every control): centring it threw the second song in on top.
- **Whole stems aren't put through Bloom** in Horizon (4 GB for a four-minute stem); they play as made.

## Overprint round 3: composing (2026-12-23)
- **Nothing laid over a print changes its blocks.** Track levels, swing and twists live on the print (`mix`, `swing`, `twists`) and are applied when the score is built, so each can be taken off again and shown for exactly as long as it lasts.
- **Swing is in the mixer** (`SoundLane.swing`), not in stretched copies: every off slice is read late, joined in the quiet just before each attack. It is heard about a tenth of a second after the slider moves. Voices stay straight unless their track says otherwise. The Ableton export doesn't carry it.
- **Twists replaced angles.** Twelve, in plain words, stackable. Old angle IDs map onto them; the recipes and Keep are gone. Prints made from angles keep their blocks.
- **A stopped engine starts as soon as the first 20 seconds of sound are in** and reads the rest while it plays. A plan overtaken by a newer one is dropped, and stretches nobody waits for any more are cancelled.
- **What she places by hand is on purpose:** the craft floor doesn't flag it, and a drum pattern she picks is laid whole even where a song's drummer plays.
- **Splits don't fade.** Blocks that read straight on are joined before the plan is built.
- "Register" is called "Line up" and its stamp "Beat found by ear" / "Beat checked".
- **Shaders of the looks and the Cabinet go through `looks/common/tame.ts`** (safe `pow` and `normalize`). Jam flashed black squares on a real graphics card: one not-a-number pixel in the creature's skin, spread by the glow. The software renderer used for checks never shows this; to look for it, scale `normalize` up by half a millionth and read the float targets.

## 2026-12-23, phase 29 round 4 A: the Ableton project

- **Warp on, two exact markers.** Every clip reads a copy already at the print's tempo, so warping at that tempo changes nothing on opening, the loop is counted in beats (clips snap to her grid), and if she changes the tempo the whole arrangement follows. Unwarped clips would be bit for bit but would fall apart on the first tempo change. Modes: Beats for drums, Complex Pro for voices, Complex for the rest.
- **What Live can't show is printed, lane by lane.** A lane with effects, swing, a tape stop or a reversed stretch plays a rendered copy of itself (the plain stem still goes into Samples/Imported). Cuts, stutters, loops, levels and fades stay real clips of the real stem. The automatic low cut and the dip under the voice don't force a render: they are left out and the Read me says so.
- **The template.** Chosen one, else one of Live's own found where Live installs (only sets passing the same checks), else asked once. Live 11 and 12; the clip may be in the arrangement or a session slot. Its devices, clips, automation and master chain are not carried over. Songs are grouped only when the template has a group track to copy.
- **Format knowledge** comes from public sets (Live 9 to 12.4) read on this machine, none committed. Clip fade lengths are in beats: no public set had a non-zero one, so this rests on how another open-source converter writes them.
- **Name of the folder:** "<name> Project" beside the export's own folder, self-contained.

## Phase 29 rounds 4 and 5 (2026-12-23)
- **Audio is streamed** in pieces from raw PCM files Go writes once (`core/arrange/pcm`, 8 GB budget), so the number of songs isn't limited by memory. `docs/specs/phase-29-live-audio.md` has the contract and measurements.
- **Overprint has no ceiling:** no song limit, and nothing she places is muted, thinned or refused. The craft floor only advises.
- **The bed is drawn as it will sound:** saturation follows the engine's own loudness, measured against the print's full level; hatching means silence and names the twist that does it.
- **Twists can be kept off a block** (`Block.without`): those blocks are out of the twist's reach and put back untouched.
- **A track's name belongs to its file** (`core/arrange/labels`) and shows in every music tool.
- **The app's volume** is applied at `speakers(ctx)`; exports and recordings never pass it. Above 100 % a limiter protects the output.
- **Loose sounds** are cut by themselves from what she adds (she asked), into `Loose sounds/` in the Library; nothing plays them unasked.
- **The Ableton project** copies the track and clip of a real Live set and changes only fields that are there. Not yet opened in Live.
- **Records commit** (Nicole: long ones were "so repetitive and like way too much going on"). `modules/overprint/journey.go`: one band holds a chapter and carries straight on through its song, one voice at a time, sections differ by who is there. New prints are 3:30 with at most four tracks at once unless she sets **Length, At once and Variety**. The old set maker cut to a new spot about 22 times a minute; this one about 6.
- **Dialogs the shell itself shows** sit in `.shellDialogs`, over every window.
- **Jam's mixer:** the blend (`mix/blend.ts`) has no memory: the same faders always give the same result, so a take renders as it was heard.
- **Keys** (Nicole: "formant shift each track within each song to match the key of the host"). A song is the host; the others follow it exactly, up to three semitones, or not at all. Any track can be tuned by itself (±12), hold its formants or let them follow, and have its formants moved on their own (±6). Relative keys count as the same key. Drums stay unless tuned by hand. Rubber Band can't move formants alone, so `warp.Run` stretches longer with formants held and reads the result faster; `tone_test.go` measures it. In Overprint this sits on the sheet and the print's lanes; the default there is still "meet halfway". In Jam it is off until asked for, and each new copy comes in on a bar ("fit" n, "semis"), so a take keeps every tuning it had.
- **"At once" is reached, not only allowed** (Nicole, 2026-12-24: eight songs, set to 6, "only ever puts like 3"). Full sections have that many tracks, calm ones 60 to 80 % of it; the songs heard least come on first; one bass and two singers at most.
- **A song's colour is its album art's** (Nicole: "use the album art metadata as the color encoding if available"). `core/arrange/art` reads the picture inside the file; a stem takes its song's (from the output history, else a file of the same name in Downloads beside Stems). Vivid counts more than large. Two songs that would look alike get the art's next colour, or the same one turned a little. Black and white art, or none, keeps the usual colour, because grey means muted on the bed. A colour she picks herself always stays. In Horizon a song's stems share its art's colours, ground down to look like mineral pigment (slots from 0x1000000 up).
- **Jam: one in, one out** (Nicole, 2026-12-24). Bringing a queued song in fades the longest-standing audible one out at equal power and takes it off; a tick in Next turns it off, and moving the leaving fader keeps that song. If it was the key host, the set stays in its key (`keyHost` "key:G major").
- **Performance pass (2026-12-24).** Measured, not guessed: job times from her own PC, traces of the window here.
  - Moving pictures use `desktop/window/frames.ts`: nothing is drawn in a minimised or covered window, and half as often while nothing plays or is touched. A new loop uses it too.
  - In a frame loop never read layout and never write a value that hasn't changed. Both laid the whole of Overprint out again 60 times a second.
  - The sheen's position is set on the metal it lights, not on `<html>`: every mouse move restyled everything on screen, in every tool.
  - Long work (stretching, the AI engine) runs at below-normal priority, so up to 12 stretches may run at once instead of 4 without touching the sound.
  - Stem splitting goes over a song once instead of twice (`shifts=1`, Demucs's own default).
- **Jam clears up after itself** (Nicole, 2026-12-24: her stage had 20 songs, 13 of them stopped, 76 stems loaded). Every song has a cross, "Clear stopped" takes all stopped ones off, and bringing a song in takes them too; each can be put back. New empties the stage at once, the mixer included, and the app opens to an empty stage until a song is on it. A lane that has been silent for 8 s costs nothing, whatever stands on it.
- **Earlier** lists every song ever queued or on a stage, on this computer, to queue again with one press ("we gotta be able to requeue anything we have previously enqueued").
- **Stems on an NVIDIA card:** the engine uses a CUDA build of PyTorch when there is one (two passes again, since it's quick), and falls back to the processor when the card is full. The app doesn't install that build yet: the test app has "Use my NVIDIA card.cmd" for it. Setting up the engine again (`uv sync`) puts the processor build back.
- **Drum patterns: less is more** (Nicole, 2026-12-24). A new pattern fits each section (rests in intros, breakdowns and outros, light in verses, whole in choruses, and says little where a song's own drummer plays) and leaves breaks: *Breaks* at half takes two bars in eight out and thins two more. Any section, or several dragged over in the Pattern row, can have a style of its own (`Drumming.Sections`); only those are laid again, so hits moved by hand elsewhere stay.

## Phase 29, round 6 (Dec 24, 2026)

- **Pushing:** Nicole changed the rule again: finished work goes to `main` and `main` to `origin main`. The bridge to her computer blocks pushes, so she runs `git push origin main` herself. The repo is public: commits are checked for secrets, songs and song names first.
- **Folders of songs:** a folder is gone through to the bottom (8 deep, 4,000 sounds). A folder is one song when its files share a length or are mostly named for parts, and are longer than 30 seconds; it is then remembered (`song-folders.json`), because saved pieces only hold paths and both name parsers have to read the same song from them. Overprint takes every song; Jam starts two and lists the rest unread; Horizon asks which one.
- **Reading words** is a hidden job of its own (`words-work`): Whisper small on the voices only, one at a time, the open print's first, with a detector tuned for singing. Words where nothing is sung are dropped. The result is kept beside the track's analysis, not in the Library. First use downloads the 464 MB model.
- **Twists** keep their old amount as the starting point; every dial moved by hand is stored in `Twist.set`. "from" and "to" work for all of them. Through the wall ends by bar 17 unless told otherwise.
- **The NVIDIA light** follows what the engine reports while it computes on the card, never just that a card exists. Our own drawing and the plain word, not NVIDIA's logo.
- **Covers:** the art inside the song (or a cover.jpg) is kept once as a 640 px square. Prints use it as a halftone in the song's ink: one song's cover is the ground, the others show inside their own shapes, each cropped by the print's seed. Waves are cut out of the cover; quieter parts fall back to plain ink, so loudness still reads.
- **Music work runs beside everything** (`Descriptor.Beside`): stretching, listening, loose sounds and words neither wait for a job slot nor take one. Their own limits share out the processor.
- **Exports:** silence isn't sent between window and engine; tracks already played for the stems aren't played again for the Ableton set; whole-length copies are only made for tracks Live plays itself; lanes are shared over up to four workers (bit for bit the same).
- **Songs, keys and tempos in a print:** `Print.songs` marks where each song of a set starts; `Print.tunes` holds a section's own tempo, glide, host or key. Bars stay the unit everywhere; `legsOf` (Go) and `time.ts` (window) turn them into seconds by the same rules. A key is a shift laid on the blocks; a tempo cuts the score into stretches laid out by themselves (`render.Stretch`), so every copy is still made by Rubber Band at one tempo. A glide moves in steps of a bar, at most eight.
- **Transitions:** what leaves loses its top or bottom and hands the bass over half way; what comes is read from before the bar it is heard at, or goes round its first four bars. One voice at a time. A transition between two tempos glides.
- **An Ableton set of a print whose tempo changes** has one tempo: every track is a printed copy, so everything plays when it should, but bars only line up in sections at the set's tempo.

### What was missing (a look from further away)

The aim: jam out, make amazing music, move people, have a good time. The tools were strong at making and weak at the two ends: keeping a night going, and getting what was made to other people.

- **Keep it going (Jam).** With a folder of songs in the list, nobody should have to be the DJ all evening. It picks the next song that fits, brings it in, and lets go the moment she touches something.
- **Rewind (Jam).** The best thing a crowd can ask for.
- **A clip to share (Overprint).** People meet music on a phone, with a picture and the words. A print has both already.
- **A tracklist with every export.** Whose songs, and when.
- **One idea, every tool.** What is on the bench in one tool can be taken to the stage, the scroll or the cabinet in one press.
- **An effect chain for every track in Horizon**, as Overprint and Jam have.
- **Not built, hers to decide:** recording her own voice or an instrument over a print or a jam. It is the biggest thing missing, but the app's rule is that only Flipbook and Inbox may use the microphone.

## 2026-12-24, Jam: Keep it going and Rewind

- **Keep it going** (`tools/jam/autopilot.ts` chooses, `storeAutopilot.ts` acts). Off at every start; only the turn length is kept (about 16, 32 or 64 bars). Her queue first, then her songs: none played recently, closest by tempo (half and double counted) then key, with a seeded nudge. It brings songs in through the same path as a click ("longest one leaves"), and takes off songs that can't be heard, so the stage holds two at most while it changes over. Anything she does (fader, mute, queue, bring in, take off) gives her a whole turn. While it is on, the view no longer jumps between Stage and Mixer as songs come and go.
- A song's copies in the session's tempo and key are waited for at most 15 s; after that it may come in as vinyl would, and changes over on a bar when they are ready.
- **Rewind** (H) is the Tape stop device on the master, then every song goes back by the same amount on a beat, so they stay together: to the top of the leading song's part, or 8 bars. The master clock doesn't move, so bar lines and crossfades carry on. It is off while stopped and while playing over a version. The take logs it as ordinary control changes: a render of the take matched the recording to 24-bit.

## 2026-12-24: a chain for every sound in Horizon

- **The chain lives on the part** (`Part.effects`), so it is the same on every path and in every stretch, and pieces without one are written as before.
- **The window hangs it on the plan itself** (`tools/horizon/chains.ts`; Go's twin `modules/horizon/chains.go` for exports). A chain edit never plans the piece again: knobs go straight to the mixer, and the plan takes their place once the hand rests.
- **Leave as is still means only level and fades:** the chain is kept, off, and the rack says so.
- **The rack is shared** (`blocks/rack`), dressed by each tool.

### A clip to share

- **What it is:** a 15 to 60 second MP4 of a stretch of the print, tall, square or wide, on paper or at night. The press is played: plates slip on the drum hits and snap back, a new song is squeegeed across in its ink, the sung words are set in wood type. It starts on the best moment (a sung chorus) and can be moved.
- **A frame is a function of (spec, time):** the window works everything out from the sheet first (`clip.ts`), so no live analyser is involved and picture and sound agree to within a frame.
- **Encoded twice:** the window streams H.264 or JPEG and Go encodes it again with the sound. Copying the stream as it came left FFmpeg 6.1 without frame times.

## 2026-12-24: exports in any order, sauce, hosts and early arrivals

- **Window messages can overtake each other.** Wails gives each one its own goroutine. The render broker now numbers them back in order (`inOrder`, `catchUp`, `end` in core/viz/broker.go), the start and the done included, for sound, video and clips alike. Repeats are still an error; data that never comes ends the render after ten seconds.
- **Nicole's dev sandbox is her real one.** Nothing in it is ever deleted, reset or tested against.
- **Sauce it up** (`Print.Sauce`, modules/overprint/sauce.go) is laid over a print when it is heard, like twists: ten ingredients, how saucy overall, five blends and a random one. Four are moments (echoes, stutters, swells, fills) and show on the clips; six are devices after each track's own chain, and the pump is the mixer's own ducking. Heat is levelled so it isn't just louder. It goes into exports and survives "Make it again".
- **A song that leads a section** sets the key and the tempo there: the others are shifted exactly into its key with their formants kept, and the tempo is its drums'. The key is the song's as heard in its band, because its voice was sung over that; a voice alone has too few notes to be surer. "Whoever sings leads" picks by the longest voice in each section; where nobody sings the one before goes on.
- **Tempos lean over by themselves** (`Tune.Ease`): in the last bars of the section before, a bar at a time. It can be told how long, or to jump.
- **Early arrivals** (modules/overprint/lead.go) are ordinary blocks, so they can be moved and deleted; asking again replaces them. "Smooth it" brings the next section's music in first, else its drums while this one's music hangs on, and starts the voice with the bar before its line. "Smooth every change" leaves alone changes that already flow, and a silence before a drop.
- **Joke beat** (modules/overprint/joke.go) is a twist: swears and shouts, found in the words of every voice on the print, land on a chosen beat with stutters, silly voices or backwards; and a sung line can end right on the word with everything stopping for it. Until the words are read, short loud phrases stand in. It never turns up by itself on the wall or from Mess with it.
- **Named twists and sauces** (modules/overprint/keep.go) belong to the app (`overprint-kept.json` in the state folder), not to a sheet. One twist's dials or a whole set can be saved. Bars moved by hand come along, cut to the print's length.
- **The session sheet** of an export has times, tempos, who leads each section, and a track list with the songs of a set. The layers are only checked against one grid when there is one tempo.
- **Sheets name themselves** (tools/overprint/sheetName.ts): the songs' titles crossed ("Acid Marble" and "Neon Dunes" make "Acid Dunes"), one no other sheet has, then when it was started. The name keeps up with the songs until she types one of her own; an empty name gives it back. Old sheets still called "A + B" get a new one the next time they are changed.
- **Songs a section** (`Recipe.From/To`): the fewest and the most songs in one section, calm ones the fewest and choruses the most; intros and endings are free. One and one is a song at a time, everybody in turn, each slipping in under the one before (the same lead-ins as "Smooth it"). Many take turns inside the section over one groove: the drums stay, a new singer and tune come every two, four or eight bars, and a tune brings its own bass. It never plays more at once than "At once" says. Untouched, prints are made as before; a double click gives that back.

## 2026-12-24, evening: journeys, parts, Brilliance

- **A journey for every row** (tools/overprint/journeys.ts): one shape over the whole print, or over each song of a set, for the song, voice, drums, band, key, tempo and pattern. It makes the same edits a hand would in each section, so everything stays editable. A locked clip stays, and no section is ever left empty.
- **The parts of every song** (modules/overprint/likes.go, wall/Parts.tsx): each verse, chorus and break of each stem to hear and to rate from never to all of it. New prints take loved stretches first, bring loved songs round more often and leave every "never" out; a part that is all nevers isn't used at all. Ratings are kept in the sheet and don't touch prints already made.
- **Brilliance** (modules/overprint/brilliance.go): ten principles, each a search over every bar for the places where it sounds good: canon at the distance where the notes agree, jumps between two songs at a bar with the same harmony, lines that rhyme across singers, and so on. A place that scores too low is not used, and the panel says so. "Dream it up" tries forty mixtures and keeps the one with the best score for agreement, emptiness, crowding and how much of it is new. It is worked out each time a print is heard and changes nothing on the sheet until "Put it on the sheet". The score reads notes, not taste: nobody has judged it by ear.
- **A moving tempo no longer silences a long set.** Every step of every glide used to get lanes and effects of its own, hundreds of each, and the mixer choked. A track now stays on one lane, its swing told anew where the tempo changes, and tempos within one percent share a stretched copy, everything a hair fast or slow together. Devices that have heard nothing since the start rest at once.

## 2026-12-24, night: Jam's board, and Sync

- **Jam opens on the Board** (tools/jam/board): a row for every song with its sleeve as its slider, and a slider for each of its tracks under Vocals, Drums, Bass and Music. The lamps over a column say how many of that kind may play at once (press one to set it; ∞ is any number): two voices, one drummer, one bass and two of music to begin with, and nothing limits the whole.
- **Places instead of pushing** (mix/slots.ts, in place of blend.ts): sliders say how much she wants of something. The most wanted get the places, whoever rests gives one up, and those who wait gain on those who play, so everything is heard in the end. Drums and basses only change by themselves on eight-bar lines. What she raises comes in at once, or is taken to its next place in the song if it is silent there. "Sliders are only volumes" turns all of that off.
- **Sync is on for every song** (mix/sync.ts): the drums that play drive; every other song is put on their beat to the millisecond, its parts turning over with theirs, and is put back at the next bar if a jump throws it off. The Sync button lets one go or takes it back. A new song isn't heard until its beat is found and it is in tempo. "A beat later" and "a hair later" in its menu are for a beat that was heard wrong; it stays like that.
- A stopped song runs on unheard, so it comes back on the beat, in the part it was stopped in. Songs no longer wait behind the crossfader when they arrive.

## 2026-12-24, late: the shadow board (the whole app redrawn)

- **The idea.** A toolbox and the wall behind it. Home is a pegboard with every tool hanging on it; a tool that is open leaves its painted outline, as on a workshop's shadow board. The bars are the box itself, enamelled in machine green; what you work on stays quiet and neutral, so pictures and video aren't judged against a colour.
- **Type.** One family drawn three ways, cut from Recursive (OFL, `assets/fonts/OFL.txt`): Hand (brushed, for names, headings and buttons), Sans (the same hand sitting still, for reading) and Mono. No small capitals, no letterspacing.
- **Drawings.** Every tool is a thing you could hold, drawn in three paints (`components/glyphs/drawings.ts`): an axe for Stem Splitter, a jar for Jam, a mincer for Converter, an anvil for Foundry. A family has one paint (mind blue, video red, audio yellow, images pink, documents bone, AI green, utilities orange), used for its name on the wall, its tab in the title bar and its strip in the taskbar. A new tool without a drawing gets its plain icon in the family's paint.
- **Flat.** No gradients, glows, brushed metal, rim light or sheen; the "Light" setting went with them. The class names in `styles/forge.css` stay (Pulse, Run, Flow, Flare). `.on-shell` gives anything on the bars or Home the enamel's colours, `.on-dark` keeps Jam's stage dark in the light theme.
- **Foundry is a tool like the others.** It opens in an ordinary window, never full screen by itself, in the app's own colours. Its Studio mode, rune field and private vocabulary are gone ("New item", not "Inscribe").
- Paint+, Flipbook and Glam keep their own layouts but take the app's surfaces, ink and accent. Horizon, Overprint, Cabinet and Jam's Stage keep their pictures and take the type.
- An empty tool shows itself: a big drop zone with its drawing, in one readable column in the middle of a wide window.
- New app, tray and window icons from the same drawing (`build/icongen`). `darwin/Assets.car` still has the old one; it can only be made on a Mac.

## Crate and direct downloads (2026-12-28)

- **Asked for directly** ("WinRAR but my own", "I gave the link and it did it"), so the spec is a short tool spec (`docs/specs/crate.md`) rather than a phase, built without a review stop, like Selective Color.
- **Go only, no 7-Zip or unrar binaries:** `nwaples/rardecode/v2` (BSD-2) for RAR, `bodgit/sevenzip` (BSD-3) for 7z, the standard library and the existing `ulikunitz/xz` / `klauspost/compress` for the rest. That added `bodgit/*`, `pierrec/lz4`, `andybalholm/brotli`, `stangelandcl/ppmd`, `spf13/afero`, `go4.org`, and bumped `klauspost/compress` (1.21.0), `ulikunitz/xz` (0.5.18) and `x/text` (0.45.0).
- **Crate makes zip and tar.gz only.** RAR creation is proprietary; there is no maintained pure-Go 7z writer.
- **Mark of the Web** (`core/motw`): downloads are marked as from the internet and Crate carries an archive's mark onto what it unpacks, so Windows SmartScreen and Office's protected view still apply.
- **The Downloader's file mode refuses web pages** instead of scraping file-hosting sites: a link must point at the file itself.

## Windows installer (2026-12-28)

- **Asked for directly** ("click through a basic wizard and then have the application"). `wails3 task installer` builds the app and then `bin/Toolbox-Setup-<version>.exe` (`build/windows/installer/`: `toolbox.iss` + `make-installer.ps1`).
- **Inno Setup 6, not the Wails NSIS template.** Inno was already on the dev box (NSIS wasn't), and it gives the uninstaller, the Settings → Apps entry, upgrades in place (fixed `AppId`) and light/dark wizards without extra scripting. The NSIS files in `build/windows/nsis/` stay as Wails generated them, unused.
- **Per user, no administrator prompt:** `%LOCALAPPDATA%\Programs\Toolbox`, Start menu shortcut, optional desktop shortcut, "Open Toolbox now" at the end. The app's data was always per user, so a per-machine install would only add a UAC prompt.
- **Setup and Uninstall never touch data.** They install and remove `toolbox.exe` and the uninstaller only. The Library, workspaces, settings, tool packs, caches and the WebView2 profile stay (the Wails NSIS template deleted `%APPDATA%\toolbox.exe`, which holds a WebView2 profile). Uninstall removes "Start at login" Run values that point at the copy it removes, nothing else.
- **Never closes Toolbox itself:** if the installed copy is running, Setup and Uninstall ask the person to quit it from the tray and Retry (Restart Manager is off). A real Focus session may refuse to quit, so killing it would be wrong.
- **WebView2** is installed with Microsoft's bootstrapper (the copy Wails ships) only when Windows has no runtime.
- Unsigned: an installer copied from another computer or downloaded gets SmartScreen's "Windows protected your PC" (More info → Run anyway). One built here carries no Mark of the Web.

## Versions of every project (2026-12-29)

- **Why:** a Picks session's elimination work seemed lost and nothing older than the live database row existed to look in. Spec: `docs/specs/project-history.md`.
- **Every `projectdocs` save keeps the document it replaces** in `<support>/project-history/<id>/` (gzip): every 10 minutes while saving, right before a save that loses work (`Docs.Loses`; Picks: ≥ 10 Rounds votes, ≥ 3 Eliminate heats, a new elimination or funnel replacing one, ≥ 20 ranking answers, ≥ 20 decided pictures), and always before a delete or a restore. Versions older than 30 days thin to one a day; the newest is never pruned.
- **Delete refuses when it can't keep the document first** (builder's call, kept: history writes never fail a save, but a delete is final).
- **A refused Picks save keeps the refused document** as a `rescue` version and says so in a toast that stays. A save that keeps failing keeps the run's first rescue, about one a minute, and always the latest.
- Picks has **Versions…** (session list, the session's More menu, Rounds' More menu) with what each version held and Restore. Other tools keep versions without a UI yet.

## Overprint: one song of many tracks (2026-12-30)

- **Why:** a song exported track by track from a DAW (37 files, "Split mixer tracks") made a print that was almost silent: every file was its own song (no part word in "<project>_<track>.wav"), so the set played one or two tracks at a time (0.8 tracks a bar against the song's 9.8).
- **A multitrack export is one song** (`modules/overprint/session.go`): three or more files of one folder, as long as each other to 50 ms (WAV/FLAC headers) and longer than 30 s, whose names don't already make one song (same title, or a splitter's part on every file). Toolbox's own splits are left to their lineage. The song is named by what the file names share ("Proj_2_Kick" → "Proj 2"), else the folder; a file named as every other begins is its mix. Roles come from words at the start of a word of the track's own name (kick, hihat, 808, FX, pad, vocal…); a name that says nothing ("Insert 3") is music. The window shows each track by what follows the song's name (`trackPart`). Sheets made before keep their one-file songs: add the files to a new sheet.
- **Fullness is part of choosing a stretch** (`mash/fill.go`, `set.go`). A bar's fullness is the sum of the tracks really playing in it, each weighed by its loudness (`StemWeight`: −15 LUFS counts whole, a faint one 0.15), against the song's fullest stretches (90th percentile). Drops and choruses want the song at its fullest, verses ¾, intros, outros and breaks about half; a hook may reuse a stretch more cheaply than a verse (choruses repeat). A part's share is weighed over all its stems (a lone hi-hat is not "the drums"), the set judges a spot by every stem of the part and the whole band, not the first file, and the phrase grid also listens for tracks coming in or out together on one bar. For a song of four stems this changes almost nothing (all of them play nearly everywhere).
- Measured on the real export (not in the repo): 11 to 12 tracks a bar, choruses about 13, intros and outros about 9.
