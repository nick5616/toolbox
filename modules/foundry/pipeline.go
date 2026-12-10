package foundry

import (
	"context"
	"encoding/json"

	"toolbox/core"
)

// Wave 0 stub; F8 implements the steps (SPEC §11).

var _ core.Chainable = (*Module)(nil)

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	return core.StepInfo{
		Accepts:  core.Accepts{Extensions: []string{".md", ".txt"}},
		Produces: []core.StepProduct{{Many: true}}, Vars: []core.StepVar{}, Secrets: []core.StepSecret{},
		Templates: []string{"/text"}, Warnings: []string{}, Summary: "Queue features",
	}, nil
}

// PrepareStep implements core.Chainable.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	return nil, core.ValidationError("Not built yet", nil)
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) { return core.StepResult{}, nil }

func (m *Module) runQueue(ctx context.Context, job *core.JobContext) error {
	return core.ValidationError("Not built yet", nil)
}

func (m *Module) runDeploy(ctx context.Context, job *core.JobContext) error {
	return core.ValidationError("Not built yet", nil)
}

var _ core.Chainable = (*deployModule)(nil)

// StepDefaults implements core.Chainable.
func (d *deployModule) StepDefaults() any { return DeployOptions{} }

// DescribeStep implements core.Chainable.
func (d *deployModule) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	return core.StepInfo{
		Accepts: core.Accepts{Extensions: []string{}, Any: true}, NoFiles: true,
		Produces: []core.StepProduct{{Many: true}}, Vars: []core.StepVar{}, Secrets: []core.StepSecret{},
		Templates: []string{}, Warnings: []string{}, Summary: "Deploy ready items",
	}, nil
}

// PrepareStep implements core.Chainable.
func (d *deployModule) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	return nil, core.ValidationError("Not built yet", nil)
}

// StepOutputs implements core.Chainable.
func (d *deployModule) StepOutputs(job core.Job) (core.StepResult, error) {
	return core.StepResult{}, nil
}
