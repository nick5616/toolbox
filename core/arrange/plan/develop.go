package plan

import (
	"math"
	"math/rand/v2"
	"slices"
	"sort"

	"toolbox/core/arrange"
)

// bad is what is wrong with a draft, counted so a move can be refused for
// making it worse.
type bad struct{ lost, silent, everything int }

func (d *Draft) judge() (bad, []arrange.Block) {
	blocks, lost := d.write()
	b := bad{lost: lost}
	for p := range d.Phrases() {
		a := d.s.r.From + float64(p)*PhraseBars
		z := a + d.phraseLen(p)
		heard := d.silent[p]
		for _, x := range blocks {
			if x.Loop && x.Bar < z-1 && x.Bar+x.Bars > a+1 {
				heard = true
				break
			}
		}
		if !heard {
			b.silent++
		}
		if d.s.r.Abrupt || d.s.r.Kind == KindLeap {
			continue
		}
		union, changed := 0, 0
		for i := range d.cells {
			if !d.loop(i) {
				continue
			}
			was, is := d.prev(i, p).On, d.cells[i][p].On && d.cells[i][p].Early == 0
			if was || is {
				union++
				if was != is {
					changed++
				}
			}
		}
		if union >= 3 && changed == union {
			b.everything++
		}
	}
	return b, blocks
}

func worse(a, b bad) bool {
	return a.lost > b.lost || a.silent > b.silent || a.everything > b.everything
}

func family(k Kind) Family {
	switch k {
	case KindStay:
		return Slow
	case KindTurn:
		return Change | Slow
	case KindLeap:
		return Wild | Change
	}
	return Slow | Change | Wild
}

// draw picks a move of a family, by how often each is tried.
func (s *session) draw(r *rand.Rand, f Family) *MoveDef {
	total := 0.0
	for i := range s.moves {
		if s.moves[i].Family&f != 0 {
			total += s.moves[i].Often
		}
	}
	x := r.Float64() * total
	for i := range s.moves {
		if s.moves[i].Family&f != 0 {
			if x -= s.moves[i].Often; x <= 0 {
				return &s.moves[i]
			}
		}
	}
	return nil
}

// apply makes one move if it can be made without breaking anything.
func (s *session) apply(d *Draft, r *rand.Rand, m *MoveDef, now *bad) bool {
	next := d.clone(s)
	say, ok := m.Apply(next, r)
	if !ok {
		return false
	}
	s.enforce(next)
	after, _ := next.judge()
	if worse(after, *now) {
		return false
	}
	next.used(m.Name)
	next.said = append(next.said, said{m.Name, say, m.Say + r.Float64()})
	*d, *now = *next, after
	return true
}

// change makes up to want moves. The first one is of the kind asked for; a
// wild one is preferred when wild is set.
func (s *session) change(d *Draft, r *rand.Rand, want int, wild bool) {
	now, _ := d.judge()
	f := family(s.r.Kind)
	first := f
	switch s.r.Kind {
	case KindTurn:
		first = Change
	case KindLeap:
		first = Wild
	}
	if wild {
		first = Wild
	}
	made := 0
	for try := 0; try < want*4 && made < want; try++ {
		fam := f
		if made == 0 {
			fam = first
		}
		m := s.draw(r, fam)
		if m == nil {
			break
		}
		if made == 0 && s.r.Kind == KindTurn && m.Name == "bloom" {
			continue // a turn is more than a slow change
		}
		if s.apply(d, r, m, &now) {
			made++
		}
	}
}

// develop takes a starting draft, makes its moves and writes it out.
func (s *session) develop(d *Draft, r *rand.Rand, i int) (Candidate, bool) {
	lo, hi := s.r.MinMoves, s.r.MaxMoves
	if lo <= 0 {
		lo = 1
		if d.bars > 32 {
			lo = int(d.bars / 24)
		}
	}
	if hi <= 0 {
		hi = max(lo, 2+int(d.bars/12))
	}
	want := lo + r.IntN(max(1, hi-lo+1))
	s.change(d, r, want, false)
	// The one-shots mark a line now and then.
	for k := range d.cells {
		if d.loop(k) || !d.Free(k) || r.Float64() > 0.3 {
			continue
		}
		d.cells[k][r.IntN(d.Phrases())].On = true
	}
	if s.r.End {
		s.ending(d, r)
	}
	return s.finish(d, s.in.Seed*1000+int64(i))
}

