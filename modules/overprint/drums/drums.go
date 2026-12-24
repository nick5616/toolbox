// Package drums is Overprint's pattern engine: it places the one-shots a
// person supplied (or that were cut from their own songs) on the bar. It makes
// no sound of its own, and the same options and seed give the same pattern.
package drums

import (
	"math"
	"math/rand/v2"
	"slices"
)

// The hit kinds, as loose sounds name them.
const (
	Kick  = "kick"
	Snare = "snare"
	Hat   = "hat"
	Clap  = "clap"
	Perc  = "perc"
)

// Style is a way of placing hits.
type Style struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Line string `json:"line"`
}

// Auto is no pattern of its own: whoever lays it picks one for each section.
const Auto = "auto"

// Styles in the order they are offered.
var Styles = []Style{
	{Auto, "Fits each section", "Rests in the quiet parts, light in verses, whole in choruses."},
	{"follow", "Their own feet", "Plays where the songs' own drummers put things."},
	{"floor", "Four on the floor", "A kick on every beat and a hat between."},
	{"back", "Backbeat", "Kick on one and three, snare on two and four."},
	{"half", "Half time", "One snare a bar. Everything feels twice as big."},
	{"break", "Broken", "A skipping kick and a snare that answers late."},
	{"skitter", "Skitter", "Hats in bursts, kick far apart."},
	{"light", "Light touch", "Soft hats between the beats and a kick now and then."},
	{"claps", "Just claps", "Two and four, nothing else."},
}

// Feel is how a song's own drums sit on the bar.
type Feel struct {
	// Steps is how often each sixteenth is hit, 0..1.
	Steps [16]float64
	// Low marks the sixteenths that are mostly low hits (a kick).
	Low [16]float64
	// Swing is how late the off sixteenths are, as a share of a sixteenth.
	Swing float64
}

// FeelOf reads a feel from hits: positions in bars from a downbeat, their
// strengths and, when known, how low each one sits (0..1, may be nil).
func FeelOf(bars, strength, low []float64) Feel {
	var f Feel
	var late []float64
	n := map[int]bool{}
	for i, b := range bars {
		if b < 0 {
			continue
		}
		at := (b - math.Floor(b)) * 16
		k := int(math.Round(at))
		off := at - float64(k)
		amt := 0.6
		if i < len(strength) {
			amt = strength[i]
		}
		f.Steps[k%16] += amt
		if i < len(low) {
			f.Low[k%16] += amt * low[i]
		}
		n[int(b)] = true
		if k%2 == 1 && math.Abs(off) < 0.45 {
			late = append(late, off)
		}
	}
	if len(n) == 0 {
		return f
	}
	top := 0.0
	for _, v := range f.Steps {
		top = math.Max(top, v)
	}
	for i := range f.Steps {
		if f.Steps[i] > 0 {
			f.Low[i] /= f.Steps[i]
		}
		f.Steps[i] /= math.Max(top, 1e-9)
	}
	if len(late) >= 8 {
		slices.Sort(late)
		if m := late[len(late)/2]; m > 0.06 {
			f.Swing = math.Min(0.4, m)
		}
	}
	return f
}

// Hit is one placed one-shot.
type Hit struct {
	// Bar is where it sits, in bars of the print.
	Bar  float64
	Kind string
	// Vel is how hard, 0..1.
	Vel float64
}

// Options make a pattern.
type Options struct {
	Style string
	Feel  Feel
	// Swing adds to the feel's own, 0..1 (1 = triplet feel).
	Swing float64
	// Humanise moves hits a few milliseconds and levels them unevenly, 0..1.
	Humanise float64
	Fills    bool
	// Room is how much it breathes, 0..1: 0 never stops; half way it leaves two
	// bars in eight out and thins two more; 1 plays about half the time.
	Room float64
	// From and Bars is the stretch to fill, in bars.
	From, Bars float64
	BPM        float64
	// Have is which kinds there are one-shots for.
	Have map[string]bool
	Seed int64
}

// maxLateMs keeps humanised hits inside the craft floor's "it's in time".
const maxLateMs = 8.0

