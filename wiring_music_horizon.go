package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core/arrange/taste"
	"toolbox/modules/horizon"
)

func init() {
	registerMusicWiring("horizon", func(d *musicDeps) ([]application.Service, error) {
		m := horizon.New(horizon.Config{
			Taste: taste.Shared(d.stateDir()),
			Store: d.DB, ProjectsDir: d.projectsDir(), StateDir: d.stateDir(), Work: d.Work, Host: d.Host, Resolve: d.resolve(),
			Jobs: d.Jobs, Outputs: d.DB, Lineage: d.DB, Emitter: d.Emitter, LibraryDir: d.Library, Text: d.Text,
		})
		if err := horizon.Register(d.Reg, m); err != nil {
			return nil, err
		}
		return []application.Service{application.NewServiceWithOptions(horizon.NewService(m), d.Opts)}, nil
	})
}
