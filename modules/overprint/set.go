package overprint

import (
	"fmt"
	"math"
	"math/rand/v2"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/warp"
	"toolbox/modules/overprint/mash"
)

// A set: the long form, for many songs or for a long time. It is a chain of
// chapters, one song hosting each with its drums while its neighbours sing and
// play over it, with a shape of quiet and loud across the whole and every
// stretch taken from as little-used a part of its song as there is.

// MaxMinutes is as long as a print gets.
const MaxMinutes = 60

type setSong struct {
	g     SongGroup
	lanes map[string][]*lane // by part, "whole" for a mix or instrumental
}

type setter struct {
	b     *desk
	songs []*setSong
	used  map[string]map[int]int // source → own bar → times
	seed  int64
	n     int // blocks made
	id    string
	secs  int
	must  map[string][]string // part → song IDs
	// lifts are each made section's place in the set's shape, dB.
	lifts []float64
	// count is the sections made, for musts.
	count int
}

// songLanes reads every song once.
func songLanes(doc Document, look Lookup, bpm float64) (out []*setSong) {
	for _, g := range UsableGroups(doc, look) {
		s := &setSong{g: g, lanes: map[string][]*lane{}}
		for _, t := range g.Tracks {
			l, err := readLane(doc, t.ID, bpm, look)
			if err != nil || len(l.stretches(1)) == 0 {
				continue
			}
			part := partOfRole(t.Role)
			if t.Role == arrange.RoleFullMix || t.Role == arrange.RoleInstrumental {
				part = "whole"
			}
			s.lanes[part] = append(s.lanes[part], l)
		}
		if len(s.lanes) > 0 {
			out = append(out, s)
		}
	}
	return out
}

// unsplit is a song that is only its whole mix or instrumental.
func (x *setSong) unsplit() bool {
	return len(x.lanes["whole"]) > 0 && len(x.lanes["drums"])+len(x.lanes["bass"])+len(x.lanes["music"]) == 0
}

// walk orders the songs so that neighbours are close in tempo and key.
func walk(songs []*setSong, bpm float64, start int) []*setSong {
	cost := func(a, b *setSong) float64 {
		c := 2 * math.Abs(math.Log2(warp.Factor(a.g.Grid.BPM, bpm)*a.g.Grid.BPM/(warp.Factor(b.g.Grid.BPM, bpm)*b.g.Grid.BPM))) * 4
		x, ok := tonic(a.g.Key)
		y, ok2 := tonic(b.g.Key)
		if ok && ok2 {
			f := ((y - x + 12) % 12 * 7) % 12
			c += 0.1 * float64(min(f, 12-f))
		}
		return c
	}
	left := slices.Clone(songs)
	start %= len(left)
	out := []*setSong{left[start]}
	left = slices.Delete(left, start, start+1)
	for len(left) > 0 {
		best := 0
		for i := range left {
			if cost(out[len(out)-1], left[i]) < cost(out[len(out)-1], left[best]) {
				best = i
			}
		}
		out = append(out, left[best])
		left = slices.Delete(left, best, best+1)
	}
	return out
}

// prime counts what a print already plays, so that the set takes other parts.
func (s *setter) prime(blocks []arrange.Block) {
	for _, x := range blocks {
		for k := range int(x.Bars + 0.5) {
			s.mark(x.Source, int(math.Round(x.Offset))+k)
		}
	}
}

func (s *setter) mark(src string, bar int) {
	if s.used[src] == nil {
		s.used[src] = map[int]int{}
	}
	s.used[src][bar]++
}

// seat is one part in a section: of which song (0 = the chapter's host, then its
// neighbours), at what level, over which bars of the section.
type seat struct {
	who      int
	part     string
	gain     float64
	from, to float64 // 0,0 = all of it
}

