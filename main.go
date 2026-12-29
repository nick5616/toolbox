package main

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
	"toolbox/core/foundry"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"toolbox/api"
	"toolbox/core"
	"toolbox/core/deps"
	"toolbox/core/disk"
	"toolbox/core/focus"
	"toolbox/core/heic"
	"toolbox/core/imaging"
	"toolbox/core/lan"
	"toolbox/core/media"
	"toolbox/core/packs"
	"toolbox/core/pdfium"
	"toolbox/core/pipeline"
	"toolbox/core/projectdocs"
	"toolbox/core/sidecar"
	"toolbox/core/store"
	"toolbox/core/trash"
	"toolbox/core/viz"
	"toolbox/core/workspace"
	"toolbox/desktop"
	"toolbox/modules/archiver"
	"toolbox/modules/audiocleanup"
	"toolbox/modules/bgremove"
	"toolbox/modules/bpmkey"
	"toolbox/modules/captions"
	"toolbox/modules/chat"
	"toolbox/modules/clipboard"
	"toolbox/modules/composer"
	"toolbox/modules/compress"
	"toolbox/modules/converter"
	"toolbox/modules/crate"
	"toolbox/modules/devutils"
	"toolbox/modules/documents"
	"toolbox/modules/downloader"
	"toolbox/modules/editstudio"
	"toolbox/modules/eraser"
	"toolbox/modules/exif"
	"toolbox/modules/flipbook"
	focusmod "toolbox/modules/focus"
	"toolbox/modules/gif"
	"toolbox/modules/glam"
	"toolbox/modules/grade"
	"toolbox/modules/imagebatch"
	"toolbox/modules/lanshare"
	"toolbox/modules/lyricvideo"
	"toolbox/modules/mediaindex"
	"toolbox/modules/midi"
	"toolbox/modules/ocr"
	"toolbox/modules/organize"
	outsidetool "toolbox/modules/outside"
	"toolbox/modules/paint"
	"toolbox/modules/pdf"
	"toolbox/modules/picks"
	"toolbox/modules/pipelines"
	"toolbox/modules/placeholders"
	"toolbox/modules/posts"
	"toolbox/modules/redact"
	"toolbox/modules/scenes"
	"toolbox/modules/sheetsplit"
	"toolbox/modules/silence"
	"toolbox/modules/stems"
	"toolbox/modules/subtitles"
	"toolbox/modules/transcribe"
	"toolbox/modules/trimmer"
	"toolbox/modules/tts"
	"toolbox/modules/unwatermark"
	"toolbox/modules/upscale"
	"toolbox/modules/vault"
	"toolbox/modules/videoeditor"
	"toolbox/modules/visualizer"
	wsjobs "toolbox/modules/workspace"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	// Phase 26: Claude Code calls this binary as Foundry's PreToolUse hook.
	// It must not touch the workspace, the DB or Wails (SPEC §0.4).
	if len(os.Args) > 1 && os.Args[1] == foundry.HookArg {
		os.Exit(foundry.RunHook(os.Stdin, os.Stderr, os.Getenv))
	}
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	// A relaunch (workspace switch, library move) waits for the old process,
	// then opens its window where the old one was.
	args, afterPID, winHint := desktop.ParseLaunch(os.Args[1:])
	if afterPID > 0 {
		desktop.WaitForExit(afterPID, 15*time.Second)
	}
	// Phase 21: which workspace to open (SPEC §A3).
	boot, err := workspace.Resolve(args)
	if err != nil {
		return err
	}
	paths := boot.Paths
	if err := paths.Ensure(); err != nil {
		return err
	}
	// Another Toolbox with this workspace open: hand over before touching any of
	// its state (job recovery, tmp clean-up, logs, the Vault's open copies).
	unlockInstance, owner, err := workspace.LockInstance(paths.SupportDir)
	if err != nil {
		return err
	}
	if !owner {
		return handOver(boot)
	}
	defer unlockInstance()
	workspace.SetToolsDir(paths.ToolsDir) // the tools lock (SPEC A6b)
	// Every subprocess (and Go's os.TempDir) uses the workspace's tmp dir
	// (Phase 21 §A6b), never the user's %TEMP%.
	for _, k := range []string{"TMP", "TEMP", "TMPDIR"} {
		_ = os.Setenv(k, paths.TmpDir)
	}
	closeLog := setupLogging(paths)
	defer closeLog()
	slog.Info("starting Toolbox", "version", core.Version, "support", paths.SupportDir,
		"workspace", boot.Info.Name, "kind", boot.Info.Kind, "sandboxed", boot.Sandboxed)
	if boot.Notice != "" {
		slog.Warn("workspace", "notice", boot.Notice)
	}

	db, err := store.Open(paths.DBPath)
	if err != nil {
		return err
	}
	defer db.Close()

	// The Wails app is created after the services that need an emitter, so
	// emit through a late-bound adapter.
	appEmitter := &api.Emitter{}
	// Phase 20: library:added also reaches Smart search's index.
	emitter := &searchTee{inner: appEmitter}

	defaultLib := boot.LibraryDir // a workspace's library is <root>/Library
	if defaultLib == "" {
		if defaultLib, err = core.DefaultLibraryDir(); err != nil {
			return err
		}
	}
	settings, err := core.NewSettingsService(db, emitter, defaultLib)
	if err != nil {
		return err
	}
	settings.SetSupportDir(paths.SupportDir)
	wsStore := workspace.Store{Dir: boot.GlobalDir}
	if boot.LibraryDir != "" {
		settings.LockLibrary(boot.LibraryDir)
	} else {
		settings.SetLibraryGuard(func(dir string) string { // Personal's library never sits inside a workspace
			list, _ := wsStore.List("")
			for _, w := range list {
				if w.Root != "" && core.IsWithin(dir, w.Root) {
					return "Can't be inside the workspace folder " + w.Name
				}
			}
			return ""
		})
	}
	if err := os.MkdirAll(settings.Current().LibraryDir, 0o755); err != nil {
		slog.Warn("library folder unavailable", "dir", settings.Current().LibraryDir, "err", err)
	}

	reg := core.NewRegistry()
	depSvc := deps.New(paths.BinDir, deps.Catalog(), reg, emitter)
	// Detection results persist (path+size+mtime keyed), so the UI knows each
	// tool's state at once and a start only re-checks what changed.
	depSvc.SetCacheFile(depsCacheFile(paths))
	jobs := core.NewJobs(db, db, reg, emitter, depSvc.Resolve, settings.Current, paths.TmpDir)
	jobs.SetLineage(db)
	go func() { // Phase 19: lineage for outputs made before it existed (cheap, idempotent)
		if n, err := db.BackfillLineage(context.Background()); err != nil {
			slog.Warn("lineage backfill", "err", err)
		} else if n > 0 {
			slog.Info("lineage backfilled", "rows", n)
		}
	}()

	// Audio engine: a virtual dependency plus a lazily started sidecar.
	engine := sidecar.NewManager(paths, func() (string, error) { return depSvc.Resolve(sidecar.DepID) }, emitter)
	defer engine.Stop()
	depSvc.RegisterVirtual(deps.Spec{
		ID: sidecar.DepID, Name: "AI engine", Managed: true,
		Purpose:     "Python runtime for stems, BPM & key, MIDI, transcription and background removal (≈1.4 GB)",
		InstallHint: map[string]string{"darwin": "Install from Settings → Dependencies", "windows": "Install from Settings → Dependencies", "linux": "Install from Settings → Dependencies"},
	}, func(ctx context.Context) core.DepStatus { return sidecar.Detect(ctx, paths) })

	exifMod := exif.New(depSvc.Resolve)
	organizeMod := organize.New(depSvc.Resolve)
	crateMod := crate.New(crate.Config{TmpDir: paths.TmpDir})
	// Local File Transfer (Phase 13): the only code that may listen on the
	// local network, and only while receiving is on.
	lanRT, err := lan.New(lan.Config{
		Dir:          filepath.Join(paths.SupportDir, "lanshare"),
		DefaultAlias: demoAlias(boot),
		Emit:         func(name string, data any) { emitter.Emit(name, data) }, // not emitter.Emit: that copies the Emitter before App is set
		ReceiveDir:   func() string { return filepath.Join(settings.Current().LibraryDir, "Received") },
		FreeSpace: func(dir string) (uint64, error) {
			free, _, err := disk.Free(dir)
			return free, err
		},
	})
	if err != nil {
		return fmt.Errorf("local file transfer: %w", err)
	}
	defer lanRT.Close()
	lanMod, lanRecv := lanshare.New(lanRT)
	lanRT.SetSink(lanshare.NewSink(jobs, lanRT))
	lanSvc := lanshare.NewService(jobs, lanRT)
	lanshare.SetReceiveDir(lanSvc, func() string { return filepath.Join(settings.Current().LibraryDir, "Received") })
	defer exifMod.Close()
	pdfRenderer := pdfium.New(filepath.Join(paths.CacheDir, "pdfium"))
	defer pdfRenderer.Close()
	pdfMod := pdf.New(pdfRenderer)
	clipHistory := clipboard.New(clipboard.Config{Store: db, Settings: settings, Emitter: emitter, Dir: paths.ClipboardDir})
	defer clipHistory.Stop()
	libraryDir := func() string { return settings.Current().LibraryDir }

	// --- Local Chat (CH1 may edit this block) ---
	chatSvc := chat.New(chat.Config{
		Store: db, Settings: settings, Jobs: jobs, Emitter: emitter,
		ModelsDir: paths.ModelsDir, TmpDir: paths.TmpDir, Resolve: depSvc.Resolve, LibraryDir: libraryDir,
		RegisterOutput: func(path string) error { // exported chats appear in the library
			o, err := core.NewOutput(path, "", chat.ModuleID)
			if err != nil {
				return err
			}
			if o, err = db.UpsertOutput(context.Background(), o); err != nil {
				return err
			}
			emitter.Emit(core.EventLibraryAdded, o)
			return nil
		},
	})
	defer chatSvc.Stop()
	// --- end Local Chat ---

	// --- Vault (VA1 may edit this block) ---
	vaultSvc := vault.New(vault.Config{
		LibraryDir: libraryDir, OpenDir: filepath.Join(paths.TmpDir, "vault-open"),
		Settings: settings, Jobs: jobs, Emitter: emitter,
		OpenFile: func(path string) error { return application.Get().Browser.OpenFile(path) },
	})
	defer vaultSvc.Close()
	vaultAPI := vault.NewService(vaultSvc)
	// --- end Vault ---

	// --- Tool packs (PK1 may edit this block) ---
	packSvc := packs.New(packs.Config{
		Paths: paths, Reg: reg, Deps: depSvc, Jobs: jobs, Settings: settings, Emitter: emitter,
		StopEngines: func() { engine.Stop(); chatSvc.Stop() },
	})
	pendingPacks := packSvc.StartupTasks()
	// The engine finds ffmpeg (pydub) first on its PATH: managed copy, else system.
	engine.SetFFmpegResolver(func() (string, error) { return depSvc.Resolve(deps.FFmpeg) })
	// --- end Tool packs ---

	// --- Phase 6 tools (architect) ---
	mediaAPI := &api.MediaService{Paths: paths, Jobs: jobs, Resolve: depSvc.Resolve, GOOS: runtime.GOOS}
	subtitlesMod, err := subtitles.Register(reg, engine, chatSvc, depSvc.Resolve, paths.ModelsDir)
	if err != nil {
		return err
	}
	cleanupMod, err := audiocleanup.Register(reg, engine, depSvc.Resolve, paths.ModelsDir, filepath.Join(paths.CacheDir, "cleanup-preview"))
	if err != nil {
		return err
	}
	lyricMod, err := lyricvideo.Register(reg, engine, depSvc.Resolve, paths.ModelsDir, filepath.Join(paths.CacheDir, "lyric-video"))
	if err != nil {
		return err
	}
	ttsMod, err := tts.Register(reg, engine, paths.ModelsDir, filepath.Join(paths.CacheDir, "tts-preview"), filepath.Join(paths.TmpDir, "tts-text"))
	if err != nil {
		return err
	}
	redactMod, err := redact.Register(reg, engine, depSvc.Resolve, paths.ModelsDir, filepath.Join(paths.CacheDir, "redact"))
	if err != nil {
		return err
	}
	eraserMod, err := eraser.Register(reg, engine, paths.ModelsDir, filepath.Join(paths.TmpDir, "eraser"))
	if err != nil {
		return err
	}
	if _, err := media.RegisterProxy(reg, media.CacheDir(paths)); err != nil {
		return err
	}
	// --- Phase 7 Visualizer (architect) ---
	vizLabDir := ""
	if os.Getenv("TOOLBOX_VIZLAB") == "1" {
		vizLabDir = filepath.Join(paths.TmpDir, "vizlab")
	}
	vizAnalyzer := viz.NewAnalyzer(filepath.Join(paths.CacheDir, "visualizer"), paths.ModelsDir, engine, chatSvc)
	vizBroker := viz.NewRenderBroker(emitter, mediaAPI.URLFor, vizLabDir)
	paintLab := newPaintLabSink(filepath.Join(paths.TmpDir, "paintlab"), appOrigins()) // dev-only (TOOLBOX_PAINTLAB=1)
	glamLab := newGlamLabSink(filepath.Join(paths.TmpDir, "glamlab"), appOrigins())    // dev-only (TOOLBOX_GLAMLAB=1)
	vizBroker.SetAppOrigins(appOrigins()...)
	visualizerMod, err := visualizer.Register(reg, vizAnalyzer, vizBroker, engine, chatSvc, depSvc.Resolve,
		paths.ModelsDir, filepath.Join(paths.CacheDir, "visualizer"))
	if err != nil {
		return err
	}
	visualizerMod.SetDesignsFile(filepath.Join(paths.SupportDir, "visualizer", "designs.json"))
	lyricMod.SetVisuals(vizAnalyzer, vizBroker)
	subtitlesMod.SetVisuals(vizAnalyzer, vizBroker)
	// --- end Phase 7 ---
	// --- end Phase 6 tools ---

	for _, register := range []func() error{
		func() error { return downloader.Register(reg, filepath.Join(paths.CacheDir, "yt-dlp")) },
		func() error { return stems.Register(reg, engine) },
		func() error { return bpmkey.Register(reg, engine) },
		func() error { return midi.Register(reg, engine) },
		func() error { return converter.Register(reg) },
		func() error { return transcribe.Register(reg, engine, paths.ModelsDir) },
		func() error { return exif.Register(reg, exifMod) },
		func() error { return clipboard.Register(reg, clipHistory) },
		func() error { return bgremove.Register(reg, engine, paths.ModelsDir) },
		func() error { return upscale.Register(reg, engine, paths.ModelsDir) },
		func() error { return pdf.Register(reg, pdfMod) },
		func() error { return chat.Register(reg, chatSvc) },
		func() error { return vault.Register(reg, vaultSvc) },
		func() error { return ocr.Register(reg, engine, pdfRenderer, paths.ModelsDir) },
		func() error { return packs.Register(reg, packSvc) },
		func() error { return trimmer.Register(reg, depSvc.Resolve) },
		func() error { return scenes.Register(reg) },
		func() error { return gif.Register(reg) },
		func() error { return organize.Register(reg, organizeMod) },
		func() error { return crate.Register(reg, crateMod) },
		func() error { return silence.Register(reg, depSvc.Resolve) },
		func() error { return compress.Register(reg, depSvc.Resolve) },
		func() error { return imagebatch.Register(reg) },
		func() error { return devutils.Register(reg) },
		func() error { return documents.Register(reg, paths.ToolsDir) },
		func() error { return archiver.Register(reg) },
		func() error { return placeholders.Register(reg) },
		func() error { return lanshare.Register(reg, lanMod, lanRecv) },
		func() error { return deps.RegisterExifToolUpdater(reg, depSvc) },
		func() error { return deps.RegisterUpscalerInstaller(reg, depSvc) },
		func() error { return deps.RegisterLlamaInstaller(reg, depSvc) },
		func() error { return deps.RegisterFFmpegInstaller(reg, depSvc) },
		func() error { return deps.RegisterDenoInstaller(reg, depSvc) },
		func() error { return deps.RegisterPandocInstaller(reg, depSvc) },
		func() error { return deps.RegisterTypstInstaller(reg, depSvc) },
		func() error { return deps.RegisterRubberBandInstaller(reg, depSvc) },
		func() error { return deps.RegisterMonolithInstaller(reg, depSvc) },
		func() error { return deps.RegisterUpdater(reg, depSvc) },
		func() error { return deps.RegisterUVUpdater(reg, depSvc) },
		func() error {
			return sidecar.RegisterSetup(reg, paths, engine,
				func() (string, error) { return depSvc.Resolve(deps.UV) },
				func(ctx context.Context, job *core.JobContext) error {
					return depSvc.InstallManagedBinary(ctx, job, deps.UVBinary())
				},
				func(ctx context.Context) { depSvc.Detect(ctx) })
		},
	} {
		if err := register(); err != nil {
			return err
		}
	}

	// --- Phase 18: Focus Lock engine (architect) ---
	focusEng := focus.New(focus.Options{
		Platform: focus.NewPlatform(), Store: db.FocusStore(), DryRun: focus.DryRun(boot.Sandboxed),
		Emit: func(name string, data any) { emitter.Emit(name, data) },
	})
	defer focusEng.Stop()
	// --- end Phase 18 ---

	// --- Phase 8 Pipelines (architect) ---
	runner := pipeline.New(pipeline.Config{
		Store: db, Outputs: db, Jobs: jobs, Reg: reg, Em: emitter,
		Tools: depSvc.Resolve, Known: depSvc.Known, Settings: settings.Current,
		ProtectedDirs: []string{paths.SupportDir, paths.ToolsDir},
		TmpDir:        paths.TmpDir,
		ClipboardOn:   func() bool { return clipHistory.Recording() },
	})
	defer runner.Stop()
	depSvc.OnChange(runner.DepsChanged) // Check.Missing comes from cached statuses
	clipHistory.OnRecorded(runner.ClipboardCopied)
	pipeMod, err := pipelines.Register(reg, pipelines.Config{
		Runner: runner, Chat: chatSvc, Outputs: db, Emitter: emitter, LibraryDir: libraryDir,
		Launcher: pipelines.Launcher{NoteLaunch: focusEng.NoteLaunch, Subscribe: focusEng.Subscribe, Current: focusEng.State},
	})
	if err != nil {
		return err
	}
	defer pipeMod.CloseOpened()
	if _, err := focusmod.Register(reg, focusEng, runner.WakeTimeWaits); err != nil {
		return err
	}
	focusEng.Subscribe(func(focus.State) { runner.WakeTimeWaits() })
	focusSvc := focusmod.NewService(focusEng)
	focusSvc.SetCacheDir(filepath.Join(paths.CacheDir, "focus-icons"))
	// --- end Phase 8 ---

	// HEIC photos: FFmpeg stitches iPhone tile grids, the AI engine is the
	// fallback; every image reader goes through imaging.ToReadable.
	heicDec := &heic.Decoder{Resolve: depSvc.Resolve, Engine: engine, CacheDir: filepath.Join(paths.CacheDir, "heic")}
	imaging.SetHEICConverter(heicDec)
	// Image previews survive restarts (30 days, 1 GB).
	imaging.SetCacheDir(filepath.Join(paths.CacheDir, "thumbs"))
	// ffprobe results and keyframe lists survive restarts (under cache/media, pruned with it).
	media.SetCacheDir(media.CacheDir(paths))

	// --- Phase 8 Part B: creator tools (architect) ---
	projectsDir := filepath.Join(paths.SupportDir, "projects")
	composerMod := composer.New(composer.Config{
		Store: db, ProjectsDir: projectsDir, CacheDir: filepath.Join(paths.CacheDir, "composer"),
		Engine: engine, Jobs: jobs, Outputs: db, Emitter: emitter, LibraryDir: libraryDir, Broker: vizBroker,
	})
	videoMod := videoeditor.New(videoeditor.Config{
		Store: db, ProjectsDir: projectsDir, Engine: engine, Analyzer: vizAnalyzer, Resolve: depSvc.Resolve, Jobs: jobs,
	})
	postsMod := posts.New(posts.Config{
		Store: db, ProjectsDir: projectsDir, Engine: engine, Composer: composerMod, Video: videoMod, Resolve: depSvc.Resolve,
		LibraryDir: libraryDir,
	})
	for _, register := range []func() error{
		func() error { return composer.Register(reg, composerMod) },
		func() error { return videoeditor.Register(reg, videoMod) },
		func() error { return posts.Register(reg, postsMod) },
	} {
		if err := register(); err != nil {
			return err
		}
	}
	// --- end Part B ---

	// --- Phase 9: Edit Studio (architect) ---
	editMod := editstudio.New(editstudio.Config{
		Store: db, ProjectsDir: projectsDir, CacheDir: filepath.Join(paths.CacheDir, "editstudio"),
		ModelsDir: paths.ModelsDir, Engine: engine, Analyzer: vizAnalyzer, Broker: vizBroker,
		Resolve: depSvc.Resolve, Jobs: jobs,
	})
	if err := editstudio.Register(reg, editMod); err != nil {
		return err
	}
	// --- end Phase 9 ---

	// --- Phase 19: Paint+ (architect) ---
	paintMod := paint.New(paint.Config{
		Store: db, ProjectsDir: projectsDir, SupportDir: paths.SupportDir, TmpDir: paths.TmpDir,
		Engine: engine, Jobs: jobs, Outputs: db, Emitter: emitter, LibraryDir: libraryDir, Resolve: depSvc.Resolve,
		SaveDialog: paintSaveDialog, SavedMask: eraserMod.SavedMaskPNG,
		Models:  newPaintModels(paths.ModelsDir, eraserMod, editMod),
		Dialogs: paintBrushDialogs(),
	})
	if err := paint.Register(reg, paintMod); err != nil {
		return err
	}
	// --- end Phase 19 ---

	// --- Phase 20: Smart search and Caption Writer ---
	var searchMod *mediaindex.IndexModule
	searchIdx := newSearchIndex(db, jobs, engine, emitter, depSvc, settings, paths,
		func() bool { return searchMod != nil && searchMod.ModelPresent(mediaindex.ModelPreset) },
		func() bool { return modelPresent(reg, "transcribe", "small") })
	emitter.attach(searchIdx)
	searchIdx.SetExcluded(paths.SupportDir, paths.ToolsDir)
	projectdocs.SetOnSaved(searchIdx.ProjectSaved)
	searchMod, err = mediaindex.Register(reg, mediaindex.Deps{Writer: searchIdx, Caller: engine, PDF: pdfRenderer, ModelsDir: paths.ModelsDir})
	if err != nil {
		return err
	}

	// --- Phase 23: Proofs to picks (architect) ---
	proofs := newProofsModules(proofsConfig{
		DB: db, Paths: paths, ProjectsDir: projectsDir, PDF: pdfRenderer, Deps: depSvc, Engine: engine,
		Eraser: eraserMod, Redact: redactMod,
		SearchModel: func() bool { return searchMod != nil && searchMod.ModelPresent(mediaindex.ModelPreset) },
	})
	if err := proofs.register(reg); err != nil {
		return err
	}
	// --- Phase 22: Flipbook ---
	flipbookMod := newFlipbookModule(db, projectsDir, mediaAPI.URLFor, depSvc)
	if err := flipbook.Register(reg, flipbookMod); err != nil {
		return err
	}
	// --- end Phase 22 ---
	// --- Phase 25: Glam ---
	glamMod := newGlamModule(paths, vizBroker, mediaAPI.URLFor, depSvc.Resolve, libraryDir, db)
	if err := glam.Register(reg, glamMod); err != nil {
		return err
	}
	// --- end Phase 25 ---
	defer searchIdx.Close()
	captionsMod := captions.New(captions.Config{
		Vision: chatSvc, Hints: searchIdx, Sink: searchIdx, Emitter: emitter, Resolve: depSvc.Resolve, LibraryDir: libraryDir,
		SearchInstalled: func() bool { return searchIdx.Status().Installed },
	})
	if err := captions.Register(reg, captionsMod); err != nil {
		return err
	}
	// --- end Phase 20 ---

	// --- Phase 21: Color Grader and workspaces (architect) ---
	gradeMod := grade.New(grade.Config{
		Caller: engine, Broker: vizBroker, Text: chatSvc, Vision: chatSvc, Analyzer: vizAnalyzer,
		ModelsDir: paths.ModelsDir, CacheDir: filepath.Join(paths.CacheDir, "grade"),
		LooksFile: filepath.Join(paths.SupportDir, "grade", "looks.json"),
		Edit:      editMod, Resolve: depSvc.Resolve, LibraryDir: libraryDir, Outputs: db, Jobs: jobs,
	})
	if err := grade.Register(reg, gradeMod); err != nil {
		return err
	}
	// The second brain (Phase 28 §B2): each tool wires itself (wiring_mind_*.go).
	mindD := &mindDeps{
		Reg: reg, Jobs: jobs, DB: db, Paths: paths, Settings: settings, Emitter: emitter, Deps: depSvc, Engine: engine,
		Library: libraryDir, Text: chatSvc, Vision: chatSvc, Search: searchIdx, Opts: api.Options(),
	}
	mindServices, err := wireMind(mindD)
	if err != nil {
		return err
	}
	// The music tools (Phase 29): each wires itself too (wiring_music_*.go).
	musicD := &musicDeps{mindDeps: mindD, Host: vizBroker}
	musicServices, err := wireMusic(musicD)
	if err != nil {
		return err
	}
	if err := wsjobs.Register(reg, wsjobs.New(wsjobs.Config{
		Boot: boot, Trash: trash.Default(),
		Register: func(path string) error { // baseline copies appear in the Library like an import
			o, err := core.NewOutput(path, "", wsjobs.ModuleID)
			if err != nil {
				return err
			}
			if o, err = db.UpsertOutput(context.Background(), o); err != nil {
				return err
			}
			emitter.Emit(core.EventLibraryAdded, o)
			return nil
		},
		Forget: func(paths []string) { // tidy: the trashed files leave the Library
			var ids []string
			for _, p := range paths {
				if o, ok, err := db.OutputByPath(context.Background(), p); err == nil && ok {
					if db.DeleteOutput(context.Background(), o.ID) == nil {
						ids = append(ids, o.ID)
					}
				}
			}
			if len(ids) > 0 {
				emitter.Emit(core.EventLibraryRemoved, core.OutputsRemoved{IDs: ids})
			}
			searchIdx.Removed(paths...)
		},
		ClearHistory: jobs.ClearFinished,
		ActiveJobs: func(ctx context.Context, except string) int {
			busy, err := jobs.List(ctx, core.JobFilter{Statuses: []core.JobStatus{core.JobQueued, core.JobRunning}, Limit: 500})
			if err != nil {
				return 0
			}
			n := 0
			for _, j := range busy {
				if j.ID != except {
					n++
				}
			}
			return n
		},
	})); err != nil {
		return err
	}
	// --- end Phase 21 ---

	settings.OnChange(func(old, new core.Settings) {
		if old.Concurrency != new.Concurrency {
			jobs.SetConcurrency(new.Concurrency)
		}
	})

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := jobs.Start(ctx); err != nil {
		return err
	}
	// Focus first: a restored Focus wait (or a catch-up schedule fire) must
	// see the resumed session, not an engine that hasn't loaded it yet.
	if err := focusEng.Start(ctx); err != nil {
		slog.Warn("focus lock", "err", err) // fail-open: the app works without it
	}
	if err := runner.Start(ctx); err != nil {
		return err
	}
	// Phase 24: outside tools register in the chores below; from here on
	// registry changes reach the UI (modules:changed).
	outsideTools := newOutsideTools(reg, jobs, paths.SupportDir, emitter, focusEng)
	foundryW, err := newFoundry(reg, db, paths, emitter, boot.Sandboxed)
	if err != nil {
		return err
	}
	defer foundryW.Stop()
	reg.Live()
	// Start-up chores wait until the window's page is running (or a few
	// seconds), so they don't compete with WebView2 for CPU and disk: the
	// dependency re-check (two at a time; unchanged tools reuse their cached
	// result) in one goroutine, every cache prune one after another in another.
	chores := make(chan struct{})
	startChores := sync.OnceFunc(func() { close(chores) })
	go func() {
		select {
		case <-chores:
		case <-time.After(3 * time.Second):
		case <-ctx.Done():
			return
		}
		if boot.SeedPending { // a new workspace with a baseline: copy its starting files
			opts, _ := json.Marshal(wsjobs.Options{Action: wsjobs.ActionSeed})
			if _, err := jobs.Submit(ctx, wsjobs.ModuleID, []string{}, string(opts)); err != nil {
				slog.Warn("workspace seed", "err", err)
			}
		}
		go depSvc.Refresh(ctx)
		if err := outsideTools.Load(ctx); err != nil { // tools.json only, no subprocesses
			slog.Warn("outside tools", "err", err)
		}
		foundryW.Start(ctx) // Phase 26: DB state + interrupted runs resume
		// Phase 20: Smart search returns at once (it reconciles 60 s later, then
		// runs idle-only batches), so it starts before the slow cache prunes.
		if err := searchIdx.Start(ctx); err != nil {
			slog.Warn("smart search", "err", err)
		}
		for _, chore := range []func(){
			eraserMod.ClearMasks,
			cleanupMod.PrunePreviews,
			lyricMod.PruneCache,
			ttsMod.PruneCache,
			redactMod.PruneCache,
			func() { media.PruneCache(media.CacheDir(paths), media.CacheLimitBytes) },
			vizAnalyzer.Prune,
			visualizerMod.PrunePreviews,
			heicDec.Prune,
			imaging.PruneCache,
			composerMod.PruneCache,              // cache/composer (30 days, 2 GB)
			editMod.PruneCache,                  // cache/editstudio (30 days, 10 GB)
			paintMod.PruneTmp,                   // tmp/paint (Lab crops and results)
			gradeMod.PruneCache,                 // cache/grade (30 days, 5 GB)
			glamMod.PruneCache,                  // cache/glam (60 days, 2 GB)
			func() { musicD.Work.PruneCache() }, // cache/arrange (30 days, 10 GB)
			func() { projectdocs.PruneHistory(projectsDir, time.Now()) }, // project-history (30 days, then one a day)
			func() { // Notebook history (30 days)
				if mindPruneNotesHistory != nil {
					mindPruneNotesHistory()
				}
			},
		} {
			if ctx.Err() != nil {
				return
			}
			chore()
		}
	}()
	clipHistory.Start(ctx)
	vaultSvc.Start(ctx)
	if len(pendingPacks) > 0 { // a relaunch for a new tools folder: continue the install
		if _, err := packSvc.Install(pendingPacks, ""); err != nil {
			slog.Warn("pending pack install", "err", err)
		}
	}

	wsSvc := &api.WorkspacesService{Boot: boot, Jobs: jobs, Em: emitter, PersonalLibrary: func() string {
		if boot.LibraryDir == "" {
			return settings.Current().LibraryDir
		}
		return ""
	}}
	desktopSvc := &api.DesktopService{} // Shell is set once the app exists
	var quitGate func() bool            // the desktop shell's ShouldQuit, once it exists
	packsAPI := &api.PacksService{Packs: packSvc}
	opts := api.Options()
	app := application.New(application.Options{
		Name:        "Toolbox",
		Description: "Local media and utility toolbox",
		Services: append([]application.Service{
			application.NewServiceWithOptions(&api.ModulesService{Reg: reg}, opts),
			application.NewServiceWithOptions(&api.JobsService{Jobs: jobs}, opts),
			application.NewServiceWithOptions(&api.LibraryService{
				Outputs: db, Settings: settings, Paths: paths, Em: emitter,
				Lineage: db, JobStore: db, Projects: db, Reg: reg, Trasher: trash.Default(),
				SavedMasks: eraserSavedMasks(eraserMod), Search: searchIdx,
			}, opts),
			application.NewServiceWithOptions(&api.SettingsService{Settings: settings, Paths: paths}, opts),
			application.NewServiceWithOptions(&api.SearchService{Index: searchIdx, SaveDialog: paintSaveDialog}, opts),
			application.NewServiceWithOptions(captions.NewService(jobs, captionsMod), opts),
			application.NewServiceWithOptions(grade.NewService(jobs, gradeMod), opts),
			application.NewServiceWithOptions(wsSvc, opts),
			application.NewServiceWithOptions(&api.DepsService{Deps: depSvc, Jobs: jobs, Reg: reg, Engine: engine, Paths: paths, StopExiftool: exifMod.Close}, opts),
			application.NewServiceWithOptions(&api.FilesService{Reg: reg, Settings: settings, Paths: paths}, opts),
			application.NewServiceWithOptions(desktopSvc, opts),
			application.NewServiceWithOptions(downloader.NewService(jobs), opts),
			application.NewServiceWithOptions(stems.NewService(jobs), opts),
			application.NewServiceWithOptions(bpmkey.NewService(jobs), opts),
			application.NewServiceWithOptions(midi.NewService(jobs), opts),
			application.NewServiceWithOptions(converter.NewService(jobs), opts),
			application.NewServiceWithOptions(transcribe.NewService(jobs), opts),
			application.NewServiceWithOptions(exif.NewService(jobs, exifMod), opts),
			application.NewServiceWithOptions(clipboard.NewService(clipHistory), opts),
			application.NewServiceWithOptions(bgremove.NewService(jobs), opts),
			application.NewServiceWithOptions(upscale.NewService(jobs), opts),
			application.NewServiceWithOptions(pdf.NewService(jobs, pdfMod), opts),
			application.NewServiceWithOptions(chat.NewService(chatSvc), opts),
			application.NewServiceWithOptions(ocr.NewService(jobs), opts),
			application.NewServiceWithOptions(vaultAPI, opts),
			application.NewServiceWithOptions(packsAPI, opts),
			application.NewServiceWithOptions(mediaAPI, opts),
			application.NewServiceWithOptions(trimmer.NewService(jobs), opts),
			application.NewServiceWithOptions(scenes.NewService(jobs), opts),
			application.NewServiceWithOptions(gif.NewService(jobs), opts),
			application.NewServiceWithOptions(organize.NewService(jobs, organizeMod), opts),
			application.NewServiceWithOptions(crate.NewService(jobs, crateMod), opts),
			application.NewServiceWithOptions(lanSvc, opts),
			application.NewServiceWithOptions(silence.NewService(jobs, depSvc.Resolve), opts),
			application.NewServiceWithOptions(compress.NewService(jobs, depSvc.Resolve), opts),
			application.NewServiceWithOptions(focusSvc, opts),
			application.NewServiceWithOptions(tts.NewService(jobs, ttsMod), opts),
			application.NewServiceWithOptions(outsidetool.NewService(outsideTools), opts),
			application.NewServiceWithOptions(foundryW.svc, opts),
			application.NewServiceWithOptions(imagebatch.NewService(jobs, depSvc.Resolve, paths.TmpDir), opts),
			application.NewServiceWithOptions(sheetsplit.NewService(jobs, proofs.split), opts),
			application.NewServiceWithOptions(unwatermark.NewService(jobs, proofs.unwm), opts),
			application.NewServiceWithOptions(picks.NewService(jobs, proofs.picks), opts),
			application.NewServiceWithOptions(flipbook.NewService(jobs, flipbookMod), opts),
			application.NewServiceWithOptions(glam.NewService(jobs, glamMod), opts),
			application.NewServiceWithOptions(subtitles.NewService(jobs, subtitlesMod), opts),
			application.NewServiceWithOptions(audiocleanup.NewService(jobs, cleanupMod), opts),
			application.NewServiceWithOptions(lyricvideo.NewService(jobs), opts),
			application.NewServiceWithOptions(redact.NewService(jobs), opts),
			application.NewServiceWithOptions(eraser.NewService(jobs, eraserMod), opts),
			application.NewServiceWithOptions(devutils.NewService(jobs), opts),
			application.NewServiceWithOptions(documents.NewService(jobs), opts),
			application.NewServiceWithOptions(archiver.NewService(jobs), opts),
			application.NewServiceWithOptions(visualizer.NewService(jobs, visualizerMod), opts),
			application.NewServiceWithOptions(pipelines.NewService(runner), opts),
			application.NewServiceWithOptions(composer.NewService(composerMod), opts),
			application.NewServiceWithOptions(videoeditor.NewService(jobs, videoMod), opts),
			application.NewServiceWithOptions(posts.NewService(jobs, postsMod), opts),
			application.NewServiceWithOptions(editstudio.NewService(jobs, editMod), opts),
			application.NewServiceWithOptions(paint.NewService(jobs, paintMod), opts),
		}, append(mindServices, musicServices...)...),
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
			// Local media for the players, in-process: no socket (SPEC.md §3.2).
			Middleware: api.MediaMiddleware(mediaAPI),
		},
		// The app lives in the tray: closing windows never quits by itself;
		// the desktop shell decides (KeepInTray) and quits explicitly.
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
		Windows: application.WindowsOptions{DisableQuitOnLastWindowClosed: true, WebviewUserDataPath: webviewDir(boot), AdditionalBrowserArgs: browserArgs(boot.Sandboxed)},
		// The Visualizer streams rendered video over raw messages: no socket
		// (SPEC.md §4.4). The broker checks the token and the origin.
		RawMessageHandler: func(_ application.Window, msg string, origin *application.OriginInfo) {
			if origin != nil {
				if paintLab.handle(msg, origin.Origin) {
					return
				}
				if glamLab.handle(msg, origin.Origin) {
					return
				}
				vizBroker.HandleRawMessage(msg, origin.Origin, origin.TopOrigin)
			}
		},
		Linux: application.LinuxOptions{DisableQuitOnLastWindowClosed: true},
		// A real focus session makes quitting cost its friction (SPEC.md §2.4).
		ShouldQuit: func() bool {
			if quitGate == nil {
				return true
			}
			return quitGate()
		},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: instanceID(boot),
			OnSecondInstanceLaunch: func(data application.SecondInstanceData) {
				if w := application.Get().Window.Current(); w != nil {
					w.Restore()
					w.Focus()
				}
				// `toolbox --workspace X` while another workspace runs: ask first.
				if req, ok := switchRequest(wsSvc, data.Args); ok {
					emitter.Emit(workspace.EventSwitchRequest, req)
				}
			},
		},
	})
	appEmitter.App = app
	packsAPI.RelaunchFn = func() error { return desktop.Relaunch(app.Quit) }
	// A switch is a quit: during a real Focus session the quit gate decides first
	// (it opens Focus with the friction), so the new process is never spawned
	// past it (Phase 21 §A6b).
	wsSvc.Relaunch = func(args []string) error {
		if quitGate != nil && !quitGate() {
			return core.ValidationError("Focus Lock is on", nil).WithHint("End the Focus session (or finish its friction), then switch workspace")
		}
		return desktop.RelaunchWith(args, app.Quit)
	}
	api.ObservePacks(app, packsAPI)

	setupMenu(app, emitter)

	winOpts := application.WebviewWindowOptions{
		Title:          windowTitle(boot),
		MinWidth:       960,
		MinHeight:      600,
		EnableFileDrop: true,
		Windows: application.WindowsWindow{
			Theme: application.Dark,
		},
		Mac: application.MacWindow{
			InvisibleTitleBarHeight: 32,
			TitleBar:                application.MacTitleBarHiddenInset,
		},
		BackgroundColour: application.NewRGB(29, 74, 63),
		URL:              startURL(),
	}
	allowCameraAndMic(&winOpts) // Flipbook (Phase 22): the main window only
	allowMIDI(&winOpts)         // Jam (Phase 29): controllers, the main window only
	placeMainWindow(&winOpts, app, winHint)
	win := app.Window.NewWithOptions(winOpts)
	desktop.SetRelaunchWindow(win)
	// Keep the native title bar in step with the app theme (Windows).
	applyTitleBar := func() {
		t := settings.Current().Theme
		dark := t == core.ThemeDark || (t == core.ThemeSystem && app.Env.IsDarkMode())
		application.InvokeSync(func() { setTitleBarDark(win, dark) })
	}
	win.OnWindowEvent(events.Common.WindowRuntimeReady, func(*application.WindowEvent) { startChores() })
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) { applyTitleBar() })
	app.Event.OnApplicationEvent(events.Common.ThemeChanged, func(*application.ApplicationEvent) { applyTitleBar() })
	settings.OnChange(func(old, new core.Settings) {
		if old.Theme != new.Theme {
			applyTitleBar()
		}
	})

	// --- desktop shell (WP-D1): tray, close-to-tray, login item, hotkeys, popup ---
	shell := desktop.New(desktop.Options{
		App: app, Main: win, Settings: settings, Jobs: jobs, Outputs: db, Emitter: emitter,
		Clipboard: clipHistory, Vault: vaultAPI, Lan: lanRT, Focus: focusEng,
		Foundry:         func() (int, int) { st := foundryW.eng.Status(); return st.Running, st.NeedsYou },
		WorkspaceName:   tooltipWorkspace(boot),
		Workspaces:      func() []workspace.Info { l, _ := wsSvc.List(); return l },
		SwitchWorkspace: wsSvc.Switch,
		DarkMode: func() bool {
			t := settings.Current().Theme
			return t == core.ThemeDark || (t == core.ThemeSystem && app.Env.IsDarkMode())
		},
		OnNewWindow: func(w *application.WebviewWindow) {
			t := settings.Current().Theme
			dark := t == core.ThemeDark || (t == core.ThemeSystem && app.Env.IsDarkMode())
			application.InvokeSync(func() { setTitleBarDark(w, dark) })
		},
		OnFilesDropped: func(key string, e *application.WindowEvent) {
			files := e.Context().DroppedFiles()
			drop := core.FilesDropped{Paths: files, Result: reg.Match(files), Window: key}
			if d := e.Context().DropTargetDetails(); d != nil {
				drop.TargetID = d.ElementID
			}
			emitter.Emit(core.EventFilesDropped, drop)
		},
	})
	if err := shell.Start(); err != nil {
		return err
	}
	desktopSvc.Shell = shell
	quitGate = shell.ShouldQuit
	// Timers don't count sleep on Windows: re-check focus and pipeline
	// deadlines against the wall clock on wake (SPEC.md R10).
	app.Event.OnApplicationEvent(events.Common.SystemDidWake, func(*application.ApplicationEvent) {
		focusEng.Resumed()
		runner.Resumed()
	})
	runner.OnNeedsYou(shell.SetPipelinesNeedYou)
	clipHistory.SetPopupOpener(shell.TogglePopup)
	if os.Getenv("TOOLBOX_SHOW_POPUP") != "" { // dev aid for visual QA (no hotkey needed)
		app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
			go func() {
				time.Sleep(2 * time.Second)
				_ = shell.TogglePopup()
			}()
		})
	}
	// --- end desktop shell ---

	win.OnWindowEvent(events.Common.WindowFilesDropped, func(e *application.WindowEvent) {
		files := e.Context().DroppedFiles()
		drop := core.FilesDropped{Paths: files, Result: reg.Match(files)}
		if d := e.Context().DropTargetDetails(); d != nil {
			drop.TargetID = d.ElementID
		}
		emitter.Emit(core.EventFilesDropped, drop)
	})

	return app.Run()
}

