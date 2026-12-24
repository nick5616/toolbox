package arrangework

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/loose"
	"toolbox/core/arrange/tracks"
)

// LooseService is the window's way to the loose sounds.
type LooseService struct{ l *Loose }

// NewLooseService builds it.
func NewLooseService(l *Loose) *LooseService { return &LooseService{l: l} }

// LooseShelf is every loose sound there is.
type LooseShelf struct {
	On     bool        `json:"on"`
	Folder string      `json:"folder"`
	Sets   []loose.Set `json:"sets"`
}

// Shelf lists them.
func (s *LooseService) Shelf() (LooseShelf, error) {
	st := s.l.store()
	sets := st.All()
	for i := range sets {
		for j := range sets[i].Sounds {
			sets[i].Sounds[j].Print = nil
		}
	}
	return LooseShelf{On: st.On(), Folder: s.l.Root(), Sets: sets}, nil
}

// Grab queues cutting loose sounds from files. Without more it does nothing
// when grabbing is switched off, and nothing for files already cut.
func (s *LooseService) Grab(files []LooseFile, more bool) ([]core.Job, error) {
	st := s.l.store()
	if !more && !st.On() {
		return []core.Job{}, nil
	}
	stems := map[string]bool{}
	for _, f := range files {
		if f.Role == "" {
			f.Role = tracks.GuessRole(f.Path)
		}
		if looseRole(f.Role) != loose.Mix {
			stems[f.Song] = true
		}
	}
	var d looseData
	d.More = more
	// what is already waiting to be cut isn't queued twice
	waiting := map[string]bool{}
	queued, err := s.l.m.Cfg.Jobs.List(context.Background(), core.JobFilter{ModuleID: LooseModuleID, Statuses: []core.JobStatus{core.JobQueued, core.JobRunning}})
	if err != nil {
		return nil, fmt.Errorf("list loose sound jobs: %w", err)
	}
	for _, j := range queued {
		for _, in := range j.Inputs {
			waiting[in] = true
		}
	}
	for _, f := range files {
		if f.Role == "" {
			f.Role = tracks.GuessRole(f.Path)
		}
		// a whole song is only cut when it has no stems
		if s.l.inLoose(f.Path) || (!more && waiting[f.Path]) || (f.Role == arrange.RoleFullMix && stems[f.Song] && f.Song != "") {
			continue
		}
		if _, err := os.Stat(f.Path); err != nil {
			continue
		}
		if !more {
			if key, err := s.l.m.Tracks().Key(f.Path); err == nil {
				if _, done := st.Get(key); done {
					continue
				}
			}
		}
		if !slices.ContainsFunc(d.Files, func(x LooseFile) bool { return x.Path == f.Path }) {
			d.Files = append(d.Files, f)
		}
	}
	if len(d.Files) == 0 {
		return []core.Job{}, nil
	}
	inputs := make([]string, len(d.Files))
	for i, f := range d.Files {
		inputs[i] = f.Path
	}
	raw, err := json.Marshal(d)
	if err != nil {
		return nil, fmt.Errorf("encode loose sounds: %w", err)
	}
	return s.l.m.Cfg.Jobs.Submit(context.Background(), LooseModuleID, inputs, string(raw))
}

// ThrowOut deletes a loose sound; it stays out.
func (s *LooseService) ThrowOut(path string) error {
	if err := s.l.store().ThrowOut(path); err != nil {
		return core.Errorf(core.CodeNotFound, "Couldn't throw %s out", filepath.Base(path)).WithCause(err)
	}
	return nil
}

// SetOn switches grabbing by itself.
func (s *LooseService) SetOn(on bool) error {
	if err := s.l.store().SetOn(on); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't remember that").WithCause(err)
	}
	return nil
}
