package loopkit

import (
	"math"
	"math/rand/v2"
	"slices"

	"toolbox/core"
	"toolbox/modules/loopkit/material"
)

// One sound becomes every drum, bass and chord. Nothing is synthesised: each
// voice is the recording itself, played faster or slower, filtered and shaped,
// the way a sampler does it.

type source struct {
	mono   []float64
	loud   int // where its loudest hit starts
	bright int // where it hisses most
	tone   int // the most pitched stretch
	period float64
}

func study(p material.PCM) (source, error) {
	n := p.Len()
	s := source{mono: make([]float64, n)}
	top := 0.0
	for i := range n {
		s.mono[i] = (p[0][i] + p[1][i]) / 2
		top = math.Max(top, math.Abs(s.mono[i]))
	}
	if n < material.Rate/10 || top < 0.005 {
		return s, core.ValidationError("That recording is too short or too quiet to make a kit from", nil).WithHint("Give it at least a tenth of a second of something")
	}
	for i := range s.mono {
		s.mono[i] /= top
	}
	const win = 1024
	var best, hiss float64
	prev := 0.0
	type cand struct {
		at    int
		level float64
	}
	var cands []cand
	for at := 0; at+win <= n; at += win / 2 {
		e, z := 0.0, 0.0
		for i := at; i < at+win; i++ {
			e += s.mono[i] * s.mono[i]
			if i > at && (s.mono[i] >= 0) != (s.mono[i-1] >= 0) {
				z++
			}
		}
		e = math.Sqrt(e / win)
		if rise := e - prev; rise > best {
			best, s.loud = rise, max(0, at-win/4)
		}
		if h := z * math.Min(e, 0.3); h > hiss {
			hiss, s.bright = h, at
		}
		cands = append(cands, cand{at, e})
		prev = e
	}
	// the clearest pitch among the louder stretches
	slices.SortFunc(cands, func(a, b cand) int {
		if a.level > b.level {
			return -1
		}
		return 1
	})
	clearest := 0.0
	s.tone, s.period = s.loud, material.Rate/110.0
	for _, c := range cands[:min(24, len(cands))] {
		if c.at+4096 > n {
			continue
		}
		x := s.mono[c.at : c.at+4096]
		for lag := material.Rate / 900; lag <= material.Rate/60; lag++ {
			var ab, aa, bb float64
			for i := 0; i+lag < len(x); i += 2 {
				ab += x[i] * x[i+lag]
				aa += x[i] * x[i]
				bb += x[i+lag] * x[i+lag]
			}
			// shorter periods win ties, so we don't pick an octave down
			if aa > 0 && bb > 0 {
				if v := ab / math.Sqrt(aa*bb); v > clearest+0.02 {
					clearest, s.tone, s.period = v, c.at, float64(lag)
				}
			}
		}
	}
	return s, nil
}

// table is a few whole periods of the pitched stretch, its end folded into its
// start so it loops without a click.
func (s source) table() []float64 {
	cycles := 1.0
	for cycles*s.period < 1500 {
		cycles++
	}
	n := int(cycles * s.period)
	fade := int(s.period)
	out := make([]float64, n)
	top := 0.0
	for i := range n {
		v := read(s.mono, float64(s.tone+i))
		if i < fade {
			f := float64(i) / float64(fade)
			v = v*f + read(s.mono, float64(s.tone+n+i))*(1-f)
		}
		out[i] = v
		top = math.Max(top, math.Abs(v))
	}
	for i := range out {
		out[i] /= math.Max(top, 1e-6)
	}
	return out
}

func midiHz(m float64) float64 { return 440 * math.Pow(2, (m-69)/12) }

// note plays the table as a MIDI note.
func note(table []float64, rootHz, midi, seconds, attack, release float64) material.PCM {
	n := int(seconds * material.Rate)
	out := silence(n)
	for side := range 2 {
		detune := 1.0016
		if side == 0 {
			detune = 1 / detune
		}
		step := midiHz(midi) / rootHz * detune
		pos := float64(side) * 37
		for i := range n {
			t := float64(i) / material.Rate
			g := math.Min(1, t/attack) * math.Min(1, (seconds-t)/release)
			k := int(pos) % len(table)
			f := pos - math.Floor(pos)
			out[side][i] = (table[k]*(1-f) + table[(k+1)%len(table)]*f) * g
			pos += step
		}
	}
	return out
}

// kit is everything made from one sound.
type kit struct {
	hits  map[string]material.PCM
	loops map[string]material.PCM
	key   string
}

var pitchNames = []string{"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"}

// hitNames and loopNames are in the order they are written.
var (
	hitNames  = []string{"kick", "snare", "hat", "clap", "bass note", "chord hit"}
	loopNames = []string{"drums", "bass", "chords", "lead"}
)

