package overprint

import (
	"math"
	"slices"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
)

func TestTheTempoMap(t *testing.T) {
	p := Print{BPM: 120, Bars: 24, Sections: []arrange.Section{{ID: "a", Bar: 0, Bars: 8}, {ID: "g", Bar: 8, Bars: 8}, {ID: "z", Bar: 16, Bars: 8}},
		Tunes: []Tune{{Section: "z", BPM: 150}}}
	legs := legsOf(p)
	if len(legs) != 2 || legs[1].Bar != 16 || legs[1].Sec != 32 || seconds(p) != 32+8*1.6 {
		t.Fatalf("%+v %g", legs, seconds(p))
	}
	p.Tunes = append(p.Tunes, Tune{Section: "g", Glide: true})
	legs = legsOf(p)
	if len(legs) != 10 {
		t.Fatalf("a glide of eight bars is eight steps: %+v", legs)
	}
	for i := 1; i < len(legs); i++ {
		if legs[i].BPM <= legs[i-1].BPM || legs[i].BPM > legs[i-1].BPM*1.04 {
			t.Fatalf("not a glide: %+v", legs)
		}
	}
	for _, bar := range []float64{0, 5, 8, 11.5, 16, 23} {
		if s := secAt(legs, bar); s < bar*1.6-1e-9 || s > bar*2+1e-9 {
			t.Errorf("bar %g at %g", bar, s)
		}
	}
}

func TestACutBlockSoundsLikeTheWholeOne(t *testing.T) {
	whole := []arrange.Block{
		{ID: "a", Source: "x", Bar: 0, Bars: 16, Offset: 3, Gain: curve(0, 0, 16, -12)},
		{ID: "l", Source: "y", Bar: 0, Bars: 16, Offset: 8, Loop: true, LoopBars: 4},
		{ID: "r", Source: "z", Bar: 2, Bars: 8, Offset: 4, Reverse: true},
	}
	cut := cutAt(cutAt(whole, 5), 10)
	for _, w := range whole {
		for at := w.Bar + 0.06; at < w.Bar+w.Bars; at += 0.25 {
			i := slices.IndexFunc(cut, func(b arrange.Block) bool { return b.Source == w.Source && at >= b.Bar && at < b.Bar+b.Bars })
			if i < 0 {
				t.Fatalf("%s: nothing at %g", w.ID, at)
			}
			b := cut[i]
			a, z := reading(w, at), reading(b, at)
			if w.Reverse {
				a, z = w.Offset+w.Bars-(at-w.Bar), b.Offset+b.Bars-(at-b.Bar)
			}
			if math.Abs(a-z) > 1e-6 {
				t.Errorf("%s at %g reads %g, want %g", w.ID, at, z, a)
			}
		}
	}
}

func TestASectionHasItsOwnKeyAndTempo(t *testing.T) {
	doc, look, p := composed(t)
	sec := p.Sections[1]
	host := doc.Groups[1]
	p.Tunes = []Tune{{Section: sec.ID, BPM: p.BPM + 12, Host: host.ID, Match: "exact"}}
	built := BuildScore(doc, p, look)
	for _, b := range built.Score.Blocks {
		inside := b.Bar >= sec.Bar-1e-6 && b.Bar < sec.Bar+sec.Bars-1e-6
		g, _ := songWith(doc, b.Source)
		if inside && b.Bar+b.Bars > sec.Bar+sec.Bars+1e-6 {
			t.Errorf("a block runs out of the section: %+v", b)
		}
		if want := shiftsIn(doc, p, p.Tunes[0])[g] - shiftFor(p, g); inside && isPitched(doc, b.Source) && b.Shift != want {
			t.Errorf("shift %g, want %g", b.Shift, want)
		}
	}
	parts := stretches(p, built.Score)
	if len(parts) != 3 || parts[1].TempoBPM != p.BPM+12 || parts[1].Bars != sec.Bars {
		t.Fatalf("%d parts", len(parts))
	}
	in := render.Input{Score: built.Score, Tracks: built.Tracks}
	legs := legsOf(p)
	for i, s := range parts {
		in.Parts = append(in.Parts, render.Stretch{Score: s, AtSec: legs[i].Sec, Sec: legs[i].Bars * 240 / legs[i].BPM})
	}
	res, err := render.Build(in)
	if err != nil {
		t.Fatal(err)
	}
	if math.Abs(res.Plan.Seconds-seconds(p)) > 2 || len(res.Plan.Tempos) != 3 {
		t.Fatalf("%g seconds, want %g", res.Plan.Seconds, seconds(p))
	}
	ids := map[string]bool{}
	for i, l := range res.Plan.Lanes {
		if ids[l.ID] || res.Lanes[i].ID != l.ID {
			t.Errorf("lane %s twice or unnamed", l.ID)
		}
		ids[l.ID] = true
	}
	for _, l := range res.Plan.Lanes {
		for _, d := range l.Duck {
			if !ids[d.Key] {
				t.Errorf("%s ducks under %s, which isn't there", l.ID, d.Key)
			}
		}
	}
}

func isPitched(doc Document, source string) bool {
	for _, g := range doc.Groups {
		for _, tr := range g.Tracks {
			if tr.ID == source {
				return tr.Role != arrange.RoleDrums
			}
		}
	}
	return false
}

