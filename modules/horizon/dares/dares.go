// Package dares is Horizon's deck of cards for when you're stuck (SPEC
// "Dares"). Each is written for the piece in front of you, names its actual
// parts and does itself. A dare never edits what it was given: it returns the
// song as it would be, so taking it back is exact.
package dares

import (
	"math"
	"math/rand/v2"
	"slices"
	"sort"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
)

// Part is a sound of the piece, as a dare needs to know it.
type Part struct {
	ID      string
	Name    string
	Role    arrange.Role
	Bars    float64 // 0 = one-shot
	LeaveAs bool
}

// Input is the piece in front of you.
type Input struct {
	Parts    []Part
	Blocks   []arrange.Block
	Sections []arrange.Section
	Bars     float64
	Pin      float64 // the loved moment's bar, -1 = none
	// Loud is each part's loudness in LUFS.
	Loud  map[string]float64
	Check *floor.Checker // nil: nothing is checked
	Seed  int64
}

// Dealt is a card, already done.
type Dealt struct {
	ID    string `json:"id"`
	Card  string `json:"card"`
	Aside string `json:"aside"`
	// Listen is the bar to hear it from.
	Listen float64 `json:"listen"`
	Bars   float64 `json:"bars"` // the song's length after
	// Breaks are the craft-floor promises it breaks on purpose, in words.
	Breaks []arrange.Break `json:"breaks"`
	Blocks []arrange.Block `json:"blocks"`
}

// Stat is how a card has gone down before.
type Stat struct {
	Dealt int `json:"dealt"`
	Kept  int `json:"kept"`
}

// Dare is one card. do writes on the sheet and reports whether it applies.
type Dare struct {
	ID string
	do func(*sheet) bool
}

// IDs are every card's ID, in deck order.
func IDs() []string {
	out := make([]string, len(deck))
	for i, d := range deck {
		out[i] = d.ID
	}
	return out
}

func find(id string) (Dare, bool) {
	for _, d := range deck {
		if d.ID == id {
			return d, true
		}
	}
	return Dare{}, false
}

// Apply plays one card. ok is false when it has nothing to do on this piece.
func Apply(id string, in Input) (Dealt, bool) {
	out, _, ok := apply(id, in)
	return out, ok
}

func apply(id string, in Input) (Dealt, float64, bool) {
	d, ok := find(id)
	if !ok || len(in.Blocks) == 0 || in.Bars < 4 {
		return Dealt{}, 0, false
	}
	s := newSheet(in)
	if !d.do(s) || s.card == "" {
		return Dealt{}, 0, false
	}
	blocks := s.blocks[:0]
	for _, b := range s.blocks {
		if b.Bars > 0.01 {
			blocks = append(blocks, b)
		}
	}
	sort.SliceStable(blocks, func(i, j int) bool { return blocks[i].Bar < blocks[j].Bar })
	bars := 0.0
	for _, b := range blocks {
		bars = math.Max(bars, b.Bar+b.Bars)
	}
	bars = math.Max(bars, s.bars)
	if same(blocks, in.Blocks) {
		return Dealt{}, 0, false
	}
	out := Dealt{ID: id, Card: s.card, Aside: s.aside, Listen: s.listen, Bars: bars, Blocks: blocks, Breaks: []arrange.Break{}}
	out.Breaks = declare(in, blocks)
	return out, s.fit, true
}

func same(a, b []arrange.Block) bool {
	if len(a) != len(b) {
		return false
	}
	at := map[string]arrange.Block{}
	for _, x := range b {
		at[x.ID] = x
	}
	for _, x := range a {
		y, ok := at[x.ID]
		if !ok || x.Bar != y.Bar || x.Bars != y.Bars || x.GainDB != y.GainDB || x.Offset != y.Offset || x.Stage != y.Stage || x.Speed != y.Speed ||
			x.Reverse != y.Reverse || x.Shift != y.Shift || x.Muted != y.Muted || x.FadeIn != y.FadeIn || x.FadeOut != y.FadeOut ||
			!slices.Equal(x.Bloom, y.Bloom) || !slices.Equal(x.Gain, y.Gain) || len(x.Moves) != len(y.Moves) || len(x.Effects) != len(y.Effects) {
			return false
		}
	}
	return true
}

type mark struct {
	p   arrange.Promise
	bar int
}

// declare finds the promises the new song breaks that the old one kept, marks
// those blocks as broken on purpose, and returns them in words.
func declare(in Input, blocks []arrange.Block) []arrange.Break {
	out := []arrange.Break{}
	if in.Check == nil {
		return out
	}
	had := map[mark]int{}
	for _, br := range in.Check.Check(in.Blocks) {
		had[mark{br.Promise, int(br.Bar)}]++
	}
	said := map[arrange.Promise]bool{}
	for _, br := range in.Check.Check(blocks) {
		k := mark{br.Promise, int(br.Bar)}
		if had[k] > 0 {
			had[k]--
			continue
		}
		for i := range blocks {
			if slices.Contains(br.Blocks, blocks[i].ID) && !slices.Contains(blocks[i].OnPurpose, br.Promise) {
				blocks[i].OnPurpose = append(slices.Clone(blocks[i].OnPurpose), br.Promise)
			}
		}
		if !said[br.Promise] {
			said[br.Promise] = true
			out = append(out, br)
		}
	}
	return out
}

// Deal picks a card for this piece: the ones that matter here, the ones that
// were kept before a little more often, and not the ones just seen.
func Deal(in Input, stats map[string]Stat, recent []string) (Dealt, bool) {
	type cand struct {
		d Dealt
		w float64
	}
	var all []cand
	total := 0.0
	for _, d := range deck {
		out, fit, ok := apply(d.ID, in)
		if !ok {
			continue
		}
		st := stats[d.ID]
		w := fit * fit * Weight(st)
		if i := lastIndex(recent, d.ID); i >= 0 {
			// seen lately: the longer ago, the likelier again
			w *= 0.02 + 0.6*float64(i)/float64(len(recent)+1)
			if i >= len(recent)-1 {
				w = 0.001
			}
		}
		all = append(all, cand{out, w})
		total += w
	}
	if len(all) == 0 {
		return Dealt{}, false
	}
	x := rand.New(rand.NewPCG(uint64(in.Seed), uint64(len(recent))+7)).Float64() * total
	for _, c := range all {
		if x -= c.w; x <= 0 {
			return c.d, true
		}
	}
	return all[len(all)-1].d, true
}

// lastIndex is where a card was seen most recently, or -1.
func lastIndex(recent []string, id string) int {
	for i := len(recent) - 1; i >= 0; i-- {
		if recent[i] == id {
			return i
		}
	}
	return -1
}

// Weight is how much more often a card comes up for having been kept.
func Weight(s Stat) float64 {
	return (1 + 1.5*float64(s.Kept)) / (1 + 0.6*float64(s.Kept) + 0.25*float64(max(0, s.Dealt-s.Kept)))
}
