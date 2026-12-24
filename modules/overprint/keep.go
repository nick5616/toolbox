package overprint

// Twists and sauces she named to use again. They belong to the app, not to a
// sheet, so they are there on every print.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"

	"toolbox/core"
)

// Kept is a named setting.
type Kept struct {
	ID   string `json:"id"` // "" = new
	Name string `json:"name"`
	// Kind is "twists" (all of a print's), "twist" (one, with its dials) or
	// "sauce" or "brilliance".
	Kind   string  `json:"kind"`
	Twists []Twist `json:"twists,omitempty"`
	Sauce  *Sauce  `json:"sauce,omitempty"`
	// Brilliance is a "brilliance"'s.
	Brilliance *Brilliance `json:"brilliance,omitempty"`
}

const (
	keptFile    = "overprint-kept.json"
	keptNameMax = 40
	keptMost    = 500
)

var keptMu sync.Mutex

func (s *Service) keptPath() string { return filepath.Join(s.m.cfg.StateDir, keptFile) }

func (s *Service) readKept() ([]Kept, error) {
	b, err := os.ReadFile(s.keptPath())
	if os.IsNotExist(err) {
		return []Kept{}, nil
	}
	out := []Kept{}
	if err == nil {
		err = json.Unmarshal(b, &out)
	}
	if err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't read your saved twists").WithCause(err)
	}
	return out, nil
}

func (s *Service) writeKept(list []Kept) error {
	b, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return fmt.Errorf("encode saved twists: %w", err)
	}
	if err := os.MkdirAll(s.m.cfg.StateDir, 0o755); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save that").WithCause(err)
	}
	// whole or not at all: a crash half way must not lose the others
	tmp := s.keptPath() + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save that").WithCause(err)
	}
	if err := os.Rename(tmp, s.keptPath()); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save that").WithCause(err)
	}
	return nil
}

// Kept returns everything she has named, newest first.
func (s *Service) Kept() ([]Kept, error) {
	keptMu.Lock()
	defer keptMu.Unlock()
	return s.readKept()
}

// Keep saves a setting under a name. With an ID it changes that one; a new one
// whose name is taken by another of its kind takes that one's place.
func (s *Service) Keep(k Kept) ([]Kept, error) {
	k.Name = strings.Join(strings.Fields(k.Name), " ")
	if utf8.RuneCountInString(k.Name) > keptNameMax {
		k.Name = strings.TrimSpace(string([]rune(k.Name)[:keptNameMax]))
	}
	if k.Name == "" {
		return nil, core.ValidationError("Give it a name first", nil)
	}
	k.Twists = slices.DeleteFunc(slices.Clone(k.Twists), func(t Twist) bool { _, ok := twistByID(t.ID); return !ok })
	switch {
	case k.Kind == "sauce" && k.Sauce != nil:
		k.Twists, k.Brilliance = nil, nil
	case k.Kind == "brilliance" && k.Brilliance != nil:
		k.Twists, k.Sauce = nil, nil
	case k.Kind == "twists" && len(k.Twists) > 0, k.Kind == "twist" && len(k.Twists) == 1:
		k.Sauce, k.Brilliance = nil, nil
	default:
		return nil, core.ValidationError("There's nothing in it to save yet", nil)
	}
	keptMu.Lock()
	defer keptMu.Unlock()
	list, err := s.readKept()
	if err != nil {
		return nil, err
	}
	same := func(x Kept) bool {
		return x.Kind == k.Kind && strings.EqualFold(x.Name, k.Name) && (k.Kind != "twist" || x.Twists[0].ID == k.Twists[0].ID)
	}
	at := slices.IndexFunc(list, func(x Kept) bool { return k.ID != "" && x.ID == k.ID || k.ID == "" && same(x) })
	if at >= 0 {
		k.ID = list[at].ID
		list[at] = k
	} else {
		if len(list) >= keptMost {
			return nil, core.ValidationError("That's as many as can be kept. Take some off first", nil)
		}
		if k.ID == "" {
			k.ID = newID("k")
		}
		list = append([]Kept{k}, list...)
	}
	return list, s.writeKept(list)
}

// Unkeep takes one off the list.
func (s *Service) Unkeep(id string) ([]Kept, error) {
	keptMu.Lock()
	defer keptMu.Unlock()
	list, err := s.readKept()
	if err != nil {
		return nil, err
	}
	list = slices.DeleteFunc(list, func(k Kept) bool { return k.ID == id })
	return list, s.writeKept(list)
}
