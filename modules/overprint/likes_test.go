package overprint

import (
	"slices"
	"testing"
)

func TestWhatSheLikesIsWhatPrintsAreMadeOf(t *testing.T) {
	doc, look := sheetOf(t, map[string]float64{"A": 128, "B": 122, "C": 126, "D": 120})
	s := &Service{m: &Module{}}
	_ = s
	var all []SongParts
	for _, g := range UsableGroups(doc, look) {
		x := SongParts{Group: g.ID}
		for _, tr := range g.Tracks {
			l, err := readLane(doc, tr.ID, g.Grid.BPM, look)
			if err != nil {
				t.Fatal(err)
			}
			x.Tracks = append(x.Tracks, partsOf(l, tr))
		}
		all = append(all, x)
	}
	for _, x := range all {
		for _, y := range x.Tracks {
			if len(y.Parts) == 0 {
				t.Errorf("%s has no parts", y.Track)
			}
			for _, p := range y.Parts {
				if p.Bars < 1 || p.Bars > longestPart+4 || p.Sec <= 0 || p.Name == "" {
					t.Errorf("%+v", p)
				}
			}
		}
	}
	bars := func(d Document, track string, from, to float64) (in, of float64) {
		for seed := int64(1); seed <= 5; seed++ {
			p, err := Pull(d, look, PrintOptions{Seed: seed})
			if err != nil {
				t.Fatal(err)
			}
			for _, b := range p.Blocks {
				if b.Source == track {
					of += b.Bars
					l, _ := readLane(d, track, p.BPM, look)
					in += max(0, min(to*l.factor, b.Offset+b.Bars)-max(from*l.factor, b.Offset))
				}
			}
		}
		return in, of
	}
	doc.Recipe = &Recipe{Minutes: 3, Busy: 0.35, Variety: 0.5}
	voice := all[1].Tracks[slices.IndexFunc(all[1].Tracks, func(x TrackParts) bool { return x.Part == "voice" })]
	part := voice.Parts[len(voice.Parts)/2]
	was, _ := bars(doc, voice.Track, part.Bar, part.Bar+part.Bars)
	liking, err := s.SetLikes(doc, []Like{{Track: voice.Track, Bar: part.Bar, Bars: part.Bars, V: 1}})
	if err != nil {
		t.Fatal(err)
	}
	now, _ := bars(liking, voice.Track, part.Bar, part.Bar+part.Bars)
	if now <= was {
		t.Errorf("a loved part plays %.0f bars, %.0f before", now, was)
	}
	hating, _ := s.SetLikes(liking, []Like{{Track: voice.Track, Bar: part.Bar, Bars: part.Bars, V: -1}})
	if len(hating.Likes) != 1 {
		t.Fatalf("%+v", hating.Likes)
	}
	if n, _ := bars(hating, voice.Track, part.Bar, part.Bar+part.Bars); n > 2.5 { // five prints, and an edge now and then
		t.Errorf("a hated part plays %.1f bars", n)
	}
	t.Logf("%s of %s: %.0f bars before, %.0f loved", part.Name, voice.Track, was, now)
	// a whole track she can't stand never plays
	var no []Like
	for _, p := range voice.Parts {
		no = append(no, Like{Track: voice.Track, Bar: p.Bar, Bars: p.Bars, V: -1})
	}
	none, _ := s.SetLikes(doc, no)
	if _, of := bars(none, voice.Track, 0, 1e6); of > 0 {
		t.Errorf("a hated voice sings %.0f bars", of)
	}
}
