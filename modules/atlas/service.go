package atlas

import (
	"context"
	"encoding/json"
	"fmt"

	"toolbox/core"
)

// Service is Atlas's Wails service.
type Service struct {
	jobs   *core.Jobs
	b      *Builder
	search Searcher
}

// NewService makes the service. search may be nil.
func NewService(jobs *core.Jobs, b *Builder, search Searcher) *Service {
	return &Service{jobs: jobs, b: b, search: search}
}

// Defaults returns the "Find related" options.
func (s *Service) Defaults() Options { return DefaultOptions() }

// StepShape keeps the step's option type in the bindings.
func (s *Service) StepShape() Options { return DefaultOptions() }

// All returns the most recent nodes (limit 0 = 20 000) and their edges.
func (s *Service) All(limit int) (Graph, error) { return s.b.All(context.Background(), limit) }

// Around returns a node (a NodeID such as "file:C:\x.png") and what is within
// hops edges of it (0 = 2).
func (s *Service) Around(node string, hops int) (Graph, error) {
	return s.b.Around(context.Background(), node, hops)
}

// Timeline returns the nodes of the week that starts at weekStart (Unix ms,
// 0 = this week).
func (s *Service) Timeline(weekStart int64) (Graph, error) {
	return s.b.Timeline(context.Background(), weekStart)
}

// Running lists the IDs of the nodes with work in progress.
func (s *Service) Running() ([]string, error) { return s.b.Running(context.Background()) }

// NodeFor is the node a path is: a note inside Notes, else a file.
func (s *Service) NodeFor(path string) string { return s.b.NodeFor(path) }

// Related lists the files and notes connected to a path.
func (s *Service) Related(path string, limit int) ([]RelatedItem, error) {
	return s.b.Related(context.Background(), path, limit, s.search)
}

// Enqueue submits "Find related" jobs, one per input.
func (s *Service) Enqueue(inputs []string, opts Options) ([]core.Job, error) {
	if inputs == nil {
		inputs = []string{}
	}
	raw, err := json.Marshal(opts)
	if err != nil {
		return nil, fmt.Errorf("marshal atlas options: %w", err)
	}
	return s.jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
}
