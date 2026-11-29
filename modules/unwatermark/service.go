package unwatermark

import (
	"context"
	"encoding/json"
	"fmt"

	"toolbox/core"
)

// Service is the Remover's Wails service.
type Service struct {
	jobs *core.Jobs
	m    *Module
}

// NewService builds the service.
func NewService(jobs *core.Jobs, m *Module) *Service { return &Service{jobs: jobs, m: m} }

// Defaults returns the default options.
func (s *Service) Defaults() Options { return DefaultOptions() }

// Estimate starts an estimate job over the pictures (it samples up to
// MaxEstimate). Its result is an EstimateResult (job.result).
func (s *Service) Estimate(inputs []string, opts EstimateOptions) (core.Job, error) {
	raw, err := json.Marshal(opts)
	if err != nil {
		return core.Job{}, fmt.Errorf("marshal estimate options: %w", err)
	}
	jobs, err := s.jobs.Submit(context.Background(), EstimateModuleID, inputs, string(raw))
	if err != nil {
		return core.Job{}, err
	}
	if len(jobs) == 0 {
		return core.Job{}, core.Errorf(core.CodeInternal, "The estimate didn't start")
	}
	return jobs[0], nil
}

// EstimateFromMask makes a fill-only template from a mask painted on one
// picture (maskPNG: a PNG data URL the picture's size, white = logo). The
// template is kept as a temp (Watermark.ID empty; use the returned TempID).
func (s *Service) EstimateFromMask(input string, maskPNG string) (EstimateResult, error) {
	return EstimateResult{}, core.NotImplemented("EstimateFromMask")
}

// Preview removes the logo from one picture without writing anything.
func (s *Service) Preview(input string, opts Options) (PreviewResult, error) {
	return PreviewResult{}, core.NotImplemented("Preview")
}

// Watermarks lists the saved watermarks (with logo previews).
func (s *Service) Watermarks() ([]Watermark, error) { return s.m.store.List() }

// SaveWatermark saves a just-estimated logo under name.
func (s *Service) SaveWatermark(tempID, name string) (Watermark, error) {
	return s.m.store.SaveTemp(tempID, name)
}

// RenameWatermark renames a saved logo.
func (s *Service) RenameWatermark(id, name string) error { return s.m.store.Rename(id, name) }

// DeleteWatermark deletes a saved logo.
func (s *Service) DeleteWatermark(id string) error { return s.m.store.Delete(id) }

// FillReady reports whether solid parts can be filled (the inpainting model
// and the AI engine are installed).
func (s *Service) FillReady() bool {
	return s.m.d.Inpaint != nil && s.m.d.InpaintReady != nil && s.m.d.InpaintReady()
}

// Enqueue queues one removal job with every picture.
func (s *Service) Enqueue(inputs []string, opts Options) ([]core.Job, error) {
	raw, err := json.Marshal(opts)
	if err != nil {
		return nil, fmt.Errorf("marshal remover options: %w", err)
	}
	return s.jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
}

// ResultShape exists so the binding generator emits the result types.
func (s *Service) ResultShape() Result { return Result{} }

// EstimateShape exists so the binding generator emits EstimateResult.
func (s *Service) EstimateShape() EstimateResult { return EstimateResult{} }

// StepShape returns the pipeline step options (bindings only).
func (s *Service) StepShape() StepOptions { return DefaultStepOptions() }
