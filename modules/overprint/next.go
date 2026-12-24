package overprint

// What's next: ready-made ways to carry a print on, built from what it is
// playing and what it hasn't used yet, and the sums behind adding, growing and
// moving whole sections. Pure and seeded.

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/labels"
	"toolbox/modules/overprint/mash"
)

// NextAsk is where on a print something is wanted.
type NextAsk struct {
	// Section is the one to carry on from ("" = the end of the print).
	Section string `json:"section"`
	// Continue grows that section instead of adding one after it.
	Continue bool  `json:"continue"`
	Seed     int64 `json:"seed"`
}

// NextPick is one track playing in an option.
type NextPick struct {
	Source string `json:"source"`
	// Offset is where in its song it reads from, in print bars.
	Offset float64 `json:"offset"`
	GainDB float64 `json:"gainDb"`
}

// NextOption is one way on, as plain data the window can change before laying it.
type NextOption struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
	Name string `json:"name"`
	Line string `json:"line"`
	// Title is what the new section is called.
	Title    string     `json:"title"`
	Bars     int        `json:"bars"`
	At       float64    `json:"at"`
	Section  string     `json:"section"`
	Continue bool       `json:"continue"`
	Picks    []NextPick `json:"picks"`
}

// NextSect is one of a song's own sections, in print bars.
type NextSect struct {
	Bar  int    `json:"bar"`
	Bars int    `json:"bars"`
	Kind string `json:"kind"`
}

// NextRow is what one track could play.
type NextRow struct {
	Source string     `json:"source"`
	Group  string     `json:"group"`
	Song   string     `json:"song"`
	Length float64    `json:"length"`
	Sects  []NextSect `json:"sects"`
	// Next carries on from where it stopped; Same is what it just played (-1 =
	// it hasn't yet); Chorus and Verse are the places of each.
	Next   float64   `json:"next"`
	Same   float64   `json:"same"`
	Chorus []float64 `json:"chorus"`
	Verse  []float64 `json:"verse"`
	GainDB float64   `json:"gainDb"`
	// Lines are a voice's sung lines.
	Lines [][2]float64 `json:"lines"`
}

// Next is everything the panel needs at one place in a print.
type Next struct {
	At      float64      `json:"at"`
	Section string       `json:"section"`
	After   string       `json:"after"` // the name of the section before the join
	Rows    []NextRow    `json:"rows"`
	Options []NextOption `json:"options"`
}

// NextOptions offers ways to carry a print on.
func (s *Service) NextOptions(doc Document, id string, ask NextAsk) (Next, error) {
	return nextOptions(doc, id, ask, s.m.look, labels.Shared(s.m.cfg.StateDir))
}

// LayNext lays an option on the print: a new section (what follows moves
// along), or a longer one.
func (s *Service) LayNext(doc Document, id string, o NextOption) (Idea, error) {
	return layNext(doc, id, o, s.m.look)
}

const eps = 1e-6

func endOfPrint(p Print) float64 {
	end := 0.0
	for _, s := range p.Sections {
		end = math.Max(end, s.Bar+s.Bars)
	}
	if end == 0 {
		end = p.Bars
	}
	return end
}

// reading is where a block reads its source at print bar t.
func reading(x arrange.Block, t float64) float64 {
	speed := x.Speed
	if speed <= 0 {
		speed = 1
	}
	d := (t - x.Bar) * speed
	if x.Loop && x.LoopBars > 0 {
		d = math.Mod(d, x.LoopBars)
	}
	return x.Offset + d
}

func wholeBar(x float64) float64 {
	if r := math.Round(x); math.Abs(x-r) <= 1.3 {
		return math.Max(0, r)
	}
	return math.Max(0, math.Floor(x))
}

type nextTrack struct {
	l *lane
	// next and same are offsets; same < 0 when it hasn't played.
	next, same float64
	now        float64 // share of the section before the join it plays
	used       spans   // of its own song
	lib        string  // what it is called
}

type nexter struct {
	doc    Document
	b      *desk
	names  *labels.Store
	at     float64
	ref    arrange.Section
	tracks []*nextTrack
	nick   map[string]string
}

