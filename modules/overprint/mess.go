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

// Mess with it: three amounts. Arrangement is the order, length and kind of
// sections and who leads; sounds is what lies over the blocks; parts is which
// stretches of the songs play. Nothing moves that she placed or locked, and an
// amount of 0 leaves that side exactly alone. RearrangeSection is the first of
// them on one section.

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

// kinds a section can be turned into, and what plays in each.
type kindOf struct {
	name, color string
	donor       string   // the colour of section it is best made from
	only        []string // parts that play; empty = all
}

var kinds = map[string]kindOf{
	"intro":     {"Intro", "teal", "teal", []string{"music", "voice"}},
	"verse":     {"Verse", "blue", "blue", nil},
	"chorus":    {"Chorus", "pink", "pink", nil},
	"drop":      {"Drop", "pink", "pink", []string{"drums", "bass", "voice"}},
	"build":     {"Build-up", "sun", "blue", nil},
	"breakdown": {"Breakdown", "violet", "violet", []string{"music", "voice"}},
	"bare":      {"Drums and bass", "violet", "blue", []string{"drums", "bass"}},
	"acappella": {"Voices up front", "violet", "pink", []string{"voice", "drums"}},
	"outro":     {"Outro", "teal", "teal", []string{"drums", "music"}},
}

// whole forms, for a print messed with all the way.
var newForms = [][]string{
	{"drop", "verse", "build", "chorus", "breakdown", "verse", "bare", "chorus"},
	{"breakdown", "build", "chorus", "verse", "acappella", "drop", "verse", "build"},
	{"chorus", "bare", "verse", "chorus", "breakdown", "build", "drop", "verse"},
	{"acappella", "drop", "drop", "verse", "breakdown", "chorus", "bare", "chorus"},
}

// form is one section of a new arrangement: a kind, a length and the old
// section it is made from.
type form struct {
	kind  string
	bars  float64
	donor int
	lead  bool // another voice takes it
}

// kindNow reads what a section of a print is.
func kindNow(s arrange.Section) string {
	for _, k := range []string{"intro", "outro", "drop", "breakdown", "build", "bare", "acappella"} {
		if kinds[k].name == s.Name {
			return k
		}
	}
	if k, ok := map[string]string{"teal": "intro", "pink": "chorus", "violet": "breakdown", "sun": "build"}[s.Color]; ok {
		return k
	}
	return "verse"
}

// kept is a block no arrangement moves.
func (b *desk) kept(x arrange.Block) bool { return b.locked(x) || byHand(b.p.ID, x.ID) }

// material are each section's blocks, counted from its start. A pickup belongs
// to the section it leads into.
func (b *desk) material(secs []arrange.Section) [][]arrange.Block {
	out := make([][]arrange.Block, len(secs))
	for _, x := range b.p.Blocks {
		if b.kept(x) {
			continue
		}
		at := 0
		for i, s := range secs {
			if x.Bar+math.Min(0.8, x.Bars/2) >= s.Bar {
				at = i
			}
		}
		x.Bar -= secs[at].Bar
		out[at] = append(out[at], x)
	}
	return out
}

