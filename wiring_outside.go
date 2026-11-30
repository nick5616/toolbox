package main

import (
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core"
	"toolbox/core/focus"
	outsidetool "toolbox/modules/outside"
)

// newOutsideTools builds the outside tools manager (Phase 24). Its tools are
// registered later, in the deferred start-up chores (Manager.Load reads
// JSON only); registry changes after start-up reach the UI as modules:changed.
func newOutsideTools(reg *core.Registry, jobs *core.Jobs, supportDir string, em core.Emitter, focusEng *focus.Engine) *outsidetool.Manager {
	reg.OnChange(func(ids []string) { em.Emit(core.EventModulesChanged, core.ModulesChanged{IDs: ids}) })
	return outsidetool.New(outsidetool.Deps{
		Registry: reg,
		Jobs:     jobs,
		Root:     filepath.Join(supportDir, "outside-tools"),
		OpenFolder: func(path string) error {
			return application.Get().Env.OpenFileManager(path, false)
		},
		NoteLaunch: focusEng.NoteLaunch,
	})
}