func nextOptions(doc Document, id string, ask NextAsk, look Lookup, lib *labels.Store) (Next, error) {
	none := Next{Rows: []NextRow{}, Options: []NextOption{}}
	i, err := printIndex(doc, id)
	if err != nil {
		return none, err
	}
	p := doc.Prints[i]
	n := &nexter{doc: doc, b: workOn(doc, p, look, ask.Seed), names: lib, nick: nicknames(doc)}
	secs := n.b.sections()
	n.at = endOfPrint(p)
	if len(secs) > 0 {
		n.ref = secs[len(secs)-1]
	}
	if ask.Section != "" {
		k := slices.IndexFunc(secs, func(s arrange.Section) bool { return s.ID == ask.Section })
		if k < 0 {
			return none, core.Errorf(core.CodeNotFound, "That section is gone")
		}
		n.ref, n.at = secs[k], secs[k].Bar+secs[k].Bars
	}
	n.read(p, look)
	if len(n.tracks) == 0 {
		return none, core.ValidationError("There's nothing on the sheet to carry on with", nil).WithHint("Add a song that has been listened to")
	}
	out := Next{At: n.at, Section: n.ref.ID, After: n.ref.Name, Rows: []NextRow{}, Options: []NextOption{}}
	for _, t := range n.tracks {
		l := t.l
		r := NextRow{Source: l.id, Group: l.group.ID, Song: l.name, Length: l.length, Sects: []NextSect{}, Next: t.next, Same: t.same, Chorus: []float64{}, Verse: []float64{}, GainDB: n.b.level(l), Lines: append([][2]float64{}, l.phrases...)}
		for _, s := range l.sects {
			r.Sects = append(r.Sects, NextSect{s.Bar, s.Len, s.Kind})
		}
		for _, x := range l.stretches(8) {
			if !slices.ContainsFunc(l.sects, func(s mash.Sect) bool { return s.Bar == x.from }) {
				continue
			}
			switch x.kind {
			case mash.Chorus:
				r.Chorus = append(r.Chorus, float64(x.from))
			case mash.Verse:
				r.Verse = append(r.Verse, float64(x.from))
			}
		}
		out.Rows = append(out.Rows, r)
	}
	out.Options = n.options(ask)
	return out, nil
}

// read finds every stem and loose loop, and where each had got to at the join.
func (n *nexter) read(p Print, look Lookup) {
	type src struct {
		id, path string
		role     arrange.Role
		group    SongGroup
	}
	var all []src
	for _, g := range n.doc.Groups {
		if g.HitsOnly {
			continue
		}
		stems := slices.ContainsFunc(g.Tracks, func(t Track) bool { return t.Role != arrange.RoleFullMix })
		for _, t := range g.Tracks {
			// a split song's whole mix would double its own stems
			if stems && t.Role == arrange.RoleFullMix {
				continue
			}
			all = append(all, src{t.ID, t.Path, t.Role, g})
		}
	}
	for _, s := range n.doc.Sounds {
		if s.Kind == "loop" && s.Grid.BPM > 0 {
			all = append(all, src{s.ID, s.Path, soundRole(s), SongGroup{}})
		}
	}
	for _, x := range all {
		l, err := readLane(n.doc, x.id, p.BPM, look)
		if err != nil || l.length < 1 {
			continue
		}
		t := &nextTrack{l: l, next: -1, same: -1, lib: n.names.Of(x.path, strings.ToLower(roleWord(x.role)))}
		last, first := 0.0, math.Inf(1)
		for _, b := range p.Blocks {
			if b.Source != x.id || b.Muted {
				continue
			}
			t.used = t.used.add(b.Offset, b.Offset+math.Max(0.1, b.Bars))
			end := math.Min(n.at, b.Bar+b.Bars)
			if b.Bar < n.at-0.5 && end > last {
				last, t.next = end, wholeBar(reading(b, end))
			}
			a := math.Max(n.ref.Bar, b.Bar)
			if end > a+eps {
				t.now += (end - a) / math.Max(1, n.at-n.ref.Bar)
				if b.Bar < first && b.Bar >= n.ref.Bar-1.3 {
					first, t.same = b.Bar, wholeBar(reading(b, math.Max(b.Bar, n.ref.Bar)))
				}
			}
		}
		n.tracks = append(n.tracks, t)
	}
	// Stems of one song run together: one that is resting comes back where its
	// song has got to, not where it left off.
	for _, t := range n.tracks {
		if t.now >= 0.25 && t.next >= 0 {
			continue
		}
		best := -1.0
		for _, o := range n.tracks {
			if o.l.group.ID == "" || o.l.group.ID != t.l.group.ID || o.next < 0 || isVoice(o.l.role) {
				continue
			}
			w := o.now
			if o.l.role == arrange.RoleDrums {
				w += 0.1
			}
			if w > best {
				best, t.next = w, o.next
			}
		}
		if t.next < 0 {
			t.next = 0
		}
	}
}

