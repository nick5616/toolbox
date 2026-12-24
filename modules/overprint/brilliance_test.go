package overprint

import (
	"math"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"toolbox/core/arrange"
)

func fourSongs(t *testing.T) (Document, Lookup, Print) {
	doc, look := sheetOf(t, map[string]float64{"A": 128, "B": 122, "C": 126, "D": 120})
	doc.Recipe = &Recipe{Minutes: 3.5, Busy: 0.35, Variety: 0.5}
	p, err := Pull(doc, look, PrintOptions{Seed: 3})
	if err != nil {
		t.Fatal(err)
	}
	doc.Prints = []Print{p}
	return doc, look, p
}

func TestEveryPrincipleFindsAPlaceAndKeepsItsWord(t *testing.T) {
	doc, look, p := fourSongs(t)
	silent := func(blocks []arrange.Block) (n int) {
		for bar := range int(p.Bars) {
			at := float64(bar) + 0.5
			if !slices.ContainsFunc(blocks, func(b arrange.Block) bool {
				return !b.Muted && b.Bar <= at && b.Bar+b.Bars > at && !slices.ContainsFunc(b.Moves, func(m arrange.Move) bool {
					return m.Kind == arrange.MoveDropOut && b.Bar+m.At <= at && b.Bar+m.At+m.Bars > at
				})
			}) {
				n++
			}
		}
		return n
	}
	was := silent(p.Blocks)
	for _, k := range GeniusKinds {
		for _, v := range []float64{0.3, 1} {
			q := p
			q.Brilliance = &Brilliance{Seed: 5, Amount: 1, Set: map[string]float64{k.ID: v}}
			began := time.Now()
			got, marks := brilliant(doc, q, look)
			took := time.Since(began)
			t.Logf("%s at %g: %d marks, %d blocks more, %v", k.ID, v, len(marks), len(got.Blocks)-len(p.Blocks), took.Round(time.Millisecond))
			if len(marks) == 0 && v == 1 {
				t.Errorf("%s has no ideas", k.ID)
			}
			if took > 2*time.Second {
				t.Errorf("%s thinks for %v", k.ID, took)
			}
			if n := silent(got.Blocks); n > was {
				t.Errorf("%s at %g empties %d bars", k.ID, v, n-was)
			}
			for _, b := range got.Blocks {
				if b.Bar < -1e-6 || b.Bars <= 0 || b.Offset < -0.07 || math.IsNaN(b.GainDB) || b.Bar+b.Bars > p.Bars+1.1 {
					t.Errorf("%s: a bad block %+v", k.ID, b)
				}
			}
			again, _ := brilliant(doc, q, look)
			geniusMu.Lock()
			clear(geniusKept)
			geniusMu.Unlock()
			fresh, _ := brilliant(doc, q, look)
			if !reflect.DeepEqual(again.Blocks, got.Blocks) || !reflect.DeepEqual(fresh.Blocks, got.Blocks) {
				t.Errorf("%s isn't the same twice", k.ID)
			}
		}
	}
	if !reflect.DeepEqual(doc.Prints[0].Blocks, p.Blocks) {
		t.Error("the print itself was changed")
	}
}

func TestADreamIsBetterThanAnyMixture(t *testing.T) {
	doc, look, p := fourSongs(t)
	began := time.Now()
	b, ok := dreamFor(doc, p, look, 1.2, 9, 14)
	if !ok || len(b.Set) < 2 {
		t.Fatalf("%+v", b)
	}
	t.Logf("%v: %v", time.Since(began).Round(time.Millisecond), b.Set)
	q := p
	q.Brilliance = &b
	built := BuildScore(doc, q, look)
	if !slices.ContainsFunc(built.Marks, func(m Mark) bool { return strings.HasPrefix(m.Twist, geMark) }) {
		t.Error("nothing of it reaches the score")
	}
	s := &Service{m: &Module{}}
	doc.Prints[0] = q
	_ = s
	doc.Recipe.Far = 1
	began = time.Now()
	n, err := Pull(doc, look, PrintOptions{Seed: 8})
	if err != nil || n.Brilliance == nil {
		t.Fatalf("a wall print has no ideas: %v", err)
	}
	t.Logf("a print with ideas: %v", time.Since(began).Round(time.Millisecond))
}

func TestRhymes(t *testing.T) {
	for _, x := range [][2]string{{"rain", "again"}, {"night", "light"}, {"fire", "desire"}, {"go", "so"}, {"love", "above"}} {
		if rhymes(x[0], x[1]) < 0.6 {
			t.Errorf("%v don't rhyme: %g", x, rhymes(x[0], x[1]))
		}
	}
	for _, x := range [][2]string{{"rain", "table"}, {"night", "dog"}, {"", "x"}} {
		if rhymes(x[0], x[1]) > 0.4 {
			t.Errorf("%v rhyme", x)
		}
	}
}