// realise builds one section of a form from its donor's blocks.
func (b *desk) realise(f form, from []arrange.Block, donorBars, at float64, id string, voices []*lane, rng *rand.Rand) []arrange.Block {
	k := kinds[f.kind]
	plays := func(src string) bool { return k.only == nil || slices.Contains(k.only, partOfRole(b.info[src])) }
	list := slices.DeleteFunc(slices.Clone(from), func(x arrange.Block) bool { return !plays(x.Source) })
	if len(list) == 0 { // nothing of that kind here: better all of it than silence
		list = from
	}
	var lead *lane
	if f.lead && len(voices) > 0 {
		lead = voices[rng.IntN(len(voices))]
	}
	var out []arrange.Block
	for pass := 0.0; pass*donorBars < f.bars-0.5; pass++ {
		for _, x := range list {
			rel := x.Bar + pass*donorBars
			if rel >= f.bars-0.25 || pass > 0 && x.Bar < 0 {
				continue
			}
			x.Bars = math.Min(x.Bars, f.bars-rel)
			x.Moves = clipMoves(x.Moves, 0, x.Bars)
			if pass > 0 && !x.Loop {
				// carry on through the song while it lasts
				if l, err := readLane(b.doc, x.Source, b.p.BPM, b.look); err == nil && x.Offset+pass*donorBars+x.Bars <= l.length && l.share(x.Offset+pass*donorBars, max(1, int(x.Bars))) >= 0.5 {
					x.Offset += pass * donorBars
				}
			}
			if lead != nil && isVoice(b.info[x.Source]) {
				if s, ok := b.pick(lead, max(1, int(math.Round(x.Bars))), at+rel, map[int]int{}, -1); ok {
					x.Source, x.Offset, x.Bars = lead.id, float64(s.from), math.Min(x.Bars, float64(s.bars))
				}
			}
			x.Bar = math.Max(0, at+rel)
			x.Section = id
			switch {
			case f.kind == "build" && !isVoice(b.info[x.Source]):
				x.Moves = append(x.Moves, arrange.Move{ID: "form", Kind: arrange.MoveFilterBuild, Bars: x.Bars, Amount: 1, Params: map[string]float64{"from": 0.2, "to": 0.5}})
			case f.kind == "drop" && rel < 0.5 && partOfRole(b.info[x.Source]) == "bass" && x.Bars > 2:
				x.Moves = append(x.Moves, arrange.Move{ID: "form", Kind: arrange.MoveDropOut, Bars: 0.25, Params: map[string]float64{}})
			}
			out = append(out, x)
		}
	}
	return out
}

func (b *desk) voices() (out []*lane) {
	for _, g := range b.doc.Groups {
		for _, t := range g.Tracks {
			if isVoice(t.Role) && !slices.Contains(b.p.Locked, t.ID) {
				if l, err := readLane(b.doc, t.ID, b.p.BPM, b.look); err == nil && len(l.stretches(4)) > 0 {
					out = append(out, l)
				}
			}
		}
	}
	return out
}

// lastNumber is the highest engine number on a print, so new blocks don't clash.
func lastNumber(p Print) (n int) {
	for _, x := range p.Blocks {
		if rest, ok := strings.CutPrefix(x.ID, p.ID+"-"); ok {
			v := 0
			for _, c := range rest {
				if c < '0' || c > '9' {
					break
				}
				v = v*10 + int(c-'0')
			}
			n = max(n, v)
		}
	}
	return n
}

