// Package breed crosses two prints (SPEC "The wall"): a child takes sections,
// sounds and moves from both parents, and every block remembers whom it came
// from. Pure and seeded: the same parents, seed and mutation give the same
// child. It works in bars; the caller has already counted both parents in the
// child's tempo, and has the craft floor's say afterwards.
//
// Where it came from is written into the IDs, so it survives editing and
// saving: a block ends in "~a" or "~b" (plus "x" when mutation then changed
// it), and a move's ID starts with "a", "b" or "x" (born of mutation).
package breed

import (
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"

	"toolbox/core/arrange"
)

// DrumMark keeps drum-pattern blocks recognisable to the pattern engine.
const DrumMark = "-dr"

// Parent is a print to breed from, counted in the child's tempo.
type Parent struct {
	ID       string
	Bars     float64
	Blocks   []arrange.Block
	Sections []arrange.Section
}

// Source is what a block plays.
type Source struct {
	Group string
	Role  arrange.Role
	// Bars is the file's length in the child's bars (0 = a one-shot).
	Bars float64
}

// Options are one child's.
type Options struct {
	ID       string // the child's ID, which its block IDs begin with
	Seed     int64
	Mutation int // 0..100
}

// Child is what came of it.
type Child struct {
	Blocks   []arrange.Block
	Sections []arrange.Section
	Bars     float64
	// Changes is how many mutations were made.
	Changes int
}

// Origin reads a block's ID: "a", "b" or "" (not bred), and whether mutation
// then changed it.
func Origin(id string) (side string, wild bool) {
	i := strings.LastIndexByte(id, '~')
	if i < 0 || i+1 >= len(id) {
		return "", false
	}
	tag := id[i+1:]
	if tag[0] != 'a' && tag[0] != 'b' {
		return "", false
	}
	return tag[:1], strings.HasSuffix(tag, "x")
}

// Class is the lane a role plays in: what can be swapped for what.
func Class(r arrange.Role) string {
	switch r {
	case arrange.RoleLeadVocal, arrange.RoleBackingVocal:
		return "voice"
	case arrange.RoleDrums:
		return "drums"
	case arrange.RoleBass:
		return "bass"
	case arrange.RoleFullMix, arrange.RoleInstrumental:
		return "mix"
	case arrange.RoleOneShot, arrange.RoleFX:
		return "extra"
	}
	return "music"
}

var classes = []string{"drums", "bass", "music", "voice", "mix"}

// part is one section of a parent, its blocks counted from its own start.
type part struct {
	name   string
	bars   float64
	blocks []arrange.Block
	side   int
}

func cut(p Parent, side int) []part {
	secs := p.Sections
	if len(secs) == 0 {
		for at := 0.0; at < p.Bars-1e-6; at += 8 {
			secs = append(secs, arrange.Section{Name: fmt.Sprintf("Bar %d", int(at)+1), Bar: at, Bars: math.Min(8, p.Bars-at)})
		}
	}
	var out []part
	for _, s := range secs {
		q := part{name: s.Name, bars: s.Bars, side: side}
		for _, b := range p.Blocks {
			from, to := math.Max(b.Bar, s.Bar), math.Min(b.Bar+b.Bars, s.Bar+s.Bars)
			if to-from < 1.0/8-1e-9 {
				continue
			}
			q.blocks = append(q.blocks, window(b, from-b.Bar, to-from, from-s.Bar))
		}
		if q.bars > 0 {
			out = append(out, q)
		}
	}
	return out
}

