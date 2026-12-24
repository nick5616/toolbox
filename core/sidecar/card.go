package sidecar

import (
	"sync"

	"toolbox/core"
)

// cards is which requests are working on a graphics card right now, as the
// engine itself says it: a card being there is not the same as it being used.
type cards struct {
	mu   sync.Mutex
	by   map[string]string // request ID to the card's name
	last core.EngineCard
}

// setCard notes that a request works on a card ("" = it doesn't) and tells the
// windows when that changes anything.
func (m *Manager) setCard(id, name string) {
	m.cards.mu.Lock()
	defer m.cards.mu.Unlock()
	if name == "" {
		delete(m.cards.by, id)
	} else {
		if m.cards.by == nil {
			m.cards.by = map[string]string{}
		}
		m.cards.by[id] = name
	}
	now := core.EngineCard{Busy: len(m.cards.by) > 0, Name: m.cards.last.Name}
	if name != "" {
		now.Name = name
	}
	if now == m.cards.last {
		return
	}
	m.cards.last = now
	m.em.Emit(core.EventEngineCard, now)
}

// Card is the graphics card's state: whether the engine is working on it.
func (m *Manager) Card() core.EngineCard {
	m.cards.mu.Lock()
	defer m.cards.mu.Unlock()
	return m.cards.last
}
