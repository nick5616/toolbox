package overprint

import (
	"math"
	"reflect"
	"testing"
)

// heardIn reports whether something plays in every bar of [from, from+bars).
func heardIn(p Print, from, bars float64) bool {
	for b := from; b < from+bars; b++ {
		ok := false
		for _, x := range p.Blocks {
			ok = ok || !x.Muted && x.Bar < b+0.75 && x.Bar+x.Bars > b+0.25
		}
		if !ok {
			return false
		}
	}
	return true
}

func TestNextOptionsAreDifferentRepeatableAndNeverSilent(t *testing.T) {
	doc, look, p := composed(t)
	got, err := nextOptions(doc, p.ID, NextAsk{Seed: 1}, look, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Options) < 4 || len(got.Rows) == 0 {
		t.Fatalf("%d options, %d rows", len(got.Options), len(got.Rows))
	}
	again, _ := nextOptions(doc, p.ID, NextAsk{Seed: 1}, look, nil)
	if !reflect.DeepEqual(got, again) {
		t.Fatal("not the same twice")
	}
	end := endOfPrint(p)
	for _, o := range got.Options {
		a, err := layNext(doc, p.ID, o, look)
		if err != nil {
			t.Fatalf("%s: %v", o.Name, err)
		}
		q := a.Doc.Prints[0]
		if len(q.Sections) != len(p.Sections)+1 || q.Bars < end+float64(o.Bars) {
			t.Fatalf("%s: %d sections, %v bars", o.Name, len(q.Sections), q.Bars)
		}
		if !heardIn(q, end, float64(o.Bars)) {
			t.Errorf("%s has a hole", o.Name)
		}
		t.Logf("%s — %s", o.Name, o.Line)
	}
}

func TestSectionsInsertMoveDuplicateAndDeleteWithoutLosingAnything(t *testing.T) {
	doc, look, p := composed(t)
	first := p.Sections[0]
	got, err := nextOptions(doc, p.ID, NextAsk{Section: first.ID, Continue: true}, look, nil)
	if err != nil {
		t.Fatal(err)
	}
	a, err := layNext(doc, p.ID, got.Options[0], look)
	if err != nil {
		t.Fatal(err)
	}
	q := a.Doc.Prints[0]
	n := float64(got.Options[0].Bars)
	if q.Sections[0].Bars != first.Bars+n || len(q.Sections) != len(p.Sections) || q.Sections[1].Bar != p.Sections[1].Bar+n {
		t.Fatalf("continue: %+v", q.Sections[:2])
	}
	total := func(p Print) (v float64) {
		for _, x := range p.Blocks {
			v += x.Bars
		}
		return v
	}
	for _, op := range []string{"duplicate", "later"} {
		x, err := arrangeSection(doc, p.ID, p.Sections[1].ID, op, look)
		if err != nil {
			t.Fatal(err)
		}
		y := x.Doc.Prints[0]
		if op == "later" {
			if math.Abs(total(y)-total(p)) > 0.01 || y.Bars != p.Bars {
				t.Fatalf("later lost something: %v %v", total(y), total(p))
			}
			continue
		}
		// a copy and then deleting it leaves the print as it was heard
		z, err := arrangeSection(x.Doc, p.ID, y.Sections[2].ID, "delete", look)
		if err != nil {
			t.Fatal(err)
		}
		if w := z.Doc.Prints[0]; math.Abs(total(w)-total(p)) > 0.01 || w.Bars != p.Bars {
			t.Fatalf("delete: %v of %v bars of blocks, %v of %v", total(w), total(p), w.Bars, p.Bars)
		}
	}
}

func TestAddingAfterTheEndingTakesItsFadeOff(t *testing.T) {
	doc, look, p := composed(t)
	end := endOfPrint(p)
	for i := range doc.Prints[0].Blocks {
		if b := &doc.Prints[0].Blocks[i]; b.Bar+b.Bars >= end-0.1 {
			b.FadeOut = 4
		}
	}
	got, err := nextOptions(doc, p.ID, NextAsk{}, look, nil)
	if err != nil {
		t.Fatal(err)
	}
	a, err := layNext(doc, p.ID, got.Options[0], look)
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range a.Doc.Prints[0].Blocks {
		if b.Bar < end && b.FadeOut > 0.5 && b.Bar+b.Bars >= end-0.1 {
			t.Fatalf("still fading: %+v", b)
		}
	}
}