// window is n bars of a block starting d bars into it, placed at `at`.
func window(b arrange.Block, d, n, at float64) arrange.Block {
	c := clone(b)
	c.Bar, c.Bars = at, n
	if d > 1e-9 {
		speed := b.Speed
		if speed <= 0 {
			speed = 1
		}
		loop := b.LoopBars
		if b.Loop && loop > 0 {
			// a loop keeps its stretch; only whole passes can be skipped
			if r := math.Mod(d*speed, loop); r > 1e-6 && loop-r > 1e-6 && loop-r >= n*speed {
				c.Offset, c.Loop, c.LoopBars = b.Offset+r, false, 0
			}
		} else {
			c.Offset = b.Offset + d*speed
		}
		c.FadeIn = 0
	}
	var moves []arrange.Move
	for _, m := range b.Moves {
		from, to := math.Max(m.At, d), math.Min(m.At+m.Bars, d+n)
		if to-from > 1e-6 {
			m.At, m.Bars = from-d, to-from
			moves = append(moves, m)
		}
	}
	c.Moves = moves
	if c.Moves == nil {
		c.Moves = []arrange.Move{}
	}
	c.Gain, c.Bloom = shiftCurve(b.Gain, d, n), shiftCurve(b.Bloom, d, n)
	return c
}

func shiftCurve(c []arrange.CurvePoint, d, n float64) []arrange.CurvePoint {
	out := []arrange.CurvePoint{}
	for _, p := range c {
		p.At = math.Max(0, math.Min(n, p.At-d))
		out = append(out, p)
	}
	return out
}

func clone(b arrange.Block) arrange.Block {
	b.Moves = slices.Clone(b.Moves)
	for i := range b.Moves {
		p := map[string]float64{}
		for k, v := range b.Moves[i].Params {
			p[k] = v
		}
		b.Moves[i].Params = p
	}
	if b.Moves == nil {
		b.Moves = []arrange.Move{}
	}
	b.Effects = append([]arrange.EffectUse{}, b.Effects...)
	b.Gain = append([]arrange.CurvePoint{}, b.Gain...)
	b.Bloom = append([]arrange.CurvePoint{}, b.Bloom...)
	b.OnPurpose = append([]arrange.Promise{}, b.OnPurpose...)
	return b
}

type maker struct {
	rng   *rand.Rand
	src   map[string]Source
	o     Options
	sides [2][]part
	out   []part // the child's sections, in order
	n     int    // blocks made
	moves int
	wild  int
}

// tag marks where a block came from and gives it the child's ID.
func (m *maker) tag(b *arrange.Block, side int) {
	m.n++
	mark := "-"
	if strings.Contains(b.ID, DrumMark) {
		mark = DrumMark
	}
	b.ID = fmt.Sprintf("%s%s%d~%c", m.o.ID, mark, m.n, 'a'+side)
	for i := range b.Moves {
		m.moves++
		b.Moves[i].ID = fmt.Sprintf("%c%d", 'a'+side, m.moves)
	}
}

func altered(b *arrange.Block) {
	if side, wild := Origin(b.ID); side != "" && !wild {
		b.ID += "x"
	}
}

func (m *maker) class(b arrange.Block) string { return Class(m.src[b.Source].Role) }

func side(b arrange.Block) int {
	if s, _ := Origin(b.ID); s == "b" {
		return 1
	}
	return 0
}

// take copies a parent's section into the child.
func (m *maker) take(p part) part {
	q := part{name: p.name, bars: p.bars, side: p.side}
	for _, b := range p.blocks {
		c := clone(b)
		m.tag(&c, p.side)
		q.blocks = append(q.blocks, c)
	}
	return q
}

