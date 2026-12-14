package inbox

import (
	"context"
	"encoding/json"
	"fmt"

	"toolbox/core"
)

// Service is the Inbox's typed Wails service.
type Service struct {
	jobs *core.Jobs
	mod  *Module
}

// NewService builds the service.
func NewService(jobs *core.Jobs, mod *Module) *Service { return &Service{jobs: jobs, mod: mod} }

// Defaults returns the step's default options.
func (s *Service) Defaults() Options { return DefaultOptions() }

// StepShape exposes the pipeline step's options type to the bindings.
func (s *Service) StepShape() Options { return DefaultOptions() }

// Capture saves a thought, a link (with an optional extra action), files
// (copied into <library>/Inbox/) or the clipboard's text.
func (s *Service) Capture(req CaptureRequest) (CaptureResult, error) {
	return s.mod.Capture(context.Background(), req)
}

// List returns items newest first; open = only those not sorted yet.
func (s *Service) List(open bool) ([]Item, error) {
	return s.mod.List(context.Background(), open)
}

// OpenCount is how many items are waiting to be sorted.
func (s *Service) OpenCount() (int, error) {
	if s.mod.d.Store == nil {
		return 0, nil
	}
	return s.mod.d.Store.OpenInboxCount(context.Background())
}

// Route sorts items to a note, a project, Later or a board.
func (s *Service) Route(ids []string, dest Destination) (RouteResult, error) {
	return s.mod.Route(context.Background(), ids, dest)
}

// Discard sets items aside (their files stay).
func (s *Service) Discard(ids []string) error { return s.mod.Discard(context.Background(), ids) }

// Suggest asks the local model where an item should go ("note", "project",
// "later", "board"), or "" when there is no model or no answer.
func (s *Service) Suggest(id string) (string, error) {
	return s.mod.Suggest(context.Background(), id)
}

// SaveVoiceMemo saves a recording (base64 bytes and its extension, e.g.
// ".webm") into <library>/Inbox/ and starts transcribing it. The Inbox window
// calls it only when the user pressed Save.
func (s *Service) SaveVoiceMemo(dataBase64, ext string) (Item, error) {
	return s.mod.SaveVoiceMemo(context.Background(), dataBase64, ext)
}

// Transcribe starts a voice memo's transcription again.
func (s *Service) Transcribe(id string) error { return s.mod.Transcribe(context.Background(), id) }

// Enqueue runs the "Add to Inbox" job for files (and optional text).
func (s *Service) Enqueue(paths []string, opts Options) ([]core.Job, error) {
	raw, err := json.Marshal(opts)
	if err != nil {
		return nil, fmt.Errorf("marshal inbox options: %w", err)
	}
	return s.jobs.Submit(context.Background(), ModuleID, paths, string(raw))
}
