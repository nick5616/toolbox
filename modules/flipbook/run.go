package flipbook

import (
	"context"

	"toolbox/core"
)

// Run implements core.Module: one job type, the action says which.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	jo, err := core.DecodeOptions[JobOptions](job)
	if err != nil {
		return err
	}
	if err := jo.validate(len(job.Inputs)); err != nil {
		return err
	}
	switch jo.Action {
	case ActionExport:
		return m.runExport(ctx, job, jo)
	case ActionImportPhotos:
		return m.runImportPhotos(ctx, job, jo)
	case ActionImportVideo:
		return m.runImportVideo(ctx, job, jo)
	case ActionImportPackage:
		return m.runImportPackage(ctx, job, jo)
	case ActionStep:
		return m.runStep(ctx, job, jo)
	}
	return fieldErr("action", "Unknown action")
}
