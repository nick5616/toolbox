package overprint

import (
	"os"
	"path/filepath"
	"testing"

	"toolbox/core/arrange"
)

// A song that already rubs against its own backing may go on doing so, whether
// or not that backing made it onto the print.
func TestTheFloorJudgesAPrintBySongsAsMade(t *testing.T) {
	dir := t.TempDir()
	grid := arrange.Grid{BPM: 120, Steady: true, Confirmed: true}
	heard := map[string]*arrange.Track{}
	track := func(name string, role arrange.Role) Track {
		p := filepath.Join(dir, name+".wav")
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		x := &arrange.Track{Grid: grid, DurationMs: 16000}
		if role == arrange.RoleLeadVocal {
			x.Notes = []arrange.Note{{AtMs: 100, Ms: 8000, Pitch: 65}} // F
			x.Phrases = []arrange.Phrase{{StartMs: 100, EndMs: 8100}}
		} else {
			for range 32 {
				x.Chroma = append(x.Chroma, []float32{4: 1, 11: 0}) // E
			}
		}
		heard[p] = x
		return Track{ID: name, Path: p, Role: role}
	}
	doc := NewDocument()
	doc.Groups = []SongGroup{
		{ID: "a", Name: "a", Grid: grid, Tracks: []Track{track("voice", arrange.RoleLeadVocal), track("own", arrange.RoleMusic)}},
		{ID: "b", Name: "b", Grid: grid, Tracks: []Track{track("band", arrange.RoleMusic)}},
	}
	p := Print{ID: "p", BPM: 120, Bars: 8, Blocks: []arrange.Block{{ID: "v", Source: "voice", Bars: 8}, {ID: "m", Source: "band", Bars: 8}}}
	look := func(path string) *arrange.Track { return heard[path] }
	if got := judge(doc, p, look, BuildScore(doc, p, look).Score.Blocks); len(got) != 0 {
		t.Errorf("breaks on the press: %v", got)
	}
}
