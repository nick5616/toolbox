package plan

import (
	"math"
	"math/rand/v2"
	"slices"
	"sort"
	"strconv"

	"toolbox/core/arrange"
)

const (
	longSource = 17.0 // bars: longer than this, a sound is walked through
	maxBlock   = 32.0 // bars: one grabbable stretch
)

// Class is what a sound does in the arrangement.
type Class int

const (
	ClassBed Class = iota
	ClassTexture
	ClassBeat
	ClassBass
	ClassSung
	ClassLead
	ClassHit // one-shots and effects
)

var classWeight = [...]float64{ClassBed: 0.6, ClassTexture: 0.35, ClassBeat: 1, ClassBass: 0.8, ClassSung: 0.9, ClassLead: 0.7, ClassHit: 0.2}

type partInfo struct {
	src   arrange.Source
	class Class
	bars  float64 // length in its own bars
	hit   float64 // a one-shot's length in song bars
	phase float64 // where a long sound has got to: offset = bar + phase
	// locked parts don't change at all.
	locked bool
	stages []arrange.Stage // off-dial stages it has
}

func partOf(src arrange.Source, in Input) partInfo {
	p := partInfo{src: src, bars: src.Bars, locked: slices.Contains(in.Locks, src.ID)}
	switch {
	case src.Bars <= 0 || src.Role == arrange.RoleOneShot || src.Role == arrange.RoleFX:
		p.class = ClassHit
		sec := 1.0
		if t := in.Tracks[src.ID]; t != nil && t.DurationMs > 0 {
			sec = t.DurationMs / 1000
		}
		p.hit = clamp(math.Ceil(sec*math.Max(40, in.Score.TempoBPM)/240*4)/4, 0.25, PhraseBars)
	case src.Role == arrange.RoleDrums:
		p.class = ClassBeat
	case src.Role == arrange.RoleBass:
		p.class = ClassBass
	case src.Role == arrange.RoleLeadVocal || src.Role == arrange.RoleBackingVocal:
		p.class = ClassSung
	case src.Role == arrange.RoleLead:
		p.class = ClassLead
	case src.Role == arrange.RoleTexture:
		p.class = ClassTexture
	}
	for _, st := range []arrange.Stage{arrange.StagePressed, arrange.StageRoots, arrange.StageGoneToSeed} {
		have := true
		if in.Stages != nil {
			have = slices.Contains(in.Stages[src.ID], st)
		}
		if have && !src.LeaveAs && p.class != ClassHit {
			p.stages = append(p.stages, st)
		}
	}
	return p
}

// CellMove is a move inside one phrase (At and Bars in bars from its start).
type CellMove struct {
	Kind     arrange.MoveKind
	At, Bars float64
	Amount   float64
	Params   map[string]float64 // never changed once set
	Ref      string
}

// Cell is what one part does in one phrase.
type Cell struct {
	On bool
	// Bloom runs from Bloom to BloomTo across the phrase (dial, 0..4).
	Bloom, BloomTo float64
	Stage          arrange.Stage // an off-dial stage instead of the dial
	Gain, GainTo   float64       // dB
	Speed          float64       // 0 = as made
	Jump           float64       // bars further along a long sound
	Early          float64       // bars it arrives before the line (a pickup)
	FadeIn         float64
	FadeOut        float64
	Reverse        bool
	Moves          []CellMove
}

func (c Cell) clone() Cell {
	c.Moves = slices.Clone(c.Moves)
	return c
}

func plain() Cell { return Cell{Bloom: arrange.DialBloom, BloomTo: arrange.DialBloom} }

type said struct {
	name, line string
	weight     float64
}

// Draft is one version while it is being made: parts down, phrases across.
type Draft struct {
	s     *session
	cells [][]Cell
	bars  float64
	said  []said
	names []string
	// silent marks phrases that may have nothing sounding.
	silent []bool
}

