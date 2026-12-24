package loose

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

// Folder is the folder of loose sounds inside the Library.
const Folder = "Loose sounds"

// Version of the engine: a set made by an older one stays; only "Grab more"
// cuts the file again.
const Version = 1

// Sound is one loose sound on disk.
type Sound struct {
	Path  string    `json:"path"`
	Kind  string    `json:"kind"`
	Note  string    `json:"note"`
	Sec   float64   `json:"sec"` // where it came from in its file
	Ms    float64   `json:"ms"`
	Print []float64 `json:"print"`
}

// Set is what one file gave.
type Set struct {
	Key    string  `json:"key"` // its content
	Source string  `json:"source"`
	Song   string  `json:"song"`
	Role   string  `json:"role"`
	Sounds []Sound `json:"sounds"`
	// Gone are the thrown out sounds: they stay out.
	Gone    []Sound `json:"gone"`
	Version int     `json:"version"`
}

type file struct {
	Off  bool   `json:"off"`
	Sets []*Set `json:"sets"`
}

// Store remembers what was cut.
type Store struct {
	path string
	mu   sync.Mutex
	f    file
}

var (
	storesMu sync.Mutex
	stores   = map[string]*Store{}
)

// Shared is the one store of a state folder.
func Shared(dir string) *Store {
	path := filepath.Join(dir, "loose.json")
	storesMu.Lock()
	defer storesMu.Unlock()
	if s := stores[path]; s != nil {
		return s
	}
	s := &Store{path: path}
	if b, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(b, &s.f) // a damaged file only forgets
	}
	stores[path] = s
	return s
}

func (s *Store) save() error {
	b, err := json.Marshal(s.f)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// On says whether songs are grabbed from by themselves.
func (s *Store) On() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return !s.f.Off
}

// SetOn switches it.
func (s *Store) SetOn(on bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.f.Off = !on
	return s.save()
}

// Get is a copy of the set of a file's content, and whether there is one.
func (s *Store) Get(key string) (Set, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, x := range s.f.Sets {
		if x.Key == key {
			c := *x
			c.Sounds, c.Gone = slices.Clone(x.Sounds), slices.Clone(x.Gone)
			return c, true
		}
	}
	return Set{}, false
}

// Add puts a round's sounds into a file's set.
func (s *Store) Add(set Set, sounds []Sound) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, x := range s.f.Sets {
		if x.Key == set.Key {
			x.Source, x.Song, x.Version = set.Source, set.Song, Version
			x.Sounds = append(x.Sounds, sounds...)
			return s.save()
		}
	}
	set.Sounds, set.Version = sounds, Version
	s.f.Sets = append(s.f.Sets, &set)
	return s.save()
}

// All lists every set with the sounds whose files are still there.
func (s *Store) All() []Set {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []Set{}
	for _, x := range s.f.Sets {
		c := *x
		c.Sounds, c.Gone = []Sound{}, nil
		for _, snd := range x.Sounds {
			if _, err := os.Stat(snd.Path); err == nil {
				c.Sounds = append(c.Sounds, snd)
			}
		}
		out = append(out, c)
	}
	return out
}

// ThrowOut deletes a loose sound this store made and keeps it out.
func (s *Store) ThrowOut(path string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, x := range s.f.Sets {
		i := slices.IndexFunc(x.Sounds, func(y Sound) bool { return y.Path == path })
		if i < 0 {
			continue
		}
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return err
		}
		x.Gone = append(x.Gone, x.Sounds[i])
		x.Sounds = slices.Delete(x.Sounds, i, i+1)
		return s.save()
	}
	return os.ErrNotExist
}

// Clean makes a name safe for a file or folder on every system.
func Clean(name string) string {
	name = strings.Map(func(r rune) rune {
		if strings.ContainsRune(`/\:*?"<>|`, r) || r < 32 {
			return '-'
		}
		return r
	}, name)
	name = strings.Trim(name, " .")
	if r := []rune(name); len(r) > 60 {
		name = strings.TrimRight(string(r[:60]), " .")
	}
	if name == "" {
		return "Untitled"
	}
	return name
}
