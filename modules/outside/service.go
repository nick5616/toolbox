// Package outsidetool turns registered outside tools (core/outside) into
// Toolbox modules (Phase 24): one Module per tool, a generic pipeline step,
// the catalogue of known tools and the Settings service.
package outsidetool

import (
	"context"
	"encoding/json"
	"time"

	"toolbox/core"
	"toolbox/core/outside"
)

// Service is the Settings → Outside tools service (OutsideService in the UI).
type Service struct {
	m *Manager
}

// NewService builds the service.
func NewService(m *Manager) *Service { return &Service{m: m} }

// List returns every registered tool (invalid ones too, with their error).
func (s *Service) List() ([]outside.ToolInfo, error) { return s.m.List(), nil }

// Inspect looks at a folder: its own toolbox-tool.json, else the
// catalogue entry whose detect files are there. Problem says why it
// can't be added.
func (s *Service) Inspect(dir string) (outside.Candidate, error) { return s.m.Inspect(dir) }

// InspectManifest checks a manifest written in Settings for a folder.
func (s *Service) InspectManifest(dir, manifest string) (outside.Candidate, error) {
	return s.m.InspectManifest(dir, manifest)
}

// Add registers a tool the user approved (the hash must still match).
func (s *Service) Add(req AddRequest) (outside.ToolInfo, error) { return s.m.Add(req) }

// Remove unregisters a tool; deleteData also deletes <root>/<id> (never the tool folder).
func (s *Service) Remove(id string, deleteData bool) error { return s.m.Remove(id, deleteData) }

// SetEnabled turns a tool on or off (off unregisters its module).
func (s *Service) SetEnabled(id string, on bool) (outside.ToolInfo, error) {
	return s.m.SetEnabled(id, on)
}

// Relocate points a tool at another folder; it then needs approval again.
func (s *Service) Relocate(id, dir string) (outside.Candidate, error) {
	return s.m.Relocate(id, dir)
}

// Approve approves a tool's current commands (hash from List/Relocate).
func (s *Service) Approve(id, hash string) (outside.ToolInfo, error) {
	return s.m.Approve(id, hash)
}

// Check runs the tool's checks now and updates its status.
func (s *Service) Check(id string) (outside.ToolInfo, error) { return s.m.Check(id) }

// Manifest returns the tool's manifest, pretty-printed.
func (s *Service) Manifest(id string) (string, error) { return s.m.Manifest(id) }

// OpenFolder shows the tool folder.
func (s *Service) OpenFolder(id string) error { return s.m.OpenFolder(id) }

// Launch opens the tool's own program (its launch command) with inputs,
// through core/proc.Launch.
func (s *Service) Launch(id string, inputs []string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return s.m.Launch(ctx, id, inputs)
}

// Enqueue submits jobs of the tool `id` (its manifest id) over inputs with
// options (option id → value; missing ones take their defaults). The
// module's Validate checks the options, the approval and the checks.
func (s *Service) Enqueue(id string, inputs []string, options map[string]any) ([]core.Job, error) {
	if s.m.d.Jobs == nil {
		return nil, core.Errorf(core.CodeInternal, "Jobs aren't available")
	}
	if options == nil {
		options = map[string]any{}
	}
	if inputs == nil {
		inputs = []string{}
	}
	raw, err := json.Marshal(options)
	if err != nil {
		return nil, core.ValidationError("The options can't be read", nil)
	}
	return s.m.d.Jobs.Submit(context.Background(), outside.ModuleID(id), inputs, string(raw))
}

// ResultShape exists so the binding generator emits Result and Table.
func (s *Service) ResultShape() outside.Result { return outside.Result{} }
