package dares

import (
	"fmt"
	"math"
	"slices"
	"sort"

	"toolbox/core/arrange"
)

// A sheet is a working copy of the piece that a dare writes on.

const eps = 1e-6

type sheet struct {
	in     Input
	blocks []arrange.Block
	bars   float64
	n      int
	// what the dare says about itself
	card, aside string
	listen      float64
	fit         float64
}

func copyBlock(b arrange.Block) arrange.Block {
	b.Gain = slices.Clone(b.Gain)
	b.Bloom = slices.Clone(b.Bloom)
	b.Moves = slices.Clone(b.Moves)
	b.Effects = slices.Clone(b.Effects)
	b.OnPurpose = slices.Clone(b.OnPurpose)
	return b
}

func newSheet(in Input) *sheet {
	s := &sheet{in: in, bars: in.Bars, fit: 0.5}
	for _, b := range in.Blocks {
		s.blocks = append(s.blocks, copyBlock(b))
	}
	return s
}

func (s *sheet) id() string {
	s.n++
	return fmt.Sprintf("d%d-%d", s.in.Seed, s.n)
}

func (s *sheet) part(id string) Part {
	for _, p := range s.in.Parts {
		if p.ID == id {
			return p
		}
	}
	return Part{ID: id, Name: "a sound"}
}

func (s *sheet) name(id string) string { return s.part(id).Name }

func heard(b *arrange.Block) bool { return !b.Muted && b.GainDB > -60 && b.Bars > eps }

// playing are the parts heard anywhere in [from, to), in part order.
func (s *sheet) playing(from, to float64) []string {
	var out []string
	for _, p := range s.in.Parts {
		if s.covered(p.ID, from, to) > 0.25 {
			out = append(out, p.ID)
		}
	}
	return out
}

// covered is how many bars of [from, to) a part is heard in.
func (s *sheet) covered(part string, from, to float64) float64 {
	sum := 0.0
	for i := range s.blocks {
		b := &s.blocks[i]
		if b.Source == part && heard(b) {
			sum += math.Max(0, math.Min(to, b.Bar+b.Bars)-math.Max(from, b.Bar))
		}
	}
	return sum
}

// loops are the parts that repeat (not one-shots) and are heard at all.
func (s *sheet) loops() []string {
	var out []string
	for _, id := range s.playing(0, s.bars) {
		p := s.part(id)
		if p.Bars > 0 && p.Role != arrange.RoleOneShot && p.Role != arrange.RoleFX {
			out = append(out, id)
		}
	}
	return out
}

func (s *sheet) byRole(roles ...arrange.Role) (string, bool) {
	for _, r := range roles {
		for _, id := range s.loops() {
			if s.part(id).Role == r {
				return id, true
			}
		}
	}
	return "", false
}

func (s *sheet) loud(id string) float64 {
	if v, ok := s.in.Loud[id]; ok {
		return v
	}
	return -18
}

// quietest and loudest of the loops.
func (s *sheet) ranked() []string {
	out := s.loops()
	sort.SliceStable(out, func(i, j int) bool { return s.loud(out[i]) < s.loud(out[j]) })
	return out
}

// favourite is the part the piece leans on least: heard the shortest.
func (s *sheet) rarest() (string, bool) {
	best, least := "", math.MaxFloat64
	for _, id := range s.loops() {
		if c := s.covered(id, 0, s.bars); c < least {
			best, least = id, c
		}
	}
	return best, best != ""
}

// phrase rounds down to a four-bar line.
func phrase(bar float64) float64 { return math.Floor(bar/4+eps) * 4 }

// weight is how much is going on in [from, to).
func (s *sheet) weight(from, to float64) float64 {
	w := 0.0
	for i := range s.blocks {
		b := &s.blocks[i]
		if !heard(b) {
			continue
		}
		over := math.Max(0, math.Min(to, b.Bar+b.Bars)-math.Max(from, b.Bar))
		if over <= 0 {
			continue
		}
		v := 1.0 + b.GainDB/24
		if b.Stage != "" {
			v *= 0.5
		} else if len(b.Bloom) > 0 {
			v *= 0.4 + 0.2*valueAt(b.Bloom, from-b.Bar+over/2, 3)
		}
		w += over * math.Max(0.1, v)
	}
	return w / math.Max(eps, to-from)
}

