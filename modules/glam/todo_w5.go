package glam

// Wave 0 stubs: W5 replaces this file with the real implementation
// (faces store, looks store, jobs, pipeline step) and deletes it.

import (
	"context"

	"toolbox/core"
)

func notYet() error { return core.Errorf(core.CodeNotImplemented, "Glam isn't built yet") }

func (m *Module) run(context.Context, *core.JobContext) error                { return notYet() }
func (m *Module) FaceState(string) (FaceState, error)                        { return FaceState{}, notYet() }
func (m *Module) SaveFaces(string, string, string) error                     { return notYet() }
func (m *Module) SetMood(string, int, string, *bool) error                   { return notYet() }
func (m *Module) ModelURLs() (ModelURLs, error)                              { return ModelURLs{}, notYet() }
func (m *Module) Looks() ([]SavedLook, error)                                { return []SavedLook{}, nil }
func (m *Module) SaveLook(SavedLook) (SavedLook, error)                      { return SavedLook{}, notYet() }
func (m *Module) RenameLook(string, string) error                            { return notYet() }
func (m *Module) DeleteLook(string) error                                    { return notYet() }
func (m *Module) ImportLooks([]string) ([]SavedLook, error)                  { return nil, notYet() }
func (m *Module) ExportLook(string, string) error                            { return notYet() }
func (m *Module) ExportLookJSON(string, string) error                        { return notYet() }
func (m *Module) ForgetFaces(string) error                                   { return notYet() }
func (m *Module) FetchModel(context.Context, *core.JobContext, string) error { return notYet() }

// PruneCache prunes <cache>/glam (W5).
func (m *Module) PruneCache() {}
