package horizon

import (
	"os"
	"path/filepath"
	"testing"

	"toolbox/core/arrange/export/wav"
)

func TestGhostListIsSongs(t *testing.T) {
	lib := t.TempDir()
	put := func(rel string, seconds int) {
		p := filepath.Join(lib, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		s := make([]float64, seconds*8000)
		if err := wav.Write(p, 8000, wav.PCM24, s, s); err != nil {
			t.Fatal(err)
		}
	}
	put("Stems/Tune drums.wav", 60)
	put("Stems/Tune bass.wav", 60)
	put("Stems/Tune vocals.wav", 60)
	put("Loops/kick.wav", 1)
	put("Horizon/Mine 2026-01-01/Stems/Mine 90bpm drums.wav", 60)
	put("Horizon/Mine 2026-01-01/Stems/Dry/Mine 90bpm drums dry.wav", 60)
	put("a/Same.wav", 60)
	put("b/Same.wav", 60)
	got := candidatesIn(lib, filepath.Join(lib, "Horizon"))
	var names []string
	for _, c := range got {
		names = append(names, c.Name)
	}
	if len(got) != 3 || names[0] != "Same (a)" || names[1] != "Same (b)" || names[2] != "Tune" || !got[2].Stems || len(got[2].Paths) != 3 {
		t.Fatalf("%v %+v", names, got)
	}
}
