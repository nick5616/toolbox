package glam

import (
	"context"

	"toolbox/core"
	"toolbox/core/viz"
)

// Host is the main window's renderer as Glam uses it. *viz.RenderBroker is the
// real one; tests inject a fake (the seam of SPEC §11.1).
type Host interface {
	WaitForHost() error
	Render(ctx context.Context, job *core.JobContext, plan viz.RenderPlan) (viz.RenderOutput, error)
	FindFaces(ctx context.Context, job *core.JobContext, g viz.GlamFacesPlan) (string, error)
	MixLook(ctx context.Context, job *core.JobContext, g viz.GlamMixPlan) (string, error)
}

var _ Host = (*viz.RenderBroker)(nil)

// noHost is the host when the app has no broker (tests of other tools).
type noHost struct{}

func (noHost) WaitForHost() error { return viz.ErrNoHost() }
func (noHost) Render(context.Context, *core.JobContext, viz.RenderPlan) (viz.RenderOutput, error) {
	return viz.RenderOutput{}, core.Errorf(core.CodeInternal, "The picture renderer isn't available")
}
func (noHost) FindFaces(context.Context, *core.JobContext, viz.GlamFacesPlan) (string, error) {
	return "", core.Errorf(core.CodeInternal, "The picture renderer isn't available")
}
func (noHost) MixLook(context.Context, *core.JobContext, viz.GlamMixPlan) (string, error) {
	return "", core.Errorf(core.CodeInternal, "The picture renderer isn't available")
}

// host returns the renderer: Config.Host, else the broker.
func (m *Module) host() Host {
	if m.cfg.Host != nil {
		return m.cfg.Host
	}
	if m.cfg.Broker == nil {
		return noHost{}
	}
	return m.cfg.Broker
}
