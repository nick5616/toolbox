package glam

import (
	"context"
	"encoding/json"
	"fmt"

	"toolbox/core"
)

// Service is Glam's typed Wails service (SPEC §8.5). Signatures are frozen
// since Wave 0; the bodies call the module.
type Service struct {
	jobs *core.Jobs
	m    *Module
}

// NewService builds the service.
func NewService(jobs *core.Jobs, m *Module) *Service { return &Service{jobs: jobs, m: m} }

// Defaults returns the default options.
func (s *Service) Defaults() Options { return DefaultOptions() }

// Enqueue queues jobs: one per photo, or one job with every photo for a strip.
func (s *Service) Enqueue(paths []string, opts Options) ([]core.Job, error) {
	raw, err := json.Marshal(opts)
	if err != nil {
		return nil, fmt.Errorf("marshal glam options: %w", err)
	}
	if opts.Action == ActionStrip {
		return s.jobs.Submit(context.Background(), ModuleID, paths, string(raw))
	}
	out := make([]core.Job, 0, len(paths))
	for _, p := range paths {
		js, err := s.jobs.Submit(context.Background(), ModuleID, []string{p}, string(raw))
		if err != nil {
			return out, err
		}
		out = append(out, js...)
	}
	return out, nil
}

// FaceState is what the view needs to show a photo: its staged copy and,
// when found, its face data (SPEC §4.3).
type FaceState struct {
	State    string     `json:"state"` // "ready" | "missing"
	Faces    int        `json:"faces"`
	Moods    []MoodInfo `json:"moods"`    // per face: the user's overrides
	StageURL string     `json:"stageUrl"` // the oriented, HEIC-converted copy (≤ 8192 px)
	StageW   int        `json:"stageW"`
	StageH   int        `json:"stageH"`
	FacesURL string     `json:"facesUrl"` // "" when missing
	PartsURL string     `json:"partsUrl"` // "" when missing
	Date     string     `json:"date"`     // the photo's date (EXIF, else the file's), "2026-12-07"
}

// MoodInfo is one face's mood overrides.
type MoodInfo struct {
	Face      int             `json:"face"`
	Overrides map[string]bool `json:"overrides"`
}

// ModelURLs are MediaService URLs of the two models.
type ModelURLs struct {
	Face  string `json:"face"`
	Parts string `json:"parts"`
}

// SavedLook is a look in Mine.
type SavedLook struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	LookJSON  string `json:"lookJson"`
	CreatedMs int64  `json:"createdMs"`
}

// FaceState stages the photo when needed (fast) and reports its face data.
func (s *Service) FaceState(path string) (FaceState, error) { return s.m.FaceState(path) }

// SaveFaces stores the faces the view found (validated, atomic).
func (s *Service) SaveFaces(path, facesJSON, partsPNGBase64 string) error {
	return s.m.SaveFaces(path, facesJSON, partsPNGBase64)
}

// SetMood overrides a face's mood (nil = back to automatic).
func (s *Service) SetMood(path string, face int, mood string, on *bool) error {
	return s.m.SetMood(path, face, mood, on)
}

// ModelURLs returns the models' URLs, or CodeDependencyMissing when they aren't installed.
func (s *Service) ModelURLs() (ModelURLs, error) { return s.m.ModelURLs() }

// Looks returns the saved looks (Mine), newest first.
func (s *Service) Looks() ([]SavedLook, error) { return s.m.Looks() }

// SaveLook stores a look (≤ 200); an existing name is replaced.
func (s *Service) SaveLook(l SavedLook) (SavedLook, error) { return s.m.SaveLook(l) }

// RenameLook renames a saved look.
func (s *Service) RenameLook(id, name string) error { return s.m.RenameLook(id, name) }

// DeleteLook deletes a saved look.
func (s *Service) DeleteLook(id string) error { return s.m.DeleteLook(id) }

// ImportLooks reads .glamlook files into Mine.
func (s *Service) ImportLooks(paths []string) ([]SavedLook, error) { return s.m.ImportLooks(paths) }

// ExportLook writes a saved look as a .glamlook file at path.
func (s *Service) ExportLook(id, path string) error { return s.m.ExportLook(id, path) }

// ExportLookJSON writes any look (built-in, edited or mixed) as a .glamlook file at path.
func (s *Service) ExportLookJSON(lookJSON, path string) error {
	return s.m.ExportLookJSON(lookJSON, path)
}

// ForgetFaces deletes one photo's face data, or all of it with "".
func (s *Service) ForgetFaces(path string) error { return s.m.ForgetFaces(path) }

// StepShape exposes the step options' type to the bindings.
func (s *Service) StepShape() StepOptions { return DefaultStepOptions() }