// depsCacheFile is the tools detection cache. It describes the shared tools
// folder, so it lives there (Phase 21 §A6b), or in the support dir while the
// tools folder is unavailable.
func depsCacheFile(p core.Paths) string {
	if p.ToolsAvailable() {
		return filepath.Join(p.ToolsDir, "deps-cache.json")
	}
	return filepath.Join(p.SupportDir, "deps-cache.json")
}

// instanceID is the single-instance lock name. A sandbox support dir
// ($TOOLBOX_SUPPORT_DIR) gets its own lock, so a sandbox instance can run
// next to the real app instead of focusing it.
func instanceID(b workspace.Boot) string {
	if !b.Sandboxed {
		return "dev.toolbox.app" // one real workspace at a time (SPEC A3)
	}
	sum := sha256.Sum256([]byte(strings.ToLower(filepath.Clean(b.Paths.SupportDir))))
	return "dev.toolbox.app." + hex.EncodeToString(sum[:6])
}

// handOver runs when another Toolbox already has this workspace open. Wails'
// single-instance check passes our arguments to it (it focuses its window, or
// asks to switch workspace) and exits inside application.New. Returning is
// only reached in the moment between the other process's two locks.
func handOver(b workspace.Boot) error {
	application.New(application.Options{
		Name:           "Toolbox",
		Assets:         application.AssetOptions{Handler: http.NotFoundHandler()},
		SingleInstance: &application.SingleInstanceOptions{UniqueID: instanceID(b)},
	})
	return nil
}

