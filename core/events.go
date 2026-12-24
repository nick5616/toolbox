package core

// Event names. They are registered with Wails (typed) in api/events.go.
const (
	EventJobsChanged     = "jobs:changed"      // Job
	EventJobsRemoved     = "jobs:removed"      // JobsRemoved
	EventJobsProgress    = "jobs:progress"     // JobProgress (throttled ≤ 1/100ms/job)
	EventJobsLog         = "jobs:log"          // JobLogBatch (batched every 150ms/job)
	EventLibraryAdded    = "library:added"     // Output
	EventLibraryRemoved  = "library:removed"   // OutputsRemoved
	EventDepsChanged     = "deps:changed"      // DepsChanged
	EventEngineCard      = "engine:card"       // EngineCard (the AI engine starts or stops using a graphics card)
	EventSettingsChanged = "settings:changed"  // Settings
	EventFilesDropped    = "app:files-dropped" // FilesDropped
	EventNavigate        = "app:navigate"      // Navigate
	EventModulesChanged  = "modules:changed"   // ModulesChanged (Phase 24: outside tools added/removed)

	// Phase 3
	EventClipboardAdded   = "clipboard:added"    // ClipItem (new or bumped)
	EventClipboardRemoved = "clipboard:removed"  // ClipsRemoved
	EventClipboardState   = "clipboard:state"    // ClipboardState
	EventHotkeysStatus    = "hotkeys:status"     // HotkeysChanged
	EventWindowShow       = "window:show"        // ShowView (sent when a window is shown)
	EventHiddenToTray     = "app:hidden-to-tray" // HiddenToTray

	// Phase 5
	EventChatDelta    = "chat:delta"    // ChatDelta
	EventChatDone     = "chat:done"     // ChatDone
	EventChatStatus   = "chat:status"   // ChatStatus
	EventVaultState   = "vault:state"   // VaultState
	EventPacksChanged = "packs:changed" // PacksChanged

	// Phase 8
	EventPipelinesChanged     = "pipelines:changed"      // PipelinesChanged
	EventPipelinesRun         = "pipelines:run"          // PipelineRun (throttled ≤ 1/250ms/run)
	EventPipelinesRunsRemoved = "pipelines:runs-removed" // RunsRemoved

	// Phase 20
	EventSearchStatus  = "search:status"  // SearchStatus (throttled ≤ 2/s)
	EventSearchIndexed = "search:indexed" // SearchIndexed (per batch)
	EventSearchReady   = "search:ready"   // SearchReady (a query's text vector is cached)
)

// Emitter publishes events to the UI. Core code depends on this interface,
// never on Wails directly. Implementations must be safe for concurrent use.
type Emitter interface {
	Emit(name string, data any)
}

// EmitterFunc adapts a function to Emitter.
type EmitterFunc func(name string, data any)

func (f EmitterFunc) Emit(name string, data any) { f(name, data) }

// NopEmitter discards events.
type NopEmitter struct{}

func (NopEmitter) Emit(string, any) {}
