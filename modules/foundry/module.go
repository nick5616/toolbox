// Package foundry is the Foundry tool (Phase 26, SPEC.md): the service over
// the core/foundry engine, the "Queue features" / "Deploy ready items"
// pipeline steps and their jobs, and interactive terminals (pty.go).
package foundry

import (
	"context"
	"encoding/json"

	"toolbox/core"
	"toolbox/core/foundry"
)

// ModuleID is Foundry's module ID.
const ModuleID = "foundry"

// DeployModuleID is the hidden companion step "Deploy ready items".
const DeployModuleID = "foundry-deploy"

// Module implements core.Module (queue/deploy jobs for pipelines) and core.Chainable.
type Module struct {
	f foundry.Factory
}

// Register adds Foundry and its hidden deploy step. f may be nil only in
// tests that don't run jobs.
func Register(reg *core.Registry, f foundry.Factory) (*Module, error) {
	m := &Module{f: f}
	if err := reg.Register(m); err != nil {
		return nil, err
	}
	if err := reg.Register(&deployModule{m: m}); err != nil {
		return nil, err
	}
	return m, nil
}

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Foundry", Icon: "hexagon", Category: core.CategoryAI,
		Tagline:     "A software factory for your repos",
		Description: "Queue features for any of your repos. Opus writes a spec, you approve it, Sonnet builds it with tests, Haiku checks them, you try it, and it deploys. Every agent's terminal is right there.",
		Status:      core.StatusReady,
		Accepts:     core.Accepts{Extensions: []string{".md", ".txt"}},
		Requires:    []string{},
		Order:       260, Interactive: true,
		OutputSubdir: "Foundry",
	}
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	_, err := core.DecodeOptionsJSON[JobOptions](options)
	return err
}

// Run implements core.Module (pipeline.go: queue items, wait for stages).
func (m *Module) Run(ctx context.Context, job *core.JobContext) error { return m.runQueue(ctx, job) }

// deployModule is the hidden "Deploy ready items" step's module.
type deployModule struct{ m *Module }

func (d *deployModule) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: DeployModuleID, Name: "Deploy ready items", Icon: "rocket", Category: core.CategoryAI,
		Tagline: "Deploy every approved Foundry item of a project", Status: core.StatusReady,
		Accepts: core.Accepts{Extensions: []string{}, Any: true}, Requires: []string{},
		Hidden: true, HiddenStep: true, Interactive: true, OutputSubdir: "Foundry",
	}
}

func (d *deployModule) Validate(inputs []string, options json.RawMessage) error {
	_, err := core.DecodeOptionsJSON[DeployOptions](options)
	return err
}

func (d *deployModule) Run(ctx context.Context, job *core.JobContext) error {
	return d.m.runDeploy(ctx, job)
}
