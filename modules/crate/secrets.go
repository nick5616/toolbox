package crate

import (
	"crypto/rand"
	"sync"
	"time"

	"github.com/oklog/ulid/v2"
)

// secretTTL bounds how long a password stays in memory (docs/specs/crate.md §4).
const secretTTL = 24 * time.Hour

type secret struct {
	password string
	created  time.Time
}

// secrets is the in-memory password store: opaque references only, never
// written to disk, options, logs or error text.
type secrets struct {
	mu  sync.Mutex
	m   map[string]secret
	now func() time.Time
}

func newSecrets() *secrets { return &secrets{m: map[string]secret{}, now: time.Now} }

// put keeps password and returns its reference.
func (s *secrets) put(password string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, v := range s.m {
		if s.now().Sub(v.created) > secretTTL {
			delete(s.m, k)
		}
	}
	ref := ulid.MustNew(ulid.Timestamp(s.now()), rand.Reader).String()
	s.m[ref] = secret{password: password, created: s.now()}
	return ref
}

// get returns the password for ref.
func (s *secrets) get(ref string) (string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.m[ref]
	if !ok || s.now().Sub(v.created) > secretTTL {
		return "", false
	}
	return v.password, true
}

// drop removes ref.
func (s *secrets) drop(ref string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.m, ref)
}