type step struct {
	at   int
	kind string
	vel  float64
}

func every(kind string, vel float64, at ...int) []step {
	out := make([]step, len(at))
	for i, a := range at {
		out[i] = step{a, kind, vel}
	}
	return out
}

// bar is one bar of a style. Variation comes from rng, so two bars in a row
// aren't stamped.
func bar(o Options, i int, rng *rand.Rand) []step {
	switch o.Style {
	case "floor":
		s := slices.Concat(every(Kick, 1, 0, 4, 8, 12), every(Clap, 0.8, 4, 12), every(Hat, 0.7, 2, 6, 10, 14))
		if rng.IntN(3) == 0 {
			s = append(s, step{15, Hat, 0.45})
		}
		return s
	case "back":
		s := slices.Concat(every(Kick, 1, 0, 8), every(Snare, 0.9, 4, 12), every(Hat, 0.6, 0, 2, 4, 6, 8, 10, 12, 14))
		if i%2 == 1 {
			s = append(s, step{10, Kick, 0.75})
		}
		return s
	case "half":
		s := slices.Concat(every(Kick, 1, 0), every(Snare, 1, 8), every(Hat, 0.55, 0, 4, 8, 12))
		if i%2 == 1 {
			s = append(s, step{11, Kick, 0.7}, step{14, Perc, 0.5})
		}
		return s
	case "break":
		s := slices.Concat(every(Kick, 1, 0, 10), every(Snare, 0.9, 4, 12), every(Hat, 0.6, 0, 2, 4, 6, 8, 10, 12, 14))
		if i%2 == 1 {
			s = append(s, step{7, Snare, 0.4}, step{9, Snare, 0.35}, step{3, Kick, 0.7})
		} else if rng.IntN(2) == 0 {
			s = append(s, step{15, Snare, 0.3})
		}
		return s
	case "skitter":
		s := slices.Concat(every(Kick, 1, 0), every(Clap, 0.9, 8), every(Hat, 0.55, 0, 2, 4, 6, 8, 10, 12, 14))
		burst := 4 * rng.IntN(4)
		s = append(s, step{burst + 1, Hat, 0.4}, step{burst + 3, Hat, 0.45})
		s = append(s, step{[]int{6, 7, 10, 11}[rng.IntN(4)], Kick, 0.7})
		return s
	case "light":
		s := every(Hat, 0.5, 2, 6, 10, 14)
		if i%2 == 0 {
			s = append(s, step{0, Kick, 0.8})
		}
		if i%4 == 3 {
			s = append(s, step{15, Hat, 0.35})
		}
		return s
	case "claps":
		return every(Clap, 0.85, 4, 12)
	default: // follow
		var s []step
		f := o.Feel
		total := 0.0
		for _, v := range f.Steps {
			total += v
		}
		if total < 0.5 {
			c := o
			c.Style = "back"
			return bar(c, i, rng)
		}
		for k, v := range f.Steps {
			if v < 0.22 {
				continue
			}
			switch {
			case f.Low[k] > 0.55 || k == 0:
				s = append(s, step{k, Kick, 0.5 + 0.5*v})
			case (k == 4 || k == 12) && v > 0.4:
				s = append(s, step{k, Snare, 0.5 + 0.5*v})
			case v > 0.3 || rng.Float64() < v*2:
				s = append(s, step{k, Hat, 0.3 + 0.55*v})
			}
		}
		return s
	}
}

// stand-ins when a kind is missing, nearest first.
var stand = map[string][]string{
	Kick:  {Perc},
	Snare: {Clap, Perc},
	Clap:  {Snare, Perc},
	Hat:   {Perc},
	Perc:  {Hat, Clap},
}

// What a pair of bars plays.
const (
	whole = iota
	thin  // no hats, or only the hats
	rest
)

