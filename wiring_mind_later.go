package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/modules/later"
)

// mindLater is the one Later queue (Inbox routes into it).
var mindLater *later.Module

// Later (Phase 28 Part B §B2.5): the read / watch / try queue.
func init() {
	registerMindWiring("later", func(d *mindDeps) ([]application.Service, error) {
		m := later.New(later.Deps{Store: d.DB.LaterStore(), Jobs: d.Jobs})
		mindLater = m
		if err := later.Register(d.Reg, m); err != nil {
			return nil, err
		}
		return []application.Service{application.NewServiceWithOptions(later.NewService(m), d.Opts)}, nil
	})
}