// finish writes a draft out as a version, or says it isn't one.
func (s *session) finish(d *Draft, seed int64) (Candidate, bool) {
	s.enforce(d)
	b, blocks := d.judge()
	if b.silent > 0 {
		return Candidate{}, false
	}
	if !s.kindHolds(d) {
		return Candidate{}, false
	}
	c := Candidate{Blocks: blocks, From: s.r.From, Bars: d.bars, Kind: s.r.Kind, Moves: slices.Clone(d.names), Seed: seed, draft: d, Fit: 1}
	if c.Moves == nil {
		c.Moves = []string{}
	}
	c.sig = s.signature(blocks, d.bars, c.Moves)
	c.Features = s.features(c.sig, blocks)
	c.Fit = s.fit(d, c.sig) * s.holds(c.sig)
	c.Reason = s.reason(d)
	return c, true
}

// kindHolds checks the version is the kind of change that was asked for.
func (s *session) kindHolds(d *Draft) bool {
	switch s.r.Kind {
	case KindStay:
		// Nothing comes or goes, and yet it moves.
		if s.quiet() {
			return true
		}
		for i := range d.cells {
			for p := range d.cells[i] {
				c := d.cells[i][p]
				if d.loop(i) && d.Free(i) && (c.On != d.s.context[i].On || c.Stage != "" || c.Speed != 0 && c.Speed != d.s.context[i].Speed) {
					return false
				}
			}
		}
		return d.moving()
	case KindTurn, KindLeap:
		changed := false
		for i := range d.cells {
			for p := range d.cells[i] {
				c, was := d.cells[i][p], d.s.context[i]
				if c.On != was.On && d.loop(i) || c.On && (c.Stage != was.Stage || c.Speed != was.Speed || c.Jump != 0 || len(c.Moves) > 0) {
					changed = true
				}
			}
		}
		if s.r.Kind == KindTurn {
			return changed
		}
		return changed && slices.ContainsFunc(d.said, func(x said) bool {
			return slices.ContainsFunc(s.moves, func(m MoveDef) bool { return m.Name == x.name && m.Family&Wild != 0 })
		})
	}
	return true
}

// quiet says nothing was playing to stay with.
func (s *session) quiet() bool {
	return !slices.ContainsFunc(s.context, func(c Cell) bool { return c.On })
}

func (d *Draft) moving() bool {
	for i := range d.cells {
		if !d.loop(i) {
			continue
		}
		was := d.s.context[i]
		for _, c := range d.cells[i] {
			if c.On && (math.Abs(c.Bloom-was.Bloom) > 0.24 || math.Abs(c.BloomTo-was.Bloom) > 0.24 || math.Abs(c.GainTo-was.Gain) > 1 || len(c.Moves) > 0) {
				return true
			}
		}
	}
	return false
}