// seats are who plays in a section of a kind.
func seats(kind string, bars float64) []seat {
	all := func(who int, part string, gain float64) seat { return seat{who: who, part: part, gain: gain} }
	const host, next, prev, far = 0, 1, 2, 3
	trade := func(whos ...int) (out []seat) {
		for k := 0; float64(k)*4 < bars; k++ {
			out = append(out, seat{who: whos[k%len(whos)], part: "voice", from: float64(k) * 4, to: math.Min(bars, float64(k+1)*4)})
		}
		return out
	}
	switch kind {
	case "open":
		return []seat{all(host, "music", 0), all(host, "drums", -3), {who: next, part: "voice", gain: -2, from: bars / 2, to: bars}}
	case "join":
		return []seat{all(host, "drums", -1), all(host, "bass", -1), all(prev, "music", -2), all(prev, "voice", 0)}
	case "verse":
		return []seat{all(host, "drums", 0), all(host, "bass", 0), all(host, "music", -1), all(next, "voice", 0)}
	case "answer":
		return []seat{all(host, "drums", 0), all(next, "bass", 0), all(far, "music", -2), all(host, "voice", 0)}
	case "chorus":
		return []seat{all(host, "drums", 0), all(host, "bass", 0), all(host, "music", -1), all(next, "music", -4), all(host, "voice", 0)}
	case "drop":
		return append([]seat{all(host, "drums", 0), all(next, "bass", 0), all(host, "music", -2), all(far, "music", -4)}, trade(host, next)...)
	case "break":
		return []seat{all(host, "music", 0), all(next, "music", -4), all(far, "voice", 0)}
	case "everybody":
		return append([]seat{all(host, "drums", 0), all(host, "bass", 0), all(host, "music", -2), all(next, "music", -5), all(far, "music", -5)}, trade(host, next, far, prev)...)
	}
	return []seat{all(host, "drums", -2), all(host, "music", -1)} // outro
}

var sectionLooks = map[string][2]string{
	"open": {"Intro", "teal"}, "join": {"Blend", "sun"}, "verse": {"Verse", "blue"}, "answer": {"Verse", "blue"}, "chorus": {"Chorus", "pink"},
	"drop": {"Drop", "pink"}, "break": {"Breakdown", "violet"}, "everybody": {"Everybody", "pink"}, "outro": {"Outro", "teal"},
}

// lanesFor finds who can take a seat: that song, or the next one round that can.
func lanesFor(ring []*setSong, who int, part string) (*setSong, []*lane) {
	for k := range ring {
		x := ring[(who+k)%len(ring)]
		if l := x.lanes[part]; len(l) > 0 {
			return x, l
		}
		if part == "music" && who == 0 && k == 0 && x.unsplit() {
			return x, x.lanes["whole"]
		}
	}
	return nil, nil
}

// take chooses where in its song a set of stems plays from: a stretch of the
// right kind that has been used least.
func (s *setter) take(lanes []*lane, n int, kind string, voice bool, rng *rand.Rand) (stretch, bool) {
	l := lanes[0]
	list := l.stretches(n)
	for len(list) == 0 && n > 1 {
		n /= 2
		list = l.stretches(n)
	}
	// every other whole bar too, so that a long set has somewhere new to go
	for bar := 0; float64(bar+n) <= l.length+0.5; bar += max(1, min(4, n)) {
		if l.share(float64(bar), n) >= 0.5 {
			list = append(list, stretch{bar, n, ""})
		}
	}
	if len(list) == 0 {
		return stretch{}, false
	}
	want := map[string]string{"chorus": mash.Chorus, "drop": mash.Chorus, "everybody": mash.Chorus, "verse": mash.Verse, "answer": mash.Verse, "break": mash.Break, "open": mash.Intro, "outro": mash.Outro}[kind]
	best, top := list[0], math.Inf(-1)
	for _, x := range list {
		used := 0.0
		for k := x.from; k < x.from+x.bars; k++ {
			used += float64(s.used[l.id][k])
		}
		v := 0.9*rng.Float64() - 4*used/float64(x.bars) + l.share(float64(x.from), x.bars)
		if x.kind == want {
			v += 1
		}
		if voice && l.clean(x) {
			v += 1.5
		}
		if v > top {
			best, top = x, v
		}
	}
	return best, true
}

// hot thins a section in a quiet chapter and stacks it in a loud one.
func hot(list []seat, kind string, heat int) []seat {
	switch {
	case heat == 0 && kind != "break" && kind != "open":
		for i := len(list) - 1; i >= 0; i-- {
			if list[i].part == "music" && len(list) > 3 {
				return slices.Delete(list, i, i+1)
			}
		}
	case heat == 2 && (kind == "verse" || kind == "chorus" || kind == "answer" || kind == "join"):
		return append(list, seat{who: 3, part: "music", gain: -5})
	}
	return list
}

