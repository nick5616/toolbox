package flipbook

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"toolbox/core"
)

// UserStamp is a stamp the user made from a selection (SPEC §2.3): kept in
// <support>/flipbook/stamps.json across flipbooks (at most 200, each at most
// 256 x 256). It keeps its ink indexes (0-16), so it takes the current
// flipbook's colours. Stored by Module.saveStamp and friends.
type UserStamp struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	W    int    `json:"w"`
	H    int    `json:"h"`
	// Data is the W x H indexes, run-length encoded, as base64.
	Data string `json:"data"`
}

// Stamp limits.
const (
	MaxUserStamps = 200
	MaxStampDim   = 256
)

// maxStampData caps a stamp's encoded data (256 x 256 indexes, with room).
const maxStampData = 128 << 10

type stampFile struct {
	Stamps []UserStamp `json:"stamps"`
}

func (m *Module) stampsPath() string {
	dir := m.d.StampsDir
	if dir == "" {
		dir = filepath.Join(filepath.Dir(m.d.ProjectsDir), "flipbook")
	}
	return filepath.Join(dir, "stamps.json")
}

func (m *Module) readStamps() ([]UserStamp, error) {
	raw, err := os.ReadFile(m.stampsPath())
	if errors.Is(err, fs.ErrNotExist) {
		return []UserStamp{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read stamps: %w", err)
	}
	var f stampFile
	if err := json.Unmarshal(raw, &f); err != nil {
		// A damaged file is set aside, never silently deleted.
		_ = os.Rename(m.stampsPath(), m.stampsPath()+".bad")
		return []UserStamp{}, nil
	}
	if f.Stamps == nil {
		f.Stamps = []UserStamp{}
	}
	return f.Stamps, nil
}

func (m *Module) writeStamps(list []UserStamp) error {
	raw, err := json.Marshal(stampFile{Stamps: list})
	if err != nil {
		return fmt.Errorf("encode stamps: %w", err)
	}
	return writeFileAtomic(m.stampsPath(), raw)
}

func (m *Module) listStamps() ([]UserStamp, error) {
	m.stampMu.Lock()
	defer m.stampMu.Unlock()
	return m.readStamps()
}

func validateStamp(s UserStamp) (UserStamp, error) {
	s.Name = cleanDisplayName(s.Name, 40)
	if s.Name == "" {
		s.Name = "Stamp"
	}
	if s.W < 1 || s.H < 1 || s.W > MaxStampDim || s.H > MaxStampDim {
		return s, fieldErr("w", fmt.Sprintf("A stamp is 1 to %d pixels each way", MaxStampDim))
	}
	if s.Data == "" || len(s.Data) > maxStampData {
		return s, fieldErr("data", "The stamp's pixels are missing or too large")
	}
	if _, err := base64.StdEncoding.DecodeString(s.Data); err != nil {
		return s, fieldErr("data", "The stamp's pixels aren't valid base64")
	}
	if s.ID != "" && !ValidID(s.ID) {
		return s, fieldErr("id", "Unknown stamp")
	}
	return s, nil
}

func (m *Module) saveStamp(s UserStamp) (UserStamp, error) {
	s, err := validateStamp(s)
	if err != nil {
		return UserStamp{}, err
	}
	m.stampMu.Lock()
	defer m.stampMu.Unlock()
	list, err := m.readStamps()
	if err != nil {
		return UserStamp{}, err
	}
	if s.ID != "" {
		for i := range list {
			if list[i].ID == s.ID {
				list[i] = s
				return s, m.writeStamps(list)
			}
		}
	}
	if len(list) >= MaxUserStamps {
		return UserStamp{}, core.ValidationError(fmt.Sprintf("You can keep %d stamps; delete one first", MaxUserStamps), nil)
	}
	if s.ID == "" {
		s.ID = NewID()
	}
	list = append(list, s)
	return s, m.writeStamps(list)
}

func (m *Module) deleteStamp(id string) error {
	m.stampMu.Lock()
	defer m.stampMu.Unlock()
	list, err := m.readStamps()
	if err != nil {
		return err
	}
	out := list[:0]
	for _, s := range list {
		if s.ID != id {
			out = append(out, s)
		}
	}
	if len(out) == len(list) {
		return nil
	}
	return m.writeStamps(out)
}
