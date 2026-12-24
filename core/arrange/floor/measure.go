package floor

import (
	"fmt"
	"math"
	"sort"

	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
)

// Measured limits.
const (
	TruePeakCeiling = -1.0 // dBTP
	MedianAlignMs   = 12.0
	P95AlignMs      = 30.0
	// SilenceBars: longer than this with something meant to sound is an accident.
	SilenceBars    = 2.0
	silenceFloorDB = -60.0
	LoudnessSlack  = 1.5 // LU against the neighbour
)

// Audio is a render in memory.
type Audio struct {
	Rate int
	L, R []float64
}

// ReadAudio loads a WAV file.
func ReadAudio(path string) (Audio, error) {
	l, r, rate, err := wav.ReadAll(path)
	if err != nil {
		return Audio{}, err
	}
	return Audio{Rate: rate, L: l, R: r}, nil
}

// TruePeakDB is the peak of the reconstructed waveform (4x oversampled), dBTP.
func TruePeakDB(a Audio) float64 {
	// Three fractional phases of a windowed sinc; phase 0 is the samples.
	const taps = 24
	var k [3][taps]float64
	for p := range k {
		frac := float64(p+1) / 4
		sum := 0.0
		for i := range k[p] {
			x := float64(i-taps/2+1) - frac
			w := 0.42 + 0.5*math.Cos(math.Pi*x/(taps/2)) + 0.08*math.Cos(2*math.Pi*x/(taps/2))
			v := w
			if x != 0 {
				v = w * math.Sin(math.Pi*x) / (math.Pi * x)
			}
			k[p][i] = v
			sum += v
		}
		for i := range k[p] {
			k[p][i] /= sum
		}
	}
	peak := 0.0
	for _, ch := range [2][]float64{a.L, a.R} {
		for _, v := range ch {
			peak = math.Max(peak, math.Abs(v))
		}
		// Between-sample peaks only matter near the loudest samples.
		near := peak * 0.5
		for n := 0; n+1 < len(ch); n++ {
			if math.Abs(ch[n]) < near && math.Abs(ch[n+1]) < near {
				continue
			}
			for p := range k {
				s := 0.0
				for i := range taps {
					j := n + i - taps/2 + 1
					if j >= 0 && j < len(ch) {
						s += ch[j] * k[p][i]
					}
				}
				peak = math.Max(peak, math.Abs(s))
			}
		}
	}
	return 20 * math.Log10(peak+1e-12)
}

type biquad struct{ b0, b1, b2, a1, a2, x1, x2, y1, y2 float64 }

func (q *biquad) tick(x float64) float64 {
	y := q.b0*x + q.b1*q.x1 + q.b2*q.x2 - q.a1*q.y1 - q.a2*q.y2
	q.x2, q.x1, q.y2, q.y1 = q.x1, x, q.y1, y
	return y
}

// kWeighting is BS.1770's shelf and high-pass, designed for the rate.
func kWeighting(rate float64) (biquad, biquad) {
	f0, g, q := 1681.974450955533, 3.999843853973347, 0.7071752369554196
	k := math.Tan(math.Pi * f0 / rate)
	vh := math.Pow(10, g/20)
	vb := math.Pow(vh, 0.4996667741545416)
	a0 := 1 + k/q + k*k
	shelf := biquad{b0: (vh + vb*k/q + k*k) / a0, b1: 2 * (k*k - vh) / a0, b2: (vh - vb*k/q + k*k) / a0, a1: 2 * (k*k - 1) / a0, a2: (1 - k/q + k*k) / a0}
	f0, q = 38.13547087602444, 0.5003270373238773
	k = math.Tan(math.Pi * f0 / rate)
	a0 = 1 + k/q + k*k
	high := biquad{b0: 1, b1: -2, b2: 1, a1: 2 * (k*k - 1) / a0, a2: (1 - k/q + k*k) / a0}
	return shelf, high
}

// LUFS is the integrated loudness (BS.1770-4, gated). -120 for silence.
func LUFS(a Audio) float64 {
	block, hop := a.Rate*4/10, a.Rate/10
	if len(a.L) < block {
		block, hop = len(a.L), max(1, len(a.L))
	}
	if block == 0 {
		return -120
	}
	power := make([]float64, len(a.L))
	for _, ch := range [2][]float64{a.L, a.R} {
		s, h := kWeighting(float64(a.Rate))
		for i, v := range ch {
			y := h.tick(s.tick(v))
			power[i] += y * y
		}
	}
	var z []float64
	for at := 0; at+block <= len(power); at += hop {
		sum := 0.0
		for _, v := range power[at : at+block] {
			sum += v
		}
		z = append(z, sum/float64(block))
	}
	gated := func(thr float64) (float64, bool) {
		sum, n := 0.0, 0
		for _, v := range z {
			if v > thr {
				sum, n = sum+v, n+1
			}
		}
		return sum / math.Max(1, float64(n)), n > 0
	}
	abs := math.Pow(10, (-70+0.691)/10)
	mean, ok := gated(abs)
	if !ok {
		return -120
	}
	mean, ok = gated(math.Max(abs, mean*0.1))
	if !ok {
		return -120
	}
	return -0.691 + 10*math.Log10(mean)
}

