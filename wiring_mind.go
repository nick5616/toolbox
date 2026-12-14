package main

// The second brain (Phase 28 Part B §B2): Inbox, Notebook, Workbench, Boards,
// Later, Atlas and Recall. Each tool's wiring lives in its own
// wiring_mind_<tool>.go and registers itself here from init(), so the tools
// never edit main.go or each other's wiring.

import (
	"fmt"
	"slices"
	"sort"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core"
	"toolbox/core/deps"
	mi "toolbox/core/mediaindex"
	"toolbox/core/sidecar"
	"toolbox/core/store"
)

// mindDeps is everything main.go hands the second-brain tools.
type mindDeps struct {
	Reg      *core.Registry
	Jobs     *core.Jobs
	DB       *store.DB
	Paths    core.Paths
	Settings *core.SettingsService
	Emitter  core.Emitter
	Deps     *deps.Service
	Engine   sidecar.Caller
	// Library is the library folder right now (settings can move it).
	Library func() string
	// Text is the local chat model (Local Chat's engine); Vision reads pictures with it.
	Text   core.TextGenerator
	Vision core.VisionGenerator
	// Search is the Smart search index (text chunks, vectors).
	Search *mi.Index
	// Opts are the service options every Wails service gets.
	Opts application.ServiceOptions
}

// mindWiring registers one tool's module(s) and returns its Wails services.
type mindWiring func(d *mindDeps) ([]application.Service, error)

var mindWirings = map[string]mindWiring{}

// registerMindWiring is called from init() in wiring_mind_<tool>.go.
func registerMindWiring(name string, fn mindWiring) {
	if _, dup := mindWirings[name]; dup {
		panic("duplicate mind wiring " + name)
	}
	mindWirings[name] = fn
}

// mindFirst are the wirings other tools lean on (Inbox routes into Boards and
// Later, and writes through the Notebook; Recall and Workbench write through
// it too). They run first, in this order; everything else follows by name.
var mindFirst = []string{"notes", "boards", "later"}

// wireMind runs every tool's wiring: mindFirst, then the rest in name order.
func wireMind(d *mindDeps) ([]application.Service, error) {
	names := make([]string, 0, len(mindWirings))
	for _, n := range mindFirst {
		if _, ok := mindWirings[n]; ok {
			names = append(names, n)
		}
	}
	rest := make([]string, 0, len(mindWirings))
	for n := range mindWirings {
		if !slices.Contains(mindFirst, n) {
			rest = append(rest, n)
		}
	}
	sort.Strings(rest)
	names = append(names, rest...)
	var out []application.Service
	for _, n := range names {
		svcs, err := mindWirings[n](d)
		if err != nil {
			return nil, fmt.Errorf("wiring %s: %w", n, err)
		}
		out = append(out, svcs...)
	}
	return out, nil
}