// ---------- choosing the part of a song ----------

func (t *nextTrack) sounds(from float64, bars int) bool {
	low := 0.5
	if isVoice(t.l.role) {
		low = 0.3
	}
	m := min(bars, max(1, int(t.l.length-from)))
	return from < t.l.length-0.5 && t.l.share(from, m) >= low && (t.l.has(from) || t.l.has(from+1))
}

// heard is how much of a stretch has been on the print already.
func (t *nextTrack) heard(from float64, bars int) float64 {
	v := 0.0
	for _, s := range t.used {
		v += math.Max(0, math.Min(s[1], from+float64(bars))-math.Max(s[0], from))
	}
	return v / float64(bars)
}

// onward is want if something plays there, else the next place something does.
func (t *nextTrack) onward(want float64, bars int) (float64, bool) {
	if t.sounds(want, bars) {
		return want, true
	}
	list := t.l.stretches(bars)
	if len(list) == 0 {
		list = t.l.stretches(4)
	}
	for _, x := range list {
		if float64(x.from) >= want && t.sounds(float64(x.from), bars) {
			return float64(x.from), true
		}
	}
	return t.fresh(bars, "")
}

// fresh is the least-heard stretch of a kind ("" = any).
func (t *nextTrack) fresh(bars int, kind string) (float64, bool) {
	best, low := 0.0, math.Inf(1)
	for _, n := range []int{bars, 4} {
		for _, x := range t.l.stretches(n) {
			if !t.sounds(float64(x.from), bars) {
				continue
			}
			c := t.heard(float64(x.from), bars) + 0.001*float64(x.from)/math.Max(1, t.l.length)
			if kind != "" && x.kind != kind {
				c += 2
			}
			if !slices.ContainsFunc(t.l.sects, func(s mash.Sect) bool { return s.Bar == x.from }) {
				c += 0.3
			}
			if c < low {
				best, low = float64(x.from), c
			}
		}
		if !math.IsInf(low, 1) {
			return best, true
		}
	}
	return 0, false
}

// together reads one song's tracks from the same place, so they line up: the
// leader says where, and whoever is silent there sits out.
func (n *nexter) together(list []*nextTrack, bars int, where func(*nextTrack) (float64, bool)) []NextPick {
	if len(list) == 0 {
		return nil
	}
	lead := list[0]
	for _, t := range list {
		if isVoice(t.l.role) {
			lead = t
			break
		}
		if t.l.role == arrange.RoleDrums {
			lead = t
		}
	}
	at, ok := where(lead)
	if !ok {
		return nil
	}
	var out []NextPick
	for _, t := range list {
		if t == lead || t.sounds(at, bars) {
			out = append(out, NextPick{t.l.id, at, n.b.level(t.l)})
		}
	}
	return out
}

func (n *nexter) pickOne(t *nextTrack, at float64) NextPick {
	return NextPick{t.l.id, at, n.b.level(t.l)}
}

// of are a song's tracks of the parts asked for.
func (n *nexter) of(group string, parts ...string) (out []*nextTrack) {
	for _, t := range n.tracks {
		if t.l.group.ID == group && slices.Contains(parts, partOfRole(t.l.role)) {
			out = append(out, t)
		}
	}
	return out
}

// song is the one holding most of these parts before the join, else the one
// used least.
func (n *nexter) song(not string, parts ...string) (string, bool) {
	best, most, used := "", 0.0, math.Inf(1)
	for _, g := range n.doc.Groups {
		if g.ID == not || len(n.of(g.ID, parts...)) == 0 {
			continue
		}
		now, all := 0.0, 0.0
		for _, t := range n.of(g.ID, parts...) {
			now, all = now+t.now, all+t.used.total()
		}
		if now > most || most == 0 && now == 0 && all < used {
			best, most, used = g.ID, now, all
		}
	}
	return best, most > 0
}