// Onsets are the attacks in a sound, in seconds.
func Onsets(a Audio) []float64 {
	hop := max(1, a.Rate/1000) // 1 ms
	n := len(a.L) / hop
	env := make([]float64, n)
	for i := range n {
		sum, prev := 0.0, 0.0
		if i > 0 {
			prev = a.L[i*hop-1] + a.R[i*hop-1]
		}
		for k := i * hop; k < (i+1)*hop; k++ {
			v := a.L[k] + a.R[k]
			d := v - 0.95*prev // tilted to the top, where attacks are sharp
			prev = v
			sum += d*d + 0.1*v*v
		}
		env[i] = math.Sqrt(sum / float64(hop))
	}
	top := 0.0
	for _, v := range env {
		top = math.Max(top, v)
	}
	var out []float64
	slow := 0.0
	last := -100
	for i, v := range env {
		if v > top*0.12 && v > 2.5*slow+top*0.02 && i-last > 60 {
			out = append(out, float64(i*hop)/float64(a.Rate))
			last = i
		}
		slow += (v - slow) * 0.06
	}
	return out
}

// Alignment is how close the layers land, in ms: the median and 95th
// percentile, over four-bar stretches, of how far apart two stems sit against
// the grid. Each stem's offset is the typical distance of its hits from the
// nearest 16th, so different rhythms (a bass between the kicks, a swung hat)
// don't count, and a wrong or drifting grid does. windows is how many
// stretches had two stems to compare.
func Alignment(stems []Audio, tempoBPM float64) (medianMs, p95Ms float64, windows int) {
	if tempoBPM <= 0 {
		return 0, 0, 0
	}
	sixteenth := 15 / tempoBPM
	span := 960 / tempoBPM       // four bars
	dev := map[int][][]float64{} // window → stem → deviations
	for i, s := range stems {
		for _, t := range Onsets(s) {
			x := t / sixteenth
			d := (x - math.Round(x)) * sixteenth
			w := int(t / span)
			if dev[w] == nil {
				dev[w] = make([][]float64, len(stems))
			}
			dev[w][i] = append(dev[w][i], d*1000)
		}
	}
	var apart []float64
	for _, w := range dev {
		lo, hi, n := math.Inf(1), math.Inf(-1), 0
		for _, d := range w {
			if len(d) < 4 {
				continue
			}
			sort.Float64s(d)
			m := d[len(d)/2]
			lo, hi, n = math.Min(lo, m), math.Max(hi, m), n+1
		}
		if n > 1 {
			apart = append(apart, hi-lo)
		}
	}
	if len(apart) == 0 {
		return 0, 0, 0
	}
	sort.Float64s(apart)
	return apart[len(apart)/2], apart[min(len(apart)-1, len(apart)*95/100)], len(apart)
}

// Clicks finds steps at the given times (the edits). A click is one or two
// samples that jump while everything around them is smooth; a drum's attack is
// rough for milliseconds and like its neighbours, so it passes.
func Clicks(a Audio, edges []float64) []float64 {
	var out []float64
	near := a.Rate * 6 / 1000
	wide := a.Rate * 260 / 1000
	ring := a.Rate * 3 / 1000
	var far, close []float64
	last := -1.0
	for _, t := range edges {
		if t-last < 0.002 {
			continue // one edit, two clips
		}
		last = t
		at := int(t * float64(a.Rate))
		if at <= near+ring || at >= len(a.L)-near-ring {
			continue
		}
		for _, ch := range [2][]float64{a.L, a.R} {
			jump, where := 0.0, at
			for i := at - near; i < at+near; i++ {
				if d := math.Abs(ch[i] - ch[i-1]); d > jump {
					jump, where = d, i
				}
			}
			if jump <= 0.08 {
				continue
			}
			close, far = close[:0], far[:0]
			for i := max(1, where-ring); i < min(len(ch), where+ring); i++ {
				if i < where-2 || i > where+2 {
					close = append(close, math.Abs(ch[i]-ch[i-1]))
				}
			}
			for i := max(1, at-wide); i < min(len(ch), at+wide); i++ {
				if i < at-near || i > at+near {
					far = append(far, math.Abs(ch[i]-ch[i-1]))
				}
			}
			sort.Float64s(close)
			sort.Float64s(far)
			if len(close) > 0 && len(far) > 0 && jump > 4*close[len(close)*9/10] && jump > 2*far[len(far)*999/1000] {
				out = append(out, t)
				break
			}
		}
	}
	return out
}

