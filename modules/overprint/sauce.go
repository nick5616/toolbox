package overprint

// Sauce: small touches laid over a whole print when it is heard, each by its
// own amount: words that echo off, stutters, fills, swells, a pump, dirt,
// shine, rooms. Like twists, none of it changes a block, so all of it wipes off.

import (
	"math"
	"math/rand/v2"
	"slices"

	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
)

// Sauce is what a print has on it.
type Sauce struct {
	Off  bool  `json:"off"`
	Seed int64 `json:"seed"`
	// Amount is how much of all of it, 0..2 (1 = as poured).
	Amount float64 `json:"amount"`
	// Set is how much of each, 0..1, by SauceKind ID.
	Set map[string]float64 `json:"set"`
}

// SauceKind is one ingredient.
type SauceKind struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Line string `json:"line"`
	Ink  string `json:"ink"`
}

// The ingredients.
const (
	sauceDrip   = "drip"
	sauceChop   = "chop"
	sauceSwell  = "swell"
	sauceSlap   = "slap"
	sauceBounce = "bounce"
	sauceGravy  = "gravy"
	sauceHeat   = "heat"
	sauceGloss  = "gloss"
	sauceSteam  = "steam"
	sauceSwirl  = "swirl"
	// sauceMark goes before an ingredient in marks and effect IDs.
	sauceMark = "sauce-"
)

// SauceKinds are the ingredients on the shelf.
var SauceKinds = []SauceKind{
	{sauceDrip, "Drip", "the ends of sung lines echo away", "#ff4394"},
	{sauceChop, "Chop", "a word stutters on the beat now and then", "#ff7426"},
	{sauceSwell, "Swell", "voices get sucked in backwards before they start", "#8d5fc0"},
	{sauceSlap, "Slap", "drum fills and little stops at the ends of phrases", "#ffbe1a"},
	{sauceBounce, "Bounce", "everything ducks when the drums hit", "#2fc1c8"},
	{sauceGravy, "Gravy", "thicker bass", "#a5673f"},
	{sauceHeat, "Heat", "drums, bass and music pushed until they glow", "#e8402a"},
	{sauceGloss, "Gloss", "shine on the voices, the music opens out wide", "#f4a6cf"},
	{sauceSteam, "Steam", "a big room behind the voices and the music", "#9fb7c9"},
	{sauceSwirl, "Swirl", "the music leaves echoes from side to side", "#3f8f4f"},
}

// sauceOf is how much of an ingredient a print gets, 0..1.
func sauceOf(p Print, id string) float64 {
	if p.Sauce == nil || p.Sauce.Off {
		return 0
	}
	v := p.Sauce.Set[id] * p.Sauce.Amount
	if math.IsNaN(v) {
		return 0
	}
	return math.Max(0, math.Min(1, v))
}

// sauce lays the ingredients that are moments over a built score.
func sauce(p Print, b *Built) (marks []Mark) {
	if p.Sauce == nil || p.Sauce.Off {
		return nil
	}
	secs := (&desk{p: p}).sections()
	if len(secs) == 0 {
		return nil
	}
	src := map[string]arrange.Source{}
	for _, s := range b.Score.Sources {
		src[s.ID] = s
	}
	for n, id := range []string{sauceDrip, sauceChop, sauceSwell, sauceSlap} {
		v := sauceOf(p, id)
		if v < 0.01 {
			continue
		}
		x := &twister{id: sauceMark + id, amount: v, rng: rand.New(rand.NewPCG(uint64(p.Sauce.Seed), uint64(0x5a0ce+n))), b: b, src: src, secs: secs, at: map[string]float64{}}
		spared := x.spare()
		x.between(0, secs[len(secs)-1].Bar+secs[len(secs)-1].Bars)
		switch id {
		case sauceDrip:
			x.drip()
		case sauceChop:
			x.chopUp()
		case sauceSwell:
			x.swell()
		case sauceSlap:
			x.slap()
		}
		b.Score.Blocks = append(b.Score.Blocks, spared...)
		marks = append(marks, x.marks...)
	}
	return marks
}

// last sets how strong the move just laid is.
func (x *twister) last(i int, amount float64) {
	m := x.b.Score.Blocks[i].Moves
	m[len(m)-1].Amount = amount
}

func (x *twister) drip() {
	// a line drips when there is room after it, or by chance; more sauce, more lines
	x.over(0, 1e6, func(i int, a, z float64) {
		if x.part(i) != "voice" {
			return
		}
		lines := x.lines(i)
		for k, l := range lines {
			if l[1]-l[0] < 0.3 || l[1] <= a+0.02 || l[1] > z+0.02 {
				continue
			}
			room := k == len(lines)-1 || lines[k+1][0]-l[1] > 0.4
			if odds := 0.15 + 0.6*x.amount; !room && x.rng.Float64() > odds {
				continue
			}
			x.move(i, arrange.MoveEchoOut, math.Max(a, l[1]-0.25), l[1], nil)
			x.last(i, 0.2+0.75*x.amount)
		}
	})
}

func (x *twister) chopUp() {
	every := []float64{8, 4, 4, 2}[min(3, int(x.amount*4))]
	x.over(0, 1e6, func(i int, a, z float64) {
		if x.part(i) != "voice" {
			return
		}
		lines := x.lines(i)
		sung := func(q, n float64) bool {
			return slices.ContainsFunc(lines, func(l [2]float64) bool { return l[0] <= q+0.02 && l[1] >= q+n-0.05 })
		}
		for w := math.Floor(a/every) * every; w < z; w += every {
			long := 0.25
			if x.amount > 0.5 && x.rng.Float64() < 0.4 {
				long = 0.5
			}
			div := []float64{8, 16, 12, 16}[x.rng.IntN(4)]
			for q := w + every - long; q >= w+every/2; q -= 0.25 {
				if q >= a && q+long <= z && sung(q, long) {
					x.move(i, arrange.MoveStutter, q, q+long, map[string]float64{"div": div})
					break
				}
			}
		}
	})
}