func (s *session) newDraft(bars float64) *Draft {
	bars = math.Max(PhraseBars, bars)
	n := int(math.Ceil(bars/PhraseBars - 1e-9))
	d := &Draft{s: s, bars: bars, cells: make([][]Cell, len(s.parts)), silent: make([]bool, n)}
	for i := range d.cells {
		d.cells[i] = make([]Cell, n)
		for p := range d.cells[i] {
			d.cells[i][p] = plain()
		}
	}
	return d
}

func (d *Draft) clone(s *session) *Draft {
	c := &Draft{s: s, bars: d.bars, said: slices.Clone(d.said), names: slices.Clone(d.names), silent: slices.Clone(d.silent), cells: make([][]Cell, len(d.cells))}
	for i, row := range d.cells {
		c.cells[i] = make([]Cell, len(row))
		for p, x := range row {
			c.cells[i][p] = x.clone()
		}
	}
	return c
}

// Phrases is how many phrases the stretch has.
func (d *Draft) Phrases() int { return len(d.silent) }

// Parts is how many sounds there are.
func (d *Draft) Parts() int { return len(d.cells) }

// From is the song bar the stretch starts at.
func (d *Draft) From() float64 { return d.s.r.From }

// Cell is part i in phrase p.
func (d *Draft) Cell(i, p int) *Cell { return &d.cells[i][p] }

// Source is part i's sound.
func (d *Draft) Source(i int) arrange.Source { return d.s.parts[i].src }

// Class is part i's job.
func (d *Draft) Class(i int) Class { return d.s.parts[i].class }

// Free says part i may be changed; Shapeable that more than its level and
// presence may be.
func (d *Draft) Free(i int) bool      { return !d.s.parts[i].locked }
func (d *Draft) Shapeable(i int) bool { return d.Free(i) && !d.s.parts[i].src.LeaveAs }

// Pinned says part i was playing at the pinned moment.
func (d *Draft) Pinned(i int) bool {
	return d.s.in.Pin != nil && slices.Contains(d.s.in.Pin.Parts, d.s.parts[i].src.ID)
}

// Was is what part i did just before the stretch.
func (d *Draft) Was(i int) Cell { return d.s.context[i] }

// prev is part i before phrase p (the context for the first one).
func (d *Draft) prev(i, p int) Cell {
	if p == 0 {
		return d.s.context[i]
	}
	return d.cells[i][p-1]
}

// sounding counts the parts (hits aside) that play in phrase p.
func (d *Draft) sounding(p int) int {
	n := 0
	for i := range d.cells {
		if d.cells[i][p].On && d.s.parts[i].class != ClassHit {
			n++
		}
	}
	return n
}

// phraseLen is phrase p's length in bars.
func (d *Draft) phraseLen(p int) float64 {
	return math.Min(PhraseBars, d.bars-float64(p)*PhraseBars)
}

// used records a move's name once.
func (d *Draft) used(name string) {
	if name != "cross" && !slices.Contains(d.names, name) {
		d.names = append(d.names, name)
	}
}

func valueAt(c []arrange.CurvePoint, x, empty float64) float64 {
	if len(c) == 0 {
		return empty
	}
	if x <= c[0].At {
		return c[0].V
	}
	for i := 1; i < len(c); i++ {
		if x <= c[i].At {
			a, z := c[i-1], c[i]
			if z.At <= a.At {
				return z.V
			}
			return a.V + (z.V-a.V)*(x-a.At)/(z.At-a.At)
		}
	}
	return c[len(c)-1].V
}

