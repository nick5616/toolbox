package main

// Notebook (Phase 28 Part B §B2.2): Markdown notes in <library>/Notes/. The
// engine is core/notes; history lives in <support>/notes-history/ and is pruned
// (30 days) the first time a Notebook or Atlas window holds the watcher.

import (
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core/notes"
	"toolbox/core/trash"
	notesmod "toolbox/modules/notes"
)

func init() {
	application.RegisterEvent[notes.Changed](notes.EventChanged)
	registerMindWiring("notes", wireNotes)
}

func wireNotes(d *mindDeps) ([]application.Service, error) {
	nb := notes.New(notes.Config{
		Root:       func() string { return filepath.Join(d.Library(), "Notes") },
		Library:    d.Library,
		HistoryDir: filepath.Join(d.Paths.SupportDir, "notes-history"),
		Store:      d.DB,
		Trash:      trash.Default(),
		Emit:       d.Emitter,
	})
	if err := notesmod.Register(d.Reg, nb); err != nil {
		return nil, err
	}
	return []application.Service{application.NewServiceWithOptions(notesmod.NewService(nb), d.Opts)}, nil
}