// swap replaces one lane of a child's section with the other parent's sound in
// that lane. It reports whether there was one to take.
func (m *maker) swap(k int, class string) bool {
	q := &m.out[k]
	from := 1 - q.side
	donors := m.sides[from]
	if len(donors) == 0 {
		return false
	}
	// the matching moment of the other parent, or the nearest that has the lane
	at := k * len(donors) / max(1, len(m.out))
	for d := range len(donors) {
		p := donors[(at+d)%len(donors)]
		var lane []arrange.Block
		for _, b := range p.blocks {
			if m.class(b) == class && !b.Muted {
				lane = append(lane, b)
			}
		}
		if len(lane) == 0 {
			continue
		}
		q.blocks = slices.DeleteFunc(q.blocks, func(b arrange.Block) bool {
			c := m.class(b)
			// a whole mix would play over the stem that comes in
			return c == class || (c == "mix" && class != "extra")
		})
		for base := 0.0; base < q.bars-1e-6; base += p.bars {
			for _, b := range lane {
				bar := base + b.Bar
				if bar >= q.bars-1.0/8 {
					continue
				}
				c := window(b, 0, math.Min(b.Bars, q.bars-bar), bar)
				c.ID = b.ID
				m.tag(&c, from)
				q.blocks = append(q.blocks, c)
			}
		}
		return true
	}
	return false
}

// lanes are the classes a parent has to give.
func (m *maker) lanes(side int) []string {
	var out []string
	for _, c := range classes {
		if slices.ContainsFunc(m.sides[side], func(p part) bool {
			return slices.ContainsFunc(p.blocks, func(b arrange.Block) bool { return m.class(b) == c })
		}) {
			out = append(out, c)
		}
	}
	return out
}

type trick struct {
	move         arrange.Move
	effect       *arrange.EffectUse
	from, length float64 // shares of the block it sat on
}

func (m *maker) tricks(side int) []trick {
	var out []trick
	for _, p := range m.sides[side] {
		for _, b := range p.blocks {
			if b.Bars <= 0 {
				continue
			}
			for _, mv := range b.Moves {
				out = append(out, trick{move: mv, from: mv.At / b.Bars, length: mv.Bars / b.Bars})
			}
			for i := range b.Effects {
				out = append(out, trick{effect: &b.Effects[i], from: 0, length: 1})
			}
		}
	}
	return out
}

// graft puts one of a parent's moves on a block of the child that came from the
// other parent (or any block, if there's none).
func (m *maker) graft(from int, t trick) {
	var at, any [][2]int
	for k := range m.out {
		for i, b := range m.out[k].blocks {
			if t.effect != nil && len(b.Effects) > 0 {
				continue
			}
			any = append(any, [2]int{k, i})
			if side(b) != from {
				at = append(at, [2]int{k, i})
			}
		}
	}
	if len(at) == 0 {
		at = any
	}
	if len(at) == 0 {
		return
	}
	x := at[m.rng.IntN(len(at))]
	b := &m.out[x[0]].blocks[x[1]]
	m.moves++
	id := fmt.Sprintf("%c%d", 'a'+from, m.moves)
	if t.effect != nil {
		e := *t.effect
		e.ID = id
		b.Effects = append(b.Effects, e)
		return
	}
	mv := t.move
	mv.ID, mv.Seed = id, m.o.Seed
	mv.Bars = math.Max(1.0/8, math.Min(b.Bars, math.Max(math.Min(mv.Bars, b.Bars), 0.25)))
	mv.At = math.Max(0, math.Min(b.Bars-mv.Bars, math.Round(t.from*b.Bars*4)/4))
	p := map[string]float64{}
	for k, v := range t.move.Params {
		p[k] = v
	}
	mv.Params = p
	b.Moves = append(b.Moves, mv)
}

// born are the moves mutation may invent.
var born = []struct {
	kind         arrange.MoveKind
	bars, amount float64
	params       map[string]float64
	end          bool // sits at the end of its block
}{
	{arrange.MoveStutter, 0.5, 1, map[string]float64{"div": 16}, true},
	{arrange.MoveStutter, 1, 1, map[string]float64{"div": 8}, true},
	{arrange.MoveChop, 2, 1, map[string]float64{}, false},
	{arrange.MoveEchoOut, 1, 0.8, map[string]float64{}, true},
	{arrange.MoveReverseTail, 1, 1, map[string]float64{}, false},
	{arrange.MoveFilterBuild, 4, 1, map[string]float64{"from": 0.12, "to": 0.5}, false},
	{arrange.MoveFilterBuild, 4, 1, map[string]float64{"from": 0.5, "to": 0.88}, true},
	{arrange.MoveTapeStop, 0.5, 1, map[string]float64{}, true},
	{arrange.MoveGate, 2, 1, map[string]float64{"div": 8}, false},
	{arrange.MoveCallResponse, 4, 1, map[string]float64{"phase": 1}, false},
	{arrange.MoveDropOut, 1, 1, map[string]float64{}, true},
}