// read fills a draft from blocks, phrase by phrase, as they stand at `from`.
func (s *session) read(d *Draft, blocks []arrange.Block, from float64) {
	for p := range d.Phrases() {
		a := from + float64(p)*PhraseBars
		z := a + d.phraseLen(p)
		for i := range s.parts {
			best, cover := -1, 0.0
			for k := range blocks {
				b := &blocks[k]
				if b.Muted || b.Source != s.parts[i].src.ID {
					continue
				}
				if o := math.Min(z, b.Bar+b.Bars) - math.Max(a, b.Bar); o > cover {
					best, cover = k, o
				}
			}
			need := (z - a) / 2
			if s.parts[i].class == ClassHit {
				need = 0.1
			}
			if best < 0 || cover < need {
				continue
			}
			b := &blocks[best]
			x0, x1 := math.Max(0, a-b.Bar), math.Min(b.Bars, z-b.Bar)
			c := plain()
			c.On, c.Stage, c.Reverse = true, b.Stage, b.Reverse
			c.Bloom, c.BloomTo = valueAt(b.Bloom, x0, arrange.DialBloom), valueAt(b.Bloom, x1, arrange.DialBloom)
			c.Gain, c.GainTo = valueAt(b.Gain, x0, 0)+b.GainDB, valueAt(b.Gain, x1, 0)+b.GainDB
			if b.Speed != 1 {
				c.Speed = b.Speed
			}
			d.cells[i][p] = c
		}
	}
}

// phraseMoves copies the blocks' own moves into the cells they start in.
func (d *Draft) phraseMoves(blocks []arrange.Block, from float64) {
	for _, b := range blocks {
		i := slices.IndexFunc(d.s.parts, func(x partInfo) bool { return x.src.ID == b.Source })
		if i < 0 {
			continue
		}
		for _, m := range b.Moves {
			at := b.Bar + m.At - from
			p := int(math.Floor(at/PhraseBars + 1e-9))
			if at < -1e-9 || p < 0 || p >= d.Phrases() || !d.cells[i][p].On {
				continue
			}
			d.cells[i][p].Moves = append(d.cells[i][p].Moves, CellMove{Kind: m.Kind, At: at - float64(p)*PhraseBars, Bars: m.Bars, Amount: m.Amount, Params: m.Params, Ref: m.Ref})
			d.used(string(m.Kind))
		}
	}
}

// readContext finds what was last sounding before From.
func (s *session) readContext() {
	s.context = make([]Cell, len(s.parts))
	for i := range s.context {
		s.context[i] = plain()
	}
	from := s.r.From
	for back := from; back > 1e-9; back -= PhraseBars {
		at := math.Max(0, back-PhraseBars)
		d := s.newDraft(back - at)
		s.read(d, s.before, at)
		any := false
		for i := range s.parts {
			c := d.cells[i][0]
			if c.On && s.parts[i].class != ClassHit {
				any = true
			}
			if c.On {
				c.Bloom = c.BloomTo
				c.Gain = c.GainTo
				s.context[i] = c
			}
		}
		if any {
			s.trailed = back < from-1e-9
			break
		}
	}
	// Long sounds carry on from where they were.
	for i := range s.parts {
		last := 0.0
		for _, b := range s.before {
			if b.Source == s.parts[i].src.ID && !b.Muted && b.Bar+b.Bars > last {
				last = b.Bar + b.Bars
				s.parts[i].phase = b.Offset - b.Bar
			}
		}
	}
}

// appeal is how much a kind of part wants to play at a height.
func appeal(k Class, h float64) float64 {
	switch k {
	case ClassBed:
		return 1.05 - 0.2*h
	case ClassTexture:
		return 0.95 - 0.75*h
	case ClassBeat:
		return 0.2 + 0.95*h
	case ClassBass:
		return 0.3 + 0.7*h
	case ClassSung:
		return 0.2 + 0.85*h
	case ClassLead:
		return 0.3 + 0.65*h
	}
	return 0
}

