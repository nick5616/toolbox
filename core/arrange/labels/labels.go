// Package labels keeps the names a person gave their sounds. A name belongs to
// the file, so a track renamed in one music tool has that name in all of them.
package labels

import (
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode/utf8"

	"toolbox/core"
)

// File is the store's name in the state folder.
const File = "labels.json"

// MaxLen is the longest name, in characters.
const MaxLen = 60

// Store is a set of names by file path.
type Store struct {
	path string
	mu   sync.Mutex
	m    map[string]string
}

var (
	sharedMu sync.Mutex
	shared   = map[string]*Store{}
)

// Shared is the one store of a state folder.
func Shared(dir string) *Store {
	path := filepath.Join(dir, File)
	sharedMu.Lock()
	defer sharedMu.Unlock()
	if s := shared[path]; s != nil {
		return s
	}
	s := &Store{path: path, m: map[string]string{}}
	if b, err := os.ReadFile(path); err == nil {
		// a damaged file only loses names
		_ = json.Unmarshal(b, &s.m)
		if s.m == nil {
			s.m = map[string]string{}
		}
	}
	shared[path] = s
	return s
}

// Of is a file's name, or fallback when nobody named it.
func (s *Store) Of(path, fallback string) string {
	if s == nil {
		return fallback
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if l := s.m[path]; l != "" {
		return l
	}
	return fallback
}

// All is every name given.
func (s *Store) All() map[string]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return maps.Clone(s.m)
}

// Set names a file; "" takes the name off.
func (s *Store) Set(path, label string) error {
	if !filepath.IsAbs(path) {
		return core.ValidationError("Files must have absolute paths", nil)
	}
	label = strings.Join(strings.Fields(label), " ")
	if utf8.RuneCountInString(label) > MaxLen {
		label = strings.TrimSpace(string([]rune(label)[:MaxLen]))
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	next := maps.Clone(s.m)
	if label == "" {
		delete(next, path)
	} else {
		next[path] = label
	}
	b, err := json.MarshalIndent(next, "", " ")
	if err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the name").WithCause(err)
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the name").WithCause(err)
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the name").WithCause(err)
	}
	if err := os.Rename(tmp, s.path); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the name").WithCause(err)
	}
	s.m = next
	return nil
}

// Service is what the windows call.
type Service struct{ s *Store }

// NewService serves one store.
func NewService(s *Store) *Service { return &Service{s: s} }

// All is every name given, by file path.
func (v *Service) All() map[string]string { return v.s.All() }

// Rename names a file ("" = its own name again) and returns every name.
func (v *Service) Rename(path, label string) (map[string]string, error) {
	err := v.s.Set(path, label)
	return v.s.All(), err
}
