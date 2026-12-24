package overprint

import (
	"math"

	"toolbox/core/arrange"
)

// quietFrom (loud.go) finds these. The bed draws a block as loud as its recording is. Twists, a part that a
// song's whole mix already has, or a file that is gone can make it silent all
// the same: then the bed has to say so.

const (
	quietStep = 0.25 // bars
	quietMin  = 0.5  // bars; anything shorter is a rhythm, not a silence
	inaudible = 0.02
)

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
