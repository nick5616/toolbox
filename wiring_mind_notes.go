package main

// Notebook (Phase 28 Part B §B2.2): Markdown notes in <library>/Notes/. The
// engine is core/notes; history lives in <support>/notes-history/ and is pruned
// (30 days) the first time a Notebook or Atlas window holds the watcher.

import (
	"context"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core/notes"
	"toolbox/core/trash"
	notesmod "toolbox/modules/notes"
)

// mindNotebook is the one Notebook. Tools wired after "notes" (wireMind runs
// in name order: Recall and Workbench) may write notes through it; Atlas is
// wired earlier and reads the notes tables directly.
var mindNotebook *notes.Notebook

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
		FindByName: func(name string) string { return d.DB.OutputPathByName(context.Background(), name) },
	})
	mindNotebook = nb
	if err := notesmod.Register(d.Reg, nb); err != nil {
		return nil, err
	}
	open := func(p string) error { return application.Get().Browser.OpenFile(p) }
	return []application.Service{application.NewServiceWithOptions(notesmod.NewService(nb, open), d.Opts)}, nil
}
