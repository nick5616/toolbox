package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/modules/jam"
)

func init() {
	registerMusicWiring("jam", func(d *musicDeps) ([]application.Service, error) {
		m := jam.New(jam.Config{
			Store: d.DB, ProjectsDir: d.projectsDir(), StateDir: d.stateDir(), Work: d.Work, Host: d.Host, Resolve: d.resolve(),
			Jobs: d.Jobs, Outputs: d.DB, Lineage: d.DB, Emitter: d.Emitter, LibraryDir: d.Library, Text: d.Text,
		})
		d.Work.Cfg.Saved = m.Resolve // Horizon and Overprint play moves saved here
		if err := jam.Register(d.Reg, m); err != nil {
			return nil, err
		}
		return []application.Service{application.NewServiceWithOptions(jam.NewService(m), d.Opts)}, nil
	})
}
