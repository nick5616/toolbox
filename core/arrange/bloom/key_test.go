package bloom

import (
	"os"
	"path/filepath"
	"testing"

	"toolbox/core/arrange/fixture"
	"toolbox/core/arrange/tracks"
)

// A prepared track and its Bloom stages live in the same folder: if the two
// packages key files differently, Bloom silently loses the track.
func TestBloomFindsThePreparedTrack(t *testing.T) {
	cache := t.TempDir()
	snd := filepath.Join(t.TempDir(), "a.wav")
	s := fixture.New(1)
	fixture.Pluck(s, 62, 0, .5, 0)
	if err := s.Write(snd); err != nil {
		t.Fatal(err)
	}
	key, err := tracks.FileKey(snd)
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(cache, key)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "track.json"), []byte(`{"version":1,"key":"D minor"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if tr := PreparedTrack(cache, snd); tr == nil || tr.Key != "D minor" {
		t.Fatalf("prepared track not found: %+v", tr)
	}
}