// ending finishes the piece, one of several ways.
func (s *session) ending(d *Draft, r *rand.Rand) {
	n := d.Phrases()
	last := n - 1
	now, _ := d.judge()
	ways := []MoveDef{
		{Name: "end-fade", Say: 20, Apply: func(d *Draft, r *rand.Rand) (string, bool) {
			from := max(0, last-r.IntN(2))
			span := float64(n - from)
			for i := range d.cells {
				for p := from; p < n; p++ {
					c := &d.cells[i][p]
					c.Gain, c.GainTo = c.Gain-30*float64(p-from)/span, c.GainTo-30*float64(p-from+1)/span
				}
				d.cells[i][last].FadeOut = 2
			}
			return "It fades. No fuss.", true
		}},
		{Name: "end-one", Say: 20, Apply: func(d *Draft, r *rand.Rand) (string, bool) {
			keep := d.playing(r, last, nil)
			if keep < 0 {
				return "", false
			}
			for i := range d.cells {
				if i != keep && d.Free(i) {
					d.cells[i][last].On = false
				}
			}
			d.cells[keep][last].FadeOut = 1
			return upper(d.Name(keep)) + " " + verb(d.Name(keep), "gets", "get") + " the last word.", true
		}},
		{Name: "end-echo", Say: 20, Apply: func(d *Draft, r *rand.Rand) (string, bool) {
			done := false
			for i := range d.cells {
				if d.loop(i) && d.cells[i][last].On && d.Shapeable(i) {
					d.cells[i][last].Moves = []CellMove{{Kind: arrange.MoveEchoOut, At: d.phraseLen(last) - 1, Bars: 1, Amount: 0.8}}
					done = true
				}
			}
			return "It stops and the echo doesn't.", done
		}},
		{Name: "end-roots", Say: 20, Apply: func(d *Draft, r *rand.Rand) (string, bool) {
			done := false
			for i := range d.cells {
				c := &d.cells[i][last]
				if d.loop(i) && c.On && d.Shapeable(i) && len(d.s.parts[i].stages) > 0 {
					st := d.s.parts[i].stages
					c.Stage, done = st[min(1, len(st)-1)], true
					c.FadeOut = math.Min(4, d.phraseLen(last))
				}
			}
			return "Only the shadows stay for the end.", done
		}},
		{Name: "end-seed", Say: 20, Apply: func(d *Draft, r *rand.Rand) (string, bool) {
			done := false
			for i := range d.cells {
				c := &d.cells[i][last]
				if d.loop(i) && c.On && d.Shapeable(i) && d.Class(i) != ClassSung {
					c.Bloom, c.BloomTo, c.Stage, done = math.Min(c.Bloom, 2), 0, "", true
					c.FadeOut = 1
				}
			}
			return "It comes down to one note.", done
		}},
		{Name: "end-stop", Say: 20, Apply: func(d *Draft, r *rand.Rand) (string, bool) {
			done := false
			for i := range d.cells {
				if d.loop(i) && d.cells[i][last].On && d.Shapeable(i) {
					n := d.phraseLen(last)
					d.cells[i][last].Moves = []CellMove{{Kind: arrange.MoveTapeStop, At: n - 1, Bars: 1, Amount: 1}}
					done = true
				}
			}
			return "Somebody pulls the plug.", done
		}},
	}
	for try := 0; try < 6; try++ {
		if s.apply(d, r, &ways[r.IntN(len(ways))], &now) {
			return
		}
	}
}

// fit is how close a version stays to the stroke.
func (s *session) fit(d *Draft, g *signature) float64 {
	if len(s.in.Stroke) == 0 {
		return 1
	}
	loops := 0
	for _, p := range s.parts {
		if p.class != ClassHit {
			loops++
		}
	}
	miss, n := 0.0, 0
	for bar := range g.bars {
		h, _, ok := strokeAt(s.in.Stroke, s.r.From+float64(bar)+0.5)
		if !ok {
			continue
		}
		on, bloom := 0.0, 0.0
		for i := range g.parts {
			j := bar*g.parts + i
			if g.on[j] && s.parts[i].class != ClassHit {
				on++
				bloom += float64(g.bloom[j])
			}
		}
		share := 0.0
		if loops > 1 {
			share = math.Max(0, on-1) / float64(loops-1)
		}
		if on > 0 {
			bloom /= on
		}
		miss += 0.6*math.Abs(share-h) + 0.4*math.Abs(bloom-(0.3+0.6*h))
		n++
	}
	if n == 0 {
		return 1
	}
	return math.Max(0, 1-1.6*miss/float64(n))
}

// holds is how close a version stays to the level already playing.
func (s *session) holds(g *signature) float64 {
	if s.level <= 0 || g.bars == 0 {
		return 1
	}
	miss := 0.0
	for from := 0; from < g.bars; from += 4 {
		to := min(g.bars, from+4)
		miss += math.Abs(mean32(g.energy[from:to])-s.level) * float64(to-from)
	}
	return math.Max(0, 1-3*miss/float64(g.bars)/s.level)
}

func mean32(v []float32) float64 {
	t := 0.0
	for _, x := range v {
		t += float64(x)
	}
	return t / float64(max(1, len(v)))
}

// reason is the version's one sentence: its biggest change.
func (s *session) reason(d *Draft) string {
	if len(d.said) > 0 {
		x := slices.Clone(d.said)
		sort.SliceStable(x, func(i, j int) bool { return x[i].weight > x[j].weight })
		return x[0].line
	}
	if s.quiet() {
		return "A beginning."
	}
	return "More of this, not quite the same."
}
