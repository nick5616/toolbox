package overprint

import (
	"math"

	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
)

// The bed draws a block as loud as its recording is. Twists, a part that a
// song's whole mix already has, or a file that is gone can make it silent all
// the same: then the bed has to say so.

const (
	quietStep = 0.25 // bars
	quietMin  = 0.5  // bars; anything shorter is a rhythm, not a silence
	inaudible = 0.02
)

// quiet is where a print's blocks are drawn but the mixer plays nothing, and
// what does it: a twist's ID, or "" when it isn't one.
func quiet(p Print, built Built, plan arrange.SoundPlan, lanes []render.Lane) []Mark {
	out := []Mark{}
	if p.BPM <= 0 {
		return out
	}
	barSec := 240 / p.BPM
	n := int(math.Ceil(p.Bars/quietStep)) + 1
	heard := map[string][]bool{}
	source := map[string]string{}
	for _, l := range lanes {
		source[l.ID] = l.Source
	}
	for _, l := range plan.Lanes {
		id := source[l.ID]
		if heard[id] == nil {
			heard[id] = make([]bool, n)
		}
		for _, c := range l.Clips {
			for i := max(0, int(c.AtSec/barSec/quietStep)); i < n; i++ {
				at := (float64(i) + 0.5) * quietStep * barSec
				if at >= c.AtSec+c.Sec {
					break
				}
				if at >= c.AtSec && envAt(c.Env, at-c.AtSec) > inaudible {
					heard[id][i] = true
				}
			}
		}
	}
	for _, src := range built.Score.Sources {
		if src.Bars <= 0 {
			continue // hits are drawn one by one
		}
		drawn := make([]bool, n)
		for _, b := range p.Blocks {
			if b.Source != src.ID || b.Muted {
				continue
			}
			for i := max(0, int(b.Bar/quietStep)); i < n && (float64(i)+0.5)*quietStep < b.Bar+b.Bars; i++ {
				if (float64(i)+0.5)*quietStep >= b.Bar {
					drawn[i] = true
				}
			}
		}
		h := heard[src.ID]
		for i := 0; i < n; i++ {
			from := i
			for i < n && drawn[i] && (h == nil || !h[i]) {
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

// culprit is the twist whose mark covers most of a silence.
func culprit(marks []Mark, q Mark) string {
	best, who := 0.0, ""
	for _, m := range marks {
		if m.Source != q.Source || m.Twist == "swing" {
			continue
		}
		over := math.Min(m.Bar+m.Bars, q.Bar+q.Bars) - math.Max(m.Bar, q.Bar)
		if over > best+1e-9 {
			best, who = over, m.Twist
		}
	}
	return who
}

// envAt reads a clip's gain line (empty = 1).
func envAt(env []arrange.SoundPoint, sec float64) float64 {
	if len(env) == 0 {
		return 1
	}
	if sec <= env[0].Sec {
		return env[0].V
	}
	for i := 1; i < len(env); i++ {
		if sec <= env[i].Sec {
			a, b := env[i-1], env[i]
			if b.Sec <= a.Sec {
				return b.V
			}
			return a.V + (b.V-a.V)*(sec-a.Sec)/(b.Sec-a.Sec)
		}
	}
	return env[len(env)-1].V
}

// LaneLoud is a track's gain along a print: 1 = as loud as the recording is,
// 0 = silent, sampled every Step bars.
type LaneLoud struct {
	Source string    `json:"source"`
	Step   float64   `json:"step"`
	V      []float32 `json:"v"`
}
