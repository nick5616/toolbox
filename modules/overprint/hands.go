package overprint

import (
	"fmt"
	"hash/fnv"
	"math"
	"math/rand/v2"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
)

// Her hands on the engine: how much a track shows up, how full a print is, and
// mixing tracks in and out of a stretch. Presence never loses anything: what it
// takes away rests on the track's LaneMix and comes back as it was.

// presenceMark is in the ID of every block presence adds.
const presenceMark = "-pr"

// byHand reports whether a block is hers: not one the engine laid by itself.
// Engine IDs are the print's, numbered ("p…-12"), the drum pattern's and
// presence's; anything else was placed or asked for.
func byHand(print, id string) bool {
	if isDrumBlock(id) || strings.Contains(id, presenceMark) {
		return false
	}
	rest, ok := strings.CutPrefix(id, print+"-")
	return !ok || rest == "" || rest[0] < '0' || rest[0] > '9'
}

func seeded(seed int64, parts ...any) *rand.Rand {
	h := fnv.New64a()
	fmt.Fprint(h, parts...)
	return rand.New(rand.NewPCG(uint64(seed), h.Sum64()))
}

func (b *desk) sourceIDs() (out []string) {
	for _, g := range b.doc.Groups {
		for _, t := range g.Tracks {
			out = append(out, t.ID)
		}
	}
	for _, s := range b.doc.Sounds {
		out = append(out, s.ID)
	}
	return out
}

// mixOf is a copy of the print's settings for one track, and put writes it.
func mixOf(p *Print, source string) LaneMix { return laneMix(*p, source) }

func putMix(p *Print, m LaneMix) {
	p.Mix = slices.Clone(p.Mix)
	for i := range p.Mix {
		if p.Mix[i].Source == m.Source {
			p.Mix[i] = m
			return
		}
	}
	p.Mix = append(p.Mix, m)
}

// resting makes a block one that waits: counted from its section, so that it
// moves when the section does.
func resting(secs []arrange.Section, x arrange.Block) arrange.Block {
	if i := slices.IndexFunc(secs, func(s arrange.Section) bool { return s.ID == x.Section }); i >= 0 {
		x.Bar -= secs[i].Bar
	} else {
		x.Section = ""
	}
	return x
}

// rested are a track's waiting blocks, back at their bars. Those of a section
// that was deleted are gone with it.
func rested(secs []arrange.Section, m LaneMix) (out []arrange.Block) {
	for _, x := range m.Rested {
		if x.Section != "" {
			i := slices.IndexFunc(secs, func(s arrange.Section) bool { return s.ID == x.Section })
			if i < 0 {
				continue
			}
			x.Bar += secs[i].Bar
		}
		out = append(out, x)
	}
	return out
}

// ledger is every track's blocks as laid, playing or waiting, without the ones
// presence made up.
type ledger struct {
	base, made map[string][]arrange.Block
}

func (b *desk) ledger() ledger {
	l := ledger{map[string][]arrange.Block{}, map[string][]arrange.Block{}}
	secs := b.sections()
	add := func(x arrange.Block) {
		if strings.Contains(x.ID, presenceMark) {
			l.made[x.Source] = append(l.made[x.Source], x)
		} else {
			l.base[x.Source] = append(l.base[x.Source], x)
		}
	}
	for _, x := range b.p.Blocks {
		add(x)
	}
	for _, m := range b.p.Mix {
		for _, x := range rested(secs, m) {
			add(x)
		}
	}
	return l
}

// slots are the places a track can be added: the sections, eight bars at most.
func (b *desk) slots() (out []arrange.Section) {
	for _, s := range b.sections() {
		for at := s.Bar; at < s.Bar+s.Bars-0.5; at += 8 {
			x := s
			x.Bar, x.Bars = at, math.Min(8, s.Bar+s.Bars-at)
			out = append(out, x)
		}
	}
	return out
}

func shared(x arrange.Block, a, z float64) float64 {
	return math.Max(0, math.Min(x.Bar+x.Bars, z)-math.Max(x.Bar, a))
}

// unit is one appearance a track can have.
type unit struct {
	source string
	slot   arrange.Section
	block  *arrange.Block // one that was laid; nil = one to be made
	class  int            // 0 hers or locked, 1 as laid, 2 new
	score  float64
	bars   float64
}

