package horizon

import (
	"context"
	"testing"

	"toolbox/core"
	"toolbox/core/arrange"
)

type dirHost struct {
	arrange.AudioHost
	dirs []string
}

func (h *dirHost) RenderSound(_ context.Context, job *core.JobContext, _ arrange.SoundPlan) (arrange.SoundResult, error) {
	h.dirs = append(h.dirs, job.TempDir)
	return arrange.SoundResult{}, nil
}

func TestEveryRenderHasItsOwnFolder(t *testing.T) {
	inner := &dirHost{}
	host := &apart{AudioHost: inner}
	job := &core.JobContext{TempDir: t.TempDir()}
	for range 2 {
		if _, err := host.RenderSound(t.Context(), job, arrange.SoundPlan{}); err != nil {
			t.Fatal(err)
		}
	}
	if inner.dirs[0] == inner.dirs[1] || inner.dirs[0] == job.TempDir {
		t.Fatalf("renders share a folder: %v", inner.dirs)
	}
}