var bandParts = []string{"drums", "bass", "music"}

func title(name string) string {
	f := strings.Fields(name)
	if len(f) > 1 {
		if _, err := fmt.Sscan(f[len(f)-1], new(int)); err == nil {
			f = f[:len(f)-1]
		}
	}
	return strings.Join(f, " ")
}

// said lists who plays: "Creep drums and bass, Misery vocals".
func (n *nexter) said(picks []NextPick) string {
	var songs []string
	parts := map[string][]string{}
	for _, k := range picks {
		i := slices.IndexFunc(n.tracks, func(t *nextTrack) bool { return t.l.id == k.Source })
		t := n.tracks[i]
		if !slices.Contains(songs, t.l.name) {
			songs = append(songs, t.l.name)
		}
		parts[t.l.name] = append(parts[t.l.name], t.lib)
	}
	var out []string
	for _, s := range songs {
		v := parts[s]
		last := v[len(v)-1]
		if len(v) > 1 {
			last = strings.Join(v[:len(v)-1], ", ") + " and " + last
		}
		out = append(out, s+" "+last)
	}
	return strings.Join(out, " + ")
}

func (n *nexter) options(ask NextAsk) []NextOption {
	out := []NextOption{}
	seen := []string{}
	add := func(kind, name, line, section string, bars int, picks []NextPick) {
		if len(picks) == 0 || len(out) >= 6 {
			return
		}
		key := []string{}
		for _, k := range picks {
			key = append(key, fmt.Sprintf("%s@%.0f", k.Source, k.Offset))
		}
		slices.Sort(key)
		sum := strings.Join(key, " ")
		if slices.Contains(seen, sum) {
			return
		}
		seen = append(seen, sum)
		if line == "" {
			line = n.said(picks)
		} else {
			line += ": " + n.said(picks)
		}
		out = append(out, NextOption{ID: kind, Kind: kind, Name: name, Line: line, Title: section, Bars: bars, At: n.at, Section: n.ref.ID, Continue: ask.Continue, Picks: picks})
	}
	voiceSong, _ := n.song("", "voice")
	bandSong, _ := n.song("", bandParts...)
	drumSong, _ := n.song("", "drums")
	if drumSong == "" {
		drumSong = bandSong
	}
	other, _ := n.song(bandSong, bandParts...)
	otherVoice, _ := n.song(voiceSong, "voice")

	carry := func(bars int, keep func(*nextTrack) bool) (picks []NextPick) {
		for _, t := range n.tracks {
			if !keep(t) {
				continue
			}
			if at, ok := t.onward(t.next, bars); ok {
				picks = append(picks, n.pickOne(t, at))
			}
		}
		return picks
	}
	playing := func(t *nextTrack) bool { return t.now >= 0.25 }
	voiceNow := func(bars int) []NextPick {
		return carry(bars, func(t *nextTrack) bool { return t.l.group.ID == voiceSong && t.l.role == arrange.RoleLeadVocal })
	}
	ofBand := func(group string, parts ...string) func(*nextTrack) bool {
		return func(t *nextTrack) bool { return t.l.group.ID == group && slices.Contains(parts, partOfRole(t.l.role)) }
	}

	// keep going
	keep := carry(8, playing)
	if len(keep) == 0 {
		keep = append(carry(8, ofBand(bandSong, bandParts...)), voiceNow(8)...)
	}
	same := title(n.ref.Name)
	if same == "Intro" || same == "Outro" {
		same = "Verse"
	}
	add("keep", "Keep going", "Next lines", same, 8, keep)

	// chorus lift
	chorus := func(t *nextTrack) (float64, bool) { return t.fresh(8, mash.Chorus) }
	var lift []NextPick
	if voiceSong == bandSong {
		lift = n.together(n.of(bandSong, "voice", "drums", "bass", "music"), 8, chorus)
	} else {
		lift = append(n.together(n.of(bandSong, bandParts...), 8, chorus), n.together(n.of(voiceSong, "voice"), 8, chorus)...)
	}
	add("lift", "Chorus lift", "Everybody", "Chorus", 8, lift)

	// switch the band under the voice, or move the whole song somewhere new
	if other != "" {
		// a voice from the same song comes along in step with its own band
		parts := bandParts
		if voiceSong == other {
			parts = []string{"voice", "drums", "bass", "music"}
		}
		sw := n.together(n.of(other, parts...), 8, func(t *nextTrack) (float64, bool) { return t.fresh(8, mash.Chorus) })
		if len(sw) > 0 && voiceSong != other {
			sw = append(sw, voiceNow(8)...)
		}
		add("switch", "Switch: "+n.nick[other], n.nick[other]+"'s band comes in", "Switch", 8, sw)
	}
	if otherVoice != "" {
		v := n.together(n.of(otherVoice, "voice"), 8, func(t *nextTrack) (float64, bool) { return t.fresh(8, mash.Verse) })
		band := carry(8, ofBand(bandSong, bandParts...))
		if len(v) > 0 {
			add("trade", n.nick[otherVoice]+" takes the mic", "New voice", "Verse", 8, append(v, band...))
		}
	}
	// somewhere she hasn't been
	ground := n.together(n.of(bandSong, "voice", "drums", "bass", "music"), 8, func(t *nextTrack) (float64, bool) { return t.fresh(8, "") })
	if other == "" || otherVoice == "" {
		add("fresh", "New ground", "A part you haven't used", "Verse", 8, ground)
	}
	add("drop", "Drop", "Drums and bass only", "Drop", 8, carry(8, ofBand(drumSong, "drums", "bass")))
	soft := carry(8, ofBand(bandSong, "music"))
	if len(soft) == 0 {
		soft = carry(8, ofBand(bandSong, "bass"))
	}
	add("breather", "Breather", "No drums", "Break", 8, append(soft, voiceNow(8)...))
	build := append(carry(8, ofBand(drumSong, "drums")), carry(8, ofBand(bandSong, "music"))...)
	add("build", "Build", "Climbing into what's next", "Build", 8, build)
	add("fresh", "New ground", "A part you haven't used", "Verse", 8, ground)
	var again []NextPick
	for _, t := range n.tracks {
		if t.now >= 0.25 && t.same >= 0 {
			again = append(again, n.pickOne(t, t.same))
		}
	}
	add("again", "Once more", "The same lines again", same, 8, again)
	return out
}