// units are a track's appearances, the best first. They depend only on what was
// laid, so they are the same however much is showing.
func (b *desk) units(l ledger, ln *lane) (out []unit) {
	part := partOfRole(ln.role)
	slots := b.slots()
	like := func(sec arrange.Section) float64 {
		switch {
		case sec.Color == "pink":
			return 0.5
		case sec.Color == "blue" && part == "voice":
			return 0.3
		case sec.Color == "teal":
			return -0.4
		}
		return 0
	}
	crowd := func(sec arrange.Section) (n int) {
		for id, list := range l.base {
			if id != ln.id && partOfRole(b.info[id]) == part && slices.ContainsFunc(list, func(x arrange.Block) bool { return !x.Muted && shared(x, sec.Bar, sec.Bar+sec.Bars) > 0.5 }) {
				n++
			}
		}
		return n
	}
	for i := range l.base[ln.id] {
		x := &l.base[ln.id][i]
		sec := b.sectionAt(x.Bar)
		u := unit{source: ln.id, slot: sec, block: x, class: 1, bars: x.Bars, score: like(sec) + seeded(b.p.Seed, ln.id, x.ID).Float64()}
		for _, s := range slots {
			if x.Bar >= s.Bar-0.5 {
				u.slot = s
			}
		}
		if byHand(b.p.ID, x.ID) || b.locked(*x) {
			u.class = 0
		}
		out = append(out, u)
	}
	for _, s := range slots {
		if slices.ContainsFunc(l.base[ln.id], func(x arrange.Block) bool { return shared(x, s.Bar, s.Bar+s.Bars) > 0.75 }) {
			continue
		}
		out = append(out, unit{source: ln.id, slot: s, class: 2, bars: s.Bars,
			score: like(s) - 0.6*float64(crowd(s)) + seeded(b.p.Seed, ln.id, s.Bar).Float64()})
	}
	slices.SortStableFunc(out, func(x, y unit) int {
		if x.class != y.class {
			return x.class - y.class
		}
		return int(math.Copysign(1, y.score-x.score))
	})
	return out
}

// make builds the blocks of a new appearance, the same every time.
func (b *desk) make(l ledger, ln *lane, s arrange.Section) []arrange.Block {
	id := fmt.Sprintf("%s%s%d", ln.id, presenceMark, int(math.Round(s.Bar*16)))
	var kept []arrange.Block
	for _, x := range l.made[ln.id] {
		if x.ID == id || strings.HasPrefix(x.ID, id+".") {
			kept = append(kept, x)
		}
	}
	if len(kept) > 0 {
		return kept
	}
	b.rng = seeded(b.p.Seed, ln.id, s.Bar, "made")
	n := max(1, int(math.Round(s.Bars)))
	x, ok := b.pick(ln, n, s.Bar, map[int]int{}, -1)
	if !ok {
		return nil
	}
	x.bars = min(x.bars, n)
	start := len(b.p.Blocks)
	b.put(ln, x, s.Bar)
	out := slices.Clone(b.p.Blocks[start:])
	b.p.Blocks = b.p.Blocks[:start]
	// the level it has where it was laid, else that of its part
	var own, part []float64
	for src, list := range l.base {
		for _, y := range list {
			if src == ln.id {
				own = append(own, y.GainDB)
			} else if partOfRole(b.info[src]) == partOfRole(ln.role) {
				part = append(part, y.GainDB)
			}
		}
	}
	gain := -6.0
	if len(own) == 0 {
		own = part
	}
	if len(own) > 0 {
		slices.Sort(own)
		gain = own[len(own)/2]
	}
	// in company it sits back
	for src, list := range l.base {
		if src != ln.id && partOfRole(b.info[src]) == partOfRole(ln.role) && slices.ContainsFunc(list, func(y arrange.Block) bool { return shared(y, s.Bar, s.Bar+s.Bars) > 1 }) {
			gain -= 3
			break
		}
	}
	for i := range out {
		out[i].ID, out[i].GainDB = id, gain
		if i > 0 {
			out[i].ID = fmt.Sprintf("%s.%d", id, i)
		}
		// never over its own block that leans in from next door
		for _, y := range l.base[ln.id] {
			if y.Bar > out[i].Bar && y.Bar < out[i].Bar+out[i].Bars {
				out[i].Bars = y.Bar - out[i].Bar
			}
		}
	}
	return out
}

