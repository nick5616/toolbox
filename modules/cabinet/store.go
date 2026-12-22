package cabinet

// What Cabinet remembers: the tool as it was left (<support>/arrange/cabinet.json,
// the window's own JSON) and the saved racks (racks.json).

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"toolbox/core"
)

const (
	stateFile    = "cabinet.json"
	racksFile    = "racks.json"
	maxStateSize = 1 << 20
	maxRacks     = 200
	maxSlots     = 8
)

var storeMu sync.Mutex

func writeAtomic(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".cabinet-*")
	if err != nil {
		return err
	}
	_, werr := f.Write(data)
	cerr := f.Close()
	if err := errors.Join(werr, cerr); err != nil {
		_ = os.Remove(f.Name())
		return err
	}
	if err := os.Rename(f.Name(), path); err != nil {
		_ = os.Remove(f.Name())
		return err
	}
	return nil
}

func (m *Module) loadState() (string, error) {
	storeMu.Lock()
	defer storeMu.Unlock()
	b, err := os.ReadFile(filepath.Join(m.cfg.StateDir, stateFile))
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", core.Errorf(core.CodeInternal, "Couldn't open where you left off").WithCause(err)
	}
	return string(b), nil
}

func (m *Module) saveState(s string) error {
	if len(s) > maxStateSize || !json.Valid([]byte(s)) {
		return core.Errorf(core.CodeValidation, "That isn't something Cabinet can remember")
	}
	storeMu.Lock()
	defer storeMu.Unlock()
	if err := writeAtomic(filepath.Join(m.cfg.StateDir, stateFile), []byte(s)); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save where you are").WithCause(err)
	}
	return nil
}

func (m *Module) readRacks() ([]Rack, error) {
	b, err := os.ReadFile(filepath.Join(m.cfg.StateDir, racksFile))
	if errors.Is(err, fs.ErrNotExist) {
		return []Rack{}, nil
	}
	if err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't open your racks").WithCause(err)
	}
	out := []Rack{}
	if err := json.Unmarshal(b, &out); err != nil {
		return nil, core.Errorf(core.CodeInternal, "The racks file is damaged").WithHint(filepath.Join(m.cfg.StateDir, racksFile)).WithCause(err)
	}
	return out, nil
}

func (m *Module) writeRacks(r []Rack) error {
	b, err := json.MarshalIndent(r, "", "  ")
	if err == nil {
		err = writeAtomic(filepath.Join(m.cfg.StateDir, racksFile), b)
	}
	if err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save your racks").WithCause(err)
	}
	return nil
}

func (m *Module) listRacks() ([]Rack, error) {
	storeMu.Lock()
	defer storeMu.Unlock()
	return m.readRacks()
}

// saveRack adds or replaces a rack (by ID), newest first.
func (m *Module) saveRack(r Rack) (Rack, error) {
	r.Name = strings.TrimSpace(r.Name)
	if r.Name == "" {
		return Rack{}, core.Errorf(core.CodeValidation, "Give the rack a name")
	}
	if len(r.Slots) == 0 || len(r.Slots) > maxSlots {
		return Rack{}, core.Errorf(core.CodeValidation, "A rack holds one to eight effects")
	}
	storeMu.Lock()
	defer storeMu.Unlock()
	all, err := m.readRacks()
	if err != nil {
		return Rack{}, err
	}
	if r.ID == "" {
		r.ID = core.NewID()
	}
	r.SavedAt = core.NowMillis()
	all = slices.DeleteFunc(all, func(x Rack) bool { return x.ID == r.ID })
	all = append([]Rack{r}, all...)
	if len(all) > maxRacks {
		all = all[:maxRacks]
	}
	return r, m.writeRacks(all)
}

func (m *Module) deleteRack(id string) error {
	storeMu.Lock()
	defer storeMu.Unlock()
	all, err := m.readRacks()
	if err != nil {
		return err
	}
	return m.writeRacks(slices.DeleteFunc(all, func(x Rack) bool { return x.ID == id }))
}