// rearrange gives a print a new flow. amount 1 is a new form altogether.
func (b *desk) rearrange(amount float64, rng *rand.Rand) string {
	secs := b.sections()
	mat := b.material(secs)
	old := make([]form, len(secs))
	total := 0.0
	for i, s := range secs {
		old[i] = form{kind: kindNow(s), bars: s.Bars, donor: i}
		total += s.Bars
	}
	n := len(old)
	next := slices.Clone(old)
	said := []string{}
	note := func(s string) {
		if !slices.Contains(said, s) {
			said = append(said, s)
		}
	}
	if amount >= 0.75 {
		names := newForms[rng.IntN(len(newForms))]
		next = nil
		used := map[int]int{}
		sum := 0.0
		for i := 0; sum < total-4; i++ {
			kind := names[i%len(names)]
			donor, low := 0, math.Inf(1)
			for j, s := range secs {
				c := float64(used[j]) + rng.Float64()
				if s.Color != kinds[kind].donor {
					c += 1.5
				}
				if len(mat[j]) == 0 {
					c += 20
				}
				if c < low {
					donor, low = j, c
				}
			}
			used[donor]++
			bars := []float64{8, 8, 16}[rng.IntN(3)]
			if kind == "build" {
				bars = 8
			}
			bars = math.Min(bars, math.Max(4, total-sum))
			next = append(next, form{kind: kind, bars: bars, donor: donor, lead: rng.Float64() < 0.35})
			sum += bars
		}
		next = append(next, form{kind: "outro", bars: 8, donor: n - 1})
		note("a new form from start to finish")
	} else {
		for range max(1, int(math.Round(amount*float64(len(old))))) {
			i, j := rng.IntN(len(next)), rng.IntN(len(next))
			switch rng.IntN(6) {
			case 0:
				if i != j {
					next[i], next[j] = next[j], next[i]
					note("sections in another order")
				}
			case 1:
				if next[i].bars >= 16 {
					next[i].bars /= 2
					note("a section cut in half")
				} else if next[i].bars >= 8 {
					next[i].bars *= 2
					note("a section twice as long")
				}
			case 2:
				next[i].kind = []string{"breakdown", "drop", "build", "bare", "acappella"}[rng.IntN(5)]
				note("a " + strings.ToLower(kinds[next[i].kind].name))
			case 3:
				next[i].lead = true
				note("another voice leading")
			case 4:
				if len(next) > 3 {
					next = slices.Delete(next, i, i+1)
					note("a section gone")
				}
			case 5:
				next = slices.Insert(next, i, next[j])
				note("a section coming round again")
			}
		}
		if slices.Equal(next, old) {
			k := rng.IntN(len(next))
			next[k].kind = "breakdown"
			if old[k].kind == "breakdown" {
				next[k].kind = "drop"
			}
			note("a " + strings.ToLower(kinds[next[k].kind].name))
		}
	}
	voices := b.voices()
	blocks := slices.DeleteFunc(slices.Clone(b.p.Blocks), func(x arrange.Block) bool { return !b.kept(x) })
	number := lastNumber(b.p)
	var out []arrange.Section
	at := 0.0
	for i, f := range next {
		s := secs[f.donor]
		sec := arrange.Section{ID: fmt.Sprintf("%s-f%d-%d", b.p.ID, number, i), Name: s.Name, Color: s.Color, Bar: at, Bars: f.bars}
		if f.kind != old[f.donor].kind {
			sec.Name, sec.Color = kinds[f.kind].name, kinds[f.kind].color
		}
		out = append(out, sec)
		for _, x := range b.realise(f, mat[f.donor], s.Bars, at, sec.ID, voices, rng) {
			number++
			id := fmt.Sprintf("%s-%d", b.p.ID, number)
			if isDrumBlock(x.ID) {
				id = fmt.Sprintf("%s%s%d", b.p.ID, drumMark, number)
			}
			x.ID = id
			blocks = append(blocks, x)
		}
		at += f.bars
	}
	slices.SortStableFunc(blocks, blockOrder)
	b.p.Blocks, b.p.Sections, b.p.BestBar = blocks, out, 0
	b.p.Bars = math.Max(at, math.Ceil(endOfPrint(b.p)))
	// what waited belonged to the old form; presence is laid again on the new
	b.p.Mix = slices.Clone(b.p.Mix)
	var again []string
	for i := range b.p.Mix {
		b.p.Mix[i].Rested = nil
		if b.p.Mix[i].Presence != nil {
			again = append(again, b.p.Mix[i].Source)
		}
	}
	if len(again) > 0 {
		b.settle(again)
	}
	return strings.Join(said, ", ")
}

// otherParts reads other stretches of the songs in the same places.
func (b *desk) otherParts(amount float64, rng *rand.Rand) int {
	type key struct {
		section, song string
		voice         bool
	}
	var order []key
	of := map[key][]int{}
	for i, x := range b.p.Blocks {
		if b.kept(x) || x.Loop || isDrumBlock(x.ID) || x.Muted {
			continue
		}
		for _, g := range b.doc.Groups {
			if g.has(x.Source) {
				k := key{x.Section, g.ID, isVoice(b.info[x.Source])}
				if of[k] == nil {
					order = append(order, k)
				}
				of[k] = append(of[k], i)
			}
		}
	}
	changed := 0
	used := map[string]map[int]int{}
	force := rng.IntN(max(1, len(order)))
	for n, k := range order {
		if rng.Float64() >= amount && n != force {
			continue
		}
		first := b.p.Blocks[of[k][0]]
		l, err := readLane(b.doc, first.Source, b.p.BPM, b.look)
		if err != nil {
			continue
		}
		if used[l.id] == nil {
			used[l.id] = map[int]int{}
		}
		s, ok := b.pick(l, max(1, int(math.Round(math.Min(8, first.Bars)))), first.Bar, used[l.id], first.Offset)
		delta := math.Round(float64(s.from) - first.Offset)
		if !ok || delta == 0 {
			continue
		}
		used[l.id][s.from]++
		for _, i := range of[k] {
			x := &b.p.Blocks[i]
			m, err := readLane(b.doc, x.Source, b.p.BPM, b.look)
			if err != nil {
				continue
			}
			off := math.Max(0, math.Min(x.Offset+delta, m.length-x.Bars))
			if off < 0 || m.share(off, max(1, int(x.Bars))) == 0 {
				continue
			}
			x.Offset = off
			changed++
		}
	}
	return changed
}

