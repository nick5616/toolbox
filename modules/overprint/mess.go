package overprint

import (
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/modules/overprint/mash"
)

// Mess with it: a few things changed at once. Several goes are made and the one
// that reads best is kept, and never one that reads worse than what there was.

// goes is how many are tried.
const goes = 14

// reads scores a print the way the engine reads its own records.
func reads(req mash.Request, p Print) float64 {
	r := mash.Record{BPM: p.BPM, Bars: p.Bars, Blocks: p.Blocks, Sections: p.Sections, Shifts: map[string]float64{}}
	for _, s := range p.Shifts {
		r.Shifts[s.Group] = s.Semitones
	}
	st := mash.Measure(req, r)
	stems, heard := 0.0, 0.0
	for _, s := range req.Songs {
		for _, x := range s.Stems {
			stems++
			if st.Share[x.ID] >= 0.12 {
				heard++
			}
		}
	}
	return st.Voiced + st.Band + 2*st.Fit - 0.1*math.Max(0, float64(st.Hole-1)) + 0.5*heard/math.Max(1, stems)
}

type change struct {
	said       string
	touched    []string
	from, bars float64
}

// playing are the lanes heard somewhere in [from, to).
func (b *desk) playing(from, to float64) (out []string) {
	for _, x := range b.p.Blocks {
		if !x.Muted && !b.locked(x) && x.Bar < to && x.Bar+x.Bars > from && !slices.Contains(out, x.Source) {
			out = append(out, x.Source)
		}
	}
	return out
}

func (b *desk) nameOf(id string) string {
	l, err := readLane(b.doc, id, b.p.BPM, b.look)
	if err != nil {
		return "a track"
	}
	if l.loop {
		return l.name
	}
	return strings.ToLower(roleWord(l.role)) + " of “" + l.name + "”"
}

// one makes one change of a kind, if it can.
func (b *desk) one(kind string, amount float64) (change, bool) {
	secs := b.sections()
	if len(secs) == 0 {
		return change{}, false
	}
	k := b.rng.IntN(len(secs))
	if len(secs) > 2 {
		k = 1 + b.rng.IntN(len(secs)-1)
	}
	s := secs[k]
	end := s.Bar + s.Bars
	var lanes []string
	for _, g := range b.doc.Groups {
		for _, t := range g.Tracks {
			if !slices.Contains(b.p.Locked, t.ID) {
				lanes = append(lanes, t.ID)
			}
		}
	}
	if len(lanes) == 0 {
		return change{}, false
	}
	switch kind {
	case "shuffle":
		on := b.playing(0, b.p.Bars)
		if len(on) == 0 {
			return change{}, false
		}
		id := on[b.rng.IntN(len(on))]
		l, err := readLane(b.doc, id, b.p.BPM, b.look)
		if err != nil {
			return change{}, false
		}
		from, bars := s.Bar, s.Bars
		if amount > 0.66 {
			from, bars = 0, 0
		}
		m, err := b.shuffle(l, from, bars)
		if err != nil {
			return change{}, false
		}
		return change{"new " + b.nameOf(id), m.touched, m.from, m.bars}, true
	case "swap":
		part := []string{"drums", "voice", "music", "bass"}[b.rng.IntN(4)]
		var others []*lane
		on := b.playing(s.Bar, end)
		for _, id := range lanes {
			if partOfRole(b.info[id]) != part || slices.Contains(on, id) {
				continue
			}
			if l, err := readLane(b.doc, id, b.p.BPM, b.look); err == nil && len(l.stretches(1)) > 0 {
				others = append(others, l)
			}
		}
		if len(others) == 0 {
			return change{}, false
		}
		l := others[b.rng.IntN(len(others))]
		b.shift(l.group)
		var gone []string
		b.clear(s.Bar, end, func(x arrange.Block) bool {
			if partOfRole(b.info[x.Source]) == part {
				gone = append(gone, x.Source)
				return true
			}
			return false
		})
		if _, n := b.lay(l, s.Bar, end); n == 0 {
			return change{}, false
		}
		return change{fmt.Sprintf("%s at bar %.0f", b.nameOf(l.id), s.Bar+1), append(gone, l.id), s.Bar, s.Bars}, true
	case "blank":
		on := b.playing(0, b.p.Bars)
		blank := slices.DeleteFunc(slices.Clone(lanes), func(id string) bool { return slices.Contains(on, id) })
		if len(blank) == 0 {
			return change{}, false
		}
		id := blank[b.rng.IntN(len(blank))]
		l, err := readLane(b.doc, id, b.p.BPM, b.look)
		if err != nil {
			return change{}, false
		}
		if part := partOfRole(l.role); part == "drums" || part == "bass" {
			b.clear(s.Bar, end, func(x arrange.Block) bool { return x.Source != id && partOfRole(b.info[x.Source]) == part })
		}
		m, err := b.fill(l, s.Bar, s.Bars)
		if err != nil {
			return change{}, false
		}
		return change{"brought in the " + b.nameOf(id), m.touched, m.from, m.bars}, true
	case "drop":
		var at []arrange.Section
		for _, x := range secs {
			if x.Color == "pink" && x.Bar >= 4 {
				at = append(at, x)
			}
		}
		if len(at) == 0 {
			return change{}, false
		}
		c := at[b.rng.IntN(len(at))].Bar
		var touched []string
		for i := range b.p.Blocks {
			x := &b.p.Blocks[i]
			a, z := math.Max(c-1, x.Bar), math.Min(c, x.Bar+x.Bars)
			if x.Muted || b.locked(*x) || isVoice(b.info[x.Source]) || z-a < 0.5 ||
				slices.ContainsFunc(x.Moves, func(m arrange.Move) bool { return m.Kind == arrange.MoveDropOut }) {
				continue
			}
			x.Moves = append(slices.Clone(x.Moves), arrange.Move{ID: newID("m"), Kind: arrange.MoveDropOut, At: a - x.Bar, Bars: z - a, Params: map[string]float64{}})
			x.OnPurpose = append(slices.Clone(x.OnPurpose), arrange.PromiseClean)
			touched = append(touched, x.Source)
		}
		if len(touched) == 0 {
			return change{}, false
		}
		return change{fmt.Sprintf("the band stops for a bar before bar %.0f", c+1), touched, c - 1, 2}, true
	case "repeat":
		if s.Bars < 8 {
			return change{}, false
		}
		// the last four bars say the four before them again
		var again []arrange.Block
		var touched []string
		for _, x := range b.p.Blocks {
			a, z := math.Max(end-8, x.Bar), math.Min(end-4, x.Bar+x.Bars)
			if x.Muted || b.locked(x) || !isVoice(b.info[x.Source]) || z-a < 1 {
				continue
			}
			y := x
			y.ID, y.Bar, y.Bars, y.Offset = newID("b"), a+4, z-a, x.Offset+a-x.Bar
			y.Moves, y.Section = []arrange.Move{}, s.ID
			again = append(again, y)
			if !slices.Contains(touched, x.Source) {
				touched = append(touched, x.Source)
			}
		}
		if len(again) == 0 {
			return change{}, false
		}
		b.clear(end-4, end, func(x arrange.Block) bool { return isVoice(b.info[x.Source]) })
		b.p.Blocks = append(b.p.Blocks, again...)
		return change{fmt.Sprintf("a line said twice at bar %.0f", end-7), touched, end - 8, 8}, true
	case "twist":
		on := []int{}
		for i, t := range b.p.Twists {
			if !t.Off {
				on = append(on, i)
			}
		}
		b.p.Twists = slices.Clone(b.p.Twists)
		if len(on) > 0 && (len(on) >= 2 || b.rng.IntN(2) == 0) {
			i := on[b.rng.IntN(len(on))]
			k, _ := twistByID(b.p.Twists[i].ID)
			b.p.Twists = slices.Delete(b.p.Twists, i, i+1)
			return change{"took off “" + k.Name + "”", nil, 0, 0}, true
		}
		k := TwistKinds[b.rng.IntN(len(TwistKinds))]
		if slices.ContainsFunc(b.p.Twists, func(t Twist) bool { return t.ID == k.ID }) {
			return change{}, false
		}
		b.p.Twists = append(b.p.Twists, Twist{ID: k.ID, Amount: 0.25 + 0.5*amount, Seed: 1 + b.rng.Int64N(1<<30)})
		built := BuildScore(b.doc, b.p, b.look)
		for _, m := range built.Marks {
			if m.Twist == k.ID {
				return change{"added “" + k.Name + "”", []string{m.Source}, m.Bar, m.Bars}, true
			}
		}
		b.p.Twists = b.p.Twists[:len(b.p.Twists)-1]
		return change{}, false
	}
	return change{}, false
}