// windowTitle is "Toolbox" for Personal and "Toolbox — <Name>" otherwise.
func windowTitle(b workspace.Boot) string {
	if b.Info.Kind == workspace.KindPersonal || b.Info.Name == "" {
		return "Toolbox"
	}
	return "Toolbox — " + b.Info.Name
}

// tooltipWorkspace is the tray tooltip's workspace suffix ("" for Personal).
func tooltipWorkspace(b workspace.Boot) string {
	if b.Info.Kind == workspace.KindPersonal {
		return ""
	}
	return b.Info.Name
}

// demoAlias is Local File Transfer's default name in a Demo workspace, so the
// computer's host name is never shown or sent.
func demoAlias(b workspace.Boot) string {
	if b.Info.Kind == workspace.KindDemo {
		return "Toolbox Demo"
	}
	return ""
}

// switchRequest turns a second launch's --workspace argument into a
// "Switch to X?" request, unless it names the open workspace.
func switchRequest(s *api.WorkspacesService, args []string) (workspace.SwitchRequest, bool) {
	want := workspace.ArgValue(args)
	if want == "" {
		return workspace.SwitchRequest{}, false
	}
	req := workspace.SwitchRequest{Root: want}
	cur := s.Current()
	list, _ := s.List()
	for _, w := range list {
		if w.ID == want || (w.Root != "" && strings.EqualFold(filepath.Clean(w.Root), filepath.Clean(want))) {
			if w.ID == cur.ID {
				return workspace.SwitchRequest{}, false
			}
			req.ID, req.Name = w.ID, w.Name
			if w.Root != "" {
				req.Root = w.Root
			}
			break
		}
	}
	return req, true
}

