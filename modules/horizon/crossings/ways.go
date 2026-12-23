package crossings

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange"
)

func clone(blocks []arrange.Block) []arrange.Block {
	out := make([]arrange.Block, len(blocks))
	for i, b := range blocks {
		b.Moves = slices.Clone(b.Moves)
		b.OnPurpose = slices.Clone(b.OnPurpose)
		out[i] = b
	}
	return out
}

var noteNames = []string{"C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"}

func (in *Input) newBlock(kind string, source string, bar, bars float64) arrange.Block {
	return arrange.Block{
		ID: fmt.Sprintf("x%d-%s-%g", in.Seed, kind, bar), Source: source, Bar: bar, Bars: bars, Loop: true, Seed: in.Seed,
		Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{}, OnPurpose: []arrange.Promise{},
	}
}

// covered says a part already plays all the way across [from, to).
func (in *Input) covered(id string, from, to float64) bool {
	sum := 0.0
	for i := range in.Blocks {
		b := &in.Blocks[i]
		if b.Source == id && heard(b) && b.Stage == "" {
			sum += math.Max(0, math.Min(to, b.Bar+b.Bars)-math.Max(from, b.Bar))
		}
	}
	return sum > to-from-0.5
}

// legal says the added material breaks nothing that wasn't broken already.
func (in *Input) legal(blocks []arrange.Block) bool {
	if in.Check == nil {
		return true
	}
	return len(in.Check.Check(blocks)) <= len(in.Check.Check(in.Blocks))
}

// shared is a note both sides lean on, held by one of the piece's own sounds.
func (in *Input) bridge(bar float64, a, z side) (Way, bool) {
	best, top := -1, 0.0
	for pc := range 12 {
		if v := math.Min(a.pitchClass[pc], z.pitchClass[pc]); v > top {
			best, top = pc, v
		}
	}
	if best < 0 {
		return Way{}, false
	}
	// who has that note clearest, and where in their file
	var who *Part
	at, strength := 0.0, 0.45
	for i := range in.Parts {
		p := &in.Parts[i]
		t := p.Track
		if t == nil || p.Role == arrange.RoleDrums || p.Role == arrange.RoleOneShot || p.Role == arrange.RoleFX || p.Bars < 0.5 || strings.Contains(string(p.Role), "vocal") {
			continue
		}
		for beat, row := range t.Chroma {
			if len(row) < 12 || float64(beat)/4 > p.Bars-0.25 {
				continue
			}
			sum := float32(0)
			for _, v := range row {
				sum += v
			}
			if sum <= 0 {
				continue
			}
			v := float64(row[best]) / float64(slices.Max(row))
			if p.Role == arrange.RoleTexture {
				v *= 1.1
			}
			if v > strength {
				who, at, strength = p, float64(beat)/4, v
			}
		}
	}
	if who == nil {
		return Way{}, false
	}
	b := in.newBlock(Bridge, who.ID, math.Max(0, bar-2), math.Min(4, in.Bars-math.Max(0, bar-2)))
	b.Offset, b.LoopBars, b.GainDB = at, 0.25, -7
	b.FadeIn, b.FadeOut = 1, 1.5
	b.Lane = "crossing"
	b.Effects = append(b.Effects, arrange.EffectUse{ID: b.ID + "-room", Effect: "reverb", Params: map[string]float64{}, Curves: map[string][]arrange.CurvePoint{}, Seed: in.Seed})
	b.OnPurpose = []arrange.Promise{arrange.PromiseLowEnd, arrange.PromiseClash, arrange.PromiseWords}
	blocks := append(clone(in.Blocks), b)
	return Way{Bridge, "Bridge", fmt.Sprintf("%s holds %s %s that both sides know.", who.Name, article(noteNames[best]), noteNames[best]), blocks}, in.legal(blocks)
}

func (in *Input) river(bar float64) (Way, bool) {
	var who *Part
	score := 0.0
	from, to := math.Max(0, bar-4), math.Min(in.Bars, bar+4)
	for i := range in.Parts {
		p := &in.Parts[i]
		if p.Bars < 1 || p.Role == arrange.RoleDrums || p.Role == arrange.RoleBass || p.Role == arrange.RoleLeadVocal || in.covered(p.ID, from, to) {
			continue
		}
		v := 0.3
		if p.Role == arrange.RoleTexture {
			v = 1
		} else if p.Track != nil {
			if n := mean(p.Track.Body.Noise); n > 0.35 {
				v = 0.4 + n
			}
			if len(p.Track.HitsMs) < 2*len(p.Track.Energy) {
				v += 0.2
			}
		}
		if v > score {
			who, score = p, v
		}
	}
	if who == nil || score < 0.45 {
		return Way{}, false
	}
	b := in.newBlock(River, who.ID, from, to-from)
	b.GainDB, b.FadeIn, b.FadeOut, b.Lane = -9, 2, 2, "crossing"
	b.Bloom = []arrange.CurvePoint{{At: 0, V: 2}, {At: b.Bars, V: 2}}
	blocks := append(clone(in.Blocks), b)
	return Way{River, "River", fmt.Sprintf("%s runs underneath both, narrow and dark.", who.Name), blocks}, in.legal(blocks)
}

