package overprint

import (
	"math"
	"slices"
	"strings"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
)

func laid(p Print, pre string) (out []arrange.Block) {
	for _, b := range p.Blocks {
		if strings.HasPrefix(b.ID, pre) {
			out = append(out, b)
		}
	}
	return out
}

func TestTheTempoLeansIntoTheNextSection(t *testing.T) {
	p := Print{BPM: 120, Bars: 24, Sections: []arrange.Section{{ID: "a", Bar: 0, Bars: 8}, {ID: "b", Bar: 8, Bars: 8}, {ID: "c", Bar: 16, Bars: 8}},
		Tunes: []Tune{{Section: "b", BPM: 140, Ease: 4}, {Section: "c", Ease: 2}}}
	legs := legsOf(p)
	if len(legs) != 1+4+1+2+1 || legs[0].Bars != 4 || legs[5].Bar != 8 || legs[5].BPM != 140 || legs[8].Bar != 16 {
		t.Fatalf("%+v", legs)
	}
	bars := 0.0
	for i, l := range legs {
		bars += l.Bars
		if i > 0 && math.Abs(l.Bar-legs[i-1].Bar-legs[i-1].Bars) > 1e-9 {
			t.Errorf("a hole before %+v", l)
		}
	}
	if bars != 24 {
		t.Errorf("%g bars", bars)
	}
}

func TestSmoothingTakesTheEdgeOffWithoutAddingBars(t *testing.T) {
	doc, look, p := composed(t)
	// make one change abrupt: nothing goes across it
	line, roles := p.Sections[1].Bar, workOn(doc, p, look, 1).info
	for i := range doc.Prints[0].Blocks {
		x := &doc.Prints[0].Blocks[i]
		part := partOfRole(roles[x.Source])
		if x.Bar < line && x.Bar+x.Bars > line-1.3 && part != "drums" {
			x.Muted = true
		}
	}
	for _, part := range []string{"", "music", "bass", "voice", "hang", "drums"} {
		got, err := lead(doc, p.ID, LeadAsk{Section: p.Sections[0].ID, Part: part, Bars: 4}, look)
		if err != nil {
			t.Logf("%q: %v", part, err)
			if part == "" || part == "music" {
				t.Errorf("nothing for %q", part)
			}
			continue
		}
		q := got.Doc.Prints[0]
		if q.Bars != p.Bars || len(q.Sections) != len(p.Sections) {
			t.Errorf("%q changed the length", part)
		}
		for _, x := range laid(q, "in-") {
			if part != "hang" && (x.Bar+x.Bars > line+eps || x.Bar < line-4-eps) || part == "hang" && x.Bar != line {
				t.Errorf("%q lies at %g for %g, the line is %g", part, x.Bar, x.Bars, line)
			}
		}
		// asked again it takes its own place, and doesn't pile up
		again, err := lead(got.Doc, p.ID, LeadAsk{Section: p.Sections[0].ID, Part: part, Bars: 4}, look)
		if err == nil && len(again.Doc.Prints[0].Blocks) > len(q.Blocks) {
			t.Errorf("%q piles up", part)
		}
	}
}

func TestWhoeverSingsLeads(t *testing.T) {
	doc, look, p := composed(t)
	got, err := host(doc, p.ID, HostAsk{Host: hostSings, Smooth: true}, look)
	if err != nil {
		t.Fatal(err)
	}
	q := got.Doc.Prints[0]
	b := workOn(doc, q, look, 1)
	for _, s := range q.Sections {
		u, ok := tuneOf(q, s.ID)
		if !ok || u.Host == "" {
			t.Fatalf("%s has no host", s.Name)
		}
		if who := b.sings(s); who != "" && who != u.Host {
			t.Errorf("%s: %s sings, %s leads", s.Name, who, u.Host)
		}
		g := doc.Groups[slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == u.Host })]
		if v := drumTempo(g, p.BPM); math.Abs(bpmOr(u, p.BPM)-v) > 0.06 {
			t.Errorf("%s runs at %g, its host's drums at %g", s.Name, bpmOr(u, p.BPM), v)
		}
		if to := shiftsIn(doc, q, u); to[u.Host] != 0 {
			t.Errorf("the host itself is moved by %g", to[u.Host])
		}
	}
	for k := 1; k < len(q.Sections); k++ {
		x, _ := tuneOf(q, q.Sections[k-1].ID)
		y, _ := tuneOf(q, q.Sections[k].ID)
		if bpmOr(x, q.BPM) != bpmOr(y, q.BPM) && y.Ease == 0 {
			t.Errorf("the tempo jumps into %s", q.Sections[k].Name)
		}
	}
	back, err := host(got.Doc, p.ID, HostAsk{}, look)
	if err != nil || len(back.Doc.Prints[0].Tunes) != 0 {
		t.Errorf("not given back: %v %+v", err, back.Doc.Prints[0].Tunes)
	}
}

func TestSauce(t *testing.T) {
	doc, look, p := composed(t)
	plain := BuildScore(doc, p, look)
	pour := func(set map[string]float64, off bool) (Built, render.Input) {
		q := p
		q.Sauce = &Sauce{Seed: 7, Amount: 1, Set: set, Off: off}
		b := BuildScore(doc, q, look)
		return b, sauced(render.Input{Score: b.Score}, q)
	}
	for _, k := range SauceKinds {
		b, in := pour(map[string]float64{k.ID: 1}, false)
		moments := 0
		for _, m := range b.Marks {
			if m.Twist == sauceMark+k.ID {
				moments++
				if m.Bars <= 0 || m.Bar < -1e-6 || m.Bar+m.Bars > p.Bars+1.5 {
					t.Errorf("%s: %+v", k.ID, m)
				}
			}
		}
		if moments == 0 && len(in.Chains) == 0 && in.Pump == 0 {
			t.Errorf("%s does nothing", k.ID)
		}
		t.Logf("%s: %d moments, %d chains", k.ID, moments, len(in.Chains))
		if len(b.Score.Blocks) != len(plain.Score.Blocks) {
			t.Errorf("%s changed the blocks", k.ID)
		}
	}
	b, in := pour(map[string]float64{"drip": 1, "heat": 1, "bounce": 1}, true)
	if len(b.Marks) != len(plain.Marks) || in.Pump != 0 || in.Chains != nil {
		t.Error("sauce that is off is still heard")
	}
}
