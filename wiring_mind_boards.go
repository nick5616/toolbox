package main

// Boards (Phase 28 Part B §B2.4): the module and its service.

import (
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/modules/boards"
)

// mindBoards is the one Boards module (Inbox routes into it).
var mindBoards *boards.Module

func init() {
	registerMindWiring("boards", func(d *mindDeps) ([]application.Service, error) {
		m := boards.New(boards.Config{
			Store: d.DB, ProjectsDir: filepath.Join(d.Paths.SupportDir, "projects"),
			Outputs: d.DB, Emitter: d.Emitter, LibraryDir: d.Library, Jobs: d.Jobs,
		})
		mindBoards = m
		if err := boards.Register(d.Reg, m); err != nil {
			return nil, err
		}
		return []application.Service{application.NewServiceWithOptions(boards.NewService(m), d.Opts)}, nil
	})
}
