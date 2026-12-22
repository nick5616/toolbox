package arrangework

import (
	"context"
	"sync"

	"toolbox/core/arrange/tracks"
)

// trackState is what preparing needs per module.
type trackState struct {
	store *tracks.Store
	locks keyLocks
}

var trackStates sync.Map // *Module → *trackState

func (m *Module) state() *trackState {
	if s, ok := trackStates.Load(m); ok {
		return s.(*trackState)
	}
	s, _ := trackStates.LoadOrStore(m, &trackState{store: tracks.NewStore(m.Cfg.CacheDir)})
	return s.(*trackState)
}

// Tracks is the cache of prepared sounds.
func (m *Module) Tracks() *tracks.Store { return m.state().store }

// PruneCache drops prepared sounds unused for 30 days, then the oldest until
// the cache is under 10 GB (a start-up chore).
func (m *Module) PruneCache() { m.Tracks().Prune(tracks.MaxAge, tracks.MaxBytes) }

// keyLocks stops two jobs writing the same file's cache at once.
type keyLocks struct {
	mu   sync.Mutex
	held map[string]chan struct{}
}

// lock takes every key at once, so two groups can't wait on each other.
func (l *keyLocks) lock(ctx context.Context, keys []string) (func(), error) {
	for {
		l.mu.Lock()
		var busy chan struct{}
		for _, k := range keys {
			if ch, ok := l.held[k]; ok {
				busy = ch
				break
			}
		}
		if busy == nil {
			if l.held == nil {
				l.held = map[string]chan struct{}{}
			}
			done := make(chan struct{})
			for _, k := range keys {
				l.held[k] = done
			}
			l.mu.Unlock()
			return func() {
				l.mu.Lock()
				for _, k := range keys {
					delete(l.held, k)
				}
				l.mu.Unlock()
				close(done)
			}, nil
		}
		l.mu.Unlock()
		select {
		case <-busy:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}
