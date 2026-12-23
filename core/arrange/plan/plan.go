// Package plan makes versions of a piece on symbols: bars, parts and Bloom
// (SPEC.md "Engine → Making versions"). Everything here is a pure function of
// its Input and Recipe: no files, no clock, no network, and the same seed
// gives the same versions.
//
// A version is a Draft (which parts play in which four-bar phrase, and how),
// changed by moves from a library, then written out as blocks. Only blocks the
// craft floor allows are written, and a move that would cost one is undone, so
// every version starts and ends legal. Nothing here has an opinion about
// shape: there is no check for a build, a drop, a chorus or a climax.
package plan

import (
	"hash/fnv"
	"math"
	"math/rand/v2"
	"runtime"
	"slices"
	"strconv"
	"sync"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
)

// PhraseBars is the grid versions are made on: entries and exits fall on it
// (pickups may arrive a little early).
const PhraseBars = 4.0

// Input is everything a version is made from.
type Input struct {
	// Score is the piece so far: Sources are the palette, Blocks what already
	// plays (without any level the caller adds back later).
	Score  arrange.Score
	Tracks map[string]*arrange.Track // by source ID; missing ones are fine
	// Stages says which Bloom stages each source has (nil = all of them).
	Stages map[string][]arrange.Stage
	Pin    *Pin
	// Stroke is the horizon; it counts where it covers what is being written.
	Stroke []arrange.Point
	// Locks are block or source IDs that must not change.
	Locks []string
	// Without are source IDs that must not be used.
	Without []string
	Taste   Taste // nil = Neutral
	// Saved are moves kept from Jam.
	Saved []SavedMove
	Seed  int64
}

// Pin is the loved moment.
type Pin struct {
	Bar, Bars float64
	Parts     []string
}

// SavedMove is a move kept from Jam that may be laid over a part.
type SavedMove struct {
	ID, Name string
	Bars     float64
}

// Kind is what sort of change is asked for.
type Kind string

const (
	KindAny  Kind = ""
	KindStay Kind = "stay" // the same idea, changing slowly
	KindTurn Kind = "turn" // something enters, leaves or transforms
	KindLeap Kind = "leap" // the thing you wouldn't have done
)

// Recipe says what to write. The zero value of every field is sensible.
type Recipe struct {
	// From and Bars are the stretch to write, in song bars.
	From, Bars float64
	// Lengths, when set, lets each version pick its own length.
	Lengths []float64
	Kind    Kind
	// End asks for a stretch that finishes the piece.
	End bool
	// Only limits the library to these move names; Weights scales them.
	Only    []string
	Weights map[string]float64
	// MinMoves and MaxMoves per version (0 = chosen from the length).
	MinMoves, MaxMoves int
	// Hold asks Fit to count staying at the level already playing: a piece
	// that has been level for a while can be left level. Leaps are exempt.
	Hold bool
	// Exact keeps the length: no move adds or removes bars.
	Exact bool
	// Abrupt lets every part change at the same bar.
	Abrupt bool
	Tries  int // versions to try (0 = 300)
	// Extra are moves for this call only.
	Extra []MoveDef
	// Base, when set, changes the starting arrangement before any move (an
	// angle's own structure). It must not depend on anything but the Draft.
	Base func(d *Draft, r *rand.Rand)
}

// Candidate is one version of the stretch.
type Candidate struct {
	// Blocks are only what is new, from From on. Blocks locked in the input are
	// included unchanged.
	Blocks []arrange.Block `json:"blocks"`
	From   float64         `json:"from"`
	Bars   float64         `json:"bars"`
	Kind   Kind            `json:"kind"`
	Moves  []string        `json:"moves"` // names, in the order made
	Reason string          `json:"reason"`
	// Features describes the version; see FeatureNames.
	Features []float64 `json:"features"`
	// Fit is how close it stays to the stroke (1 when there is none).
	Fit float64 `json:"fit"`
	// Outside marks a version chosen without looking at taste.
	Outside bool  `json:"outside"`
	Seed    int64 `json:"seed"`

	draft *Draft
	sig   *signature
}

func hashOf(parts ...string) uint64 {
	h := fnv.New64a()
	for _, p := range parts {
		h.Write([]byte(p))
		h.Write([]byte{0})
	}
	return h.Sum64()
}

func newRand(seed int64, salt ...string) *rand.Rand {
	return rand.New(rand.NewPCG(uint64(seed), hashOf(salt...)))
}

// Grow makes about Tries versions of the stretch, all legal and all different.
// Choose among them with Pick.
func Grow(in Input, r Recipe) []Candidate {
	s := newSession(in, r)
	if len(s.parts) == 0 {
		return nil
	}
	tries := r.Tries
	if tries <= 0 {
		tries = 300
	}
	return s.run(tries, func(i int) (Candidate, bool) {
		rnd := newRand(in.Seed, "grow", string(r.Kind), strconv.Itoa(i))
		bars := s.length(rnd)
		d := s.start(bars, rnd)
		return s.develop(d, rnd, i)
	})
}

// run makes versions on every processor; the order of the results never
// depends on which finished first. Repeats are dropped.
func (s *session) run(tries int, one func(i int) (Candidate, bool)) []Candidate {
	out := make([]Candidate, tries)
	ok := make([]bool, tries)
	workers := max(1, runtime.GOMAXPROCS(0))
	var wg sync.WaitGroup
	for w := range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := w; i < tries; i += workers {
				out[i], ok[i] = one(i)
			}
		}()
	}
	wg.Wait()
	seen := map[uint64]bool{}
	var kept []Candidate
	for i := range out {
		if !ok[i] {
			continue
		}
		key := out[i].sig.key()
		if seen[key] {
			continue
		}
		seen[key] = true
		kept = append(kept, out[i])
	}
	return kept
}