// any picks a block of the child.
func (m *maker) any(ok func(arrange.Block) bool) *arrange.Block {
	var at [][2]int
	for k := range m.out {
		for i, b := range m.out[k].blocks {
			if ok == nil || ok(b) {
				at = append(at, [2]int{k, i})
			}
		}
	}
	if len(at) == 0 {
		return nil
	}
	x := at[m.rng.IntN(len(at))]
	return &m.out[x[0]].blocks[x[1]]
}

// mutate makes one change nobody's parent made.
func (m *maker) mutate() {
	switch m.rng.IntN(7) {
	case 0: // two sections change places
		if len(m.out) < 2 {
			return
		}
		i := m.rng.IntN(len(m.out))
		j := (i + 1 + m.rng.IntN(len(m.out)-1)) % len(m.out)
		m.out[i], m.out[j] = m.out[j], m.out[i]
	case 1: // a part reads somewhere else in its song
		b := m.any(func(b arrange.Block) bool { s := m.src[b.Source]; return s.Bars > b.Bars+4 && Class(s.Role) != "extra" })
		if b == nil {
			return
		}
		room := m.src[b.Source].Bars - math.Max(b.Bars, b.LoopBars)
		b.Offset = math.Max(0, math.Floor(m.rng.Float64()*room/4)*4)
		altered(b)
	case 2, 3: // a new trick
		b := m.any(func(b arrange.Block) bool { return b.Bars >= 0.5 && Class(m.src[b.Source].Role) != "extra" })
		if b == nil {
			return
		}
		t := born[m.rng.IntN(len(born))]
		if Class(m.src[b.Source].Role) == "voice" && (t.kind == arrange.MoveChop || t.kind == arrange.MoveGate || t.kind == arrange.MoveDropOut) {
			t = born[3]
		}
		n := math.Min(t.bars, b.Bars)
		at := 0.0
		if t.end {
			at = b.Bars - n
		}
		p := map[string]float64{}
		for k, v := range t.params {
			p[k] = v
		}
		m.moves++
		b.Moves = append(b.Moves, arrange.Move{ID: fmt.Sprintf("x%d", m.moves), Kind: t.kind, At: at, Bars: n, Amount: t.amount, Params: p, Seed: m.o.Seed + int64(m.moves)})
		altered(b)
	case 4: // somebody leaves a section
		k := m.rng.IntN(len(m.out))
		if len(m.out[k].blocks) < 3 {
			return
		}
		i := m.rng.IntN(len(m.out[k].blocks))
		m.out[k].blocks = slices.Delete(m.out[k].blocks, i, i+1)
	case 5: // a section plays for half as long, or twice
		k := m.rng.IntN(len(m.out))
		q := &m.out[k]
		if q.bars >= 8 && m.rng.IntN(2) == 0 {
			q.bars /= 2
			var keep []arrange.Block
			for _, b := range q.blocks {
				if b.Bar < q.bars-1.0/8 {
					keep = append(keep, window(b, 0, math.Min(b.Bars, q.bars-b.Bar), b.Bar))
					keep[len(keep)-1].ID = b.ID
				}
			}
			q.blocks = keep
		} else if q.bars <= 8 {
			more := []arrange.Block{}
			for _, b := range q.blocks {
				c := clone(b)
				c.Bar += q.bars
				m.tag(&c, side(b))
				more = append(more, c)
			}
			q.bars *= 2
			q.blocks = append(q.blocks, more...)
		}
	case 6: // another sound crosses over
		c := classes[m.rng.IntN(len(classes))]
		m.swap(m.rng.IntN(len(m.out)), c)
	}
	m.wild++
}