// lift is how far above or below the record's level a section sits.
func lift(name string, heat int) float64 {
	v := map[string]float64{"Intro": -4, "Outro": -4, "Breakdown": -4, "Blend": -1, "Verse": -1, "Chorus": 0.5, "Drop": 1.5, "Everybody": 1.5}[name]
	return v + []float64{-2.5, 0, 1}[heat]
}

// section lays one section at a bar, with a ring of songs: host first.
func (s *setter) section(kind string, heat int, ring []*setSong, at, bars float64, rec *mash.Record) {
	s.secs++
	s.count++
	sec := arrange.Section{ID: fmt.Sprintf("%s-s%d", s.id, s.secs), Name: sectionLooks[kind][0], Color: sectionLooks[kind][1], Bar: at, Bars: bars}
	rng := seeded(s.seed, "sec", s.secs, kind)
	// stems of one song play from one place
	from := map[string]stretch{}
	taken := map[string][][2]float64{}
	s.lifts = append(s.lifts, lift(sec.Name, heat))
	list := hot(seats(kind, bars), kind, heat)
	if host := ring[0]; host.unsplit() {
		// an unsplit song is its whole band: nothing plays under or beside it,
		// and only an instrumental has room for another voice
		voiceToo := host.lanes["whole"][0].role == arrange.RoleInstrumental
		list = slices.DeleteFunc(list, func(x seat) bool { return x.part != "voice" || !voiceToo })
		list = append([]seat{{part: "music"}}, list...)
	}
	for _, st := range list {
		who := ring
		if ids := s.must[st.part]; len(ids) > 0 && s.count%2 == 0 {
			id := ids[(s.count/2)%len(ids)]
			if i := slices.IndexFunc(s.songs, func(x *setSong) bool { return x.g.ID == id }); i >= 0 {
				who = append(slices.Clone(ring), s.songs[i])
				st.who = len(ring)
			}
		}
		song, lanes := lanesFor(who, st.who%len(who), st.part)
		if song == nil {
			continue
		}
		if st.to == 0 {
			st.to = bars
		}
		if st.part == "drums" || st.part == "bass" {
			// one kit and one bass at a time
			if len(taken[st.part]) > 0 {
				continue
			}
		}
		if slices.ContainsFunc(taken[lanes[0].id], func(r [2]float64) bool { return st.from < r[1] && st.to > r[0] }) {
			continue
		}
		key := song.g.ID + " band"
		if st.part == "voice" {
			key = fmt.Sprintf("%s voice %.0f", song.g.ID, st.from)
		}
		for pos := st.from; pos < st.to-0.5; pos += 8 {
			n := int(math.Round(math.Min(8, st.to-pos)))
			k := fmt.Sprintf("%s %.0f", key, pos)
			x, ok := from[k]
			if !ok || x.bars < n {
				if x, ok = s.take(lanes, n, kind, st.part == "voice", rng); !ok {
					break
				}
				from[k] = x
			}
			x.bars = min(x.bars, n)
			for _, l := range lanes {
				if l.share(float64(x.from), x.bars) == 0 {
					continue
				}
				s.b.p.Blocks = s.b.p.Blocks[:0]
				s.b.put(l, x, at+pos)
				for _, blk := range s.b.p.Blocks {
					s.n++
					blk.ID, blk.Section, blk.GainDB = fmt.Sprintf("%s-%d", s.id, s.n), sec.ID, st.gain
					blk.OnPurpose = []arrange.Promise{arrange.PromiseAll}
					if blk.Offset+blk.Bars > l.length+0.01 && !blk.Loop {
						blk.Bars = math.Max(0.5, l.length-blk.Offset)
					}
					if kind == "open" && st.part != "voice" {
						blk.Moves = []arrange.Move{{ID: "open", Kind: arrange.MoveFilterBuild, Bars: blk.Bars, Amount: 1, Params: map[string]float64{"from": 0.25, "to": 0.5}}}
					}
					if kind == "outro" {
						blk.FadeOut = math.Min(4, blk.Bars)
					}
					rec.Blocks = append(rec.Blocks, blk)
				}
				for k := range x.bars {
					s.mark(l.id, x.from+k)
				}
			}
		}
		taken[st.part] = append(taken[st.part], [2]float64{st.from, st.to})
		for _, l := range lanes {
			taken[l.id] = append(taken[l.id], [2]float64{st.from, st.to})
		}
	}
	rec.Sections = append(rec.Sections, sec)
}

