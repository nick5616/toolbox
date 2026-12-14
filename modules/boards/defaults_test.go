package boards

import (
	"encoding/json"
	"testing"

	"toolbox/core"
)

// The step editor (frontend/src/pipelines/steps/boards.tsx) mirrors these
// defaults; its test pins the same JSON.
func TestDefaultOptionsJSON(t *testing.T) {
	b, err := json.Marshal(DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	if got, want := string(b), `{"boardId":"","boardName":"","palette":false}`; got != want {
		t.Fatalf("defaults = %s, want %s", got, want)
	}
}

func TestDescriptor(t *testing.T) {
	m, _ := newModule(t)
	d := m.Descriptor()
	if d.ID != ModuleID || d.Category != core.CategoryMind || d.OutputSubdir == "" || d.Hidden || d.NotAStep {
		t.Fatalf("descriptor: %+v", d)
	}
	if !d.Accepts.URLs || len(d.Accepts.Extensions) == 0 {
		t.Fatalf("accepts: %+v", d.Accepts)
	}
	for _, ext := range []string{".jpg", ".mp4", ".mp3", ".md"} {
		found := false
		for _, e := range d.Accepts.Extensions {
			found = found || e == ext
		}
		if !found {
			t.Errorf("accepts no %s", ext)
		}
	}
	var _ core.Module = m
	var _ core.Chainable = m
}

func TestServiceTilesAndPalette(t *testing.T) {
	m, _ := newModule(t)
	s := NewService(m)
	if tiles, err := s.Tiles([]string{"https://example.com", "/x/y.zip"}); err != nil || len(tiles) != 1 || tiles[0].Kind != KindLink || tiles[0].Colors == nil {
		t.Fatalf("tiles: %+v, %v", tiles, err)
	}
	if tiles, _ := s.Tiles(nil); tiles == nil {
		t.Fatal("Tiles must never return nil")
	}
	if _, err := s.Palette("relative.png", 6); err == nil {
		t.Fatal("a relative path must be refused")
	}
}