// startURL honours $TOOLBOX_VIEW (dev aid: open on a given view, e.g.
// "settings" or a module ID) via the frontend's ?view= parameter.
// webviewDir keeps WebView2's profile inside the support dir of every
// non-personal workspace and dev sandbox, so localStorage (recents, pins, UI
// state) is per workspace and dev runs never create profiles in %APPDATA%.
// "" = Wails' default for Personal.
func webviewDir(b workspace.Boot) string {
	if b.Info.Kind == workspace.KindPersonal {
		return ""
	}
	return filepath.Join(b.Paths.SupportDir, "webview2")
}

// appOrigins are the origins the render broker accepts raw messages from: the
// app's own, plus the Vite dev server's under `wails3 dev` (the page is then
// served from http://wails.localhost:<port>; production never sets the env var).
func appOrigins() []string {
	out := []string{"http://wails.localhost", "wails://wails"}
	if dev := os.Getenv("FRONTEND_DEVSERVER_URL"); dev != "" {
		if u, err := url.Parse(dev); err == nil && u.Port() != "" {
			out = append(out, "http://wails.localhost:"+u.Port())
		}
	}
	return out
}

// devtoolsArgs opens WebView2's DevTools protocol on 127.0.0.1 for automated
// UI checks, only when both the sandbox support dir and TOOLBOX_DEVTOOLS_PORT
// are set (dev only, like the Vite dev server; never in a normal run).
// browserArgs are WebView2's extra arguments. With pop-out windows (Phase 10)
// the main window is often covered by a pop-out while it plays the edit, so
// Chromium must not throttle occluded windows (their clock and audio drive the
// pop-out preview).
func browserArgs(sandboxed bool) []string {
	args := append([]string{"--disable-backgrounding-occluded-windows"}, devtoolsArgs(sandboxed)...)
	return append(args, fakeMediaArgs(sandboxed)...)
}