func makeKit(s source, bpm float64, bars int, seed int64) kit {
	rng := rand.New(rand.NewPCG(uint64(seed), 11))
	table := s.table()
	rootHz := material.Rate / s.period
	// the key is whatever the sound already sings
	midi := 69 + 12*math.Log2(rootHz/440)
	root := ((int(math.Round(midi)) % 12) + 12) % 12
	low := float64(36 + root)

	hits := map[string]material.PCM{}
	hits["kick"] = normal(biquad(shot(s.mono, s.loud, 0.45, 0.13, func(t float64) float64 { return 0.16 + 0.9*math.Exp(-t*38) }), "low", 190, 0.9), 0.95)
	// a little of the attack keeps it audible on small speakers
	mixAt(hits["kick"], normal(biquad(shot(s.mono, s.loud, 0.05, 0.012, func(float64) float64 { return 1 }), "band", 1800, 0.8), 0.22), 0, 1)
	body := biquad(shot(s.mono, s.loud, 0.22, 0.07, func(float64) float64 { return 0.55 }), "band", 260, 0.9)
	snare := normal(biquad(shot(s.mono, s.bright, 0.28, 0.075, func(float64) float64 { return 1.6 }), "high", 1400, 0.7), 0.7)
	mixAt(snare, normal(body, 0.45), 0, 1)
	hits["snare"] = snare
	hits["hat"] = normal(biquad(biquad(shot(s.mono, s.bright, 0.09, 0.02, func(float64) float64 { return 2.9 }), "high", 7000, 0.8), "high", 7000, 0.7), 0.5)
	clap := silence(int(0.3 * material.Rate))
	burst := biquad(shot(s.mono, s.bright, 0.2, 0.05, func(float64) float64 { return 1.15 }), "band", 1500, 0.7)
	for i, d := range []float64{0, 0.011, 0.023} {
		mixAt(clap, material.PCM{burst[0][:len(burst[0])-2000], burst[1][:len(burst[1])-2000]}, int(d*material.Rate), 0.6+0.2*float64(i))
	}
	hits["clap"] = normal(clap, 0.7)
	hits["bass note"] = normal(biquad(note(table, rootHz, low, 0.7, 0.005, 0.2), "low", 700, 0.8), 0.8)
	chord := silence(int(1.6 * material.Rate))
	for _, iv := range []float64{0, 3, 7} {
		mixAt(chord, note(table, rootHz, 60+float64(root)+iv-12*math.Floor((float64(root)+iv)/12), 1.6, 0.02, 0.8), 0, 0.33)
	}
	hits["chord hit"] = normal(biquad(chord, "low", 4200, 0.7), 0.7)

	beat := material.BarFrames(bpm) / 4
	n := int(math.Round(beat * 4 * float64(bars)))
	at := func(bar int, b float64) int { return int(math.Round((float64(bar)*4 + b) * beat)) }
	drums, bass, chords, lead := silence(n), silence(n), silence(n), silence(n)
	// i – VI – III – VII, two bars each at most
	degrees := [][]float64{{0, 3, 7}, {8, 12, 15}, {3, 7, 10}, {10, 14, 17}}
	extraKick := []float64{1.5, 2.5, 3.5, 0.75}[rng.IntN(4)]
	motif := make([]int, 8)
	for i := range motif {
		motif[i] = rng.IntN(5)
	}
	penta := []float64{0, 3, 5, 7, 10}
	for bar := range bars {
		chordNow := degrees[bar%4]
		for _, b := range []float64{0, 2} {
			mixAt(drums, hits["kick"], at(bar, b), 0.95)
		}
		if bar%2 == 1 {
			mixAt(drums, hits["kick"], at(bar, extraKick), 0.7)
		}
		mixAt(drums, hits["snare"], at(bar, 1), 0.7)
		mixAt(drums, hits["snare"], at(bar, 3), 0.75)
		if bar%4 == 3 {
			mixAt(drums, hits["clap"], at(bar, 3.5), 0.5)
		}
		for e := range 8 {
			g := 0.45
			if e%2 == 1 {
				g = 0.25 + 0.15*rng.Float64()
			}
			mixAt(drums, hits["hat"], at(bar, float64(e)/2), g)
		}
		r := low + math.Mod(chordNow[0], 12)
		for _, x := range [][2]float64{{0, 0.9}, {1.5, 0.45}, {2, 0.9}, {3.5, 0.4}} {
			mixAt(bass, biquad(note(table, rootHz, r, x[1]*beat/material.Rate, 0.006, 0.05), "low", 620, 0.8), at(bar, x[0]), 0.6)
		}
		for _, iv := range chordNow {
			m := 55 + float64(root) + math.Mod(iv, 12)
			mixAt(chords, biquad(note(table, rootHz, m, 4*beat/material.Rate, 0.12, 0.3), "low", 3200, 0.7), at(bar, 0), 0.16)
		}
		for k := range 4 {
			step := motif[(bar%2)*4+k]
			if bar%4 == 3 && k == 3 {
				step = rng.IntN(5)
			}
			if rng.Float64() < 0.2 {
				continue
			}
			m := 72 + float64(root) + penta[step]
			mixAt(lead, note(table, rootHz, m, 0.5*beat/material.Rate, 0.004, 0.12), at(bar, float64(k)+0.5*float64(k%2)), 0.3)
		}
	}
	loops := map[string]material.PCM{
		"drums": normal(drums, 0.85), "bass": normal(bass, 0.7), "chords": normal(chords, 0.45), "lead": normal(lead, 0.4),
	}
	return kit{hits: hits, loops: loops, key: pitchNames[root] + " minor"}
}