// ---------- moving sections about ----------

// afterward reports whether a block belongs to what follows bar at. A pickup
// goes with the section it leads into.
func afterward(secs []arrange.Section, x arrange.Block, at float64) bool {
	if x.Bar >= at-eps {
		return true
	}
	return x.Bar >= at-1.3 && slices.ContainsFunc(secs, func(s arrange.Section) bool { return s.ID == x.Section && s.Bar >= at-eps })
}

// splitAt cuts every block that runs across a bar. A short tail stays whole.
func splitAt(p *Print, at float64) {
	secs := p.Sections
	out := []arrange.Block{}
	for _, x := range p.Blocks {
		end := x.Bar + x.Bars
		if afterward(secs, x, at) || end <= at+0.8 {
			out = append(out, x)
			continue
		}
		l, r := x, x
		l.Bars, l.FadeOut, l.Moves = at-x.Bar, 0, clipMoves(x.Moves, 0, at-x.Bar)
		r.ID, r.Bar, r.Bars, r.FadeIn = newID("b"), at, end-at, 0
		r.Offset, r.Moves = reading(x, at), clipMoves(x.Moves, at-x.Bar, end-at)
		r.Gain, r.Bloom = []arrange.CurvePoint{}, []arrange.CurvePoint{}
		if slices.Contains(p.Locked, x.ID) {
			p.Locked = append(slices.Clone(p.Locked), r.ID)
		}
		out = append(out, l, r)
	}
	p.Blocks = out
}

// openGap makes room for bars of print at a bar, moving what follows along.
func openGap(p *Print, at, bars float64) {
	splitAt(p, at)
	secs := p.Sections
	for i := range p.Blocks {
		if afterward(secs, p.Blocks[i], at) {
			p.Blocks[i].Bar += bars
		}
	}
	p.Sections = slices.Clone(secs)
	for i := range p.Sections {
		if p.Sections[i].Bar >= at-eps {
			p.Sections[i].Bar += bars
		}
	}
	if p.BestBar >= at {
		p.BestBar += bars
	}
	p.Bars += bars
}

// ready is a print whose sections and blocks may be rearranged.
func ready(b *desk) Print {
	p := b.p
	p.Sections = b.sections()
	p.Locked = slices.Clone(p.Locked)
	return p
}