// phrase says how each pair of bars plays, so a pattern has a shape: it leaves
// holes, never two in a row and never at the very start, and thins out between.
func phrase(pairs int, room float64, rng *rand.Rand) []int {
	out := make([]int, pairs)
	if room <= 0 || pairs < 2 {
		return out
	}
	place := func(what int, n float64, free func(int) bool) {
		// a share of a pair is a chance of one
		k := int(n)
		if rng.Float64() < n-float64(k) {
			k++
		}
		for _, i := range rng.Perm(pairs) {
			if k == 0 {
				return
			}
			if out[i] == whole && free(i) {
				out[i] = what
				k--
			}
		}
	}
	place(rest, float64(pairs)*0.5*room, func(i int) bool {
		return i > 0 && out[i-1] != rest && (i+1 == pairs || out[i+1] != rest)
	})
	place(thin, float64(pairs)*0.5*room, func(int) bool { return true })
	return out
}

// Pattern lays hits over [From, From+Bars), sorted by time.
func Pattern(o Options) []Hit {
	if o.BPM <= 0 || o.Bars <= 0 {
		return nil
	}
	has := func(kind string) (string, bool) {
		if o.Have[kind] {
			return kind, true
		}
		for _, k := range stand[kind] {
			if o.Have[k] {
				return k, true
			}
		}
		return "", false
	}
	rng := rand.New(rand.NewPCG(uint64(o.Seed), 0xd2045))
	sixteenthMs := 15000 / o.BPM
	swing := math.Min(0.5, o.Feel.Swing+o.Swing/3)
	bars := int(math.Ceil(o.Bars - 1e-9))
	var out []Hit
	seen := map[[2]int]bool{}
	room := math.Max(0, math.Min(1, o.Room))
	plan := phrase((bars+1)/2, room, rand.New(rand.NewPCG(uint64(o.Seed), 0xb2ea7)))
	// with room, hits nobody would miss go too
	quiet := rand.New(rand.NewPCG(uint64(o.Seed), 0x9057))
	for i := range bars {
		steps := bar(o, i, rng)
		p := plan[i/2]
		fill := o.Fills && bars > 1 && (i%8 == 7 || i == bars-1)
		if room > 0 && fill && i != bars-1 && i%16 != 15 {
			fill = quiet.Float64() > room // not every eighth bar needs announcing
		}
		steps = slices.DeleteFunc(steps, func(s step) bool {
			switch {
			case p == rest:
				return true
			case p == thin && (i/2)%2 == 0:
				return s.kind == Hat || s.kind == Perc
			case p == thin:
				return s.kind == Kick && s.at != 0 || s.kind == Snare && s.vel < 0.5
			}
			return s.vel < 0.5 && quiet.Float64() < room
		})
		if fill && p == rest && i%2 == 0 {
			fill = false
		}
		if fill {
			// the last beat or two run up into what's next
			from := 12
			if (i%16 == 15 || i == bars-1) && p != rest && room < 0.75 {
				from = 8
			}
			steps = slices.DeleteFunc(steps, func(s step) bool { return s.at >= from && s.kind != Kick })
			for k := from; k < 16; k++ {
				if k < 12 && k%2 == 1 {
					continue
				}
				steps = append(steps, step{k, Snare, 0.35 + 0.65*float64(k-from)/float64(16-from)})
			}
		}
		slices.SortStableFunc(steps, func(a, b step) int { return a.at - b.at })
		for _, s := range steps {
			kind, ok := has(s.kind)
			if !ok {
				continue
			}
			at := float64(i*16 + s.at)
			late := 0.0
			if s.at%2 == 1 {
				late = swing
			}
			vel := s.vel
			if o.Humanise > 0 {
				jitter := o.Humanise * (rng.Float64()*2 - 1) * maxLateMs / sixteenthMs
				if s.at == 0 {
					jitter *= 0.25
				}
				late += jitter
				vel *= 1 - 0.3*o.Humanise*rng.Float64()
			}
			pos := math.Max(0, at+late) / 16
			key := [2]int{i*16 + s.at, len(kind)*31 + int(kind[0])}
			if pos >= o.Bars-1e-9 || seen[key] {
				continue
			}
			seen[key] = true
			out = append(out, Hit{Bar: o.From + pos, Kind: kind, Vel: math.Max(0.1, math.Min(1, vel))})
		}
	}
	return out
}
