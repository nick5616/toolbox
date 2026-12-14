package main

// Recall (Phase 28 Part B §B2.7): ask your own notes, a variant of Local
// Chat. Registers the module and its service from wiring_mind.go.

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core"
	"toolbox/core/notes"
	"toolbox/modules/recall"
)

func init() { registerMindWiring("recall", wireRecall) }

func wireRecall(d *mindDeps) ([]application.Service, error) {
	cfg := recall.Config{
		Text:    d.Text,
		Data:    d.DB,
		Library: d.Library,
		Support: d.Paths.SupportDir,
		AppendDaily: func(md string) (string, error) {
			if mindNotebook == nil {
				return "", core.Errorf(core.CodeInternal, "Notebook isn't ready")
			}
			doc, err := mindNotebook.Append(notes.TodayPath, md)
			return doc.Path, err
		},
	}
	// A nil *mediaindex.Index must not become a non-nil interface.
	if d.Search != nil {
		cfg.Search = d.Search
		cfg.SearchInstalled = func() bool { return d.Search.Status().Installed }
	}
	e := recall.NewEngine(cfg)
	if err := recall.Register(d.Reg, recall.New(e)); err != nil {
		return nil, err
	}
	return []application.Service{application.NewServiceWithOptions(recall.NewService(d.Jobs, e), d.Opts)}, nil
}