// settle lays out the tracks in want according to their presence, or the
// print's density, leaving every other track as it is.
func (b *desk) settle(want []string) {
	l := b.ledger()
	lanes := map[string]*lane{}
	var rule, full []string
	for _, id := range want {
		if ln, err := readLane(b.doc, id, b.p.BPM, b.look); err == nil && len(ln.stretches(1)) > 0 && !slices.Contains(b.p.Locked, id) {
			lanes[id] = ln
			b.shift(ln.group)
			if mixOf(&b.p, id).Presence != nil {
				rule = append(rule, id)
			} else {
				full = append(full, id)
			}
		}
	}
	chosen := map[string][]arrange.Block{}
	waiting := map[string][]arrange.Block{}
	take := func(u unit) {
		if u.block != nil {
			chosen[u.source] = append(chosen[u.source], *u.block)
		} else {
			chosen[u.source] = append(chosen[u.source], b.make(l, lanes[u.source], u.slot)...)
		}
	}
	leave := func(u unit) {
		if u.block != nil {
			waiting[u.source] = append(waiting[u.source], *u.block)
		}
	}
	for _, id := range rule {
		a := math.Max(0, math.Min(1, *mixOf(&b.p, id).Presence))
		list := b.units(l, lanes[id])
		total, have := 0.0, 0.0
		for _, u := range list {
			total += u.bars
		}
		for k, u := range list {
			if a > 0 && (u.class == 0 || k == 0 || have+u.bars/2 <= a*total+1e-9) {
				take(u)
				have += u.bars
			} else {
				leave(u)
			}
		}
	}
	d := math.Max(0, math.Min(1, b.p.Density))
	switch {
	case len(full) == 0:
	case d == 0: // as it was made
		for _, id := range full {
			chosen[id] = l.base[id]
		}
	default:
		var all []unit
		for _, id := range full {
			all = append(all, b.units(l, lanes[id])...)
		}
		// so many at once, and only so many of a kind
		most := 1 + int(math.Round(9*d))
		caps := map[string]int{"drums": 1 + int(d*d*1.6), "bass": 1 + int(d*d*1.3), "voice": 1 + int(d*1.6), "music": 1 + int(d*5)}
		for _, s := range b.slots() {
			n := 0
			count := map[string]int{}
			on := map[string]bool{}
			for src, list := range chosen {
				if slices.ContainsFunc(list, func(x arrange.Block) bool { return shared(x, s.Bar, s.Bar+s.Bars) > s.Bars/2 }) {
					on[src] = true
					n++
					count[partOfRole(b.info[src])]++
				}
			}
			var here []unit
			for _, u := range all {
				if u.slot.Bar == s.Bar {
					here = append(here, u)
				}
			}
			slices.SortStableFunc(here, func(x, y unit) int {
				if x.class != y.class {
					return x.class - y.class
				}
				return int(math.Copysign(1, y.score-x.score))
			})
			for _, u := range here {
				part := partOfRole(b.info[u.source])
				if u.class == 0 || on[u.source] || n < most && count[part] < caps[part] {
					take(u)
					if !on[u.source] {
						on[u.source] = true
						n++
						count[part]++
					}
				} else {
					leave(u)
				}
			}
		}
	}
	secs := b.sections()
	blocks := slices.DeleteFunc(slices.Clone(b.p.Blocks), func(x arrange.Block) bool { return lanes[x.Source] != nil })
	for _, id := range want {
		if lanes[id] == nil {
			continue
		}
		blocks = append(blocks, chosen[id]...)
		m := mixOf(&b.p, id)
		m.Rested = nil
		for _, x := range waiting[id] {
			m.Rested = append(m.Rested, resting(secs, x))
		}
		slices.SortStableFunc(m.Rested, blockOrder)
		if len(m.Rested) > 0 || slices.ContainsFunc(b.p.Mix, func(x LaneMix) bool { return x.Source == id }) {
			putMix(&b.p, m)
		}
	}
	slices.SortStableFunc(blocks, blockOrder)
	b.p.Blocks = blocks
}

func blockOrder(x, y arrange.Block) int {
	switch {
	case x.Bar < y.Bar:
		return -1
	case x.Bar > y.Bar:
		return 1
	}
	return strings.Compare(x.ID, y.ID)
}