// best is the eight (or fewer) bars with the most going on: the pin if there is one.
func (s *sheet) best(length float64) (float64, float64) {
	length = math.Min(length, s.bars)
	if s.in.Pin >= 0 && s.in.Pin+length <= s.bars+eps {
		return s.in.Pin, s.in.Pin + length
	}
	at, top := 0.0, -1.0
	for a := 0.0; a+length <= s.bars+eps; a += 4 {
		if w := s.weight(a, a+length); w > top+eps {
			at, top = a, w
		}
	}
	return at, at + length
}

func (s *sheet) thinnest(length float64) (float64, float64) {
	length = math.Min(length, s.bars)
	at, low := 0.0, math.MaxFloat64
	for a := length; a+length <= s.bars-length+eps; a += 4 {
		if w := s.weight(a, a+length); w < low-eps {
			at, low = a, w
		}
	}
	return at, at + length
}

func valueAt(c []arrange.CurvePoint, at, none float64) float64 {
	if len(c) == 0 {
		return none
	}
	if at <= c[0].At {
		return c[0].V
	}
	for i := 1; i < len(c); i++ {
		if at <= c[i].At {
			a, z := c[i-1], c[i]
			if z.At <= a.At {
				return z.V
			}
			return a.V + (z.V-a.V)*(at-a.At)/(z.At-a.At)
		}
	}
	return c[len(c)-1].V
}

func side(c []arrange.CurvePoint, from, to float64) []arrange.CurvePoint {
	if len(c) == 0 {
		return []arrange.CurvePoint{}
	}
	out := []arrange.CurvePoint{{At: 0, V: valueAt(c, from, 0)}}
	for _, p := range c {
		if p.At > from && p.At < to {
			out = append(out, arrange.CurvePoint{At: p.At - from, V: p.V})
		}
	}
	return append(out, arrange.CurvePoint{At: to - from, V: valueAt(c, to, 0)})
}

// window keeps only [from, to) (in block bars) of what a block draws.
func window(b arrange.Block, from, to float64) arrange.Block {
	out := copyBlock(b)
	out.Bar, out.Bars = b.Bar+from, to-from
	out.Gain, out.Bloom = side(b.Gain, from, to), side(b.Bloom, from, to)
	out.Moves = []arrange.Move{}
	for _, m := range b.Moves {
		if m.At >= from-eps && m.At < to-eps {
			m.At = math.Max(0, m.At-from)
			m.Bars = math.Min(m.Bars, to-from-m.At)
			out.Moves = append(out.Moves, m)
		}
	}
	out.Effects = []arrange.EffectUse{}
	for _, e := range b.Effects {
		end := b.Bars
		if e.Bars > 0 {
			end = e.At + e.Bars
		}
		if e.At < to-eps && end > from+eps {
			e.At = math.Max(0, e.At-from)
			if e.Bars > 0 {
				e.Bars = math.Min(end, to) - from - e.At
			}
			out.Effects = append(out.Effects, e)
		}
	}
	if from > eps {
		out.FadeIn = 0
	}
	if to < b.Bars-eps {
		out.FadeOut = 0
	}
	return out
}

// cutAt splits block i at a song bar, so both sides sound exactly as before. A
// loop cut in the middle of a pass needs a third piece to finish the pass.
func (s *sheet) cutAt(i int, at float64) {
	b := s.blocks[i]
	x := at - b.Bar
	if x <= eps || x >= b.Bars-eps {
		return
	}
	left := window(b, 0, x)
	speed := b.Speed
	if speed <= 0 {
		speed = 1
	}
	src := s.part(b.Source).Bars
	var rest []arrange.Block
	right := window(b, x, b.Bars)
	right.ID = s.id()
	switch {
	case !b.Loop && !b.Reverse:
		right.Offset = b.Offset + x*speed
		rest = []arrange.Block{right}
	case b.Loop && !b.Reverse:
		period := src - b.Offset
		if b.LoopBars > 0 && b.Offset+b.LoopBars <= src+eps {
			period = b.LoopBars
		}
		phase := 0.0
		if period > eps {
			phase = math.Mod(x*speed, period)
		}
		head := (period - phase) / speed
		if phase <= eps || head <= eps {
			rest = []arrange.Block{right}
			break
		}
		if head >= right.Bars-eps {
			right.Offset, right.Loop = b.Offset+phase, false
			rest = []arrange.Block{right}
			break
		}
		a, z := window(right, 0, head), window(right, head, right.Bars)
		a.Offset, a.Loop = b.Offset+phase, false
		z.ID = s.id()
		rest = []arrange.Block{a, z}
	default:
		rest = []arrange.Block{right}
	}
	s.blocks[i] = left
	s.blocks = append(s.blocks, rest...)
}

