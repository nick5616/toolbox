// Package crate is Crate, Toolbox's own archive tool: it opens RAR, ZIP, 7z
// and tar archives, lists and tests them, unpacks all or part of them safely
// (never outside the destination, never overwriting, no links), and packs
// files into a zip or tar.gz. It never runs anything it unpacks and never
// changes the archive. Spec: docs/specs/crate.md.
package crate

import (
	"context"
	"encoding/json"

	"toolbox/core"
)

// ModuleID is Crate's module ID; OutputSubdir is where it unpacks and packs
// by default.
const (
	ModuleID     = "crate"
	OutputSubdir = "Unpacked"
)

// Extensions are the archive types Crate opens (lowercase, with the dot).
// Multi-volume parts (.part2.rar, .r00, .001) open through their first part.
var Extensions = []string{".rar", ".zip", ".7z", ".tar", ".tgz", ".gz", ".tbz", ".tbz2", ".bz2", ".txz", ".xz", ".tzst", ".zst", ".001"}

// Config wires the module.
type Config struct {
	// TmpDir is <support>/tmp; Peek writes into TmpDir/crate/.
	TmpDir string
}

// Module implements core.Module and core.Chainable.
type Module struct {
	cfg Config
	sec *secrets
}

// New builds the module.
func New(cfg Config) *Module { return &Module{cfg: cfg, sec: newSecrets()} }

// Register adds m to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Crate", Icon: "archive", Category: core.CategoryUtility,
		Tagline:      "Open RAR, ZIP and 7z archives, or pack your own",
		Description:  "Looks inside RAR, ZIP, 7z and tar archives, tests them and unpacks all or part of them safely: never outside the folder, never over a file, never running anything. Packs files and folders into a zip or tar.gz.",
		Status:       core.StatusReady,
		Accepts:      core.Accepts{Any: true},
		OutputSubdir: OutputSubdir, Order: 166,
	}
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	return m.validate(inputs, options)
}

// Run implements core.Module.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error { return m.run(ctx, job) }