// desk opens a print for hand work.
func openDesk(doc Document, id string, look Lookup, seed int64) (*desk, int, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return nil, 0, err
	}
	b := workOn(doc, doc.Prints[i], look, seed)
	b.p.Sections = b.sections()
	return b, i, nil
}

// changed are the tracks whose blocks differ, and the first and last bar.
func changed(was, now []arrange.Block) (ids []string, from, bars float64) {
	key := func(x arrange.Block) string {
		return fmt.Sprintf("%s %s %.3f %.3f %.3f %.1f", x.Source, x.ID, x.Bar, x.Bars, x.Offset, x.GainDB)
	}
	a, z := math.Inf(1), 0.0
	diff := func(x, y []arrange.Block) {
		have := map[string]bool{}
		for _, v := range y {
			have[key(v)] = true
		}
		for _, v := range x {
			if !have[key(v)] {
				if !slices.Contains(ids, v.Source) {
					ids = append(ids, v.Source)
				}
				a, z = math.Min(a, v.Bar), math.Max(z, v.Bar+v.Bars)
			}
		}
	}
	diff(was, now)
	diff(now, was)
	if len(ids) == 0 {
		return []string{}, 0, 0
	}
	return ids, a, z - a
}

func presenceIdea(doc Document, id, source string, amount float64, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	b, i, err := openDesk(doc, id, look, doc.Seed)
	if err != nil {
		return none, err
	}
	if slices.Contains(b.p.Locked, source) {
		return none, core.ValidationError("That track is locked", nil).WithHint("Unlock it first")
	}
	if _, err := readLane(doc, source, b.p.BPM, look); err != nil {
		return none, err
	}
	amount = math.Max(0, math.Min(1, amount))
	m := mixOf(&b.p, source)
	m.Presence = &amount
	putMix(&b.p, m)
	was := b.p.Blocks
	b.settle([]string{source})
	ids, from, bars := changed(was, b.p.Blocks)
	said := fmt.Sprintf("%s: in %d%% of where it can be", b.nameOf(source), int(math.Round(amount*100)))
	if amount == 0 {
		said = b.nameOf(source) + ": out of this print"
	}
	return idea(doc, i, b.p, made{said: upperFirst(said), touched: ids, from: from, bars: bars}), nil
}

func densityIdea(doc Document, id string, amount float64, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	b, i, err := openDesk(doc, id, look, doc.Seed)
	if err != nil {
		return none, err
	}
	b.p.Density = math.Max(0, math.Min(1, amount))
	var want []string
	for _, src := range b.sourceIDs() {
		if mixOf(&b.p, src).Presence == nil {
			want = append(want, src)
		}
	}
	was := b.p.Blocks
	b.settle(want)
	ids, from, bars := changed(was, b.p.Blocks)
	said := fmt.Sprintf("Up to %d tracks at once", 1+int(math.Round(9*b.p.Density)))
	if b.p.Density == 0 {
		said = "As full as it was made"
	}
	return idea(doc, i, b.p, made{said: said, touched: ids, from: from, bars: bars}), nil
}

func upperFirst(s string) string {
	if s == "" {
		return s
	}
	r := []rune(s)
	return strings.ToUpper(string(r[0])) + string(r[1:])
}

// ---------- in and out of a stretch ----------

// carve splits a track's blocks exactly at a and z and hands each piece inside
// to do, which may change it or drop it (false). Hers or not, locked blocks stay.
func (b *desk) carve(source string, a, z float64, do func(*arrange.Block) bool) (n int) {
	var out []arrange.Block
	for _, x := range b.p.Blocks {
		if x.Source != source || b.locked(x) || shared(x, a, z) < 0.1 {
			out = append(out, x)
			continue
		}
		n++
		piece := func(from, to float64, tail string) arrange.Block {
			y := x
			speed := x.Speed
			if speed <= 0 {
				speed = 1
			}
			skip := from - x.Bar
			if x.Loop && x.LoopBars > 0 {
				y.Offset = x.Offset + math.Mod(skip*speed, x.LoopBars)
			} else {
				y.Offset = x.Offset + skip*speed
			}
			y.Bar, y.Bars, y.Moves = from, to-from, clipMoves(x.Moves, skip, to-from)
			if skip > 1e-6 {
				y.ID, y.FadeIn = x.ID+tail, 0.02
			}
			if to < x.Bar+x.Bars-1e-6 {
				y.FadeOut = 0.05
			}
			return y
		}
		lo, hi := math.Max(a, x.Bar), math.Min(z, x.Bar+x.Bars)
		if lo-x.Bar > 0.25 {
			out = append(out, piece(x.Bar, lo, ""))
		} else {
			lo = x.Bar
		}
		right := x.Bar+x.Bars-hi > 0.25
		if !right {
			hi = x.Bar + x.Bars
		}
		in := piece(lo, hi, "~m")
		if do(&in) {
			out = append(out, in)
		}
		if right {
			out = append(out, piece(hi, x.Bar+x.Bars, "~r"))
		}
	}
	b.p.Blocks = out
	return n
}

