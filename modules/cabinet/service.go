package cabinet

import (
	"context"
	"encoding/json"

	"toolbox/core"
)

// Service is Cabinet's typed Wails service. Packages add methods in their own
// files (service_<name>.go).
type Service struct{ m *Module }

// NewService builds the service.
func NewService(m *Module) *Service { return &Service{m: m} }

// Defaults are a new step's options.
func (s *Service) Defaults() Options { return DefaultOptions() }

// Enqueue runs files through an effect.
func (s *Service) Enqueue(inputs []string, opts Options) ([]core.Job, error) {
	raw, err := json.Marshal(opts)
	if err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't read the options")
	}
	return s.m.cfg.Jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
}
