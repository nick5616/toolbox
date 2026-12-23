package match

import (
	"os"
	"path/filepath"
	"testing"

	"toolbox/modules/overprint/handshake"
)

func TestFilesSkipsOurOwnAndHidden(t *testing.T) {
	d := t.TempDir()
	for _, p := range []string{"Stems/a (drums).wav", "Music/b.mp3", "Overprint/x/x.wav", ".cache/c.wav", "notes.txt"} {
		full := filepath.Join(d, filepath.FromSlash(p))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	got, more := Files(d)
	if len(got) != 2 || more {
		t.Fatalf("%v", got)
	}
}

func TestARareThreadOutweighsSeveralShrugs(t *testing.T) {
	rare := []handshake.Found{{Rarity: 0.9}}
	polite := []handshake.Found{{Rarity: 0.2}, {Rarity: 0.2}, {Rarity: 0.2}, {Rarity: 0.2}}
	if Weigh(rare) <= Weigh(polite) || Weigh(nil) != 0 {
		t.Fatalf("%v %v", Weigh(rare), Weigh(polite))
	}
}
