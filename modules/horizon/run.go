package horizon

import (
	"context"

	"toolbox/core"
)

// run dispatches the module's jobs.
func (m *Module) run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[Options](job)
	if err != nil {
		return err
	}
	switch o.Action {
	case "export":
		return m.runExport(ctx, job, o)
	case "video":
		return m.runVideo(ctx, job, o)
	case "grow", "":
		return m.runGrow(ctx, job, o)
	}
	return core.ValidationError("Horizon doesn't know that job", nil)
}