func devtoolsArgs(sandboxed bool) []string {
	port := os.Getenv("TOOLBOX_DEVTOOLS_PORT")
	if port == "" || !sandboxed {
		return nil
	}
	if n, err := strconv.Atoi(port); err != nil || n < 1024 || n > 65535 {
		return nil
	}
	return []string{"--remote-debugging-port=" + port, "--remote-debugging-address=127.0.0.1"}
}

func startURL() string {
	if u := paintLabURL(); u != "" { // dev-only PaintLab (Phase 19)
		return u
	}
	if u := glamLabURL(); u != "" { // dev-only GlamLab (Phase 25)
		return u
	}
	if os.Getenv("TOOLBOX_VIZLAB") == "1" && os.Getenv("TOOLBOX_VIEW") == "vizlab" { // dev-only lab (SPEC.md §11.4)
		q := "/?window=vizlab"
		if k := os.Getenv("TOOLBOX_VIZLAB_KEY"); k != "" {
			q += "&key=" + url.QueryEscape(k)
		}
		if p := os.Getenv("TOOLBOX_VIZLAB_ONLY"); p != "" {
			q += "&only=" + url.QueryEscape(p)
		}
		if m := os.Getenv("TOOLBOX_VIZLAB_MODE"); m != "" {
			q += "&mode=" + url.QueryEscape(m) // "motion" (Phase 21 §C4)
		}
		if l := os.Getenv("TOOLBOX_VIZLAB_LAYER"); l != "" {
			q += "&layer=" + url.QueryEscape(l)
		}
		if extra, err := url.ParseQuery(os.Getenv("TOOLBOX_VIZLAB_ARGS")); err == nil && len(extra) > 0 {
			q += "&" + extra.Encode() // more lab modes, e.g. "text=karaoke"
		}
		return q
	}
	q := url.Values{}
	if v := os.Getenv("TOOLBOX_VIEW"); v != "" {
		q.Set("view", v)
	}
	if os.Getenv("TOOLBOX_VIZ_FORCE_JPEG") == "1" { // test the renderer's JPEG path (Mac checklist)
		q.Set("vizjpeg", "1")
	}
	if os.Getenv("TOOLBOX_VIZ_FIXTURE") == "1" { // dev: the Visualizer uses the synthetic analysis
		q.Set("vizfixture", "1")
	}
	if len(q) == 0 {
		return "/"
	}
	return "/?" + q.Encode()
}

