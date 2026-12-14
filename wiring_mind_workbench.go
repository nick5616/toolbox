package main

import (
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core"
	"toolbox/modules/workbench"
)

// Workbench (Phase 28 Part B §B2.3): hobby projects. Its Focus sessions are
// started by the UI through FocusService and recorded here.
func init() {
	registerMindWiring("workbench", func(d *mindDeps) ([]application.Service, error) {
		m := workbench.New(workbench.Deps{
			Store:       d.DB,
			ProjectsDir: filepath.Join(d.Paths.SupportDir, "projects"),
			Library:     d.Library,
			Jobs:        d.Jobs,
			Append: func(rel, md string) error {
				if mindNotebook == nil {
					return core.Errorf(core.CodeInternal, "Notebook isn't ready")
				}
				_, err := mindNotebook.Append(rel, md)
				return err
			},
		})
		if err := workbench.Register(d.Reg, m); err != nil {
			return nil, err
		}
		return []application.Service{application.NewServiceWithOptions(workbench.NewService(m), d.Opts)}, nil
	})
}