// shapes are a chapter's sections by how hot it runs.
var shapes = [3][]string{
	{"verse", "answer", "break", "verse", "chorus"},
	{"verse", "chorus", "answer", "chorus", "verse", "break"},
	{"chorus", "answer", "drop", "verse", "chorus", "drop"},
}

// heat is the set's shape, chapter by chapter.
var heat = []int{0, 1, 2, 1, 1, 2, 2, 0}

// chapters plans total bars from at. opening starts with an intro; ending
// finishes with everybody and an outro.
func (s *setter) chapters(order []*setSong, first int, at float64, total int, opening, ending bool, rec *mash.Record) {
	end := at + float64(total)
	tail := 0.0
	if ending {
		tail = 24
		if total < 56 {
			tail = 8
		}
	}
	body := end - tail - at
	// at a quick tempo a phrase of eight is over before it's there
	unit := 8.0
	if s.b.p.BPM >= 140 && body >= 64*float64(len(order)) {
		unit = 16
	}
	// every song hosts when there's room; none for less than two sections
	c := max(1, int(math.Round(body/(6*unit))))
	if len(order) > c {
		c = min(len(order), max(1, int(body/(2*unit))))
	}
	ring := func(k int) []*setSong {
		n := len(order)
		h := (first + k) % n
		out := []*setSong{order[h], order[(h+1)%n], order[(h+n-1)%n], order[(h+max(2, n/2))%n]}
		return out
	}
	left := int(body / unit)
	for k := 0; k < c; k++ {
		eights := left / (c - k)
		left -= eights
		h := heat[k%len(heat)]
		if k == c-1 && ending && c > 2 {
			h = 2
		}
		r := ring(k)
		for i := 0; eights > 0; i++ {
			kind, n := "", 1
			switch {
			case i == 0 && k == 0 && opening:
				kind = "open"
			case i == 0 && c > 1:
				kind = "join"
			default:
				kind = shapes[h][(i-1+len(shapes[h])+k/len(heat))%len(shapes[h])]
				if unit == 8 && (kind == "verse" || kind == "drop") && eights >= 3 {
					n = 2
				}
			}
			s.section(kind, h, r, at, unit*float64(n), rec)
			at, eights = at+unit*float64(n), eights-n
		}
	}
	if ending {
		// the one who opened takes it home
		r := ring(0)
		if tail > 8 {
			s.section("everybody", 2, r, at, tail-8, rec)
			at += tail - 8
		}
		s.section("outro", 1, r, at, end-at, rec)
	}
}

func newSetter(doc Document, look Lookup, p Print, songs []*setSong, id string, seed int64) *setter {
	b := workOn(doc, p, look, seed)
	b.p.Blocks = []arrange.Block{}
	s := &setter{b: b, songs: songs, used: map[string]map[int]int{}, seed: seed, id: id, must: map[string][]string{}}
	// a track she set to never stays away
	for _, x := range songs {
		for part, list := range x.lanes {
			x.lanes[part] = slices.DeleteFunc(list, func(l *lane) bool {
				v := mixOf(&p, l.id).Presence
				return v != nil && *v == 0
			})
		}
	}
	for _, x := range songs {
		for _, w := range x.g.Must {
			parts := []string{w}
			if w == "band" {
				parts = []string{"music", "bass"}
			}
			for _, part := range parts {
				s.must[part] = append(s.must[part], x.g.ID)
			}
		}
	}
	return s
}

// keyed gives every song on a print a shift that sits with the print's key.
func keyed(p *Print, songs []*setSong) {
	d := &desk{p: Print{Key: p.Key}}
	for _, x := range songs {
		if !slices.ContainsFunc(p.Shifts, func(y Shift) bool { return y.Group == x.g.ID }) {
			d.shift(x.g)
			if len(d.p.Shifts) > 0 && d.p.Shifts[len(d.p.Shifts)-1].Group == x.g.ID {
				p.Shifts = append(p.Shifts, d.p.Shifts[len(d.p.Shifts)-1])
			}
		}
	}
}