// forget drops a track's waiting blocks in a stretch: she has said what goes there.
func (b *desk) forget(source string, from, to float64) {
	m := mixOf(&b.p, source)
	if len(m.Rested) == 0 {
		return
	}
	secs := b.sections()
	var keep []arrange.Block
	for _, x := range rested(secs, m) {
		if shared(x, from, to) < 0.5 {
			keep = append(keep, resting(secs, x))
		}
	}
	m.Rested = keep
	putMix(&b.p, m)
}

func (b *desk) isThere(source string, from, bars float64) []string {
	to := from + bars
	if bars <= 0 {
		from, to = 0, b.p.Bars+4
	}
	score := map[string]float64{}
	for _, x := range b.p.Blocks {
		if x.Muted || x.Source == source || shared(x, from, to) < 0.25 {
			continue
		}
		v := shared(x, from, to) / (to - from)
		if partOfRole(b.info[x.Source]) == partOfRole(b.info[source]) {
			v += 10
		}
		score[x.Source] += v
	}
	out := []string{}
	for _, id := range b.sourceIDs() {
		if score[id] > 0 {
			out = append(out, id)
		}
	}
	slices.SortStableFunc(out, func(x, y string) int { return int(math.Copysign(1, score[y]-score[x])) })
	return out
}

// trueLevel is how loud a track's recording is.
func (b *desk) trueLevel(id string) float64 {
	if l, err := readLane(b.doc, id, b.p.BPM, b.look); err == nil && l.track.Loudness < 0 && l.track.Loudness > -60 {
		return l.track.Loudness
	}
	return -14
}

