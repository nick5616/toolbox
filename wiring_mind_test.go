package main

import (
	"path/filepath"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core"
	"toolbox/core/store"
)

// registerMindForTest wires the second-brain tools exactly as main.go does
// (wireMind), on a throwaway database and support folder, so the root proof
// tests (pipeline steps, step variables, packs) cover every present and
// future wiring_mind_*.go tool without a hand-kept list. Register the chat
// module first: Recall is its variant.
func registerMindForTest(t *testing.T, reg *core.Registry) {
	t.Helper()
	dir := t.TempDir()
	db, err := store.Open(filepath.Join(dir, "toolbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	lib := filepath.Join(dir, "Library")
	jobs := core.NewJobs(db, db, reg, core.NopEmitter{}, nil, func() core.Settings { return core.Settings{} }, filepath.Join(dir, "tmp"))
	d := &mindDeps{
		Reg: reg, Jobs: jobs, DB: db, Paths: core.NewPaths(filepath.Join(dir, "support")),
		Emitter: core.NopEmitter{}, Library: func() string { return lib },
		Opts: application.ServiceOptions{},
	}
	if _, err = wireMind(d); err != nil {
		t.Fatal(err)
	}
	// The music tools (Phase 29) wire themselves the same way.
	if _, err = wireMusic(&musicDeps{mindDeps: d}); err != nil {
		t.Fatal(err)
	}
}
