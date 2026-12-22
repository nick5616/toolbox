// Package mixfake is a stand-in AudioHost for tests: it really mixes a plan's
// clips (gain, envelopes, equal-power fades, loops, reverse, rate) from WAV
// files, so export and floor maths are tested end to end without a window.
// Inserts and ducking are ignored.
package mixfake

import (
	"context"
	"math"
	"os"
	"path/filepath"
	"strconv"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
)

// Host implements arrange.AudioHost.
type Host struct {
	Err   error // what HostError returns
	Plans []arrange.SoundPlan
}

// HostError implements arrange.AudioHost.
func (h *Host) HostError() error { return h.Err }

// RenderSound implements arrange.AudioHost.
func (h *Host) RenderSound(_ context.Context, job *core.JobContext, plan arrange.SoundPlan) (arrange.SoundResult, error) {
	h.Plans = append(h.Plans, plan)
	type audio struct{ l, r []float64 }
	buffers := map[string]audio{}
	for _, b := range plan.Buffers {
		l, r, _, err := wav.ReadAll(b.Path)
		if err != nil {
			return arrange.SoundResult{}, err
		}
		buffers[b.ID] = audio{l, r}
	}
	sr := float64(plan.SampleRate)
	n := int(math.Round(plan.Seconds * sr))
	res := arrange.SoundResult{Stems: map[string]string{}, Seconds: plan.Seconds}
	mixL, mixR := make([]float64, n), make([]float64, n)
	dir, err := os.MkdirTemp(job.TempDir, "mixfake-*")
	if err != nil {
		return res, err
	}
	for li, lane := range plan.Lanes {
		outL, outR := make([]float64, n), make([]float64, n)
		for _, c := range lane.Clips {
			buf := buffers[c.Buffer]
			rate := c.Rate
			if rate <= 0 {
				rate = 1
			}
			start := int(math.Round(c.AtSec * sr))
			loop := c.LoopSec * sr
			span := loop
			if span == 0 {
				span = c.Sec * rate * sr
			}
			for i := 0; i < int(math.Round(c.Sec*sr)); i++ {
				o := start + i
				if o < 0 || o >= n {
					continue
				}
				off := float64(i) * rate
				if loop > 0 {
					off = math.Mod(off, loop)
				}
				pos := c.InSec*sr + off
				if c.Reverse {
					pos = c.InSec*sr + span - 1 - off
				}
				k := int(math.Floor(pos))
				f := pos - float64(k)
				if f > 1-1e-6 {
					k, f = k+1, 0
				}
				if k < 0 || k >= len(buf.l) {
					continue
				}
				next := min(k+1, len(buf.l)-1)
				t := float64(i) / sr
				g := gainAt(c.Env, t)
				if t < c.FadeIn {
					g *= math.Sin(t / c.FadeIn * math.Pi / 2)
				}
				if rem := c.Sec - t; rem < c.FadeOut {
					g *= math.Sin(math.Max(0, rem/c.FadeOut) * math.Pi / 2)
				}
				outL[o] += g * (buf.l[k] + (buf.l[next]-buf.l[k])*f)
				outR[o] += g * (buf.r[k] + (buf.r[next]-buf.r[k])*f)
			}
		}
		for i := range outL {
			mixL[i] += outL[i]
			mixR[i] += outR[i]
			res.PeakDB = math.Max(res.PeakDB, math.Max(math.Abs(outL[i]), math.Abs(outR[i])))
		}
		if plan.Stems {
			p := filepath.Join(dir, "lane-"+strconv.Itoa(len(h.Plans))+"-"+strconv.Itoa(li)+".wav")
			if err := wav.Write(p, plan.SampleRate, wav.Float32, outL, outR); err != nil {
				return res, err
			}
			res.Stems[lane.ID] = p
		}
	}
	if plan.Mix {
		res.Mix = filepath.Join(dir, "mix-"+strconv.Itoa(len(h.Plans))+".wav")
		if err := wav.Write(res.Mix, plan.SampleRate, wav.Float32, mixL, mixR); err != nil {
			return res, err
		}
	}
	res.PeakDB = 20 * math.Log10(res.PeakDB+1e-12)
	return res, nil
}

func gainAt(env []arrange.SoundPoint, t float64) float64 {
	if len(env) == 0 {
		return 1
	}
	if t <= env[0].Sec {
		return env[0].V
	}
	for i := 1; i < len(env); i++ {
		if t <= env[i].Sec {
			a, z := env[i-1], env[i]
			if z.Sec <= a.Sec {
				return z.V
			}
			return a.V + (z.V-a.V)*(t-a.Sec)/(z.Sec-a.Sec)
		}
	}
	return env[len(env)-1].V
}
