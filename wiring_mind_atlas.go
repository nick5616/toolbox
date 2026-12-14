package main

// Atlas (Phase 28 Part B §B2.6): the constellation. Registers the module and
// its service from wiring_mind.go.

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/modules/atlas"
)

func init() { registerMindWiring("atlas", wireAtlas) }

func wireAtlas(d *mindDeps) ([]application.Service, error) {
	b := atlas.NewBuilder(atlas.Config{
		Source:  d.DB,
		Tools:   d.Reg.List,
		Library: d.Library,
		Support: d.Paths.SupportDir,
	})
	// A nil *mediaindex.Index must not become a non-nil interface.
	var search atlas.Searcher
	if d.Search != nil {
		search = d.Search
	}
	if err := atlas.Register(d.Reg, atlas.New(b, search)); err != nil {
		return nil, err
	}
	return []application.Service{application.NewServiceWithOptions(atlas.NewService(d.Jobs, b, search), d.Opts)}, nil
}