// split cuts every block of the parts (all when none are named) at a bar.
func (s *sheet) split(at float64, parts ...string) {
	for i := len(s.blocks) - 1; i >= 0; i-- {
		if len(parts) == 0 || slices.Contains(parts, s.blocks[i].Source) {
			s.cutAt(i, at)
		}
	}
}

// inside are the indexes of blocks wholly in [from, to), after splitting there.
func (s *sheet) inside(from, to float64, parts ...string) []int {
	s.split(from, parts...)
	s.split(to, parts...)
	var out []int
	for i := range s.blocks {
		b := &s.blocks[i]
		if (len(parts) == 0 || slices.Contains(parts, b.Source)) && b.Bar >= from-eps && b.Bar+b.Bars <= to+eps {
			out = append(out, i)
		}
	}
	return out
}

// edit changes what the parts play in [from, to). It reports whether anything did.
func (s *sheet) edit(from, to float64, f func(*arrange.Block), parts ...string) bool {
	in := s.inside(from, to, parts...)
	did := false
	for _, i := range in {
		if heard(&s.blocks[i]) {
			f(&s.blocks[i])
			did = true
		}
	}
	return did
}

// cut takes the parts out of [from, to).
func (s *sheet) cut(from, to float64, parts ...string) bool {
	in := s.inside(from, to, parts...)
	did := false
	for k := len(in) - 1; k >= 0; k-- {
		i := in[k]
		did = did || heard(&s.blocks[i])
		s.blocks = slices.Delete(s.blocks, i, i+1)
	}
	return did
}

// place lays a part down at a bar.
func (s *sheet) place(part string, bar, bars, offset float64) *arrange.Block {
	p := s.part(part)
	b := arrange.Block{
		ID: s.id(), Source: part, Bar: bar, Bars: bars, Offset: offset, Loop: p.Bars > 0,
		Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{},
		OnPurpose: []arrange.Promise{}, Seed: s.in.Seed,
	}
	s.blocks = append(s.blocks, b)
	s.bars = math.Max(s.bars, bar+bars)
	return &s.blocks[len(s.blocks)-1]
}

// lift copies what plays in [from, to), moved to start at dst.
func (s *sheet) lift(from, to, dst float64) []arrange.Block {
	var out []arrange.Block
	for _, i := range s.inside(from, to) {
		c := copyBlock(s.blocks[i])
		c.ID = s.id()
		c.Bar += dst - from
		out = append(out, c)
	}
	return out
}

// open makes room for n bars at a bar; everything after moves along.
func (s *sheet) open(at, n float64) {
	s.split(at)
	for i := range s.blocks {
		if s.blocks[i].Bar >= at-eps {
			s.blocks[i].Bar += n
		}
	}
	s.bars += n
}

// close takes [from, to) out of the song.
func (s *sheet) shut(from, to float64) {
	s.cut(from, to)
	for i := range s.blocks {
		if s.blocks[i].Bar >= to-eps {
			s.blocks[i].Bar -= to - from
		}
	}
	s.bars -= to - from
}

func (s *sheet) move(b *arrange.Block, kind arrange.MoveKind, at, bars, amount float64, params map[string]float64) {
	if params == nil {
		params = map[string]float64{}
	}
	at = math.Max(0, math.Min(at, b.Bars-0.25))
	bars = math.Min(bars, b.Bars-at)
	b.Moves = append(b.Moves, arrange.Move{ID: s.id(), Kind: kind, At: at, Bars: bars, Amount: amount, Params: params, Seed: s.in.Seed})
}

func gain(db float64) func(*arrange.Block) {
	return func(b *arrange.Block) {
		b.GainDB += db
	}
}

func stage(st arrange.Stage) func(*arrange.Block) {
	return func(b *arrange.Block) { b.Stage, b.Bloom = st, []arrange.CurvePoint{} }
}

func dial(v float64) func(*arrange.Block) {
	return func(b *arrange.Block) {
		b.Stage, b.Bloom = "", []arrange.CurvePoint{{At: 0, V: v}, {At: b.Bars, V: v}}
	}
}

// say writes the card. from is the bar worth listening from.
func (s *sheet) say(from float64, card, aside string) bool {
	s.listen, s.card, s.aside = math.Max(0, from), card, aside
	return true
}

// where names a stretch for a card: "bars 33 to 40".
func where(from, to float64) string {
	if to-from <= 1+eps {
		return fmt.Sprintf("bar %g", math.Floor(from)+1)
	}
	return fmt.Sprintf("bars %g to %g", math.Floor(from)+1, math.Ceil(to))
}