func mixIn(doc Document, id string, ask MixAsk, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	b, i, err := openDesk(doc, id, look, ask.Seed)
	if err != nil {
		return none, err
	}
	if slices.Contains(b.p.Locked, ask.Source) {
		return none, core.ValidationError("That track is locked", nil).WithHint("Unlock it first")
	}
	l, err := readLane(doc, ask.Source, b.p.BPM, look)
	if err != nil {
		return none, err
	}
	if len(l.stretches(1)) == 0 {
		return none, errSilent
	}
	if ask.How != "share" && ask.How != "top" && ask.How != "instead" {
		return none, core.ValidationError("Mix in by sharing, on top, or instead", nil)
	}
	from, bars := math.Max(0, ask.From), math.Max(0, ask.Bars)
	if bars == 0 {
		from, bars = 0, math.Max(8, b.p.Bars)
	}
	to := from + bars
	part := partOfRole(l.role)
	with := slices.DeleteFunc(slices.Clone(ask.With), func(x string) bool { return x == ask.Source || slices.Contains(b.p.Locked, x) })
	if len(with) == 0 && ask.How != "top" {
		for _, x := range b.isThere(ask.Source, from, bars) {
			if partOfRole(b.info[x]) == part && !slices.Contains(b.p.Locked, x) {
				with = append(with, x)
				break
			}
		}
	}
	was := slices.Clone(b.p.Blocks)
	b.shift(l.group)
	b.carve(l.id, from, to, func(*arrange.Block) bool { return false })
	b.forget(l.id, from, to)
	start := len(b.p.Blocks)
	x, n := b.lay(l, from, to)
	if n == 0 {
		return none, errSilent
	}
	for k := start; k < len(b.p.Blocks); k++ {
		b.p.Blocks[k].OnPurpose = []arrange.Promise{arrange.PromiseAll}
	}
	said := upperFirst(b.nameOf(l.id)) + ": " + l.where(x)
	var names []string
	for _, w := range with {
		names = append(names, "the "+b.nameOf(w))
	}
	company := strings.Join(names, " and ")
	switch {
	case ask.How == "instead" && len(with) > 0:
		for _, w := range with {
			b.carve(w, from, to, func(*arrange.Block) bool { return false })
			b.forget(w, from, to)
		}
		said += ", instead of " + company
	case ask.How == "share" && len(with) > 0:
		// whole phrases: theirs first, then this one's
		u := 4.0
		if bars < 8 {
			u = math.Max(1, bars/2)
		}
		// a voice is cut where it breathes
		breath := func(w *lane, src string, t float64) float64 {
			if w == nil || !isVoice(w.role) || t <= from || t >= to {
				return t
			}
			for _, y := range b.p.Blocks {
				if y.Source == src && !y.Loop && y.Bar < t && y.Bar+y.Bars > t {
					return y.Bar + w.cut(y.Offset+t-y.Bar) - y.Offset
				}
			}
			return t
		}
		traded, together := false, false
		for _, w := range with {
			wl, _ := readLane(doc, w, b.p.BPM, look)
			// match the two: what is heard stays about as loud
			var theirs []float64
			for _, y := range b.p.Blocks {
				if y.Source == w && shared(y, from, to) > 0.25 {
					theirs = append(theirs, y.GainDB)
				}
			}
			slices.Sort(theirs)
			if partOfRole(b.info[w]) == part {
				if len(theirs) > 0 {
					g := theirs[len(theirs)/2] + math.Max(-9, math.Min(9, b.trueLevel(w)-b.trueLevel(l.id)))
					for k := range b.p.Blocks {
						if y := &b.p.Blocks[k]; y.Source == l.id && shared(*y, from, to) > 0.25 {
							y.GainDB = g
						}
					}
				}
				traded = true
				for k := 0; from+float64(k)*u < to-0.25; k++ {
					a, z := from+float64(k)*u, math.Min(to, from+float64(k+1)*u)
					loser, ll := w, wl
					if k%2 == 0 {
						loser, ll = l.id, l
					}
					b.carve(loser, breath(ll, loser, a), breath(ll, loser, z), func(*arrange.Block) bool { return false })
				}
				continue
			}
			together = true
			b.carve(w, from, to, func(y *arrange.Block) bool { y.GainDB -= 1.5; return true })
		}
		if together {
			b.carve(l.id, from, to, func(y *arrange.Block) bool { y.GainDB -= 1.5; return true })
		}
		switch {
		case traded && together:
			said += fmt.Sprintf(", trading %.0f bars at a time and both turned down a touch with %s", u, company)
		case traded:
			said += fmt.Sprintf(", trading %.0f bars at a time with %s", u, company)
		default:
			said += ", with " + company + ", both turned down a touch"
		}
	}
	b.p.Bars = math.Max(b.p.Bars, math.Ceil(endOfPrint(b.p)))
	ids, _, _ := changed(was, b.p.Blocks)
	return idea(doc, i, b.p, made{said: said, touched: ids, from: from, bars: bars}), nil
}

func takeOut(doc Document, id, source string, from, bars float64, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	b, i, err := openDesk(doc, id, look, 1)
	if err != nil {
		return none, err
	}
	if slices.Contains(b.p.Locked, source) {
		return none, core.ValidationError("That track is locked", nil).WithHint("Unlock it first")
	}
	a, z := math.Max(0, from), from+bars
	if bars <= 0 {
		a, z = 0, math.Inf(1)
	}
	n := b.carve(source, a, z, func(*arrange.Block) bool { return false })
	b.forget(source, a, z)
	if n == 0 {
		return none, core.ValidationError("Nothing of it plays there", nil)
	}
	if bars <= 0 {
		z = b.p.Bars
	}
	said := fmt.Sprintf("Took the %s out of bars %.0f to %.0f", b.nameOf(source), a+1, z)
	if bars <= 0 {
		said = fmt.Sprintf("Took the %s out of this print", b.nameOf(source))
	}
	return idea(doc, i, b.p, made{said: said, touched: []string{source}, from: a, bars: z - a}), nil
}