// FromBlocks reads an existing stretch (a stored print) back into a version
// that Mutate and Cross can work on. It is read on the four-bar grid, so finer
// cuts and long-sound positions are not kept.
func FromBlocks(in Input, r Recipe, blocks []arrange.Block) Candidate {
	s := newSession(in, r)
	d := s.newDraft(r.Bars)
	s.read(d, blocks, r.From)
	d.phraseMoves(blocks, r.From)
	s.enforce(d)
	if c, ok := s.finish(d, in.Seed); ok {
		return c
	}
	// It doesn't hold up as it is: keep the draft, so a child can still be made.
	out := Candidate{Blocks: blocks, From: r.From, Bars: d.bars, Moves: []string{}, Fit: 1, draft: d}
	out.sig = s.signature(blocks, d.bars, out.Moves)
	out.Features = s.features(out.sig, blocks)
	return out
}

// Mutate makes a child of a version: amount 0..1 says how wild. in and r are
// the ones it was made with.
func Mutate(in Input, r Recipe, c Candidate, amount float64, seed int64) Candidate {
	in.Seed = seed
	r.From, r.Bars = c.From, c.Bars
	if c.draft == nil {
		c = FromBlocks(in, r, c.Blocks)
	}
	s := newSession(in, r)
	rnd := newRand(seed, "mutate")
	d := c.draft.clone(s)
	d.said = nil
	want := 1 + int(math.Round(clamp(amount, 0, 1)*5))
	s.change(d, rnd, want, amount > 0.5)
	out, ok := s.finish(d, seed)
	if !ok {
		return c
	}
	return out
}

// Cross makes a child that takes stretches, sounds and moves from both
// parents, which must come from the same Input and Recipe.
func Cross(in Input, r Recipe, a, b Candidate, seed int64) Candidate {
	in.Seed = seed
	r.From, r.Bars = a.From, a.Bars
	if a.draft == nil {
		a = FromBlocks(in, r, a.Blocks)
	}
	if b.draft == nil {
		rb := r
		rb.From, rb.Bars = b.From, b.Bars
		b = FromBlocks(in, rb, b.Blocks)
	}
	s := newSession(in, r)
	rnd := newRand(seed, "cross")
	d := a.draft.clone(s)
	d.said = nil
	other := b.draft
	n := d.Phrases()
	// Stretches of one or two phrases, taking turns, so both are heard.
	step := 1
	if n >= 6 {
		step = 2
	}
	first := rnd.IntN(2)
	for p := range n {
		if (p/step+first)%2 == 0 || other.Phrases() == 0 {
			continue
		}
		q := p % other.Phrases()
		for i := range d.cells {
			if i < len(other.cells) {
				d.cells[i][p] = other.cells[i][q].clone()
			}
		}
	}
	// And one sound keeps the other parent's life all the way through.
	if len(d.cells) > 1 && other.Phrases() > 0 {
		i := rnd.IntN(len(d.cells))
		for p := range n {
			d.cells[i][p] = other.cells[i][p%other.Phrases()].clone()
		}
	}
	s.enforce(d)
	d.said = append(d.said, said{name: "cross", line: "Some of each parent.", weight: 1})
	for _, m := range a.Moves {
		d.used(m)
	}
	out, ok := s.finish(d, seed)
	if !ok {
		return a
	}
	return out
}

// session is what one call works from. It is read-only once made.
type session struct {
	in     Input
	r      Recipe
	parts  []partInfo
	check  *floor.Checker
	sings  map[string]bool // sources with a melody that could clash
	pairs  sync.Map        // [2]place → bool
	fixed  []arrange.Block // locked blocks in or across the stretch
	before []arrange.Block // what plays before From
	moves  []MoveDef
	// context is the last phrase that sounded before From.
	context []Cell
	level   float64 // how much was playing lately (signature energy)
	trailed bool    // the piece had gone quiet before From
}

func newSession(in Input, r Recipe) *session {
	if r.Bars <= 0 {
		r.Bars = 16
	}
	r.From = math.Max(0, r.From)
	s := &session{in: in, r: r}
	score := in.Score
	score.Blocks = nil
	s.check = floor.NewChecker(score, in.Tracks)
	s.sings = map[string]bool{}
	for _, src := range in.Score.Sources {
		s.sings[src.ID] = src.Role == arrange.RoleLeadVocal || src.Role == arrange.RoleBackingVocal || src.Role == arrange.RoleLead
		if !slices.Contains(in.Without, src.ID) {
			s.parts = append(s.parts, partOf(src, in))
		}
	}
	for _, b := range in.Score.Blocks {
		locked := slices.Contains(in.Locks, b.ID) || slices.Contains(in.Locks, b.Source)
		if locked && b.Bar+b.Bars > r.From+1e-9 {
			s.fixed = append(s.fixed, b)
		}
		if b.Bar < r.From-1e-9 {
			b.Bars = math.Min(b.Bars, r.From-b.Bar)
			s.before = append(s.before, b)
		}
	}
	s.readContext()
	s.moves = library(in, r)
	if r.Hold && r.Kind != KindLeap && len(s.before) > 0 {
		back := &session{in: s.in, r: s.r, parts: s.parts}
		back.r.From = math.Max(0, r.From-16)
		g := back.signature(s.before, r.From-back.r.From, nil)
		for _, e := range g.energy {
			s.level += float64(e) / float64(len(g.energy))
		}
	}
	return s
}

// length picks how long one version is.
func (s *session) length(rnd *rand.Rand) float64 {
	if len(s.r.Lengths) > 0 {
		return s.r.Lengths[rnd.IntN(len(s.r.Lengths))]
	}
	return s.r.Bars
}
