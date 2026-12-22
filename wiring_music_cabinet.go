package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/modules/cabinet"
)

func init() {
	registerMusicWiring("cabinet", func(d *musicDeps) ([]application.Service, error) {
		m := cabinet.New(cabinet.Config{
			Store: d.DB, ProjectsDir: d.projectsDir(), StateDir: d.stateDir(), Work: d.Work, Host: d.Host, Resolve: d.resolve(),
			Jobs: d.Jobs, Outputs: d.DB, Lineage: d.DB, Emitter: d.Emitter, LibraryDir: d.Library, Text: d.Text,
		})
		if err := cabinet.Register(d.Reg, m); err != nil {
			return nil, err
		}
		return []application.Service{application.NewServiceWithOptions(cabinet.NewService(m), d.Opts)}, nil
	})
}
