package recall

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"

	"toolbox/core"
)

// Service is Recall's Wails service.
type Service struct {
	jobs *core.Jobs
	e    *Engine

	mu      sync.Mutex
	cancels map[string]context.CancelFunc
}

// NewService makes the service.
func NewService(jobs *core.Jobs, e *Engine) *Service {
	return &Service{jobs: jobs, e: e, cancels: map[string]context.CancelFunc{}}
}

// Defaults returns the "Ask your notes" step's starting options.
func (s *Service) Defaults() Options { return DefaultOptions() }

// StepShape keeps the step's option type in the bindings.
func (s *Service) StepShape() Options { return DefaultOptions() }

// Status says whether Recall can answer and what it can read.
func (s *Service) Status() Status { return s.e.Status() }

// Projects lists the Workbench projects offered as scopes.
func (s *Service) Projects() ([]ProjectChip, error) {
	out := []ProjectChip{}
	if s.e.cfg.Data == nil {
		return out, nil
	}
	list, err := s.e.cfg.Data.ListProjects(context.Background(), core.ProjectWorkbench)
	if err != nil {
		return out, err
	}
	for _, p := range list {
		out = append(out, ProjectChip{ID: p.ID, Name: p.Name})
	}
	return out, nil
}

// Ask answers a question. It returns when the answer is complete; Cancel
// (with the request's ID) stops it.
func (s *Service) Ask(req AskRequest) (Answer, error) {
	ctx, cancel := context.WithCancel(context.Background())
	if req.ID != "" {
		s.mu.Lock()
		s.cancels[req.ID] = cancel
		s.mu.Unlock()
	}
	defer func() {
		cancel()
		if req.ID != "" {
			s.mu.Lock()
			delete(s.cancels, req.ID)
			s.mu.Unlock()
		}
	}()
	ans, err := s.e.Ask(ctx, req)
	if err != nil && ctx.Err() != nil {
		return ans, core.Errorf(core.CodeCancelled, "Stopped")
	}
	return ans, err
}

// Cancel stops a question in progress.
func (s *Service) Cancel(id string) {
	s.mu.Lock()
	cancel := s.cancels[id]
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}

// SaveToDaily adds the answer to today's daily note and returns the note's path.
func (s *Service) SaveToDaily(a Answer) (string, error) { return s.e.SaveToDaily(a) }

// Markdown renders an answer as Markdown (Copy, Save as…).
func (s *Service) Markdown(a Answer) string {
	return fmt.Sprintf("# %s\n\n%s", oneLine(a.Question), AnswerMarkdown(a))
}

// Enqueue submits an "Ask your notes" job (the step's own job).
func (s *Service) Enqueue(opts Options) ([]core.Job, error) {
	raw, err := json.Marshal(opts)
	if err != nil {
		return nil, fmt.Errorf("marshal recall options: %w", err)
	}
	return s.jobs.Submit(context.Background(), ModuleID, []string{}, string(raw))
}
