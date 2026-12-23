package horizon

import (
	"testing"

	"toolbox/core/arrange"
)

func heardAs(path string, sec, bpm float64) Heard {
	return Heard{Part: Part{Path: path, Role: arrange.RoleMusic, Bars: 4, Grid: arrange.Grid{BPM: bpm}}, Seconds: sec, Prepared: true}
}

func TestPartsOfOneIdeaShareOneGrid(t *testing.T) {
	sec := 8.0 * 240 / 173
	for _, c := range []struct {
		name string
		set  []Heard
	}{
		{"named", []Heard{heardAs("/a/one 173bpm.wav", sec, 173), heardAs("/a/two 173bpm.wav", sec, 86.5), heardAs("/a/three 173 BPM.wav", sec, 93.4), heardAs("/a/four.wav", sec, 115)}},
		{"agreeing", []Heard{heardAs("/a/one.wav", sec, 173), heardAs("/a/two.wav", sec, 86.5), heardAs("/a/three.wav", sec, 173), heardAs("/a/four.wav", sec, 93.4)}},
	} {
		oneIdea(c.set)
		for i, h := range c.set {
			if h.Part.Bars != 8 || h.Part.Grid.BPM < 172.9 || h.Part.Grid.BPM > 173.1 || h.Part.Grid.FirstMs != 0 {
				t.Errorf("%s %d: %v bars at %v", c.name, i, h.Part.Bars, h.Part.Grid.BPM)
			}
		}
	}
	song := []Heard{heardAs("/a/s - Vocals.flac", 200, 87)}
	oneIdea(song)
	if song[0].Part.Grid.BPM != 87 {
		t.Error("a song keeps the grid it was heard with")
	}
}

func TestShortNames(t *testing.T) {
	for in, want := range map[string]string{
		"/a/Band-Song (Lyrics) [abc123] - Vocals.flac": "Vocals",
		"/a/drums.wav":                            "Drums",
		"/a/Band - Song (Official Audio) [x].wav": "Band - Song",
		"/a/idea 1 173bpm.wav":                    "idea 1 173bpm",
		"/a/brass.wav":                            "brass",
	} {
		if got := shortName(in); got != want {
			t.Errorf("%s: %q, want %q", in, got, want)
		}
	}
}
