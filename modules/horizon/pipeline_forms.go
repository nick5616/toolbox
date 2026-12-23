package horizon

import (
	"fmt"
	"math"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// The two song forms of "Grow a path". Unlike a drawn horizon they are
// arrangements with an opinion, each its own:
//
//   - edm: an intro a DJ can mix into, two drops with the hook chopped and
//     played as the lead, a breakdown between, and an outro to mix out of.
//   - pop: the hook before anything else, then three returns, each of which
//     adds something the one before didn't have.

// band is the sounds sorted by the job they do in a form.
type ensemble struct {
	drums, bass, chords, voice []Part
	hits                       []Part
	hook                       *Part // what the song is remembered by
	sung                       bool  // the hook is a voice
}

func sortBand(parts []Part) ensemble {
	var b ensemble
	for _, p := range parts {
		switch kindOf(p) {
		case kBeat:
			b.drums = append(b.drums, p)
		case kBass:
			b.bass = append(b.bass, p)
		case kSung, kLead:
			b.voice = append(b.voice, p)
		case kBed, kTexture:
			b.chords = append(b.chords, p)
		case kSpice:
			b.hits = append(b.hits, p)
		}
	}
	slices.SortStableFunc(b.voice, func(x, y Part) int { return star(kindOf(y)) - star(kindOf(x)) })
	switch {
	case len(b.voice) > 0:
		b.hook, b.sung = &b.voice[0], kindOf(b.voice[0]) == kSung
	case len(b.chords) > 0:
		b.hook = &b.chords[0]
	case len(b.bass) > 0:
		b.hook = &b.bass[0]
	case len(b.drums) > 0:
		b.hook = &b.drums[0]
	}
	return b
}

// window picks the `n`-bar stretch of a sound, starting on a multiple of n,
// that is loudest and, when `again` is set, comes back most often. It skips
// the stretch at `not` when there is another.
func window(p Part, t *arrange.Track, n float64, again bool, not float64) float64 {
	length := math.Floor(p.Bars)
	if t == nil || length < 2*n {
		return 0
	}
	count := int(length / n)
	energy := make([]float64, count)
	chroma := make([][12]float32, count)
	for w := range count {
		for k := range int(n) {
			bar := w*int(n) + k
			energy[w] += tracks.EnergyAt(t, bar) / n
			c := tracks.ChromaAtBar(t, bar)
			for i := range c {
				chroma[w][i] += c[i]
			}
		}
	}
	like := func(a, b [12]float32) float64 {
		var ab, aa, bb float64
		for i := range a {
			ab += float64(a[i] * b[i])
			aa += float64(a[i] * a[i])
			bb += float64(b[i] * b[i])
		}
		if aa == 0 || bb == 0 {
			return 0
		}
		return ab / math.Sqrt(aa*bb)
	}
	best, at := math.Inf(-1), 0.0
	for w := range count {
		from := float64(w) * n
		if from == not && count > 1 {
			continue
		}
		score := energy[w]
		if again {
			for o := range count {
				if o != w && energy[w] > 0.25 && like(chroma[w], chroma[o]) > 0.92 {
					score += 0.6 / float64(count)
				}
			}
		}
		if score > best+1e-9 {
			best, at = score, from
		}
	}
	return at
}

type former struct {
	d        Document
	by       map[string]*arrange.Track
	b        ensemble
	blocks   []arrange.Block
	sections []arrange.Section
	at       float64
	hookAt   float64 // the hook's stretch in its own sound
	hookLen  float64
	n        int
}

// lay places parts over the current section. opt adjusts each block.
func (f *former) lay(parts []Part, from, bars, offset, loopBars, gain float64, opt func(*arrange.Block)) {
	for _, p := range parts {
		f.n++
		b := arrange.Block{
			ID: fmt.Sprintf("f%03d-%s", f.n, p.ID), Source: p.ID, Bar: f.at + from, Bars: bars, Loop: true,
			GainDB: gain, Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{},
			Effects: []arrange.EffectUse{}, OnPurpose: []arrange.Promise{}, Seed: f.d.Seed + int64(f.n),
		}
		if p.Bars > 0 {
			b.Offset = math.Mod(offset, math.Max(1, math.Floor(p.Bars)))
			if loopBars > 0 && loopBars <= p.Bars {
				b.LoopBars = loopBars
			}
		}
		if opt != nil {
			opt(&b)
		}
		f.blocks = append(f.blocks, b)
	}
}

// groove lays the band's own loudest stretch of each part, so a drop uses the
// part of the song that already feels like one.
func (f *former) groove(parts []Part, from, bars, gain float64, alt bool, opt func(*arrange.Block)) {
	for _, p := range parts {
		not := -1.0
		at := window(p, f.by[p.ID], 4, false, not)
		if alt {
			at = window(p, f.by[p.ID], 4, false, at)
		}
		f.lay([]Part{p}, from, bars, at, 4, gain, opt)
	}
}

func (f *former) hook(from, bars, gain float64, opt func(*arrange.Block)) {
	if f.b.hook != nil {
		f.lay([]Part{*f.b.hook}, from, bars, f.hookAt, f.hookLen, gain, opt)
	}
}

// verse is the voice somewhere other than the hook, sung through.
func (f *former) verse(from, bars, gain float64, round int, opt func(*arrange.Block)) {
	if f.b.hook == nil || len(f.b.voice) == 0 {
		return
	}
	p := *f.b.hook
	start := window(p, f.by[p.ID], 4, false, f.hookAt)
	if round > 0 && p.Bars >= bars*2 {
		start = math.Mod(start+bars, math.Floor(p.Bars))
	}
	f.lay([]Part{p}, from, bars, start, 0, gain, opt)
}

func (f *former) spice(from float64, k int) {
	if len(f.b.hits) == 0 {
		return
	}
	p := f.b.hits[k%len(f.b.hits)]
	f.lay([]Part{p}, from, 1, 0, 0, -3, func(b *arrange.Block) { b.Loop = false })
}

func (f *former) section(name string, bars float64) {
	f.sections = append(f.sections, arrange.Section{ID: fmt.Sprintf("s%d", len(f.sections)), Name: name, Bar: f.at, Bars: bars})
}

func addMove(kind arrange.MoveKind, at, bars, amount float64, params map[string]float64) func(*arrange.Block) {
	return func(b *arrange.Block) {
		if params == nil {
			params = map[string]float64{}
		}
		b.Moves = append(b.Moves, arrange.Move{ID: fmt.Sprintf("%s-%d", kind, len(b.Moves)), Kind: kind, At: at, Bars: bars, Amount: amount, Params: params, Seed: b.Seed})
	}
}

func all(opts ...func(*arrange.Block)) func(*arrange.Block) {
	return func(b *arrange.Block) {
		for _, o := range opts {
			o(b)
		}
	}
}

func bloomAt(v float64) func(*arrange.Block) {
	return func(b *arrange.Block) { b.Bloom = []arrange.CurvePoint{{At: 0, V: v}} }
}

func fades(in, out float64) func(*arrange.Block) {
	return func(b *arrange.Block) { b.FadeIn, b.FadeOut = in, out }
}

// buildForm arranges the parts into the named form. bars < 80 makes the short
// cut (half-length sections).
func buildForm(form string, d Document, by map[string]*arrange.Track, bars int) (GrowResult, error) {
	f := &former{d: d, by: by, b: sortBand(d.Parts)}
	if len(f.b.drums)+len(f.b.bass)+len(f.b.chords)+len(f.b.voice) == 0 {
		return GrowResult{}, core.ValidationError("These are all single hits: add a loop or a song", nil)
	}
	f.hookLen = 4
	if form == "edm" {
		f.hookLen = 2
	}
	if f.b.hook != nil {
		p := *f.b.hook
		f.hookLen = math.Min(f.hookLen, math.Max(1, math.Floor(p.Bars)))
		f.hookAt = window(p, by[p.ID], f.hookLen, true, -1)
	}
	var reason string
	switch form {
	case "edm":
		f.edm(bars > 0 && bars < 80)
		reason = "Mix in, two drops with the hook as the lead, mix out"
	case "pop":
		f.pop(bars > 0 && bars < 48)
		reason = "Hook first, then three returns that each add something"
	default:
		return GrowResult{}, core.ValidationError("Pick a form", nil)
	}
	path := Path{
		ID: "root", Kind: "drawn", Seed: d.Seed, Bars: f.at, Blocks: f.blocks,
		Sections: f.sections, Locked: []string{}, Reason: reason,
	}
	res := GrowResult{Path: path, Plots: []Plot{}, Notes: []string{}}
	if f.b.hook != nil {
		res.Notes = append(res.Notes, fmt.Sprintf("The hook is bar %d of “%s”.", int(f.hookAt)+1, f.b.hook.Name))
	}
	return res, nil
}

// edm: 112 bars, or 56 in the short cut.
func (f *former) edm(short bool) {
	k := 1.0
	if short {
		k = 0.5
	}
	b := f.b
	// Parts of the voice that aren't the hook: other leads and backing singers.
	var others []Part
	if len(b.voice) > 1 {
		others = b.voice[1:]
	}
	chords := b.chords
	step := func(name string, bars float64, build func(n float64)) {
		n := bars * k
		f.section(name, n)
		build(n)
		f.at += n
	}

	step("Mix in", 16, func(n float64) {
		f.groove(b.drums, 0, n, -2, false, addMove(arrange.MoveFilterBuild, 0, n/2, 0.7, map[string]float64{"from": 0.3, "to": 0.5}))
		f.lay(chords, n/2, n/2, 0, 0, -9, fades(n/4, 0))
		if len(b.drums) == 0 {
			f.lay(chords, 0, n/2, 0, 0, -12, fades(n/4, 0))
		}
	})
	step("Verse", 16, func(n float64) {
		f.groove(b.drums, 0, n, -2, false, nil)
		f.groove(b.bass, 0, n, -3, true, nil)
		f.lay(chords, 0, n, 0, 0, -6, nil)
		f.verse(0, n, -1, 0, nil)
	})
	build := func(name string) {
		step(name, 8, func(n float64) {
			// The kick steps out for the last beat, so the drop lands on silence.
			f.groove(b.drums, 0, n, -3, true, addMove(arrange.MoveDropOut, n-0.25, 0.25, 1, nil))
			f.lay(chords, 0, n, 0, 0, -5, all(addMove(arrange.MoveFilterBuild, 0, n, 0.95, map[string]float64{"from": 0.15, "to": 0.62}), addMove(arrange.MoveDropOut, n-0.25, 0.25, 1, nil)))
			// The hook arrives in pieces: whole, then half, then stuttering.
			f.hook(0, n/2, -6, nil)
			f.hook(n/2, n/2, -3, all(addMove(arrange.MoveStutter, n/2-1, 0.75, 1, map[string]float64{"div": 8}), addMove(arrange.MoveDropOut, n/2-0.25, 0.25, 1, nil)))
		})
	}
	drop := func(name string, second bool) {
		step(name, 16, func(n float64) {
			f.groove(b.drums, 0, n, 0, false, nil)
			f.groove(b.bass, 0, n, -1, false, nil)
			f.groove(chords, 0, n, -8, false, addMove(arrange.MoveWiden, 0, n, 0.6, nil))
			// The hook is the lead, cut up on the grid; a new order every 4 bars.
			for at := 0.0; at < n; at += 4 {
				l := math.Min(4, n-at)
				seed := int64(at)
				if second {
					seed += 101
				}
				f.hook(at, l, 1, func(x *arrange.Block) {
					x.Seed += seed
					addMove(arrange.MoveChop, l/2, l/2, 0.8, map[string]float64{"div": 8})(x)
					if second && at+l >= n-1e-9 {
						addMove(arrange.MoveStutter, l-1, 1, 1, map[string]float64{"div": 16})(x)
					}
				})
			}
			f.spice(0, 0)
			if second {
				// The second drop is not the first again: everyone else joins.
				f.lay(others, n/2, n/2, 0, 0, -6, addMove(arrange.MoveWiden, 0, n/2, 0.8, nil))
				f.spice(n/2, 1)
			}
		})
	}
	build("Build")
	drop("Drop", false)
	step("Break", 16, func(n float64) {
		f.lay(chords, 0, n, 0, 0, -4, addMove(arrange.MoveFog, n-2, 2, 0.5, nil))
		if len(chords) == 0 {
			f.groove(b.bass, 0, n, -8, false, bloomAt(1))
		}
		// The hook whole, unhurried: the only place it is heard as it was made.
		f.lay(one(f.b.hook), 0, n, f.hookAt, 0, -2, addMove(arrange.MoveEchoOut, n-1, 1, 0.7, nil))
	})
	build("Build again")
	drop("Second drop", true)
	step("Mix out", 16, func(n float64) {
		f.groove(b.drums, 0, n, -1, false, fades(0, n/4))
		f.groove(b.bass, 0, n/2, -4, false, fades(0, n/4))
		f.spice(0, 0)
	})
}

func one(p *Part) []Part {
	if p == nil {
		return nil
	}
	return []Part{*p}
}

// pop: 64 bars, or 32 in the short cut.
func (f *former) pop(short bool) {
	k := 1.0
	if short {
		k = 0.5
	}
	b := f.b
	var extra []Part // what only later returns get
	if len(b.voice) > 1 {
		extra = b.voice[1:]
	}
	step := func(name string, bars float64, build func(n float64)) {
		n := bars * k
		f.section(name, n)
		build(n)
		f.at += n
	}
	verse := func(name string, round int) {
		step(name, 8, func(n float64) {
			f.groove(b.drums, 0, n, -4, true, nil)
			f.groove(b.bass, 0, n, -4, true, nil)
			f.lay(b.chords, 0, n, float64(round)*n, 0, -8, nil)
			f.verse(0, n, -1, round, nil)
		})
	}
	// Four bars of the hook with almost nothing under it: the promise.
	step("Cold open", 4, func(n float64) {
		f.hook(0, n, 0, nil)
		f.lay(b.chords, 0, n, 0, 0, -10, bloomAt(2))
	})
	verse("Verse", 0)
	step("Hook", 8, func(n float64) {
		f.groove(b.drums, 0, n, -1, false, nil)
		f.groove(b.bass, 0, n, -2, false, nil)
		f.lay(b.chords, 0, n, 0, 0, -6, nil)
		f.hook(0, n, 0, nil)
		f.spice(0, 0)
	})
	verse("Second verse", 1)
	step("Hook, wider", 8, func(n float64) {
		f.groove(b.drums, 0, n, -1, false, nil)
		f.groove(b.bass, 0, n, -2, false, nil)
		f.lay(b.chords, 0, n, 0, 0, -5, addMove(arrange.MoveWiden, 0, n, 0.9, nil))
		f.hook(0, n, 0, nil)
		// What this return adds: answers in the gaps.
		if len(extra) > 0 {
			f.lay(extra, 0, n, 0, 0, -7, addMove(arrange.MoveCallResponse, 0, n, 1, map[string]float64{"phase": 1}))
		} else {
			f.lay(b.chords, n/2, n/2, 0, 0, -9, all(bloomAt(4), addMove(arrange.MoveCallResponse, 0, n/2, 1, map[string]float64{"phase": 1})))
		}
		f.spice(0, 1)
	})
	step("Bridge", 8, func(n float64) {
		// The floor goes: chords and one line, held back.
		f.lay(b.chords, 0, n, n, 0, -4, bloomAt(1.2))
		f.verse(0, n, -3, 1, addMove(arrange.MoveEchoOut, n-1, 1, 0.6, nil))
		if len(b.chords) == 0 {
			f.groove(b.bass, 0, n, -8, true, bloomAt(1))
		}
		f.groove(b.drums, n-1, 1, -4, false, addMove(arrange.MoveStutter, 0, 0.75, 1, map[string]float64{"div": 8}))
	})
	step("Hook, everything", 16, func(n float64) {
		f.groove(b.drums, 0, n, 0, false, nil)
		f.groove(b.bass, 0, n, -1, false, nil)
		f.lay(b.chords, 0, n, 0, 0, -5, bloomAt(3.8))
		f.hook(0, n-1, 0, nil)
		f.hook(n-1, 1, 0, addMove(arrange.MoveEchoOut, 0, 1, 0.9, nil))
		// What this return adds: everybody, all the way to the end.
		f.lay(extra, n/2, n/2, 0, 0, -6, addMove(arrange.MoveWiden, 0, n/2, 1, nil))
		f.spice(0, 0)
		f.spice(n/2, 1)
	})
	step("Ring out", 4, func(n float64) {
		f.lay(b.chords, 0, n, 0, 0, -6, fades(0, n*0.75))
		f.hook(0, n, -8, all(bloomAt(2), fades(0, n)))
		if len(b.chords) == 0 && f.b.hook == nil {
			f.groove(b.drums, 0, n, -10, false, fades(0, n))
		}
	})
}
