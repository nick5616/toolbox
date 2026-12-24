package sidecar

import (
	"context"
	"testing"

	"toolbox/core"
)

func TestTheCardLightFollowsTheWork(t *testing.T) {
	m := newTestManager(t, "")
	seen := make(chan core.EngineCard, 8)
	m.em = core.EmitterFunc(func(name string, data any) {
		if name == core.EventEngineCard {
			seen <- data.(core.EngineCard)
		}
	})
	if _, err := m.Call(context.Background(), "echo", map[string]any{}, nil); err != nil {
		t.Fatal(err)
	}
	if len(seen) != 0 {
		t.Fatal("work on the processor lit the card")
	}
	if _, err := m.Call(context.Background(), "card", map[string]any{"tag": "NVIDIA Test", "ms": 20}, nil); err != nil {
		t.Fatal(err)
	}
	if on := <-seen; !on.Busy || on.Name != "NVIDIA Test" {
		t.Fatalf("on: %+v", on)
	}
	if off := <-seen; off.Busy {
		t.Fatalf("off: %+v", off)
	}
	if m.Card().Busy {
		t.Fatal("still lit")
	}
}
