// Package outsidetool turns registered outside tools (core/outside) into
// Toolbox modules (Phase 24): one Module per tool, a generic pipeline step,
// the catalogue of known tools and the Settings service.
//
// Wave 0 stub: the types and method signatures below are frozen; W2
// implements them.
package outsidetool

import (
	"context"
	"errors"

	"toolbox/core"
	"toolbox/core/outside"
)

var errStub = errors.New("outside tools: not implemented yet")

// Deps are what the manager needs from the app.
type Deps struct {
	Registry *core.Registry
	Jobs     *core.Jobs
	// Root is <support>/outside-tools (tools.json, <id>/adapter, <id>/data).
	Root string
	// OpenFolder shows a folder in the OS file manager.
	OpenFolder func(path string) error
	// NoteLaunch records a program Toolbox launched (Focus Lock); may be nil.
	NoteLaunch func(path string)
}

// Manager owns the registered outside tools.
type Manager struct {
	d Deps
}

// New returns a manager; nothing is read until Load.
func New(d Deps) *Manager { return &Manager{d: d} }

// Load reads tools.json and registers every valid, enabled tool's module.
// It reads files only (no subprocesses): main.go calls it in the deferred
// start-up chores.
func (m *Manager) Load(ctx context.Context) error { return errStub }

// AddRequest is what Settings → Add a tool sends after the consent card.
type AddRequest struct {
	// Dir is the tool folder.
	Dir string `json:"dir"`
	// Source is the candidate's source ("folder", "catalog:<name>" or "file").
	Source string `json:"source"`
	// Manifest is the manifest text for Source "file" (written in Settings).
	Manifest string `json:"manifest"`
	// Hash is the candidate's approval hash: the commands the user saw.
	Hash string `json:"hash"`
}

// Service is the Settings → Outside tools service (OutsideService in the UI).
type Service struct {
	m *Manager
}

// NewService builds the service.
func NewService(m *Manager) *Service { return &Service{m: m} }

// List returns every registered tool (invalid ones too, with their error).
func (s *Service) List() ([]outside.ToolInfo, error) { return []outside.ToolInfo{}, errStub }

// Inspect looks at a folder: its own toolbox-tool.json, else the
// catalogue entry whose detect files are there. Problem says why it
// can't be added.
func (s *Service) Inspect(dir string) (outside.Candidate, error) { return outside.Candidate{}, errStub }

// InspectManifest checks a manifest written in Settings for a folder.
func (s *Service) InspectManifest(dir, manifest string) (outside.Candidate, error) {
	return outside.Candidate{}, errStub
}

// Add registers a tool the user approved (the hash must still match).
func (s *Service) Add(req AddRequest) (outside.ToolInfo, error) { return outside.ToolInfo{}, errStub }

// Remove unregisters a tool; deleteData also deletes <root>/<id> (never the tool folder).
func (s *Service) Remove(id string, deleteData bool) error { return errStub }

// SetEnabled turns a tool on or off (off unregisters its module).
func (s *Service) SetEnabled(id string, on bool) (outside.ToolInfo, error) {
	return outside.ToolInfo{}, errStub
}

// Relocate points a tool at another folder; it then needs approval again.
func (s *Service) Relocate(id, dir string) (outside.Candidate, error) {
	return outside.Candidate{}, errStub
}

// Approve approves a tool's current commands (hash from List/Relocate).
func (s *Service) Approve(id, hash string) (outside.ToolInfo, error) {
	return outside.ToolInfo{}, errStub
}

// Check runs the tool's checks now and updates its status.
func (s *Service) Check(id string) (outside.ToolInfo, error) { return outside.ToolInfo{}, errStub }

// Manifest returns the tool's manifest, pretty-printed.
func (s *Service) Manifest(id string) (string, error) { return "", errStub }

// OpenFolder shows the tool folder.
func (s *Service) OpenFolder(id string) error { return errStub }

// Launch opens the tool's own program (its launch command) with inputs,
// through core/proc.Launch.
func (s *Service) Launch(id string, inputs []string) error { return errStub }

// ResultShape exists so the binding generator emits Result and Table.
func (s *Service) ResultShape() outside.Result { return outside.Result{} }
