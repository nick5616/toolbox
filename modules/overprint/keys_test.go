package overprint

import (
	"testing"

	"toolbox/core/arrange"
)

func TestSongsFollowTheHostsKey(t *testing.T) {
	doc := NewDocument()
	doc.Groups = []SongGroup{{ID: "a", Key: "G major"}, {ID: "b", Key: "C# minor"}, {ID: "c", Key: "E minor"}, {ID: "d"}}
	doc.Prints = []Print{{ID: "p", Key: "G major"}}
	s := &Service{}
	for _, x := range []struct {
		host, how string
		want      map[string]float64
	}{
		{"a", "exact", map[string]float64{"a": 0, "b": 3, "c": 0, "d": 0}}, // E minor has G major's notes already
		{"b", "exact", map[string]float64{"a": -3, "b": 0, "c": -3}},
		{"b", "off", map[string]float64{"a": 0, "b": 0, "c": 0}},
	} {
		got, err := s.SetKeyMatch(doc, "p", x.host, x.how)
		if err != nil {
			t.Fatal(err)
		}
		for g, want := range x.want {
			if v := shiftFor(got.Prints[0], g); v != want {
				t.Errorf("host %s %s: %s moved %v, want %v", x.host, x.how, g, v, want)
			}
		}
		if h, _ := hostOf(got, got.Prints[0]); got.Prints[0].Key != h.Key {
			t.Errorf("print in %q, host in %q", got.Prints[0].Key, h.Key)
		}
	}
	if len(doc.Prints[0].Shifts) != 0 {
		t.Error("the document it was given changed")
	}
}

func TestATrackCanBeTunedByItself(t *testing.T) {
	for _, x := range []struct {
		m    LaneMix
		want float64
	}{{LaneMix{}, 2}, {LaneMix{Key: "own", Semitones: 5}, 0}, {LaneMix{Key: "hand", Semitones: 5, Voice: "follow", Tone: -2}, 5}} {
		src := arrange.Source{Shift: 2}
		tuned(&src, x.m)
		if src.Shift != x.want || src.Voice != x.m.Voice || src.Tone != x.m.Tone {
			t.Errorf("%+v gave %+v", x.m, src)
		}
	}
}
