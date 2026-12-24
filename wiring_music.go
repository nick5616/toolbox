package main

// The music tools (Phase 29): Horizon, Overprint, Jam and Cabinet. Like the
// second brain (wiring_mind.go), each tool wires itself from init() in its own
// wiring_music_<tool>.go. They share one hidden work module (arrange-work).

import (
	"context"
	"fmt"
	"path/filepath"
	"sort"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core/arrange"
	"toolbox/modules/arrangework"
)

// musicDeps is what main.go hands the music tools.
type musicDeps struct {
	*mindDeps
	// Host renders sound in the app's window (the viz broker).
	Host arrange.AudioHost
	// Work is set by wireMusic before the tools run.
	Work *arrangework.Module
}

func (d *musicDeps) projectsDir() string { return filepath.Join(d.Paths.SupportDir, "projects") }
func (d *musicDeps) stateDir() string    { return filepath.Join(d.Paths.SupportDir, "arrange") }

// resolve finds an external tool (nil without a deps service, in tests).
func (d *musicDeps) resolve() func(context.Context, string) (string, error) {
	if d.Deps == nil {
		return nil
	}
	return func(_ context.Context, id string) (string, error) { return d.Deps.Resolve(id) }
}

type musicWiring func(d *musicDeps) ([]application.Service, error)

var musicWirings = map[string]musicWiring{}

func registerMusicWiring(name string, fn musicWiring) {
	if _, dup := musicWirings[name]; dup {
		panic("duplicate music wiring " + name)
	}
	musicWirings[name] = fn
}

// wireMusic registers the work module, then every tool in name order.
func wireMusic(d *musicDeps) ([]application.Service, error) {
	d.Work = arrangework.New(arrangework.Config{
		Engine: d.Engine, Host: d.Host, Resolve: d.resolve(), CacheDir: filepath.Join(d.Paths.CacheDir, "arrange"),
		ModelsDir: d.Paths.ModelsDir, StateDir: d.stateDir(), Jobs: d.Jobs, Emitter: d.Emitter, Outputs: d.DB, Lineage: d.DB,
	})
	if err := arrangework.Register(d.Reg, d.Work); err != nil {
		return nil, err
	}
	cuts := arrangework.NewLoose(d.Work, arrangework.LooseConfig{StateDir: d.stateDir(), Library: func() string { return d.Settings.Current().LibraryDir }})
	if err := d.Reg.Register(cuts); err != nil {
		return nil, err
	}
	if err := d.Reg.Register(arrangework.NewWords(d.Work)); err != nil {
		return nil, err
	}
	out := []application.Service{
		application.NewServiceWithOptions(arrangework.NewService(d.Work), d.Opts),
		application.NewServiceWithOptions(arrangework.NewLooseService(cuts), d.Opts),
	}
	names := make([]string, 0, len(musicWirings))
	for n := range musicWirings {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		svcs, err := musicWirings[n](d)
		if err != nil {
			return nil, fmt.Errorf("wiring %s: %w", n, err)
		}
		out = append(out, svcs...)
	}
	return out, nil
}
