package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core/arrange/labels"
	"toolbox/core/arrange/taste"
	"toolbox/modules/overprint"
)

func init() {
	registerMusicWiring("overprint", func(d *musicDeps) ([]application.Service, error) {
		likes := taste.Shared(d.stateDir())
		m := overprint.New(overprint.Config{
			Taste: likes,
			Store: d.DB, ProjectsDir: d.projectsDir(), StateDir: d.stateDir(), Work: d.Work, Host: d.Host, Resolve: d.resolve(),
			Jobs: d.Jobs, Outputs: d.DB, Lineage: d.DB, Emitter: d.Emitter, LibraryDir: d.Library, Text: d.Text,
		})
		if err := overprint.Register(d.Reg, m); err != nil {
			return nil, err
		}
		return []application.Service{application.NewServiceWithOptions(overprint.NewService(m), d.Opts),
			application.NewServiceWithOptions(taste.NewService(likes), d.Opts),
			application.NewServiceWithOptions(labels.NewService(labels.Shared(d.stateDir())), d.Opts)}, nil
	})
}
