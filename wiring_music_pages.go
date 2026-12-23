package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/modules/livingpage"
	"toolbox/modules/loopkit"
	"toolbox/modules/paperwork"
)

// The three steps the ready-made music workflows leave things behind with: a
// loop kit, a living page and something to print and fold. Steps only, no screens.
func init() {
	registerMusicWiring("pages", func(d *musicDeps) ([]application.Service, error) {
		if err := loopkit.Register(d.Reg, loopkit.New(loopkit.Config{Work: d.Work, LibraryDir: d.Library})); err != nil {
			return nil, err
		}
		if err := livingpage.Register(d.Reg, livingpage.New(livingpage.Config{Work: d.Work, LibraryDir: d.Library})); err != nil {
			return nil, err
		}
		return nil, paperwork.Register(d.Reg, paperwork.New(paperwork.Config{Work: d.Work, LibraryDir: d.Library}))
	})
}