// strokeAt reads the stroke at a bar, and says whether it reaches there.
func strokeAt(points []arrange.Point, bar float64) (h, dens float64, ok bool) {
	if len(points) == 0 || bar > points[len(points)-1].Bar+1e-9 {
		return 0, 0, false
	}
	if bar <= points[0].Bar {
		return points[0].Height, points[0].Density, true
	}
	for i := 1; i < len(points); i++ {
		if bar <= points[i].Bar {
			a, z := points[i-1], points[i]
			t := 1.0
			if z.Bar > a.Bar {
				t = (bar - a.Bar) / (z.Bar - a.Bar)
			}
			return a.Height + (z.Height-a.Height)*t, a.Density + (z.Density-a.Density)*t, true
		}
	}
	return 0, 0, false
}

// start is the arrangement a version begins from: what was playing carries
// on, or the stroke says how much should.
func (s *session) start(bars float64, rnd *rand.Rand) *Draft {
	d := s.newDraft(bars)
	loops := 0
	for _, p := range s.parts {
		if p.class != ClassHit {
			loops++
		}
	}
	on := make([]bool, len(s.parts))
	count := 0
	for i := range s.parts {
		if s.context[i].On && s.parts[i].class != ClassHit {
			on[i] = true
			count++
		}
	}
	// What would come next if more or fewer were wanted.
	order := make([]int, 0, loops)
	rank := make([]float64, len(s.parts))
	for i, p := range s.parts {
		if p.class == ClassHit {
			continue
		}
		order = append(order, i)
		rank[i] = appeal(p.class, 0.5) + 0.6*rnd.Float64()
		if on[i] {
			rank[i] += 2
		}
		if p.locked && on[i] {
			rank[i] += 10
		}
	}
	sort.SliceStable(order, func(a, b int) bool { return rank[order[a]] > rank[order[b]] })
	if count == 0 && loops > 0 {
		count = 1 + rnd.IntN(min(3, loops))
	}
	for p := range d.Phrases() {
		at := s.r.From + float64(p)*PhraseBars
		want := count
		h, _, stroked := strokeAt(s.in.Stroke, at+d.phraseLen(p)/2)
		if stroked && s.r.Kind != KindStay {
			want = max(1, min(loops, 1+int(math.Round(h*float64(loops-1)))))
		}
		for k, i := range order {
			c := plain()
			if s.context[i].On {
				was := s.context[i]
				c.Bloom, c.BloomTo, c.Gain, c.GainTo, c.Speed = was.Bloom, was.Bloom, was.Gain, was.Gain, was.Speed
				// An odd stage passes; it is not the new normal.
				if s.parts[i].locked {
					c.Stage = was.Stage
				}
			}
			c.On = k < want
			if stroked && s.r.Kind != KindStay && !s.parts[i].locked {
				x := clamp(1.2+2.3*h, 1, 3.6)
				if s.parts[i].class == ClassSung {
					x = clamp(x, 2.3, 3.2)
				}
				c.Bloom, c.BloomTo = x, x
			}
			if s.parts[i].locked && s.context[i].On {
				c.On = true
			}
			d.cells[i][p] = c
		}
	}
	// Parts get a life: each drifts its own way across the stretch.
	for i := range s.parts {
		if !d.Shapeable(i) || s.parts[i].class == ClassHit || rnd.Float64() < 0.45 {
			continue
		}
		d.arc(i, arcShapes[rnd.IntN(len(arcShapes))], 0.15+0.35*rnd.Float64())
	}
	if s.r.Base != nil {
		s.r.Base(d, rnd)
	}
	s.enforce(d)
	return d
}

var arcShapes = []string{"rise", "fall", "swell", "dip", "breathe"}