// chains are what Mess with it may put on a track.
var chains = []struct {
	device, said string
	params       func(v float64) map[string]float64
}{
	{"echo", "an echo", func(v float64) map[string]float64 {
		return map[string]float64{"mix": 0.15 + 0.3*v, "feedback": 0.3 + 0.3*v}
	}},
	{"reverb", "some room", func(v float64) map[string]float64 {
		return map[string]float64{"mix": 0.15 + 0.3*v, "size": 0.4 + 0.5*v}
	}},
	{"filter", "a filter", func(v float64) map[string]float64 { return map[string]float64{"amount": -0.2 - 0.35*v, "res": 0.4} }},
	{"width", "more width", func(v float64) map[string]float64 { return map[string]float64{"width": 1.2 + 0.5*v} }},
}

// otherSounds changes what lies over the blocks: levels, twists, swing, effects
// and the drum pattern.
func (b *desk) otherSounds(amount float64, rng *rand.Rand) string {
	var on []string
	for _, x := range b.p.Blocks {
		if !x.Muted && !slices.Contains(on, x.Source) && !slices.Contains(b.p.Locked, x.Source) {
			on = append(on, x.Source)
		}
	}
	said := []string{"other levels"}
	for _, id := range on {
		m := mixOf(&b.p, id)
		m.GainDB = math.Round(math.Max(-9, math.Min(6, m.GainDB+(rng.Float64()-0.5)*8*amount))*10) / 10
		// its own last goes come off; what she added stays
		m.Effects = slices.DeleteFunc(slices.Clone(m.Effects), func(e LaneEffect) bool { return strings.HasPrefix(e.ID, "mx-") })
		putMix(&b.p, m)
	}
	for _, i := range rng.Perm(len(on))[:min(len(on), int(math.Ceil(amount*4)))] {
		c := chains[rng.IntN(len(chains))]
		m := mixOf(&b.p, on[i])
		m.Effects = append(m.Effects, LaneEffect{ID: "mx-" + c.device + "-" + on[i], Device: c.device, Params: c.params(rng.Float64() * amount)})
		putMix(&b.p, m)
		said = append(said, c.said+" on the "+b.nameOf(on[i]))
	}
	b.p.Twists = slices.DeleteFunc(slices.Clone(b.p.Twists), func(Twist) bool { return rng.Float64() < amount*0.6 })
	for _, i := range rng.Perm(len(TwistKinds))[:int(math.Round(amount*3))] {
		k := TwistKinds[i]
		if !slices.ContainsFunc(b.p.Twists, func(t Twist) bool { return t.ID == k.ID }) {
			b.p.Twists = append(b.p.Twists, Twist{ID: k.ID, Amount: 0.25 + 0.5*amount*rng.Float64(), Seed: 1 + rng.Int64N(1<<30)})
			said = append(said, "“"+k.Name+"”")
		}
	}
	if rng.Float64() < amount {
		b.p.Swing, b.p.SwingGrid = math.Round(rng.Float64()*amount*60)/100, []int{8, 16}[rng.IntN(2)]
		said = append(said, "another swing")
	}
	if b.p.Drums != nil && rng.Float64() < amount {
		d := *b.p.Drums
		styles := DrumStyles()
		d.Style, d.Seed = styles[rng.IntN(len(styles))].ID, 1+rng.Int64N(1<<30)
		m := &maker{seed: d.Seed, p: b.p, byHand: true}
		m.lay(b.doc, b.look, d)
		b.p, b.p.Drums = m.p, &d
		said = append(said, "another drum pattern")
	}
	return strings.Join(said, ", ")
}