// levels puts the voices on top and the sections level, as on a record, then
// gives the set its shape back.
func (s *setter) levels(req mash.Request, bpm float64, rec *mash.Record) {
	full := make([]float64, len(rec.Sections))
	for i, x := range rec.Sections {
		full[i] = map[string]float64{"blue": -1.5, "pink": 0.5, "sun": -0.5}[x.Color]
	}
	mash.Level(req, bpm, rec.Blocks, rec.Sections, full)
	of := map[string]float64{}
	for i, x := range rec.Sections {
		if i < len(s.lifts) {
			of[x.ID] = s.lifts[i]
		}
	}
	for i := range rec.Blocks {
		b := &rec.Blocks[i]
		b.GainDB = math.Round((b.GainDB+of[b.Section])*10) / 10
	}
}

// newMinutes is how long a new print of so many songs runs.
func newMinutes(songs int) float64 {
	return math.Max(4.2, math.Min(12, 2.2+0.45*float64(songs)))
}

// makeSet plans a whole new record the long way.
func makeSet(doc Document, look Lookup, req mash.Request, lead int) (mash.Record, error) {
	bpm := req.BPM
	if bpm <= 0 {
		bpm = math.Round(mash.Tempo(req.Songs)*math.Max(1, req.Faster)*100) / 100
	}
	songs := songLanes(doc, look, bpm)
	if len(songs) == 0 {
		return mash.Record{}, mash.ErrNothing
	}
	rng := seeded(req.Seed, "set")
	if lead <= 0 {
		lead = 1 + rng.IntN(len(songs))
	}
	order := walk(songs, bpm, lead-1)
	p := Print{BPM: bpm, Seed: req.Seed, Key: order[0].g.Key, Shifts: []Shift{}}
	for id, v := range req.Shifts {
		p.Shifts = append(p.Shifts, Shift{Group: id, Semitones: v})
	}
	keyed(&p, order)
	s := newSetter(doc, look, p, songs, req.ID, req.Seed)
	rec := mash.Record{BPM: bpm, Form: "set", Shifts: map[string]float64{}, Blocks: []arrange.Block{}, Sections: []arrange.Section{}, Notes: []string{}}
	for _, x := range p.Shifts {
		rec.Shifts[x.Group] = x.Semitones
	}
	total := int(math.Round(newMinutes(len(songs))*bpm/4/8)) * 8
	s.chapters(order, 0, 0, total, true, true, &rec)
	// a few songs can all be given their due
	if len(songs) <= 5 {
		mash.Cover(req, &rec, req.Seed, s.n)
		for i := range rec.Blocks {
			rec.Blocks[i].OnPurpose = []arrange.Promise{arrange.PromiseAll}
		}
	}
	s.levels(req, bpm, &rec)
	for _, x := range rec.Sections {
		rec.Bars = math.Max(rec.Bars, x.Bar+x.Bars)
		if x.Name == "Everybody" {
			rec.BestBar = x.Bar
		}
	}
	nick := nicknames(doc)
	rec.Name = nick[order[0].g.ID] + " and everybody"
	rec.Story = fmt.Sprintf("A set of %d songs, each one hosting in turn", len(songs))
	return rec, nil
}

// more appends to (or opens inside) a print: chapters for order from bar at.
func more(doc Document, look Lookup, p Print, order []*setSong, songs []*setSong, at float64, total int, ending bool, seed int64) mash.Record {
	id := fmt.Sprintf("%s-%d", p.ID, len(p.Blocks)+int(at))
	keyed(&p, order)
	s := newSetter(doc, look, p, songs, id, seed)
	s.prime(p.Blocks)
	rec := mash.Record{Blocks: []arrange.Block{}, Sections: []arrange.Section{}}
	first := 0
	if len(order) > 1 {
		first = 1 // the song last on stage hands over
	}
	s.chapters(order, first, at, total, false, ending, &rec)
	// engine IDs are the print's own, numbered
	for i := range rec.Blocks {
		rec.Blocks[i].ID = fmt.Sprintf("%s-%d", p.ID, 100000+int(at)*100+i)
	}
	s.levels(mashRequest(doc, look), p.BPM, &rec)
	return rec
}

// lastHost is the song with the most on a print's last section.
func lastHost(p Print, songs []*setSong) int {
	best, most := 0, 0.0
	end := endOfPrint(p)
	for i, x := range songs {
		n := 0.0
		for _, b := range p.Blocks {
			if x.g.has(b.Source) {
				n += shared(b, end-16, end)
			}
		}
		if n > most {
			best, most = i, n
		}
	}
	return best
}