// arc moves part i's Bloom along a shape, starting where it already is.
func (d *Draft) arc(i int, shape string, depth float64) {
	n := float64(d.Phrases())
	f := func(t float64) float64 {
		switch shape {
		case "rise":
			return depth * t
		case "fall":
			return -depth * 2 * t
		case "swell":
			return depth * math.Sin(math.Pi*t)
		case "dip":
			return -depth * 1.6 * math.Sin(math.Pi*t)
		}
		return depth * 0.7 * math.Sin(2*math.Pi*t*math.Max(1, n/2))
	}
	lo, hi := 0.5, 4.0
	if d.s.parts[i].class == ClassSung {
		lo, hi = 2.3, 3.3
	}
	for p := range d.Phrases() {
		c := &d.cells[i][p]
		c.Bloom = clamp(c.Bloom+f(float64(p)/n), lo, hi)
		c.BloomTo = clamp(c.BloomTo+f(float64(p+1)/n), lo, hi)
	}
}

// enforce undoes whatever a move may not do: locked parts never change, and
// Leave-as-is parts keep their own voice.
func (s *session) enforce(d *Draft) {
	for i := range s.parts {
		p := &s.parts[i]
		switch {
		case p.locked:
			was := s.context[i]
			for k := range d.cells[i] {
				c := was.clone()
				if !was.On {
					c = plain()
				}
				c.BloomTo, c.GainTo, c.Early, c.FadeIn, c.FadeOut, c.Jump, c.Moves = c.Bloom, c.Gain, 0, 0, 0, 0, nil
				d.cells[i][k] = c
			}
		case p.src.LeaveAs:
			for k := range d.cells[i] {
				c := &d.cells[i][k]
				c.Bloom, c.BloomTo, c.Stage, c.Speed, c.Reverse, c.Jump, c.Moves = arrange.DialBloom, arrange.DialBloom, "", 0, false, 0, nil
			}
		}
	}
}

func (s *session) offset(i int, bar, jump float64) float64 {
	p := &s.parts[i]
	if p.class == ClassHit || p.bars < longSource {
		return 0
	}
	usable := math.Floor(p.bars/PhraseBars) * PhraseBars
	x := math.Floor((bar+p.phase+jump)/PhraseBars+1e-9) * PhraseBars
	return math.Mod(math.Mod(x, usable)+usable, usable)
}

func round20(v float64) float64 { return math.Round(v*20) / 20 }

func sameRead(a, b Cell) bool {
	return a.Stage == b.Stage && a.Speed == b.Speed && a.Reverse == b.Reverse && a.Jump == b.Jump && b.Early == 0 && a.FadeOut == 0 && b.FadeIn == 0
}

// block writes the phrases [p, q) of part i.
func (d *Draft) block(i, p, q, n int) arrange.Block {
	s := d.s
	part := &s.parts[i]
	first := d.cells[i][p]
	from := s.r.From + float64(p)*PhraseBars
	to := math.Min(s.r.From+d.bars, s.r.From+float64(q)*PhraseBars)
	b := arrange.Block{
		ID: "v" + strconv.FormatInt(s.in.Seed, 36) + "-" + strconv.Itoa(int(s.r.From)) + "-" + part.src.ID + "-" + strconv.Itoa(n), Source: part.src.ID,
		Bar: from, Bars: to - from, Loop: part.class != ClassHit, Stage: first.Stage, Speed: first.Speed, Reverse: first.Reverse,
		Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{}, OnPurpose: []arrange.Promise{},
		Seed: int64(hashOf(part.src.ID, strconv.Itoa(int(from)), strconv.FormatInt(s.in.Seed, 10)) >> 20),
	}
	if part.class == ClassHit {
		b.Bars = math.Min(part.hit, to-from)
		return b
	}
	lead := 0.0
	if first.Early > 0 && from-first.Early >= s.r.From-1e-9 {
		lead = first.Early
		b.Bar -= lead
		b.Bars += lead
	}
	b.Offset = s.offset(i, from, first.Jump)
	b.FadeIn = first.FadeIn
	b.FadeOut = d.cells[i][q-1].FadeOut
	var bloom, gain []arrange.CurvePoint
	flatB, flatG := true, true
	for k := p; k < q; k++ {
		c := d.cells[i][k]
		at := float64(k-p)*PhraseBars + lead
		end := at + d.phraseLen(k) - 0.01
		x, y := round20(c.Bloom), round20(c.BloomTo)
		g, h := math.Round(c.Gain*10)/10, math.Round(c.GainTo*10)/10
		flatB = flatB && x == arrange.DialBloom && y == arrange.DialBloom
		flatG = flatG && g == 0 && h == 0
		bloom = append(bloom, arrange.CurvePoint{At: at, V: x}, arrange.CurvePoint{At: end, V: y})
		gain = append(gain, arrange.CurvePoint{At: at, V: g}, arrange.CurvePoint{At: end, V: h})
		for _, m := range c.Moves {
			id := string(m.Kind) + "-" + strconv.Itoa(len(b.Moves))
			params := m.Params
			if params == nil {
				params = map[string]float64{}
			}
			b.Moves = append(b.Moves, arrange.Move{ID: id, Kind: m.Kind, At: at + m.At, Bars: m.Bars, Amount: m.Amount, Params: params, Ref: m.Ref, Seed: b.Seed})
			if m.Kind == arrange.MoveDropOut && len(b.OnPurpose) == 0 {
				b.OnPurpose = append(b.OnPurpose, arrange.PromiseClean)
			}
		}
	}
	if !flatB && b.Stage == "" {
		b.Bloom = bloom
	}
	if !flatG {
		b.Gain = gain
	}
	return b
}