// nameOf says a track the way a sentence does.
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

func messWith(doc Document, id string, ask MessAsk, seed int64, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	b, i, err := openDesk(doc, id, look, seed)
	if err != nil {
		return none, err
	}
	clamp := func(v float64) float64 { return math.Max(0, math.Min(1, v)) }
	ask = MessAsk{clamp(ask.Arrangement), clamp(ask.Sounds), clamp(ask.Parts)}
	if ask == (MessAsk{}) {
		return none, core.ValidationError("Slide one of the three up first", nil)
	}
	was := slices.Clone(b.p.Blocks)
	var said []string
	if ask.Parts > 0 && b.otherParts(ask.Parts, seeded(seed, "parts")) > 0 {
		said = append(said, "other parts of the songs")
	}
	if ask.Arrangement > 0 {
		said = append(said, b.rearrange(ask.Arrangement, seeded(seed, "arrangement")))
	}
	if ask.Sounds > 0 {
		said = append(said, b.otherSounds(ask.Sounds, seeded(seed, "sounds")))
	}
	if len(said) == 0 {
		return none, core.ValidationError("There was nothing to change. Unlock something, or slide further", nil)
	}
	ids, from, bars := changed(was, b.p.Blocks)
	if bars == 0 {
		from, bars = 0, 8
	}
	return idea(doc, i, b.p, made{said: upperFirst(strings.Join(said, "; ")), touched: ids, from: from, bars: math.Min(32, bars)}), nil
}

// rearrangeSection gives one section another arrangement, at the same length.
func rearrangeSection(doc Document, id, section string, seed int64, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	b, i, err := openDesk(doc, id, look, seed)
	if err != nil {
		return none, err
	}
	secs := b.sections()
	k := slices.IndexFunc(secs, func(s arrange.Section) bool { return s.ID == section })
	if k < 0 {
		return none, core.Errorf(core.CodeNotFound, "That section is gone")
	}
	rng := seeded(seed, "section", section)
	mat := b.material(secs)
	sec := secs[k]
	options := slices.DeleteFunc([]string{"verse", "chorus", "drop", "build", "breakdown", "bare", "acappella"}, func(x string) bool { return x == kindNow(sec) })
	f := form{kind: options[rng.IntN(len(options))], bars: sec.Bars, donor: k, lead: rng.Float64() < 0.5}
	// made from a section of the right kind, when there is another
	var like []int
	for j, s := range secs {
		if j != k && s.Color == kinds[f.kind].donor && len(mat[j]) > 0 {
			like = append(like, j)
		}
	}
	if len(like) > 0 && (rng.Float64() < 0.6 || len(mat[k]) == 0) {
		f.donor = like[rng.IntN(len(like))]
	}
	if len(mat[f.donor]) == 0 {
		return none, core.ValidationError("Everything in that section is yours or locked", nil)
	}
	was := slices.Clone(b.p.Blocks)
	inside := map[string]bool{}
	for _, x := range mat[k] {
		inside[x.ID] = true
	}
	blocks := slices.DeleteFunc(slices.Clone(b.p.Blocks), func(x arrange.Block) bool { return inside[x.ID] })
	number := lastNumber(b.p)
	for _, x := range b.realise(f, mat[f.donor], secs[f.donor].Bars, sec.Bar, sec.ID, b.voices(), rng) {
		number++
		x.ID = fmt.Sprintf("%s-%d", b.p.ID, number)
		blocks = append(blocks, x)
	}
	slices.SortStableFunc(blocks, blockOrder)
	b.p.Blocks = blocks
	b.p.Sections = slices.Clone(secs)
	b.p.Sections[k].Name, b.p.Sections[k].Color = kinds[f.kind].name, kinds[f.kind].color
	ids, _, _ := changed(was, b.p.Blocks)
	said := fmt.Sprintf("Bar %.0f is now a %s", sec.Bar+1, strings.ToLower(kinds[f.kind].name))
	return idea(doc, i, b.p, made{said: said, touched: ids, from: sec.Bar, bars: sec.Bars}), nil
}
