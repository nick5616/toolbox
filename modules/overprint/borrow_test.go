package overprint

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"toolbox/core"
	"toolbox/core/arrange"
)

type fakeOutputs struct{ core.OutputStore }

func (fakeOutputs) OutputByPath(_ context.Context, path string) (core.Output, bool, error) {
	return core.Output{ID: "o", ModuleID: "stems", Path: path}, filepath.Base(path) == "song (Vocals).wav", nil
}

type fakeLineage struct {
	core.LineageStore
	from string
}

func (f fakeLineage) OutputInputs(context.Context, string) ([]string, error) {
	return []string{f.from}, nil
}

// A song that is only a voice is heard together with what it was split from, so
// that it can borrow that file's grid.
func TestAVoiceAloneIsHeardWithItsOriginal(t *testing.T) {
	dir := t.TempDir()
	whole, voice := filepath.Join(dir, "song.wav"), filepath.Join(dir, "song (Vocals).wav")
	for _, p := range []string{whole, voice} {
		if err := os.WriteFile(p, nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	m := &Module{cfg: Config{Outputs: fakeOutputs{}, Lineage: fakeLineage{from: whole}}}
	doc := NewDocument()
	doc.Groups = []SongGroup{{ID: "g", Tracks: []Track{{ID: "v", Path: voice, Role: arrange.RoleLeadVocal}}}}
	got := m.batches(context.Background(), doc, nil)
	if len(got) != 1 || len(got[0].Files) != 2 || got[0].Files[1].Path != whole || got[0].Files[1].Role != arrange.RoleFullMix {
		t.Fatalf("got %+v", got)
	}
}