func extend(doc Document, id string, minutes float64, seed int64, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	b, i, err := openDesk(doc, id, look, seed)
	if err != nil {
		return none, err
	}
	p := b.p
	minutes = math.Min(MaxMinutes, minutes)
	end := math.Ceil(math.Max(p.Bars, endOfPrint(p)))
	total := int(math.Round((minutes*p.BPM/4-end)/8)) * 8
	if total < 8 {
		return none, core.ValidationError(fmt.Sprintf("It already runs %.0f minutes", end*4/p.BPM), nil).WithHint("Ask for longer")
	}
	songs := songLanes(doc, look, p.BPM)
	if len(songs) == 0 {
		return none, why(doc, look)
	}
	order := walk(songs, p.BPM, lastHost(p, songs))
	rec := more(doc, look, p, order, songs, end, total, true, seed)
	p.Blocks = slices.Clone(p.Blocks)
	for k := range p.Blocks {
		// what was the ending no longer fades away
		if x := &p.Blocks[k]; x.Bar+x.Bars >= end-0.5 && x.FadeOut > 0.5 {
			x.FadeOut = 0.05
		}
	}
	keyed(&p, order)
	p.Blocks = append(p.Blocks, rec.Blocks...)
	p.Sections = append(p.Sections, rec.Sections...)
	p.Bars = end + float64(total)
	ids, _, _ := changed(nil, rec.Blocks)
	said := fmt.Sprintf("Now %.0f minutes: %d more sections, using other parts of the songs", p.Bars*4/p.BPM, len(rec.Sections))
	return idea(doc, i, p, made{said: said, touched: ids, from: end, bars: float64(total)}), nil
}

func moreOf(doc Document, id, group string, seed int64, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	b, i, err := openDesk(doc, id, look, seed)
	if err != nil {
		return none, err
	}
	p := ready(b)
	songs := songLanes(doc, look, p.BPM)
	k := slices.IndexFunc(songs, func(x *setSong) bool { return x.g.ID == group })
	if k < 0 {
		return none, core.ValidationError("That song has nothing to play here", nil)
	}
	// before the ending, if there is one
	at := math.Ceil(math.Max(p.Bars, endOfPrint(p)))
	if n := len(p.Sections); n > 1 && p.Sections[n-1].Color == "teal" {
		at = p.Sections[n-1].Bar
	}
	const bars = 32
	if (p.Bars+bars)*4/p.BPM > MaxMinutes+0.5 {
		return none, core.ValidationError("A print runs an hour at most", nil)
	}
	// this song hosts and sings; whoever is nearest keeps it company
	order := walk(songs, p.BPM, k)
	s := newSetter(doc, look, p, songs, p.ID, seed)
	s.prime(p.Blocks)
	rec := mash.Record{Blocks: []arrange.Block{}, Sections: []arrange.Section{}}
	n := len(order)
	ring := []*setSong{order[0], order[1%n], order[(n-1)%n], order[min(2, n-1)]}
	s.id, s.secs = fmt.Sprintf("%s-more%d", p.ID, len(p.Sections)), 0
	s.section("answer", 1, ring, at, 16, &rec)
	s.section("chorus", 1, ring, at+16, 8, &rec)
	s.section("chorus", 2, ring, at+24, 8, &rec)
	for j := range rec.Blocks {
		rec.Blocks[j].ID = fmt.Sprintf("%s-%d", p.ID, 200000+len(p.Blocks)+j)
	}
	s.levels(mashRequest(doc, look), p.BPM, &rec)
	openGap(&p, at, bars)
	keyed(&p, order)
	p.Blocks = append(p.Blocks, rec.Blocks...)
	p.Sections = append(p.Sections, rec.Sections...)
	slices.SortStableFunc(p.Sections, func(x, y arrange.Section) int { return int(math.Copysign(1, x.Bar-y.Bar)) })
	ids, _, _ := changed(nil, rec.Blocks)
	said := fmt.Sprintf("More of “%s”: %d bars at bar %.0f", nicknames(doc)[group], bars, at+1)
	return idea(doc, i, p, made{said: said, touched: ids, from: at, bars: bars}), nil
}
