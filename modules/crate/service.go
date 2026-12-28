package crate

import (
	"context"
	"encoding/json"
	"fmt"

	"toolbox/core"
)

// Service is Crate's typed Wails service. FROZEN signatures
// (docs/specs/crate.md §3); bodies belong to the Go package.
type Service struct {
	jobs *core.Jobs
	mod  *Module
}

// NewService builds the service.
func NewService(jobs *core.Jobs, mod *Module) *Service { return &Service{jobs: jobs, mod: mod} }

// Defaults returns the default options.
func (s *Service) Defaults() Options { return DefaultOptions() }

// StepShape exposes the pipeline step's options type to the bindings.
func (s *Service) StepShape() Options { return DefaultOptions() }

// IsArchive reports whether Crate can open path (by its first bytes, not
// only its name).
func (s *Service) IsArchive(path string) bool { return s.mod.isArchive(path) }

// List reads what is inside an archive without unpacking anything.
// passwordRef ("" = none) unlocks archives whose names are encrypted. A
// wrong password is an AppError with code "validation" and field
// "password".
func (s *Service) List(path string, passwordRef string) (Listing, error) {
	return s.mod.list(context.Background(), path, passwordRef)
}

// SetPassword keeps a password in memory only and returns its reference.
func (s *Service) SetPassword(password string) string { return s.mod.sec.put(password) }

// ForgetPassword drops a password reference.
func (s *Service) ForgetPassword(ref string) { s.mod.sec.drop(ref) }

// Peek unpacks one file into <support>/tmp/crate/ so the UI can open it in
// its default app, and returns its path. It refuses programs
// (Entry.Program), folders, skipped entries and files over 2 GB.
func (s *Service) Peek(archive, entry, passwordRef string) (string, error) {
	return s.mod.peek(context.Background(), archive, entry, passwordRef)
}

// Enqueue queues Crate jobs: one per archive for extract and test, one job
// for all inputs for pack.
func (s *Service) Enqueue(inputs []string, opts Options) ([]core.Job, error) {
	raw, err := json.Marshal(opts)
	if err != nil {
		return nil, fmt.Errorf("marshal crate options: %w", err)
	}
	if opts.Action == ActionPack {
		return s.jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
	}
	out := []core.Job{}
	for _, in := range inputs {
		jobs, err := s.jobs.Submit(context.Background(), ModuleID, []string{in}, string(raw))
		if err != nil {
			return out, err
		}
		out = append(out, jobs...)
	}
	return out, nil
}
