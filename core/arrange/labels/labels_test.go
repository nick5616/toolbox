package labels

import (
	"path/filepath"
	"testing"
)

func TestNamesSurviveAndComeOff(t *testing.T) {
	dir := t.TempDir()
	song := filepath.Join(dir, "Artist - Title [id] - Vocals.flac")
	s := Shared(dir)
	if err := s.Set(song, "  hook \n vox "); err != nil {
		t.Fatal(err)
	}
	delete(shared, s.path)
	if got := Shared(dir).Of(song, "Vocals"); got != "hook vox" {
		t.Errorf("after a restart: %q", got)
	}
	if err := Shared(dir).Set(song, ""); err != nil {
		t.Fatal(err)
	}
	if got := Shared(dir).Of(song, "Vocals"); got != "Vocals" {
		t.Errorf("taken off: %q", got)
	}
	if Shared(dir).Set("relative.wav", "x") == nil {
		t.Error("relative paths aren't files anybody has")
	}
}