func TestABlendBothWays(t *testing.T) {
	doc, look, p := composed(t)
	for k := range len(p.Sections) - 1 {
		for _, inside := range []bool{true, false} {
			got, err := blend(doc, p.ID, BlendAsk{Section: p.Sections[k].ID, Inside: inside, Bars: 8}, look)
			if err != nil {
				t.Errorf("section %d inside %v: %v", k, inside, err)
				continue
			}
			q := got.Doc.Prints[0]
			want := p.Bars
			if !inside {
				want += 8
			}
			if q.Bars != want || len(q.Sections) != len(p.Sections)+int(onOff(!inside)) {
				t.Errorf("%g bars and %d sections", q.Bars, len(q.Sections))
			}
			if _, err := render.Build(render.Input{Score: BuildScore(got.Doc, q, look).Score}); err != nil {
				t.Error(err)
			}
			for _, b := range q.Blocks {
				if b.Bars <= 0 || b.Offset < 0 || math.IsNaN(b.Offset) {
					t.Errorf("bad block %+v", b)
				}
			}
			// never a hole where the two meet
			at := p.Sections[k].Bar + p.Sections[k].Bars
			for bar := at - 4; bar < at+12 && bar < q.Bars; bar++ {
				if len(playingAt(q, bar+0.5)) == 0 && len(playingAt(p, math.Min(bar+0.5, p.Bars-1))) > 0 {
					t.Errorf("nothing plays at bar %g", bar)
				}
			}
		}
	}
}

func TestTheNextSongCarriesOn(t *testing.T) {
	doc, look := sheetOf(t, map[string]float64{"Alpha": 118, "Beta": 122, "Gamma": 126, "Delta": 121})
	p, err := FirstPrint(doc, look, 2)
	if err != nil {
		t.Fatal(err)
	}
	doc.Prints = []Print{p}
	offer := offerSong(doc, p, "", look)
	if len(offer.Playing) == 0 || len(offer.Bring) == 0 {
		t.Fatalf("%+v", offer)
	}
	got, err := nextSong(doc, p.ID, NextSongAsk{Keep: offer.Playing[:1], Bring: offer.Bring[:1], Minutes: 2, BPM: 130, Seed: 5}, look)
	if err != nil {
		t.Fatal(err)
	}
	q := got.Doc.Prints[0]
	songs := songsOf(got.Doc, q)
	if len(songs) != 2 || songs[1].Bar < p.Bars-9 || songs[1].Bars < 32 {
		t.Fatalf("%+v", songs)
	}
	for _, g := range songs[1].Groups {
		if g != offer.Playing[0] && g != offer.Bring[0] && !slices.Contains(groupsIn(doc, p, p.Bars-8, p.Bars), g) {
			t.Errorf("%s wasn't asked for", g)
		}
	}
	if legs := legsOf(q); legs[len(legs)-1].BPM != 130 || len(legs) < 3 {
		t.Errorf("tempo: %+v", legs)
	}
	one, ok := songPrint(got.Doc, q, songs[1].ID)
	if !ok || one.Bars != songs[1].Bars || math.Abs(seconds(one)-songs[1].Bars*240/130) > 1 {
		t.Errorf("one song: %g bars, %g seconds", one.Bars, seconds(one))
	}
	// and again after that
	third, err := nextSong(got.Doc, p.ID, NextSongAsk{Minutes: 2, Seed: 6}, look)
	if err != nil || len(songsOf(third.Doc, third.Doc.Prints[0])) != 3 {
		t.Fatalf("a third song: %v", err)
	}
}

// A tempo that moves in every section of a long set used to make a lane, with
// every effect on it, for every step of every glide: hundreds, and silence.
func TestAMovingTempoKeepsOneLaneASource(t *testing.T) {
	doc, look, p := fourSongs(t)
	p.Swing = 0.15
	p.Sauce = &Sauce{Seed: 1, Amount: 1, Set: map[string]float64{"swirl": 1, "steam": 0.5, "drip": 0.5, "bounce": 0.5}}
	for i, s := range p.Sections {
		p.Tunes = append(p.Tunes, Tune{Section: s.ID, BPM: p.BPM + 6*math.Sin(float64(i)), Ease: 4})
	}
	built := BuildScore(doc, p, look)
	in := render.Input{Score: built.Score, Tracks: built.Tracks}
	legs := legsOf(p)
	parts := stretches(p, built.Score)
	for i, s := range parts {
		in.Parts = append(in.Parts, render.Stretch{Score: s, AtSec: legs[i].Sec, Sec: legs[i].Bars * 240 / legs[i].BPM})
	}
	res, err := render.Build(sauced(in, p))
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Plan.Lanes) > len(built.Score.Sources) || len(legs) < 30 {
		t.Errorf("%d lanes for %d sources over %d tempos", len(res.Plan.Lanes), len(built.Score.Sources), len(legs))
	}
	if n := len(byCopy(p, parts)); n > 8 {
		t.Errorf("%d copies of every stem", n)
	}
	for _, l := range legs {
		if c := copyTempo(p, l.BPM); math.Abs(l.BPM/c-1) > 0.0101 {
			t.Errorf("%g plays copies at %g", l.BPM, c)
		}
	}
	ids := map[string]bool{}
	for _, l := range res.Plan.Lanes {
		chain := 0
		for _, x := range l.Inserts {
			if ids[x.ID] {
				t.Errorf("two effects are called %s", x.ID)
			}
			ids[x.ID] = true
			if x.ToSec <= x.FromSec {
				chain++
			}
		}
		if chain > 6 {
			t.Errorf("%d effects the whole way on %s", chain, l.ID)
		}
		for i := 1; i < len(l.Clips); i++ {
			if l.Clips[i].ID == l.Clips[i-1].ID {
				t.Error("two clips with one name")
			}
		}
		for i := 1; i < len(l.Grooves); i++ {
			if l.Grooves[i].Sec <= l.Grooves[i-1].Sec {
				t.Error("grooves out of order")
			}
		}
	}
}
