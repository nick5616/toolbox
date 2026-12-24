package gather

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/names"
)

func sound(t *testing.T, path string, sec float64) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	s := make([]float64, int(sec*1000))
	if err := wav.Write(path, 1000, wav.PCM24, s, s); err != nil {
		t.Fatal(err)
	}
}

func TestAFolderOfSongs(t *testing.T) {
	root := filepath.Join(t.TempDir(), "stems")
	// files that say nothing of the song, and one that says nothing of the part
	for _, f := range []string{"stem 1.wav", "stem 2.wav", "stem 10.wav"} {
		sound(t, filepath.Join(root, "paper-tide", f), 40)
	}
	for _, f := range []string{"Kick.wav", "Synth.wav", "Vox.wav", "Keys.wav"} {
		sound(t, filepath.Join(root, "Night Bus", "Stems", f), 40)
	}
	// names that already say it
	for _, f := range []string{"Vocals", "Drums"} {
		sound(t, filepath.Join(root, "Orchard", "Orchard - "+f+".wav"), 40)
	}
	// an album: whole songs of their own lengths
	sound(t, filepath.Join(root, "album", "First.wav"), 40)
	sound(t, filepath.Join(root, "album", "Second.wav"), 55)
	sound(t, filepath.Join(root, "album", "Third.wav"), 70)
	// not songs
	sound(t, filepath.Join(root, "Night Bus", "Backup", "old.wav"), 40)
	if err := os.WriteFile(filepath.Join(root, "Night Bus", "notes.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	res, err := Walk(context.Background(), []string{root}, []string{"wav"})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Paths) != 12 || res.Songs != 6 || len(res.Folders) != 2 || !res.Walked {
		t.Fatalf("%+v", res)
	}
	if n := names.Split(filepath.Join(root, "paper-tide", "stem 10.wav")); n.Title != "paper-tide" || n.Part != "Stem 10" {
		t.Fatalf("%+v", n)
	}
	if n := names.Split(filepath.Join(root, "Night Bus", "Stems", "Vox.wav")); n.Title != "Night Bus" || n.Part != "Vox" {
		t.Fatalf("%+v", n)
	}
	i := slices.Index(res.Paths, filepath.Join(root, "paper-tide", "stem 2.wav"))
	if i < 0 || filepath.Base(res.Paths[i+1]) != "stem 10.wav" {
		t.Fatalf("order: %v", res.Paths)
	}
}

func TestAPackOfHitsIsNoSong(t *testing.T) {
	root := t.TempDir()
	sound(t, filepath.Join(root, "Kick 1.wav"), 0.5)
	sound(t, filepath.Join(root, "Kick 2.wav"), 0.5)
	res, err := Walk(context.Background(), []string{root}, []string{".wav"})
	if err != nil || len(res.Folders) != 0 || len(res.Paths) != 2 {
		t.Fatalf("%+v %v", res, err)
	}
}

func TestFoldersAreRemembered(t *testing.T) {
	dir := t.TempDir()
	if err := Open(dir).Add([]string{"/remembered/one song"}); err != nil {
		t.Fatal(err)
	}
	if got := Open(dir).List(); !slices.Equal(got, []string{"/remembered/one song"}) {
		t.Fatal(got)
	}
	if n := names.Split("/remembered/one song/a.wav"); n.Title != "one song" {
		t.Fatal(n)
	}
}