func layNext(doc Document, id string, o NextOption, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	i, err := printIndex(doc, id)
	if err != nil {
		return none, err
	}
	if o.Bars < 1 || o.Bars > 64 || o.At < 0 || math.IsNaN(o.At) {
		return none, core.ValidationError("A section is between 1 and 64 bars", nil)
	}
	if len(o.Picks) == 0 {
		return none, core.ValidationError("Tick at least one track", nil)
	}
	b := workOn(doc, doc.Prints[i], look, 1)
	p := ready(b)
	at, bars := o.At, float64(o.Bars)
	ref := slices.IndexFunc(p.Sections, func(s arrange.Section) bool { return s.ID == o.Section })
	if o.Continue && ref < 0 {
		return none, core.Errorf(core.CodeNotFound, "That section is gone")
	}
	// where each track had got to, to tell carrying on from starting fresh
	got := map[string]float64{}
	for _, x := range p.Blocks {
		if !x.Muted && x.Bar < at-eps && x.Bar+x.Bars >= at-1.3 {
			got[x.Source] = wholeBar(reading(x, math.Min(at, x.Bar+x.Bars)))
		}
	}
	// what was the ending isn't any more: it doesn't fade away first
	if at >= endOfPrint(p)-eps {
		p.Blocks = slices.Clone(p.Blocks)
		for k, x := range p.Blocks {
			if x.Bar+x.Bars >= at-0.1 && x.FadeOut > 0.5 {
				p.Blocks[k].FadeOut = 0.05
			}
		}
	}
	openGap(&p, at, bars)
	secID := ""
	if o.Continue {
		p.Sections[ref].Bars += bars
		secID = p.Sections[ref].ID
	} else {
		name := o.Title
		if name == "" {
			name = "New part"
		}
		sec := arrange.Section{ID: newID("n"), Name: name, Bar: at, Bars: bars}
		for k, s := range p.Sections {
			if title(s.Name) == name || k == ref && sec.Color == "" {
				sec.Color = s.Color
			}
		}
		secID = sec.ID
		p.Sections = append(p.Sections, sec)
		slices.SortStableFunc(p.Sections, func(x, y arrange.Section) int { return int(math.Copysign(1, x.Bar-y.Bar)) })
	}
	b.p = p
	touched := []string{}
	for _, k := range o.Picks {
		l, err := readLane(doc, k.Source, p.BPM, look)
		if err != nil {
			return none, err
		}
		b.shift(l.group)
		from := math.Max(0, math.Min(k.Offset, math.Max(0, l.length-1)))
		x := arrange.Block{
			ID: newID("b"), Source: k.Source, Bar: at, Bars: bars, Offset: from, GainDB: math.Max(-24, math.Min(12, k.GainDB)), Section: secID,
			Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{}, OnPurpose: []arrange.Promise{"*"},
		}
		if was, ok := got[k.Source]; isVoice(l.role) && !(ok && math.Abs(was-from) < 0.5) && from+bars <= l.length+0.5 {
			// a voice starts and ends between its lines
			a, z := l.whole(l.cut(from), l.cut(from+bars))
			if z-a >= 1 {
				x.Bar, x.Offset, x.Bars = math.Max(0, at+a-from), a, z-a
			}
		}
		switch {
		case l.loop:
			x.Loop, x.LoopBars = true, l.length
		case x.Offset+x.Bars > l.length+0.5:
			// the song runs out: round again on what was left of it
			x.Loop, x.LoopBars = true, math.Max(1, math.Floor(l.length-x.Offset))
		}
		if o.Kind == "build" && !isVoice(l.role) && l.role != arrange.RoleDrums {
			x.Moves = []arrange.Move{{ID: "nx", Kind: arrange.MoveFilterBuild, Bars: x.Bars, Amount: 1, Params: map[string]float64{"from": 0.2, "to": 1}}}
		}
		b.p.Blocks = append(b.p.Blocks, x)
		touched = append(touched, k.Source)
	}
	b.p.Bars = math.Max(b.p.Bars, math.Ceil(endOfPrint(b.p)))
	said := fmt.Sprintf("%s: %d bars at bar %d", o.Name, o.Bars, int(at)+1)
	return idea(doc, i, b.p, made{said: said, touched: touched, from: at, bars: bars}), nil
}