// setupLogging writes slog output to the support log file (rotated at 5 MB)
// and stderr. It returns a closer.
func setupLogging(p core.Paths) func() {
	if info, err := os.Stat(p.LogFile); err == nil && info.Size() > 5<<20 {
		_ = os.Rename(p.LogFile, p.LogFile+".1")
	}
	f, err := os.OpenFile(p.LogFile, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	var w io.Writer = os.Stderr
	if err == nil {
		w = io.MultiWriter(os.Stderr, f)
	}
	slog.SetDefault(slog.New(slog.NewTextHandler(w, &slog.HandlerOptions{Level: slog.LevelInfo})))
	return func() {
		if f != nil {
			_ = f.Close()
		}
	}
}

// placeMainWindow sizes the main window: where it was before a relaunch
// (hint), else the default size (wide enough for the named sidebar when the
// screen allows), centred.
func placeMainWindow(o *application.WebviewWindowOptions, app *application.App, hint *desktop.WindowHint) {
	var workW, workH int
	if s := app.Screen.GetPrimary(); s != nil {
		workW, workH = s.WorkArea.Width, s.WorkArea.Height
	}
	o.Width, o.Height = desktop.DefaultWindowSize(workW, workH)
	switch {
	case hint == nil:
	case hint.Maximised:
		o.StartState = application.WindowStateMaximised
	default:
		o.Width, o.Height = max(hint.Width, o.MinWidth), max(hint.Height, o.MinHeight)
		o.InitialPosition = application.WindowXY
		o.X, o.Y = hint.X, hint.Y
	}
}
