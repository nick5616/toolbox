package sheetsplit

import (
	"context"
	"encoding/json"
	"fmt"

	"toolbox/core"
)

// Service is the Splitter's Wails service.
type Service struct {
	jobs *core.Jobs
	m    *Module
}

// NewService builds the service.
func NewService(jobs *core.Jobs, m *Module) *Service { return &Service{jobs: jobs, m: m} }

// Defaults returns the default options.
func (s *Service) Defaults() Options { return DefaultOptions() }

// Analyze looks at a sheet quickly for the preview: its page count, the mode
// Auto picks and the first page's plan (≤ 2 s for the first page).
func (s *Service) Analyze(path string, opts Options) (SheetPlan, error) {
	return s.m.analyze(context.Background(), path, opts)
}

// AnalyzePage is the plan for one page (1-based).
func (s *Service) AnalyzePage(path string, page int, opts Options) (PagePlan, error) {
	return s.m.analyzePage(context.Background(), path, page, opts)
}

// Enqueue queues one job per sheet.
func (s *Service) Enqueue(inputs []string, opts Options) ([]core.Job, error) {
	raw, err := json.Marshal(opts)
	if err != nil {
		return nil, fmt.Errorf("marshal splitter options: %w", err)
	}
	var out []core.Job
	for _, in := range inputs {
		jobs, err := s.jobs.Submit(context.Background(), ModuleID, []string{in}, string(raw))
		if err != nil {
			return out, err
		}
		out = append(out, jobs...)
	}
	return out, nil
}

// ResultShape exists so the binding generator emits Result.
func (s *Service) ResultShape() Result { return Result{} }

// StepShape returns the pipeline step options (bindings only).
func (s *Service) StepShape() StepOptions { return DefaultStepOptions() }