func messWith(doc Document, id string, amount float64, seed int64, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	i, err := printIndex(doc, id)
	if err != nil {
		return none, err
	}
	amount = math.Max(0, math.Min(1, amount))
	p := doc.Prints[i]
	req := mashRequest(doc, look)
	// a cut word or two kits counts against a go
	score := func(q Print) float64 {
		built := BuildScore(doc, q, look)
		return reads(req, q) - 0.1*float64(len(judge(doc, q, look, built.Score.Blocks)))
	}
	was := score(p)
	want := 2 + min(2, int(amount*3))
	rng := rand.New(rand.NewPCG(uint64(seed), 0x3e55))
	var best Print
	var chosen []change
	top := math.Inf(-1)
	try := func(kinds []string) {
		b := workOn(doc, p, look, int64(rng.Uint64()>>1))
		var done []change
		used := map[string]bool{}
		for n := 0; n < 24 && len(done) < want; n++ {
			kind := kinds[b.rng.IntN(len(kinds))]
			// one of each, but two shuffles of different things are two changes
			if used[kind] && kind != "shuffle" && kind != "swap" && len(kinds) > 2 {
				continue
			}
			before := slices.Clone(b.p.Blocks)
			c, ok := b.one(kind, amount)
			if !ok {
				b.p.Blocks = before
				continue
			}
			used[kind] = true
			done = append(done, c)
		}
		if len(done) < 2 {
			return
		}
		q := score(b.p)
		if q < was-1e-9 || reads(req, b.p) < reads(req, p)-1e-9 {
			return
		}
		// among the good ones the seed has a say
		if s := q + 0.15*rng.Float64(); s > top {
			top, best, chosen = s, b.p, done
		}
	}
	for range goes {
		try([]string{"shuffle", "shuffle", "swap", "swap", "blank", "drop", "twist", "repeat"})
	}
	// when nothing that moves a block reads as well, change what lies over them
	for n := 0; chosen == nil && n < goes; n++ {
		try([]string{"twist", "drop"})
	}
	if chosen == nil {
		return none, core.ValidationError("Nothing could be changed without making it worse. Unlock something, or try again", nil)
	}
	m := made{}
	var said []string
	for _, c := range chosen {
		said = append(said, c.said)
		for _, t := range c.touched {
			if !slices.Contains(m.touched, t) {
				m.touched = append(m.touched, t)
			}
		}
		if c.bars > m.bars {
			m.from, m.bars = c.from, c.bars
		}
	}
	if m.bars == 0 {
		m.from, m.bars = 0, 8
	}
	text := strings.Join(said, "; ")
	m.said = strings.ToUpper(text[:1]) + text[1:]
	return idea(doc, i, best, m), nil
}
