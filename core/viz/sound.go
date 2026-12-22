package viz

import (
	"context"

	"toolbox/core"
	"toolbox/core/arrange"
)

var _ arrange.AudioHost = (*RenderBroker)(nil)

// HostError implements arrange.AudioHost.
func (b *RenderBroker) HostError() error { return b.WaitForHost() }

// RenderSound implements arrange.AudioHost: the main window renders the plan
// with the live mixer, offline (Phase 29). WAVs land in job.TempDir.
//
// CONTRACT STUB: the live-audio package implements it.
func (b *RenderBroker) RenderSound(ctx context.Context, job *core.JobContext, plan arrange.SoundPlan) (arrange.SoundResult, error) {
	return arrange.SoundResult{}, core.Errorf(core.CodeInternal, "Rendering sound isn't built yet")
}