// Cross makes one child.
func Cross(a, b Parent, src map[string]Source, o Options) Child {
	m := &maker{rng: rand.New(rand.NewPCG(uint64(o.Seed), hash(a.ID, b.ID, o.ID))), src: src, o: o}
	m.sides = [2][]part{cut(a, 0), cut(b, 1)}
	wild := math.Max(0, math.Min(100, float64(o.Mutation))) / 100
	na, nb := len(m.sides[0]), len(m.sides[1])
	if na == 0 || nb == 0 {
		return Child{Blocks: []arrange.Block{}, Sections: []arrange.Section{}}
	}
	// The shape: turns about, starting with either.
	n := max(3, min(6, (na+nb+1)/2))
	first := m.rng.IntN(2)
	donor := make([]int, n)
	for k := range donor {
		donor[k] = (first + k) % 2
		if k > 1 && k < n-1 && m.rng.Float64() < wild*0.5 {
			donor[k] = m.rng.IntN(2)
		}
	}
	for k, s := range donor {
		parts := m.sides[s]
		i := (k*(len(parts)-1) + (n-1)/2) / max(1, n-1)
		if m.rng.Float64() < 0.25+wild*0.5 {
			i = m.rng.IntN(len(parts))
		}
		m.out = append(m.out, m.take(parts[i]))
	}
	// Sounds cross over: at least one each way.
	for from := range 2 {
		var slots []int
		for k, s := range donor {
			if s != from {
				slots = append(slots, k)
			}
		}
		if len(slots) == 0 {
			continue
		}
		lanes := m.lanes(from)
		swaps := 1
		if m.rng.Float64() < wild {
			swaps++
		}
		done := 0
		for _, i := range m.rng.Perm(len(lanes)) {
			if done == swaps {
				break
			}
			if m.swap(slots[m.rng.IntN(len(slots))], lanes[i]) {
				done++
			}
		}
	}
	// Moves cross over: each parent lends one to the other's material.
	for from := range 2 {
		if t := m.tricks(from); len(t) > 0 {
			lent := 1 + int(wild*2*m.rng.Float64())
			for range lent {
				m.graft(from, t[m.rng.IntN(len(t))])
			}
		}
	}
	for range int(math.Round(wild * 10)) {
		m.mutate()
	}
	return m.write()
}

// write lays the sections out end to end.
func (m *maker) write() Child {
	c := Child{Blocks: []arrange.Block{}, Sections: []arrange.Section{}, Changes: m.wild}
	for k, q := range m.out {
		id := fmt.Sprintf("s%d", k+1)
		c.Sections = append(c.Sections, arrange.Section{ID: id, Name: q.name, Bar: c.Bars, Bars: q.bars})
		var placed []arrange.Block
		for _, b := range q.blocks {
			// one source doesn't play over itself
			if slices.ContainsFunc(placed, func(x arrange.Block) bool {
				return x.Source == b.Source && m.src[x.Source].Bars > 0 && x.Bar < b.Bar+b.Bars-1e-6 && x.Bar+x.Bars > b.Bar+1e-6
			}) {
				continue
			}
			placed = append(placed, b)
		}
		for _, b := range placed {
			b.Bar += c.Bars
			b.Section = id
			c.Blocks = append(c.Blocks, b)
		}
		c.Bars += q.bars
	}
	return c
}

func hash(parts ...string) uint64 {
	h := uint64(1469598103934665603)
	for _, p := range parts {
		for i := range len(p) {
			h = (h ^ uint64(p[i])) * 1099511628211
		}
		h = (h ^ 0xff) * 1099511628211
	}
	return h
}