// write turns the draft into blocks, keeping only what the craft floor allows.
// lost counts the blocks it could not keep whole or at all.
func (d *Draft) write() (blocks []arrange.Block, lost int) {
	s := d.s
	var order []int
	for i := range s.parts {
		order = append(order, i)
	}
	// Locked parts, then what holds the others up, are placed first.
	sort.SliceStable(order, func(a, b int) bool {
		x, y := s.parts[order[a]], s.parts[order[b]]
		if x.locked != y.locked {
			return x.locked
		}
		return appeal(x.class, 0.6) > appeal(y.class, 0.6)
	})
	// Everything a new block must get on with.
	others := make([]arrange.Block, 0, 64)
	for _, b := range s.before {
		if b.Bar+b.Bars > s.r.From-PhraseBars {
			others = append(others, b)
		}
	}
	others = append(others, s.fixed...)
	keep := len(others)
	for _, i := range order {
		n := 0
		for p := 0; p < d.Phrases(); {
			c := d.cells[i][p]
			if !c.On || d.covered(i, p) {
				p++
				continue
			}
			q := p + 1
			for s.parts[i].class != ClassHit && q < d.Phrases() && d.cells[i][q].On && !d.covered(i, q) && sameRead(d.cells[i][q-1], d.cells[i][q]) &&
				float64(q+1-p)*PhraseBars <= maxBlock {
				q++
			}
			b := d.block(i, p, q, n)
			p = q
			if b.Bars <= 1e-9 {
				continue
			}
			got, how := s.legalize(&others, i, b)
			if how != 0 {
				lost++
			}
			if how < 2 {
				others = append(others, got)
				n++
			}
		}
	}
	blocks = slices.Clone(others[keep:])
	for _, b := range s.fixed {
		if b.Bar >= s.r.From-1e-9 && b.Bar < s.r.From+d.bars {
			blocks = append(blocks, b)
		}
	}
	sort.SliceStable(blocks, func(a, b int) bool { return blocks[a].Bar < blocks[b].Bar })
	return blocks, lost
}

// covered says a locked block of part i already sits in phrase p.
func (d *Draft) covered(i, p int) bool {
	a := d.s.r.From + float64(p)*PhraseBars
	z := a + d.phraseLen(p)
	for _, b := range d.s.fixed {
		if b.Source == d.s.parts[i].src.ID && b.Bar < z-1e-9 && b.Bar+b.Bars > a+1e-9 {
			return true
		}
	}
	return false
}

var nudges = []float64{0, -0.25, 0.25, -0.5, 0.5, -1, 1, -2, 2}