// before calls f on each block sounding just ahead of the bar.
func (in *Input) before(bar float64, f func(b *arrange.Block, at float64, p *Part) bool) ([]arrange.Block, []string) {
	blocks := clone(in.Blocks)
	var names []string
	for i := range blocks {
		b := &blocks[i]
		p := in.part(b.Source)
		if p == nil || !heard(b) || b.Bar > bar-1+eps || b.Bar+b.Bars < bar-eps {
			continue
		}
		if f(b, bar-b.Bar, p) && !slices.Contains(names, p.Name) {
			names = append(names, p.Name)
		}
	}
	return blocks, names
}

func (in *Input) move(b *arrange.Block, kind arrange.MoveKind, at, bars, amount float64) {
	b.Moves = append(b.Moves, arrange.Move{ID: fmt.Sprintf("x-%s-%g", kind, at), Kind: kind, At: at, Bars: bars, Amount: amount, Params: map[string]float64{}, Seed: in.Seed})
}

func (in *Input) fog(bar float64, z side) (Way, bool) {
	blocks, names := in.before(bar, func(b *arrange.Block, at float64, p *Part) bool {
		if p.Role == arrange.RoleBass || p.Role == arrange.RoleDrums {
			return false
		}
		in.move(b, arrange.MoveFog, at-1, 1, 0.85)
		return true
	})
	if len(names) == 0 {
		return Way{}, false
	}
	return Way{Fog, "Fog", fmt.Sprintf("The end of %s hangs over what comes next.", list(names)), blocks}, in.legal(blocks)
}

func (in *Input) gait(bar float64, a, z side) (Way, bool) {
	speed := 2.0
	word := "double"
	if z.density < a.density || z.speed < a.speed {
		speed, word = 0.5, "half"
	}
	blocks := clone(in.Blocks)
	name := ""
	for i := range blocks {
		b := &blocks[i]
		p := in.part(b.Source)
		if p == nil || p.Role != arrange.RoleDrums || !heard(b) || b.Bar > bar-1+eps || b.Bar+b.Bars < bar-eps || p.Bars <= 0 {
			continue
		}
		// cut the last bar loose and give it its own speed
		tail := *b
		tail.ID = fmt.Sprintf("x%d-gait-%g", in.Seed, bar)
		tail.Bar, tail.Bars, tail.Speed, tail.Offset = bar-1, 1, speed, b.Offset
		tail.Gain, tail.Bloom, tail.Moves, tail.Effects = []arrange.CurvePoint{}, []arrange.CurvePoint{}, []arrange.Move{}, []arrange.EffectUse{}
		rest := b.Bar + b.Bars - bar
		b.Bars = bar - 1 - b.Bar
		if rest > eps {
			after := tail
			after.ID += "-after"
			after.Bar, after.Bars, after.Speed = bar, rest, 0
			blocks = append(blocks, after)
		}
		blocks = append(blocks, tail)
		name = p.Name
		break
	}
	if name == "" {
		return Way{}, false
	}
	blocks = slices.DeleteFunc(blocks, func(b arrange.Block) bool { return b.Bars <= eps })
	return Way{Gait, "Gait change", fmt.Sprintf("One bar of %s at %s speed, to change step.", name, word), blocks}, in.legal(blocks)
}

func (in *Input) cliff(bar float64) (Way, bool) {
	blocks, names := in.before(bar, func(b *arrange.Block, at float64, p *Part) bool {
		in.move(b, arrange.MoveDropOut, at-0.25, 0.25, 1)
		return true
	})
	if len(names) == 0 {
		return Way{}, false
	}
	return Way{Cliff, "Cliff", "One beat of nothing. Then the next thing lands.", blocks}, in.legal(blocks)
}

func list(names []string) string {
	if len(names) > 2 {
		return names[0] + " and the others"
	}
	return strings.Join(names, " and ")
}

// ways are the crossings that answer what's wrong. all offers every one that
// can be made (a person asked for them here).
func (in *Input) ways(bar float64, a, z side, all bool) []Way {
	out := []Way{}
	add := func(w Way, ok bool) {
		if ok {
			out = append(out, w)
		}
	}
	keys := keysApart(a.key, z.key) > 0.2
	hi, lo := math.Max(a.density, z.density), math.Min(a.density, z.density)
	pace := a.speed != z.speed || (lo > 0.5 && hi/lo >= 1.8)
	moods := math.Abs(a.bright-z.bright)+math.Abs(a.noise-z.noise) > 0.25 || keys
	sudden := math.Abs(a.weight-z.weight) > 0.8
	payoff := z.weight > a.weight*1.25
	if all || keys {
		add(in.bridge(bar, a, z))
	}
	if all || moods {
		add(in.river(bar))
	}
	if all || (sudden && !payoff) {
		add(in.fog(bar, z))
	}
	if all || pace {
		add(in.gait(bar, a, z))
	}
	if all || payoff {
		add(in.cliff(bar))
	}
	return out
}

// article is the one a note's name takes when said aloud: an F, a G.
func article(note string) string {
	if strings.ContainsRune("AEF", []rune(note)[0]) {
		return "an"
	}
	return "a"
}
