package angles

import (
	"fmt"
	"math"
	"math/rand/v2"
	"slices"

	"toolbox/core/arrange"
)

// Sheet is what a recipe made: blocks and sections, before keys are chosen and
// the craft floor has had its say.
type Sheet struct {
	Name     string
	Blocks   []arrange.Block
	Sections []arrange.Section
	Bars     float64
	// Story is what was done, in a sentence.
	Story string
	Notes []string
}

// pen writes a sheet.
type pen struct {
	m     *Material
	rng   *rand.Rand
	id    string
	out   Sheet
	count int
}

func (p *pen) note(s string) {
	if !slices.Contains(p.out.Notes, s) {
		p.out.Notes = append(p.out.Notes, s)
	}
}

func (p *pen) section(name string, bars float64) arrange.Section {
	s := arrange.Section{ID: fmt.Sprintf("s%d", len(p.out.Sections)+1), Name: name, Bar: p.out.Bars, Bars: bars}
	p.out.Sections = append(p.out.Sections, s)
	p.out.Bars += bars
	return s
}

// put adds a block and returns it for dressing. It is nil when there's nothing
// to add.
func (p *pen) put(part Part, bar, bars, offset float64) *arrange.Block {
	if bars < 1.0/8 || bar < -1e-9 || offset < -1e-9 || (part.Bars > 0 && offset >= part.Bars-1e-6) {
		return nil
	}
	p.count++
	sec := ""
	for _, s := range p.out.Sections {
		if bar >= s.Bar-1e-6 {
			sec = s.ID
		}
	}
	p.out.Blocks = append(p.out.Blocks, arrange.Block{
		ID: fmt.Sprintf("%s-%d", p.id, p.count), Source: part.ID, Bar: math.Max(0, bar), Bars: bars, Offset: offset,
		Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{},
		OnPurpose: []arrange.Promise{}, Section: sec, Seed: p.m.Seed + int64(p.count),
	})
	return &p.out.Blocks[len(p.out.Blocks)-1]
}

// dress changes each block of a group added by a call.
type dress func(b *arrange.Block)

// loop plays a fragment's parts from bar for bars, going round as needed.
func (p *pen) loop(f Frag, parts []Part, bar, bars float64, with ...dress) {
	if !f.ok() {
		return
	}
	for _, part := range parts {
		n := math.Min(f.Bars, part.Bars-f.From)
		if n <= 0 {
			continue
		}
		length := bars
		b := p.put(part, bar, length, f.From)
		if b == nil {
			continue
		}
		if bars > n+1e-6 {
			b.Loop, b.LoopBars = true, n
		}
		for _, d := range with {
			d(b)
		}
	}
}

// line lays one sung line so that it keeps its place against the bar: a line
// that began on beat three still does. It returns where it ends.
func (p *pen) line(l Frag, bar float64, with ...dress) float64 {
	if !l.ok() {
		return bar
	}
	at := bar + (l.From - math.Floor(l.From))
	for _, v := range l.Song.Voice {
		b := p.put(v, at, l.Bars, l.From)
		if b == nil {
			continue
		}
		for _, d := range with {
			d(b)
		}
	}
	return at + l.Bars
}

// sing lays lines over [bar, bar+bars), one after another on whole bars, going
// round them again if there is room.
func (p *pen) sing(lines []Frag, bar, bars float64, gap float64, with ...dress) {
	at := bar
	for i := 0; len(lines) > 0 && i < 64; i++ {
		l := lines[i%len(lines)]
		end := at + (l.From - math.Floor(l.From)) + l.Bars
		if end > bar+bars+0.3 {
			return
		}
		p.line(l, at, with...)
		at = math.Ceil(end + gap - 0.25)
	}
}

// ---------- ways of dressing a block ----------

func move(kind arrange.MoveKind, at, bars, amount float64, params map[string]float64) dress {
	return func(b *arrange.Block) {
		if params == nil {
			params = map[string]float64{}
		}
		if at < 0 {
			at = math.Max(0, b.Bars+at)
		}
		n := bars
		if n <= 0 || at+n > b.Bars {
			n = b.Bars - at
		}
		if n <= 0 {
			return
		}
		b.Moves = append(b.Moves, arrange.Move{ID: fmt.Sprintf("m%d", len(b.Moves)+1), Kind: kind, At: at, Bars: n, Amount: amount, Params: params, Seed: b.Seed})
	}
}

// filter sweeps the one-knob filter: 0 closed low-pass, .5 open, 1 closed high-pass.
func filter(from, to float64) dress {
	return move(arrange.MoveFilterBuild, 0, 0, 1, map[string]float64{"from": from, "to": to})
}

func gain(db float64) dress { return func(b *arrange.Block) { b.GainDB += db } }

func fades(in, out float64) dress {
	return func(b *arrange.Block) { b.FadeIn, b.FadeOut = math.Min(in, b.Bars), math.Min(out, b.Bars) }
}

// purpose switches promises off for a block that breaks them knowingly.
func purpose(ps ...arrange.Promise) dress {
	return func(b *arrange.Block) {
		for _, x := range ps {
			if !slices.Contains(b.OnPurpose, x) {
				b.OnPurpose = append(b.OnPurpose, x)
			}
		}
	}
}

// effect lays a device over the whole block; knobs are 0..1 of their range.
func effect(name string, params map[string]float64) dress {
	return func(b *arrange.Block) {
		b.Effects = append(b.Effects, arrange.EffectUse{ID: fmt.Sprintf("e%d", len(b.Effects)+1), Effect: name, Params: params, Curves: map[string][]arrange.CurvePoint{}, Seed: b.Seed})
	}
}

// telephone keeps only the middle.
func telephone() dress { return effect("eq3", map[string]float64{"low": 0, "mid": 0.93, "high": 0}) }

func shift(st float64) dress { return func(b *arrange.Block) { b.Shift = st } }

func when(ok bool, d dress) dress {
	return func(b *arrange.Block) {
		if ok {
			d(b)
		}
	}
}
