package render

import (
	"math"
	"strings"

	"toolbox/core/arrange"
)

// Colouring moves and Cabinet effects become inserts on the block's lane, open
// only for their stretch. Their tails ring past it.

// The filter device is one knob (-1..1): left of the middle a low-pass closes,
// right of it a high-pass rises. filterDead is its still centre.
const filterDead = 0.02

// highPassAt is the knob position that high-passes at hz (the device sweeps
// 20 Hz to 8 kHz).
func highPassAt(hz float64) float64 {
	return filterDead + (1-filterDead)*math.Log(hz/20)/math.Log(8000.0/20)
}

func (b *builder) lowCut(id string, fromSec, toSec float64) (arrange.SoundInsert, bool) {
	return b.insert(id, "filter", fromSec, toSec, map[string]float64{"amount": highPassAt(lowCutHz), "res": 0}, nil)
}

func (b *builder) moveInserts(bl *arrange.Block) []arrange.SoundInsert {
	var out []arrange.SoundInsert
	for _, m := range bl.Moves {
		from, to := span(m, bl.Bars)
		if to-from <= 1e-6 {
			continue
		}
		f, t := (bl.Bar+from)*b.barSec, (bl.Bar+to)*b.barSec
		id := bl.ID + ":" + m.ID
		amount := math.Max(0, math.Min(1, m.Amount))
		if m.Amount == 0 {
			amount = 1
		}
		add := func(in arrange.SoundInsert, ok bool) {
			if ok {
				out = append(out, in)
			}
		}
		switch m.Kind {
		case arrange.MoveFilterBuild:
			// "from"/"to" are 0..1: below 0.5 a low-pass, above it a high-pass.
			a, z := param(m, "from", 0.05), param(m, "to", 0.5)
			add(b.filterSweep(id, f, t, a, z, amount))
		case arrange.MoveEchoOut:
			beat := b.barSec / 4
			at := math.Max(f, t-beat)
			add(b.insert(id, "echo", at, t, map[string]float64{"time": echoThreeSixteenths, "feedback": 0.35 + 0.4*amount, "mix": 0.3 + 0.4*amount}, nil))
		case arrange.MoveWiden:
			add(b.insert(id, "width", f, t, map[string]float64{"width": 1 + amount}, nil))
		case arrange.MoveFog:
			curve := []arrange.SoundPoint{{Sec: f, V: 0}, {Sec: t, V: 0.25 + 0.5*amount}}
			add(b.insert(id, "reverb", f, t, map[string]float64{"size": 0.8, "decay": 2 + 4*amount}, map[string][]arrange.SoundPoint{"mix": curve}))
		}
	}
	return out
}

// echoThreeSixteenths is the echo's 3/16 choice (blocks/dsp/lib/sync.ts).
const echoThreeSixteenths = 4

// filterSweep moves the one-knob position (0 = closed low-pass, 0.5 = open,
// 1 = closed high-pass) from a towards z.
func (b *builder) filterSweep(id string, fromSec, toSec, a, z, amount float64) (arrange.SoundInsert, bool) {
	z = a + (z-a)*amount
	curve := []arrange.SoundPoint{{Sec: fromSec, V: 2*a - 1}, {Sec: toSec, V: 2*z - 1}}
	return b.insert(id, "filter", fromSec, toSec, map[string]float64{"res": 0.25}, map[string][]arrange.SoundPoint{"amount": curve})
}

