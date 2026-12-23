package overprint

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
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

func TestSongsOfOneNameStayTwoSongs(t *testing.T) {
	doc, _, _ := AddFiles(NewDocument(), []string{"/x/Intro.wav", "/y/Intro.wav", "/p/stems/drums.wav", "/q/stems/drums.wav", "/q/stems/bass.wav"}, func(string) string { return "" })
	var got []string
	for _, g := range doc.Groups {
		got = append(got, fmt.Sprintf("%s:%d", g.Name, len(g.Tracks)))
	}
	if want := "Intro:1 Intro (2):1 stems:1 stems (2):2"; strings.Join(got, " ") != want {
		t.Errorf("groups %v, want %s", got, want)
	}
}

func TestPrintTitlesStayShortAndApart(t *testing.T) {
	a, _ := SongName("/m/The Glass Harbour Ensemble - Everything We Left On The Boardwalk (Official Music Video) [Remastered].wav")
	b, _ := SongName("/m/The Glass Harbour Ensemble - Everything We Left On The Pier (Official Music Video).mp3")
	if a != "The Glass Harbour Ensemble - Everything We Left On The Boardwalk" {
		t.Errorf("name %q", a)
	}
	doc := Document{Groups: []SongGroup{{Name: a}, {Name: b}}}
	got := shortened(doc, a+" over "+b+", next door")
	if got != "Everything…Boardwalk over Everything…Pier, next door" && got != "Everyt…oardwalk over Everything…Pier, next door" {
		t.Errorf("title %q", got)
	}
}