// ArrangeSection deletes, duplicates or moves a whole section ("delete",
// "duplicate", "earlier", "later"), with everything that plays in it.
func (s *Service) ArrangeSection(doc Document, id, section, op string) (Idea, error) {
	return arrangeSection(doc, id, section, op, s.m.look)
}

func arrangeSection(doc Document, id, section, op string, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	i, err := printIndex(doc, id)
	if err != nil {
		return none, err
	}
	p := ready(workOn(doc, doc.Prints[i], look, 1))
	k := slices.IndexFunc(p.Sections, func(s arrange.Section) bool { return s.ID == section })
	if k < 0 {
		return none, core.Errorf(core.CodeNotFound, "That section is gone")
	}
	sec := p.Sections[k]
	start, end := sec.Bar, sec.Bar+sec.Bars
	inside := func(x arrange.Block, a, z float64) bool {
		return afterward(p.Sections, x, a) && !afterward(p.Sections, x, z)
	}
	said := ""
	switch op {
	case "delete":
		if len(p.Sections) == 1 {
			return none, core.ValidationError("A print needs one section", nil)
		}
		splitAt(&p, start)
		splitAt(&p, end)
		p.Blocks = slices.DeleteFunc(p.Blocks, func(x arrange.Block) bool { return inside(x, start, end) })
		for j := range p.Blocks {
			if afterward(p.Sections, p.Blocks[j], end) {
				p.Blocks[j].Bar = math.Max(0, p.Blocks[j].Bar-sec.Bars)
			}
		}
		p.Sections = slices.Delete(p.Sections, k, k+1)
		for j := range p.Sections {
			if p.Sections[j].Bar >= end-eps {
				p.Sections[j].Bar -= sec.Bars
			}
		}
		if p.BestBar >= end {
			p.BestBar -= sec.Bars
		} else if p.BestBar >= start {
			p.BestBar = start
		}
		p.Bars = math.Max(1, p.Bars-sec.Bars)
		said = fmt.Sprintf("Deleted %s", sec.Name)
	case "duplicate":
		openGap(&p, end, sec.Bars)
		splitAt(&p, start)
		n := newID("n")
		var copies []arrange.Block
		for _, x := range p.Blocks {
			if !inside(x, start, end) {
				continue
			}
			c := x
			c.ID, c.Bar, c.Section = newID("b"), x.Bar+sec.Bars, n
			c.Moves = slices.Clone(x.Moves)
			if slices.Contains(p.Locked, x.ID) {
				p.Locked = append(p.Locked, c.ID)
			}
			copies = append(copies, c)
		}
		p.Blocks = append(p.Blocks, copies...)
		twin := sec
		twin.ID, twin.Bar = n, end
		p.Sections = slices.Insert(p.Sections, k+1, twin)
		if t, ok := tuneOf(p, sec.ID); ok {
			t.Section = n
			p = withTune(p, t)
		}
		said = fmt.Sprintf("Duplicated %s", sec.Name)
	case "earlier", "later":
		if op == "earlier" {
			k--
		}
		if k < 0 || k+1 >= len(p.Sections) {
			return none, core.ValidationError("It's already at that end", nil)
		}
		a, z := p.Sections[k], p.Sections[k+1]
		mid, far := z.Bar, z.Bar+z.Bars
		splitAt(&p, a.Bar)
		splitAt(&p, mid)
		splitAt(&p, far)
		first := make([]bool, len(p.Blocks))
		second := make([]bool, len(p.Blocks))
		for j, x := range p.Blocks {
			first[j], second[j] = inside(x, a.Bar, mid), inside(x, mid, far)
		}
		for j := range p.Blocks {
			if first[j] {
				p.Blocks[j].Bar += z.Bars
			} else if second[j] {
				p.Blocks[j].Bar = math.Max(0, p.Blocks[j].Bar-a.Bars)
			}
		}
		z.Bar, a.Bar = a.Bar, a.Bar+z.Bars
		p.Sections[k], p.Sections[k+1] = z, a
		said = fmt.Sprintf("Moved %s %s", sec.Name, op)
	default:
		return none, core.ValidationError("A section can be deleted, duplicated or moved", nil)
	}
	return idea(doc, i, p, made{said: said, from: start, bars: sec.Bars}), nil
}
