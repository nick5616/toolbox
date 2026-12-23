package jam

// The person's own controller bindings (<support>/arrange/jam-bindings.json):
// what a new stage starts with. Each stage also keeps its own copy.

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
)

var bindingsMu sync.Mutex

func (m *Module) bindingsPath() string { return filepath.Join(m.cfg.StateDir, "jam-bindings.json") }

// DefaultBindings are the person's bindings (empty when nothing was learned).
func (s *Service) DefaultBindings() ([]Binding, error) {
	bindingsMu.Lock()
	defer bindingsMu.Unlock()
	list := []Binding{}
	err := readJSON(s.m.bindingsPath(), &list)
	if errors.Is(err, fs.ErrNotExist) {
		return []Binding{}, nil
	}
	if err != nil {
		return nil, internal(err, "Couldn't read your controller bindings")
	}
	return list, nil
}

// SaveDefaultBindings replaces them.
func (s *Service) SaveDefaultBindings(list []Binding) error {
	bindingsMu.Lock()
	defer bindingsMu.Unlock()
	if list == nil {
		list = []Binding{}
	}
	if err := os.MkdirAll(s.m.cfg.StateDir, 0o755); err != nil {
		return internal(err, "Couldn't save your controller bindings")
	}
	if err := writeJSON(s.m.bindingsPath(), list); err != nil {
		return internal(err, "Couldn't save your controller bindings")
	}
	return nil
}

func (m *Module) namesPath() string { return filepath.Join(m.cfg.StateDir, "jam-control-names.json") }

// ControlNames are what the person calls their hardware controls, by
// "<device>|<message>".
func (s *Service) ControlNames() (map[string]string, error) {
	bindingsMu.Lock()
	defer bindingsMu.Unlock()
	names := map[string]string{}
	err := readJSON(s.m.namesPath(), &names)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, internal(err, "Couldn't read your controller names")
	}
	if names == nil {
		names = map[string]string{}
	}
	return names, nil
}

// SaveControlNames replaces them.
func (s *Service) SaveControlNames(names map[string]string) error {
	bindingsMu.Lock()
	defer bindingsMu.Unlock()
	if err := os.MkdirAll(s.m.cfg.StateDir, 0o755); err != nil {
		return internal(err, "Couldn't save that name")
	}
	if err := writeJSON(s.m.namesPath(), names); err != nil {
		return internal(err, "Couldn't save that name")
	}
	return nil
}