func (x *twister) swell() {
	n := pick(x.amount > 0.66, 2, pick(x.amount > 0.33, 1, 0.5))
	for i := range x.b.Score.Blocks {
		b := x.b.Score.Blocks[i]
		part := x.part(i)
		starts := slices.ContainsFunc(x.secs, func(s arrange.Section) bool { return math.Abs(s.Bar-b.Bar) < 0.3 })
		if b.Muted || b.Bar < n || part != "voice" && (part != "music" || x.amount < 0.6 || !starts) {
			continue
		}
		// only out of a gap: a voice that carries on has nothing to be pulled out of
		if slices.ContainsFunc(x.b.Score.Blocks, func(y arrange.Block) bool {
			return y.Source == b.Source && !y.Muted && y.Bar < b.Bar-eps && y.Bar+y.Bars > b.Bar-n
		}) {
			continue
		}
		at := 0.0
		if lines := x.lines(i); part == "voice" && len(lines) > 0 {
			at = math.Max(0, lines[0][0]-b.Bar)
		}
		x.b.Score.Blocks[i].Moves = append(slices.Clone(b.Moves), arrange.Move{ID: "tw-" + x.id, Kind: arrange.MoveReverseTail, At: at, Bars: n, Amount: 0.35 + 0.5*x.amount, Params: map[string]float64{}, Seed: 1})
		x.mark(b.Source, b.Bar+at-n, b.Bar+at)
	}
}

func (x *twister) slap() {
	// section ends first, then every eight bars, then every four
	var ends []float64
	step := pick(x.amount > 0.7, 4, pick(x.amount > 0.35, 8, 0))
	for _, s := range x.secs {
		if step > 0 {
			for at := s.Bar + step; at < s.Bar+s.Bars-0.5; at += step {
				ends = append(ends, at)
			}
		}
		ends = append(ends, s.Bar+s.Bars)
	}
	drums := func(i int) bool { return x.part(i) == "drums" }
	was := -1
	for _, c := range ends {
		kind := x.rng.IntN(4)
		if kind == was { // never the same fill twice running
			kind = (kind + 1) % 4
		}
		was = kind
		type hit struct{ from, to, div float64 }
		fill := [][]hit{
			{{0.25, 0, 16}},
			{{0.5, 0.25, 8}, {0.25, 0, 16}},
			{{0.375, 0.125, 8}, {0.125, 0, 0}},
			{{0.125, 0, 0}},
		}[kind]
		x.over(c-0.5, c, func(i int, a, z float64) {
			if !drums(i) {
				return
			}
			for _, h := range fill {
				f, t := math.Max(a, c-h.from), math.Min(z, c-h.to)
				if t-f < 0.05 {
					continue
				}
				if h.div == 0 {
					x.move(i, arrange.MoveDropOut, f, t, nil)
				} else {
					x.move(i, arrange.MoveStutter, f, t, map[string]float64{"div": h.div})
				}
			}
		})
	}
}

// sauced gives a render the ingredients that are heard the whole way through:
// devices after each track's own, and the pump.
func sauced(in render.Input, p Print) render.Input {
	if p.Sauce == nil || p.Sauce.Off {
		return in
	}
	in.Pump = sauceOf(p, sauceBounce)
	add := func(source, id, device string, params map[string]float64) {
		if in.Chains == nil {
			in.Chains = map[string][]render.Chain{}
		}
		in.Chains[source] = append(in.Chains[source], render.Chain{ID: sauceMark + id + "-" + source, Device: device, Params: params})
	}
	gravy, heat, gloss, steam, swirl := sauceOf(p, sauceGravy), sauceOf(p, sauceHeat), sauceOf(p, sauceGloss), sauceOf(p, sauceSteam), sauceOf(p, sauceSwirl)
	for _, s := range in.Score.Sources {
		part := partOfRole(s.Role)
		if s.LeaveAs {
			continue
		}
		if push := map[string]float64{"drums": 0.5, "bass": 0.42, "music": 0.3}[part] * heat; push > 0.005 {
			add(s.ID, sauceHeat, "squeeze", map[string]float64{"amount": push})
		}
		low, high, all := 0.0, 0.0, 0.0
		if part != "voice" {
			// glowing, not just louder
			all = -5 * heat
		}
		switch part {
		case "bass":
			low = 5 * gravy
		case "drums":
			low, high = 1.5*gravy, 1.5*gloss
		case "voice":
			high = 3.5 * gloss
		case "music":
			high = 3 * gloss
		}
		if low+high-all > 0.05 {
			add(s.ID, "tone", "eq3", map[string]float64{"low": low + all, "mid": all, "high": high + all})
		}
		if part == "music" && gloss > 0.01 {
			add(s.ID, "wide", "width", map[string]float64{"width": 1 + 0.6*gloss, "spread": 0.35 * gloss})
		}
		if part == "music" && swirl > 0.01 {
			add(s.ID, sauceSwirl, "echo", map[string]float64{"time": 4, "feedback": 0.25 + 0.3*swirl, "mix": 0.32 * swirl, "pingpong": 1, "tone": 0.25})
		}
		if wet := map[string]float64{"voice": 0.34, "music": 0.24}[part] * steam; wet > 0.005 {
			add(s.ID, sauceSteam, "reverb", map[string]float64{"mix": wet, "size": 1.2, "decay": 1.4 + 2.6*steam, "tone": 0.45, "predelay": 0.03})
		}
	}
	return in
}
