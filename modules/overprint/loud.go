package overprint

import (
	"math"

	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
)

// How loud each track really comes out, for the bed to draw honestly.

// loud is every track's gain along the print, a quarter bar at a time: the
// plan's clips through their envelopes, the lane's level, and what a filter or a
// telephone takes away.
func loud(p Print, plan arrange.SoundPlan, lanes []render.Lane) []LaneLoud {
	out := []LaneLoud{}
	if p.BPM <= 0 || p.Bars <= 0 {
		return out
	}
	barSec := 240 / p.BPM
	n := int(math.Ceil(p.Bars / quietStep))
	source := map[string]string{}
	for _, l := range lanes {
		source[l.ID] = l.Source
	}
	at := map[string]int{}
	for _, l := range plan.Lanes {
		id := source[l.ID]
		k, ok := at[id]
		if !ok {
			k = len(out)
			at[id] = k
			out = append(out, LaneLoud{Source: id, Step: quietStep, V: make([]float32, n)})
		}
		own := make([]float64, n)
		gain := math.Pow(10, l.GainDB/20)
		for _, c := range l.Clips {
			for i := max(0, int(c.AtSec/barSec/quietStep)); i < n; i++ {
				sec := (float64(i) + 0.5) * quietStep * barSec
				if sec >= c.AtSec+c.Sec {
					break
				}
				if sec >= c.AtSec {
					own[i] += envAt(c.Env, sec-c.AtSec) * gain
				}
			}
		}
		for i, v := range own {
			if v <= 0 {
				continue
			}
			sec := (float64(i) + 0.5) * quietStep * barSec
			for _, in := range l.Inserts {
				v *= through(in, sec)
			}
			// lanes of one track never add up to more than it was
			out[k].V[i] = max(out[k].V[i], float32(math.Min(1.5, v)))
		}
	}
	return out
}

// through is roughly what a device leaves of a sound's loudness.
func through(in arrange.SoundInsert, sec float64) float64 {
	if in.Off || in.ToSec > in.FromSec && (sec < in.FromSec || sec >= in.ToSec) {
		return 1
	}
	switch in.Device {
	case "filter":
		a := in.Params["amount"]
		if c := in.Curves["amount"]; len(c) > 0 {
			a = envAt(c, sec)
		}
		return 1 - 0.7*math.Min(1, math.Abs(a))
	case "telephone":
		return 0.6
	}
	return 1
}

// quietFrom is where blocks are drawn but their track comes out silent.
func quietFrom(p Print, built Built, louds []LaneLoud) []Mark {
	out := []Mark{}
	n := int(math.Ceil(p.Bars/quietStep)) + 1
	for _, src := range built.Score.Sources {
		if src.Bars <= 0 {
			continue // hits are drawn one by one
		}
		var v []float32
		for _, l := range louds {
			if l.Source == src.ID {
				v = l.V
			}
		}
		drawn := make([]bool, n)
		for _, b := range p.Blocks {
			if b.Source != src.ID || b.Muted {
				continue
			}
			for i := max(0, int(b.Bar/quietStep)); i < n && (float64(i)+0.5)*quietStep < b.Bar+b.Bars; i++ {
				drawn[i] = drawn[i] || (float64(i)+0.5)*quietStep >= b.Bar
			}
		}
		silent := func(i int) bool { return drawn[i] && (i >= len(v) || float64(v[i]) <= inaudible) }
		for i := 0; i < n; i++ {
			from := i
			for i < n && silent(i) {
				i++
			}
			if bars := float64(i-from) * quietStep; bars >= quietMin {
				m := Mark{Source: src.ID, Bar: float64(from) * quietStep, Bars: bars}
				m.Twist = culprit(built.Marks, m)
				out = append(out, m)
			}
		}
	}
	return out
}

// withChains gives a render each track's own chain of devices.
func withChains(in render.Input, p Print) render.Input {
	for _, m := range p.Mix {
		for _, e := range m.Effects {
			if in.Chains == nil {
				in.Chains = map[string][]render.Chain{}
			}
			in.Chains[m.Source] = append(in.Chains[m.Source], render.Chain{ID: e.ID, Device: e.Device, Off: e.Off, Params: e.Params})
		}
	}
	return in
}
