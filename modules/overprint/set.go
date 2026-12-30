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
	// at is the bar each song's band or voice had got to; now is where they
	// are in the section being laid.
	at  map[string]int
	now map[string]stretch
	// heard is the bars each song has had, all its parts together.
	heard map[string]float64
	// loved are the favourite moments of each song: from and to in its own
	// bars, and 1 when it is a voice's.
	loved map[string][][3]float64
	// likes are the parts she rated.
	likes []Like
	// full is how full each song's band is, bar by bar (by group ID).
	full map[string]bandFill
}

type bandFill struct {
	bars []float64
	top  float64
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
		if i := slices.IndexFunc(s.songs, func(y *setSong) bool { return y.g.has(x.Source) }); i >= 0 {
			s.heard[s.songs[i].g.ID] += x.Bars
		}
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

// take chooses where in its song a set of stems plays from: a stretch of the
// right kind, as full as the section asks (want, 0 = any) and used least.
// Every stem of the part has a say, not just the first: of forty tracks the
// first may be one impact.
func (s *setter) take(lanes []*lane, n int, kind string, want float64, voice bool, rng *rand.Rand) (stretch, bool) {
	l := lanes[0]
	var list []stretch
	seen := map[int]bool{}
	add := func(x stretch) {
		if !seen[x.from] {
			seen[x.from] = true
			list = append(list, x)
		}
	}
	for {
		for _, y := range lanes {
			for _, x := range y.stretches(n) {
				add(x)
			}
		}
		if len(list) > 0 || n <= 1 {
			break
		}
		n /= 2
	}
	// every other whole bar too, so that a long set has somewhere new to go
	for bar := 0; float64(bar+n) <= l.length+0.5; bar += max(1, min(4, n)) {
		if partShare(lanes, float64(bar), n) >= 0.5 {
			add(stretch{bar, n, sectKind(l, bar)})
		}
	}
	if len(list) == 0 {
		return stretch{}, false
	}
	wanted := map[string]string{"chorus": mash.Chorus, "drop": mash.Chorus, "everybody": mash.Chorus, "verse": mash.Verse, "answer": mash.Verse, "break": mash.Break, "open": mash.Intro, "outro": mash.Outro}[kind]
	band := s.bandOf(l)
	best, top := list[0], math.Inf(-1)
	for _, x := range list {
		used := 0.0
		for _, y := range lanes {
			for k := x.from; k < x.from+x.bars; k++ {
				used += float64(s.used[y.id][k]) / float64(len(lanes))
			}
		}
		// a hook may come round again: choruses repeat
		again := 4.0
		if want >= 1 {
			again = 2
		}
		v := 0.9*rng.Float64() - again*used/float64(x.bars) + partShare(lanes, float64(x.from), x.bars)
		if x.kind == wanted {
			v += 1
		}
		if want > 0 && len(band) > 0 {
			// as full as the section asks: the band of a song of many tracks is
			// thin in its breaks and full in its drops
			v += (1 + 2*want) * fullFit(s.fullness(band, x.from, x.bars), want)
		}
		// a moment she saved is what the record is built around
		for _, m := range s.loved[l.group.ID] {
			if over := math.Min(m[1]*l.factor, float64(x.from+x.bars)) - math.Max(m[0]*l.factor, float64(x.from)); over > 0.5 && (m[2] == 0 || voice) {
				v += 3
				break
			}
		}
		if len(s.likes) > 0 {
			// every stem of the part moves together, so all of them have a say
			like, no := 0.0, false
			for _, y := range lanes {
				w, n := liked(s.likes, y, float64(x.from), float64(x.bars))
				like, no = like+w/float64(len(lanes)), no || n
			}
			v += 3.5 * like
			if no {
				v -= 100
			}
		}
		if voice && l.clean(x) {
			v += 1.5
		}
		if v > top {
			best, top = x, v
		}
	}
	return best, top > -50
}

// sectKind is the kind of the song's section a bar is in.
func sectKind(l *lane, bar int) string {
	for _, x := range l.sects {
		if bar >= x.Bar && bar < x.Bar+x.Len {
			return x.Kind
		}
	}
	return ""
}

// partShare is how much of a part plays over n bars from a bar, 0..1, its
// stems weighed by how loud they are. A part is playing when its main stems
// are, not only when every last one is.
func partShare(lanes []*lane, from float64, n int) float64 {
	if len(lanes) == 1 {
		return lanes[0].share(from, n)
	}
	v, w := 0.0, 0.0
	for _, l := range lanes {
		x := math.Max(0.05, mash.StemWeight(l.track))
		v, w = v+x*l.share(from, n), w+x
	}
	if w == 0 {
		return 0
	}
	return math.Min(1, 2*v/w)
}

// bandOf is the band of a lane's song: every stem that isn't a voice.
func (s *setter) bandOf(l *lane) []*lane {
	for _, x := range s.songs {
		if x.g.ID != l.group.ID {
			continue
		}
		var out []*lane
		for _, part := range []string{"drums", "bass", "music"} {
			out = append(out, x.lanes[part]...)
		}
		if len(out) == 0 {
			out = x.lanes["whole"]
		}
		return out
	}
	return nil
}

// fullness is how full a song's band is over n bars from a bar, against its
// fullest stretch, 0..1.2.
func (s *setter) fullness(band []*lane, from, n int) float64 {
	key := band[0].group.ID
	f, ok := s.full[key]
	if !ok {
		length := 0.0
		for _, l := range band {
			length = math.Max(length, l.length)
		}
		f.bars = make([]float64, int(math.Ceil(length)))
		for _, l := range band {
			w := mash.StemWeight(l.track)
			for b := range f.bars {
				if l.has(float64(b)) {
					f.bars[b] += w
				}
			}
		}
		f.top = mash.FullTop(f.bars)
		s.full[key] = f
	}
	if f.top <= 0 || n <= 0 {
		return 0
	}
	v := 0.0
	for k := from; k < from+n; k++ {
		if k >= 0 && k < len(f.bars) {
			v += f.bars[k]
		}
	}
	return math.Min(1.2, v/float64(n)/f.top)
}

// fullFit is how well a fullness suits what is wanted, 0..1 (fuller than the
// song's own fullest stretches costs a little).
func fullFit(f, want float64) float64 {
	return math.Max(0, 1-math.Abs(math.Min(1, f)-want)) - 0.5*math.Max(0, f-1)
}

// wantFull is how full a section of some energy should be.
func wantFull(x sceneAt) float64 {
	switch {
	case x.hook:
		return 1
	case x.open || x.close:
		return 0.5
	}
	return []float64{0.45, 0.7, 0.85, 1}[x.energy]
}

func newSetter(doc Document, look Lookup, p Print, songs []*setSong, id string, seed int64) *setter {
	b := workOn(doc, p, look, seed)
	b.p.Blocks = []arrange.Block{}
	s := &setter{b: b, songs: songs, used: map[string]map[int]int{}, seed: seed, id: id, must: map[string][]string{}, at: map[string]int{}, now: map[string]stretch{}, heard: map[string]float64{}, likes: doc.Likes, full: map[string]bandFill{}}
	for _, x := range songs {
		for part, list := range x.lanes { // nothing in it she could stand
			if _, out := fond(s.likes, list); out {
				delete(x.lanes, part)
			}
		}
	}
	// a track she set to never stays away
	for _, x := range songs {
		for part, list := range x.lanes {
			x.lanes[part] = slices.DeleteFunc(list, func(l *lane) bool {
				v := mixOf(&p, l.id).Presence
				return v != nil && *v == 0
			})
		}
	}
	s.loved = map[string][][3]float64{}
	for _, k := range doc.Keepsakes {
		v := 0.0
		for _, g := range doc.Groups {
			for _, t := range g.Tracks {
				if t.ID == k.Track && isVoice(t.Role) {
					v = 1
				}
			}
		}
		s.loved[k.Group] = append(s.loved[k.Group], [3]float64{k.Bar, k.Bar + k.Bars, v})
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
func keyed(doc Document, p *Print, songs []*setSong) {
	d := &desk{doc: doc, p: Print{Key: p.Key}}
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
	if host, ok := hostOf(doc, p); ok && host.ID == doc.HostID {
		p.Key = host.Key
	}
	for id, v := range req.Shifts {
		p.Shifts = append(p.Shifts, Shift{Group: id, Semitones: v})
	}
	keyed(doc, &p, order)
	s := newSetter(doc, look, p, songs, req.ID, req.Seed)
	rec := mash.Record{BPM: bpm, Form: "set", Shifts: map[string]float64{}, Blocks: []arrange.Block{}, Sections: []arrange.Section{}, Notes: []string{}}
	for _, x := range p.Shifts {
		rec.Shifts[x.Group] = x.Semitones
	}
	r := doc.Recipe.or(Plain)
	total := max(16, int(math.Round(r.Minutes*bpm/4/8))*8)
	s.journey(order, 0, 0, total, true, true, r, &rec)
	s.levels(req, bpm, &rec)
	for _, x := range rec.Sections {
		rec.Bars = math.Max(rec.Bars, x.Bar+x.Bars)
		if x.Name == "Chorus" {
			rec.BestBar = x.Bar
		}
	}
	nick := nicknames(doc)
	rec.Name = nick[order[0].g.ID] + " and everybody"
	rec.Story = fmt.Sprintf("%d songs, one band and one voice at a time", len(playing(songs, rec.Blocks)))
	switch {
	case r.alone():
		rec.Story = fmt.Sprintf("%d songs, one after the other", len(playing(songs, rec.Blocks)))
	case r.To > 2:
		rec.Story = fmt.Sprintf("%d songs, up to %d in a section", len(playing(songs, rec.Blocks)), min(r.To, len(songs)))
	case r.atOnce() > 4:
		rec.Story = fmt.Sprintf("%d songs, up to %d tracks at once", len(playing(songs, rec.Blocks)), r.atOnce())
	}
	return rec, nil
}

// more appends to (or opens inside) a print: chapters for order from bar at.
func more(doc Document, look Lookup, p Print, order []*setSong, songs []*setSong, at float64, total int, ending bool, r Recipe, seed int64) mash.Record {
	id := fmt.Sprintf("%s-%d", p.ID, len(p.Blocks)+int(at))
	keyed(doc, &p, order)
	s := newSetter(doc, look, p, songs, id, seed)
	s.prime(p.Blocks)
	rec := mash.Record{Blocks: []arrange.Block{}, Sections: []arrange.Section{}}
	first := 0
	if len(order) > 1 {
		first = 1 // the song last on stage hands over
	}
	s.journey(order, first, at, total, false, ending, r, &rec)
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
	total := int(math.Round((minutes*60-seconds(p))*p.BPM/240/8)) * 8
	if total < 8 {
		return none, core.ValidationError(fmt.Sprintf("It already runs %.0f minutes", seconds(p)/60), nil).WithHint("Ask for longer")
	}
	songs := songLanes(doc, look, p.BPM)
	if len(songs) == 0 {
		return none, why(doc, look)
	}
	order := walk(songs, p.BPM, lastHost(p, songs))
	rec := more(doc, look, p, order, songs, end, total, true, p.Recipe.or(doc.Recipe.or(Plain)), seed)
	p.Blocks = slices.Clone(p.Blocks)
	for k := range p.Blocks {
		// what was the ending no longer fades away
		if x := &p.Blocks[k]; x.Bar+x.Bars >= end-0.5 && x.FadeOut > 0.5 {
			x.FadeOut = 0.05
		}
	}
	keyed(doc, &p, order)
	p.Blocks = append(p.Blocks, rec.Blocks...)
	p.Sections = append(p.Sections, rec.Sections...)
	p.Bars = end + float64(total)
	ids, _, _ := changed(nil, rec.Blocks)
	said := fmt.Sprintf("Now %.0f minutes: %d more sections, using other parts of the songs", seconds(p)/60, len(rec.Sections))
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
	if seconds(p)/60+bars*4/p.BPM > MaxMinutes+0.5 {
		return none, core.ValidationError("A print runs an hour at most", nil)
	}
	// this song hosts and sings; whoever is nearest keeps it company
	order := walk(songs, p.BPM, k)
	s := newSetter(doc, look, p, songs, p.ID, seed)
	s.prime(p.Blocks)
	rec := mash.Record{Blocks: []arrange.Block{}, Sections: []arrange.Section{}}
	s.id, s.secs = fmt.Sprintf("%s-more%d", p.ID, len(p.Sections)), 0
	rng, r := seeded(seed, "more of"), p.Recipe.or(doc.Recipe.or(Plain))
	company := order[1%len(order)]
	s.play(sceneAt{scene: scenes["verse"], host: order[0], singer: order[0]}, at, 16, r, rng, &rec)
	s.play(sceneAt{scene: scenes["low"], host: company, singer: order[0]}, at+16, 8, r, rng, &rec)
	s.play(sceneAt{scene: scenes["hook"], host: order[0], singer: order[0]}, at+24, 8, r, rng, &rec)
	for j := range rec.Blocks {
		rec.Blocks[j].ID = fmt.Sprintf("%s-%d", p.ID, 200000+len(p.Blocks)+j)
	}
	s.levels(mashRequest(doc, look), p.BPM, &rec)
	openGap(&p, at, bars)
	keyed(doc, &p, order)
	p.Blocks = append(p.Blocks, rec.Blocks...)
	p.Sections = append(p.Sections, rec.Sections...)
	slices.SortStableFunc(p.Sections, func(x, y arrange.Section) int { return int(math.Copysign(1, x.Bar-y.Bar)) })
	ids, _, _ := changed(nil, rec.Blocks)
	said := fmt.Sprintf("More of “%s”: %d bars at bar %.0f", nicknames(doc)[group], bars, at+1)
	return idea(doc, i, p, made{said: said, touched: ids, from: at, bars: bars}), nil
}

// playing are the songs with something in blocks.
func playing(songs []*setSong, blocks []arrange.Block) (out []*setSong) {
	for _, x := range songs {
		if slices.ContainsFunc(blocks, func(b arrange.Block) bool { return x.g.has(b.Source) }) {
			out = append(out, x)
		}
	}
	return out
}