// legalize tries a block as it is (0), then gentler or trimmed (1), and says
// when nothing works (2).
func (s *session) legalize(others *[]arrange.Block, i int, b arrange.Block) (arrange.Block, int) {
	try := func(c arrange.Block) bool { return s.legal(*others, c) }
	if try(b) {
		return b, 0
	}
	// Only the words promise can be met by moving an edge.
	if s.parts[i].class != ClassSung {
		return b, 2
	}
	b.Moves = []arrange.Move{}
	if try(b) {
		return b, 1
	}
	lo, hi := b.Bar, b.Bar+b.Bars
	offsets := []float64{b.Offset}
	if s.parts[i].bars >= longSource {
		offsets = append(offsets, b.Offset+PhraseBars, b.Offset+2*PhraseBars, 0)
	}
	for _, off := range offsets {
		for _, ds := range nudges {
			for _, de := range nudges {
				c := b
				start := math.Max(lo, lo+ds)
				end := math.Min(hi, hi+de)
				if end-start < 2 {
					continue
				}
				c.Offset = off + start - lo
				c.Bar, c.Bars = start, end-start
				c.Bloom, c.Gain = shift(b.Bloom, start-lo), shift(b.Gain, start-lo)
				if try(c) {
					return c, 1
				}
			}
		}
	}
	return b, 2
}

func shift(c []arrange.CurvePoint, by float64) []arrange.CurvePoint {
	out := make([]arrange.CurvePoint, len(c))
	for i, p := range c {
		out[i] = arrange.CurvePoint{At: p.At - by, V: p.V}
	}
	return out
}

func clamp(v, lo, hi float64) float64 { return math.Max(lo, math.Min(hi, v)) }

// legal is floor.Legal for c beside others, remembering the dear question: does
// this melody fight that backing? Versions ask it about the same pairs over and
// over.
func (s *session) legal(others []arrange.Block, c arrange.Block) bool {
	two := [2]arrange.Block{c, c}
	if !s.check.Legal(two[:1], 0) {
		return false
	}
	from, to := c.Bar, c.Bar+c.Bars
	for i := range others {
		o := &others[i]
		if o.Bar >= to-1e-6 || o.Bar+o.Bars <= from+1e-6 || o.Source == c.Source {
			continue
		}
		two[1] = *o
		if !s.sings[c.Source] && !s.sings[o.Source] {
			if !s.check.LegalAll(two[:]) {
				return false
			}
			continue
		}
		key := [2]place{placeOf(&c), placeOf(o)}
		ok, known := s.pairs.Load(key)
		if !known {
			ok = s.check.LegalAll(two[:])
			s.pairs.Store(key, ok)
		}
		if ok != true {
			return false
		}
	}
	return true
}

// place is everything about a block that the promises between two blocks read.
type place struct {
	loopBars                       float64
	source                         string
	bar, bars, offset, speed, gain float64
	shift                          float64
	flags                          uint8
	purpose                        string
}

func placeOf(b *arrange.Block) place {
	p := place{source: b.Source, loopBars: b.LoopBars, bar: b.Bar, bars: b.Bars, offset: b.Offset, speed: b.Speed, gain: b.GainDB, shift: b.Shift}
	if b.Loop {
		p.flags |= 1
	}
	if b.Reverse {
		p.flags |= 2
	}
	if b.Muted {
		p.flags |= 4
	}
	for _, x := range b.OnPurpose {
		p.purpose += string(x) + " "
	}
	// Words are judged per block too, and a drop-out or call can cut one.
	for _, m := range b.Moves {
		if m.Kind == arrange.MoveDropOut || m.Kind == arrange.MoveCallResponse {
			p.purpose += string(m.Kind) + strconv.FormatFloat(m.At, 'g', -1, 64) + "/" + strconv.FormatFloat(m.Bars, 'g', -1, 64)
		}
	}
	return p
}