// Silences are stretches of at least min seconds under -60 dBFS.
func Silences(a Audio, minSec float64) [][2]float64 {
	step := max(1, a.Rate/100)
	thr := math.Pow(10, silenceFloorDB/20)
	var out [][2]float64
	from := -1
	n := (len(a.L) + step - 1) / step
	for i := 0; i <= n; i++ {
		quiet := false
		if i < n {
			quiet = true
			for k := i * step; k < min(len(a.L), (i+1)*step); k++ {
				if math.Abs(a.L[k]) > thr || math.Abs(a.R[k]) > thr {
					quiet = false
					break
				}
			}
		}
		if quiet && from < 0 {
			from = i
		}
		if !quiet && from >= 0 {
			s, e := float64(from*step)/float64(a.Rate), float64(min(len(a.L), i*step))/float64(a.Rate)
			if e-s >= minSec {
				out = append(out, [2]float64{s, e})
			}
			from = -1
		}
	}
	return out
}

// Render is what Measure looks at.
type Render struct {
	Mix   Audio
	Stems []Audio // rhythmic stems, for alignment
	Plan  arrange.SoundPlan
	// Target is the neighbour's loudness in LUFS (0 = none to match).
	Target float64
	// Off are promises switched off for the whole piece.
	Off []arrange.Promise
}

// Report is what was measured.
type Report struct {
	TruePeakDB float64         `json:"truePeakDb"`
	LUFS       float64         `json:"lufs"`
	MedianMs   float64         `json:"alignMedianMs"`
	P95Ms      float64         `json:"alignP95Ms"`
	Clicks     []float64       `json:"clicks"`
	Silences   [][2]float64    `json:"silences"`
	Breaks     []arrange.Break `json:"breaks"`
}

// Measure checks a render against the floor.
func Measure(r Render) Report {
	bar := 240 / r.Plan.TempoBPM
	rep := Report{TruePeakDB: TruePeakDB(r.Mix), LUFS: LUFS(r.Mix), Clicks: []float64{}, Silences: [][2]float64{}, Breaks: []arrange.Break{}}
	off := map[arrange.Promise]bool{}
	for _, p := range r.Off {
		off[p] = true
	}
	add := func(p arrange.Promise, sec float64, format string, args ...any) {
		if off[p] || off[arrange.PromiseAll] {
			return
		}
		rep.Breaks = append(rep.Breaks, arrange.Break{Promise: p, Bar: r.Plan.BarAt(sec), Blocks: []string{}, Message: fmt.Sprintf(format, args...)})
	}
	// where the tempo moves there is no one grid to hold the layers to
	if len(r.Stems) > 1 && len(r.Plan.Tempos) < 2 {
		var n int
		rep.MedianMs, rep.P95Ms, n = Alignment(r.Stems, r.Plan.TempoBPM)
		if n > 0 && (rep.MedianMs > MedianAlignMs || rep.P95Ms > P95AlignMs) {
			add(arrange.PromiseTime, 0, "The layers don't land together: they sit %.0f ms apart. Check the beat grids.", math.Max(rep.MedianMs, rep.P95Ms))
		}
	}
	if rep.TruePeakDB > TruePeakCeiling+0.05 {
		add(arrange.PromiseClean, 0, "The mix peaks at %.1f dBTP, above -1.", rep.TruePeakDB)
	}
	// Edits: where clips start and stop.
	var edges []float64
	sounding := [][2]float64{}
	for _, l := range r.Plan.Lanes {
		for _, c := range l.Clips {
			edges = append(edges, c.AtSec, c.AtSec+c.Sec)
			sounding = append(sounding, [2]float64{c.AtSec, c.AtSec + c.Sec})
		}
	}
	sort.Float64s(edges)
	if c := Clicks(r.Mix, edges); len(c) > 0 {
		rep.Clicks = c
		add(arrange.PromiseClean, c[0], "There's a click at bar %d.", int(r.Plan.BarAt(c[0]))+1)
	}
	for _, s := range Silences(r.Mix, SilenceBars*bar) {
		// Silence is meant where nothing is placed; it's a fault where something is.
		covered := 0.0
		for _, c := range sounding {
			covered = math.Max(covered, math.Min(s[1], c[1])-math.Max(s[0], c[0]))
		}
		if covered >= SilenceBars*bar {
			rep.Silences = append(rep.Silences, s)
			add(arrange.PromiseClean, s[0], "It goes silent for %.0f bars from bar %d.", r.Plan.BarAt(s[1])-r.Plan.BarAt(s[0]), int(r.Plan.BarAt(s[0]))+1)
		}
	}
	if r.Target < 0 && math.Abs(rep.LUFS-r.Target) > LoudnessSlack {
		add(arrange.PromiseLoud, 0, "It's %.1f LUFS and its neighbour is %.1f.", rep.LUFS, r.Target)
	}
	return rep
}