// effectInserts lays Cabinet effects: knobs are 0..1 of their range.
func (b *builder) effectInserts(bl *arrange.Block) []arrange.SoundInsert {
	var out []arrange.SoundInsert
	for _, e := range bl.Effects {
		from := math.Max(0, e.At)
		to := bl.Bars
		if e.Bars > 0 {
			to = math.Min(bl.Bars, from+e.Bars)
		}
		if to-from <= 1e-6 {
			continue
		}
		f, t := (bl.Bar+from)*b.barSec, (bl.Bar+to)*b.barSec
		def, ok := Device(e.Effect)
		if !ok {
			b.insert("", e.Effect, 0, 0, nil, nil) // notes it
			continue
		}
		params := map[string]float64{}
		for k, v := range e.Params {
			if p, ok := def.param(k); ok {
				params[k] = p.Real(v)
			}
		}
		curves := map[string][]arrange.SoundPoint{}
		for k, c := range e.Curves {
			p, ok := def.param(k)
			if !ok || len(c) == 0 {
				continue
			}
			c = sortedCurve(c)
			// Knobs move in their own units: follow log knobs in steps.
			var pts []arrange.SoundPoint
			for i, pt := range c {
				if i > 0 && p.Scale == "log" {
					a := c[i-1]
					for s := 1; s < 8; s++ {
						x := float64(s) / 8
						pts = append(pts, arrange.SoundPoint{Sec: f + (a.At+(pt.At-a.At)*x)*b.barSec, V: p.Real(a.V + (pt.V-a.V)*x)})
					}
				}
				pts = append(pts, arrange.SoundPoint{Sec: f + pt.At*b.barSec, V: p.Real(pt.V)})
			}
			curves[k] = pts
		}
		if in, ok := b.insert(bl.ID+":"+e.ID, e.Effect, f, t, params, curves); ok {
			if e.Seed != 0 {
				in.Seed = e.Seed
			}
			out = append(out, in)
		}
	}
	return out
}

type savedResult struct {
	gain    []arrange.CurvePoint // dB over block bars
	mutes   []mute
	inserts []arrange.SoundInsert
}

// savedMoves lays the moves kept from Jam, stretched to each use's length.
func (b *builder) savedMoves(bl *arrange.Block) savedResult {
	var out savedResult
	for _, m := range bl.Moves {
		if m.Kind != arrange.MoveSaved {
			continue
		}
		from, to := span(m, bl.Bars)
		var sv Saved
		ok := false
		if b.in.Saved != nil {
			sv, ok = b.in.Saved(m.Ref)
		}
		if !ok || sv.Bars <= 0 {
			b.note("A saved move is missing, so it was left out.")
			continue
		}
		k := (to - from) / sv.Bars
		for ci, c := range sv.Controls {
			if len(c.Curve) == 0 {
				continue
			}
			start := from + c.At*k
			pts := sortedCurve(c.Curve)
			for i := range pts {
				pts[i].At *= k
			}
			switch c.Control {
			case "gain", "volume":
				// The fader: 1 is where it was, 0 silent. It returns after the move.
				g := []arrange.CurvePoint{{At: start - 1e-3, V: 0}}
				for _, p := range pts {
					g = append(g, arrange.CurvePoint{At: start + p.At, V: math.Max(-90, 40*math.Log10(math.Max(1e-5, math.Min(1, p.V))))})
				}
				g = append(g, arrange.CurvePoint{At: start + c.Bars*k + 1e-3, V: 0})
				out.gain = append(out.gain, g...)
				continue
			case "mute":
				for i, p := range pts {
					if p.V < 0.5 {
						continue
					}
					end := start + c.Bars*k
					if i+1 < len(pts) {
						end = start + pts[i+1].At
					}
					out.mutes = append(out.mutes, mute{start + p.At, math.Min(end, to)})
				}
				continue
			}
			if b.in.Dry {
				continue
			}
			f, t := (bl.Bar+start)*b.barSec, (bl.Bar+math.Min(to, start+c.Bars*k))*b.barSec
			id := bl.ID + ":" + m.ID + ":" + strings.ReplaceAll(c.Control, ".", "-")
			sec := func(at float64) float64 { return f + at*b.barSec }
			control := c.Control
			if control == "filter" {
				control = "filter.amount"
			}
			dev, name, found := strings.Cut(control, ".")
			def, ok := Device(dev)
			p, has := def.param(name)
			if !found || !ok || !has {
				b.note("Part of a saved move plays only in Jam.")
				continue
			}
			curve := make([]arrange.SoundPoint, len(pts))
			for i, pt := range pts {
				curve[i] = arrange.SoundPoint{Sec: sec(pt.At), V: p.Real(pt.V)}
			}
			if in, ok := b.insert(id, dev, f, t, nil, map[string][]arrange.SoundPoint{name: curve}); ok {
				in.ID = id + ":" + string(rune('a'+ci%26))
				out.inserts = append(out.inserts, in)
			}
		}
	}
	return out
}
