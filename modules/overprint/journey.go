package overprint

import (
	"fmt"
	"maps"
	"math"
	"math/rand/v2"
	"slices"

	"toolbox/core/arrange"
	"toolbox/core/arrange/warp"
	"toolbox/modules/overprint/mash"
)

// How a record of many songs is made (Nicole, 2026-12-23: "now that the pieces
// are all really long they sound like ass and so repetitive and like way too
// much going on"). It commits: one band holds the floor for a chapter and
// carries on from where it was; one singer at a time finishes what they were
// singing; what changes from section to section is who is there, on purpose.
// How long, how much at once and how varied are hers to set.

// Recipe is what a print is made to.
type Recipe struct {
	Minutes float64 `json:"minutes"`
	// Busy is how much may go on at once, 0..1: a drum and a voice, up to
	// layers of several songs.
	Busy float64 `json:"busy"`
	// Variety is how much changes, 0..1: two songs and one groove, up to
	// another song every few sections.
	Variety float64 `json:"variety"`
	// From and To are how many songs a section has in it, calm ones the fewest
	// and choruses the most (0 = as it comes). One and one is a song at a time,
	// each fading into the next; many take turns inside the section, because
	// Busy still says how much plays at once.
	From int `json:"from,omitempty"`
	To   int `json:"to,omitempty"`
	// Far is how brilliant new prints are, 0 (as arranged) to 2 (Brilliance).
	Far float64 `json:"far,omitempty"`
}

// maxSongs is as many songs as a section can be asked to hold.
const maxSongs = 12

// Plain is a single's worth: one band, one voice, a few songs.
var Plain = Recipe{Minutes: 3.5, Busy: 0.35, Variety: 0.5}

func (r *Recipe) or(d Recipe) Recipe {
	if r == nil || r.Minutes <= 0 {
		return d
	}
	out := Recipe{Minutes: math.Max(1, math.Min(MaxMinutes, r.Minutes)), Busy: math.Max(0, math.Min(1, r.Busy)), Variety: math.Max(0, math.Min(1, r.Variety))}
	if r.Far > 0 {
		out.Far = math.Min(2, r.Far)
	}
	if r.From > 0 && r.To > 0 {
		out.From, out.To = min(r.From, r.To, maxSongs), min(max(r.From, r.To), maxSongs)
	}
	return out
}

// alone is one song at a time.
func (r Recipe) alone() bool { return r.To == 1 }

// songsIn is how many songs a section of some energy has in it (0 = as it
// comes).
func (r Recipe) songsIn(energy, have int, rng *rand.Rand) int {
	if r.To == 0 {
		return 0
	}
	span := float64(r.To - r.From)
	k := float64(r.From) + span*[]float64{0, 0.35, 0.65, 1}[energy]
	if energy == 1 || energy == 2 {
		k += span * 0.5 * (rng.Float64() - 0.5)
	}
	return max(1, min(have, int(math.Round(k))))
}

// atOnce is how many stems play together when a section is full; calmer ones
// have fewer, never more.
func (r Recipe) atOnce() int { return 2 + int(math.Round(5*r.Busy)) }

// scene is who plays in a section. Order is what is kept when there is less
// room: the first are the last to go.
type scene struct {
	name   string
	parts  []string // drums, bass, music, voice
	energy int      // 0 low … 3 the top
	hook   bool     // reads the songs' choruses
}

var scenes = map[string]scene{
	"beat":  {"Verse", []string{"voice", "drums"}, 1, false},
	"low":   {"Verse", []string{"voice", "drums", "bass"}, 1, false},
	"verse": {"Verse", []string{"voice", "drums", "bass", "music"}, 2, false},
	"soft":  {"Breakdown", []string{"voice", "music"}, 0, false},
	"band":  {"Break", []string{"drums", "bass", "music"}, 2, false},
	"half":  {"Break", []string{"music", "bass"}, 0, false},
	"hook":  {"Chorus", []string{"voice", "drums", "bass", "music"}, 3, true},
}

var sceneInk = map[string]string{"Intro": "teal", "Verse": "blue", "Breakdown": "violet", "Break": "sun", "Chorus": "pink", "Outro": "teal"}

// arcs are the ways a chapter can go. Each rises, lets go, and lands.
var arcs = [][]string{
	{"low", "verse", "soft", "hook"},
	{"beat", "low", "hook", "band"},
	{"verse", "hook", "soft", "hook"},
	{"band", "verse", "beat", "hook"},
	{"soft", "low", "verse", "hook"},
	{"verse", "band", "hook", "half"},
}

// journey plans total bars from at. opening starts with a way in, ending with a
// last chorus and a way out.
func (s *setter) journey(order []*setSong, first int, at float64, total int, opening, ending bool, r Recipe, rec *mash.Record) {
	rng := seeded(s.seed, "journey")
	bpm := s.b.p.BPM
	unit := 8
	if bpm >= 135 { // a phrase of eight is over before it's there
		unit = 16
	}
	if total < 5*unit || total < (len(order)+2)*unit { // short, or many songs to get round
		unit = 8
	}
	if r.To > 5 && total >= 5*16 { // room for everybody to have a go
		unit = 16
	}
	left := total / unit // sections
	if left < 1 {
		s.play(sceneAt{scene: scenes["verse"], host: order[first%len(order)], singer: order[(first+1)%len(order)]}, at, float64(max(4, total)), r, rng, rec)
		return
	}
	in, out := 0, 0
	if opening && left > 3 {
		in = 1
	}
	if ending && left > 2 {
		out = 1
	}
	// two sections to a chapter when everything changes, eight when it stays
	per := 1.6 + 6.4*math.Pow(1-r.Variety, 2.7)
	body := left - in - out
	chapters := max(1, int(math.Round(float64(body)/per)))
	if len(order) <= 4 { // a few songs all get their turn
		chapters = max(chapters, min(len(order), body/2))
	} else if r.Variety >= 0.3 { // of many, half get a band's turn; the rest sing or are laid on top
		chapters = max(chapters, min((len(order)+1)/2, body/2))
	}
	if r.alone() { // everybody gets a turn, as long as there is room for turns
		chapters = max(1, min(max(chapters, len(order)), body))
	}
	hosts, singers := cast(order, first, chapters, rng, s.fondOf)
	if r.alone() {
		for c := range hosts {
			hosts[c] = order[(first+c)%len(order)]
			singers[c] = hosts[c]
		}
	}
	last := -1
	was := singers[0]
	for c := range chapters {
		n := body / (chapters - c)
		body -= n
		arc := rng.IntN(len(arcs))
		if r.Variety < 0.3 && last >= 0 {
			arc = last
		} else if arc == last {
			arc = (arc + 1) % len(arcs)
		}
		last = arc
		host, singer := hosts[c], singers[c]
		if c == 0 && in == 1 {
			a := sceneAt{scene: scene{"Intro", []string{"music", "voice"}, 0, false}, host: host, singer: singer, late: true, open: true}
			if arcs[arc][0] == "soft" {
				a.parts = []string{"drums", "music"}
			}
			s.play(a, at, float64(unit), r, rng, rec)
			at += float64(unit)
		}
		for i := range n {
			list := arcs[arc]
			k := i % len(list)
			if n < len(list) && i == n-1 { // a short chapter still lands
				k = slices.Index(list, "hook")
			}
			x := sceneAt{scene: scenes[list[k]], host: host, singer: singer, round: i / len(list)}
			if i == 0 && c > 0 && n > 2 && !r.alone() && slices.Contains(x.parts, "voice") {
				x.singer = was // the last voice goes on over the new band
			}
			if i == n-1 && c == chapters-1 && ending {
				x.scene = scenes["hook"]
			}
			// the bar before a hook lets go
			x.breath = i+1 < n && scenes[list[(i+1)%len(list)]].hook && x.energy > 0
			s.play(x, at, float64(unit), r, rng, rec)
			at += float64(unit)
		}
		was = singer
	}
	if out == 1 {
		s.play(sceneAt{scene: scene{"Outro", []string{"drums", "music"}, 0, false}, host: hosts[len(hosts)-1], singer: was, close: true}, at, float64(unit), r, rng, rec)
	}
}

// cast says whose band and whose voice each chapter has. Neighbours in the
// order sit well together, so a voice comes from next door.
func cast(order []*setSong, first, chapters int, rng *rand.Rand, fond func(*setSong, string) float64) (hosts, singers []*setSong) {
	n := len(order)
	band := func(x *setSong) bool { return len(x.lanes["drums"])+len(x.lanes["music"])+len(x.lanes["whole"]) > 0 }
	sings := func(x *setSong) bool { return len(x.lanes["voice"]) > 0 }
	find := func(from int, ok func(*setSong) bool) *setSong {
		for k := range n {
			if x := order[(from+k)%n]; ok(x) {
				return x
			}
		}
		return order[from%n]
	}
	// a song she loves comes round more often, one she doesn't gets passed over
	turns := map[*setSong]float64{}
	keen := false
	for _, x := range order {
		keen = keen || fond(x, "music") != 0 || fond(x, "drums") != 0 || fond(x, "voice") != 0
	}
	favourite := func(ok func(*setSong) bool, parts []string, not *setSong) *setSong {
		var best *setSong
		top := math.Inf(-1)
		for _, x := range order {
			if !ok(x) || x == not && n > 1 {
				continue
			}
			v := 0.2*rng.Float64() - turns[x]
			for _, p := range parts {
				v += fond(x, p) / float64(len(parts))
			}
			if v > top {
				best, top = x, v
			}
		}
		if best != nil {
			turns[best]++
		}
		return best
	}
	at := first
	var prev *setSong
	for c := range chapters {
		if keen {
			h := favourite(band, []string{"music", "drums"}, prev)
			v := favourite(sings, []string{"voice"}, h)
			if h == nil {
				h = order[c%n]
			}
			if v == nil {
				v = h
			}
			hosts, singers, prev = append(hosts, h), append(singers, v), h
			continue
		}
		h := find(at, func(x *setSong) bool { return band(x) && (n < 3 || x != prev) })
		i := slices.Index(order, h)
		v := find(i+1, func(x *setSong) bool { return sings(x) && x != h })
		if n < 2 || c%4 == 3 && sings(h) && rng.Float64() < 0.5 {
			v = h // now and then a song is itself
		}
		if !sings(v) {
			v = find(i, sings)
		}
		hosts, singers = append(hosts, h), append(singers, v)
		prev, at = h, i+1
		if n >= 2*chapters {
			at = i + 2 // plenty of songs: the voice's band can sit this one out
		}
	}
	return hosts, singers
}

type sceneAt struct {
	scene
	host, singer *setSong
	round        int  // how many times this chapter has gone round
	late         bool // the voice waits for the second half
	open, close  bool
	breath       bool // the last bar's drums and bass fall away
	slot         int  // which turn of the section this is
	// most is how many songs the section may have in it (0 = as it comes), and
	// here the ones it has.
	most int
	here map[*setSong]bool
}

// role of a part in the mix, dB.
var partGain = map[string]float64{"voice": 0, "drums": 0, "bass": 0, "music": -1}

// play lays one section.
func (s *setter) play(x sceneAt, at, bars float64, r Recipe, rng *rand.Rand, rec *mash.Record) {
	s.secs++
	s.count++
	sec := arrange.Section{ID: fmt.Sprintf("%s-s%d", s.id, s.secs), Name: x.name, Color: sceneInk[x.name], Bar: at, Bars: bars}
	s.lifts = append(s.lifts, []float64{-3.5, -1.5, -0.5, 1}[x.energy])
	room := r.atOnce()
	parts := x.parts
	if len(parts) > room {
		parts = parts[:room]
	}
	x.here = map[*setSong]bool{}
	x.most = r.songsIn(x.energy, len(s.songs), rng)
	if x.most == 1 {
		x.singer = x.host
	}
	if turns := s.turns(x, parts, bars, r); turns > 1 {
		s.takeTurns(x, parts, turns, at, bars, r, sec, rng, rec)
		s.mend(x, sec, rng, rec)
		rec.Sections = append(rec.Sections, sec)
		return
	}
	from, to := 0.0, bars
	if x.late {
		from = bars / 2
	}
	kind := mash.Verse
	if x.hook {
		kind = mash.Chorus
	}
	for _, part := range parts {
		song := x.host
		if part == "voice" {
			song = x.singer
		}
		// what she said to always use plays wherever a song isn't having its hook
		if ids := s.must[part]; len(ids) > 0 && !x.hook {
			id := ids[s.count%len(ids)]
			if i := slices.IndexFunc(s.songs, func(y *setSong) bool { return y.g.ID == id }); i >= 0 {
				song = s.songs[i]
			}
		}
		a := 0.0
		if part == "voice" {
			a = from
		}
		x.here[song] = true
		s.lay(song, part, kind, at+a, to-a, partGain[part], x, sec, rng, rec)
	}
	if !x.open && !x.close {
		s.layers(x, parts, kind, at, bars, r, sec, rng, rec)
	}
	s.mend(x, sec, rng, rec)
	rec.Sections = append(rec.Sections, sec)
}

// turns is how many times the singer and the tune change inside a section so
// that as many songs as it was asked for get into it (1 = there is no need).
func (s *setter) turns(x sceneAt, parts []string, bars float64, r Recipe) int {
	if x.most < 3 || x.open || x.close {
		return 1
	}
	each := 0 // songs a turn brings
	for _, part := range []string{"voice", "music"} {
		if slices.Contains(parts, part) {
			each++
		}
	}
	if each == 0 {
		return 1
	}
	// what is laid on top may bring enough of them already
	over := int(math.Round(float64(r.atOnce())*fullness[x.energy])) - 4
	if bars >= 8 && r.Variety >= 0.3 {
		over *= 2
	}
	if x.most-2 <= over {
		return 1
	}
	n := (x.most - 1 + each - 1) / each
	// nobody gets less than two bars
	most := int(bars / 2)
	for _, m := range []int{2, 4, 8} { // turns fall on the phrase
		if m >= n || m*2 > most {
			return min(m, most)
		}
	}
	return min(8, most)
}

// takeTurns lays a section where one groove stays and the songs over it take
// turns: a singer and a tune, then the next ones.
func (s *setter) takeTurns(x sceneAt, parts []string, turns int, at, bars float64, r Recipe, sec arrange.Section, rng *rand.Rand, rec *mash.Record) {
	kind := mash.Verse
	if x.hook {
		kind = mash.Chorus
	}
	x.here[x.host] = true
	if slices.Contains(parts, "drums") {
		s.lay(x.host, "drums", kind, at, bars, partGain["drums"], x, sec, rng, rec)
	}
	span := bars / float64(turns)
	last := map[string]*setSong{}
	// next is who has a part now: somebody new while there is room for them,
	// never the one who just had it
	next := func(part string, not *setSong) *setSong {
		var best *setSong
		low := math.Inf(1)
		for _, y := range s.songs {
			if len(y.lanes[part]) == 0 || y == last[part] && len(s.songs) > 1 || y == not && len(s.songs) > 2 {
				continue
			}
			cost := s.heard[y.g.ID]/8 + s.apart(x.host, y, part) + 0.3*rng.Float64() - s.fondOf(y, part)
			if x.here[y] {
				cost += 100 // everybody first
			} else if len(x.here) >= x.most {
				cost += 1000
			}
			if cost < low {
				best, low = y, cost
			}
		}
		return best
	}
	for t := range turns {
		x.slot = t
		from := at + float64(t)*span
		var tune *setSong
		if slices.Contains(parts, "music") {
			if tune = next("music", nil); t == 0 && len(x.host.lanes["music"]) > 0 {
				tune = x.host
			}
			if tune != nil {
				last["music"], x.here[tune] = tune, true
				s.lay(tune, "music", kind, from, span, partGain["music"], x, sec, rng, rec)
				if slices.Contains(parts, "bass") { // a tune brings its own bass
					s.lay(tune, "bass", kind, from, span, partGain["bass"], x, sec, rng, rec)
				}
			}
		} else if slices.Contains(parts, "bass") {
			s.lay(x.host, "bass", kind, from, span, partGain["bass"], x, sec, rng, rec)
		}
		if slices.Contains(parts, "voice") {
			who := next("voice", tune)
			if t == 0 && len(x.singer.lanes["voice"]) > 0 {
				who = x.singer
			}
			if who != nil {
				last["voice"], x.here[who] = who, true
				s.lay(who, "voice", kind, from, span, partGain["voice"], x, sec, rng, rec)
			}
		}
	}
}

// mend finds something for any bar of a section where every stem chosen happens
// to be silent.
func (s *setter) mend(x sceneAt, sec arrange.Section, rng *rand.Rand, rec *mash.Record) {
	empty := func(bar int) bool {
		mid := sec.Bar + float64(bar) + 0.5
		return !slices.ContainsFunc(rec.Blocks, func(b arrange.Block) bool { return b.Bar <= mid && b.Bar+b.Bars > mid })
	}
	for bar := 0; bar < int(sec.Bars); bar++ {
		if !empty(bar) {
			continue
		}
		n := 1
		for bar+n < int(sec.Bars) && empty(bar+n) {
			n++
		}
	found:
		for _, song := range append([]*setSong{x.host, x.singer}, s.songs...) {
			for _, part := range []string{"music", "drums", "whole", "voice"} {
				lanes := song.lanes[part]
				if len(lanes) == 0 {
					continue
				}
				spot, ok := s.take(lanes, n, "", 0, part == "voice", rng)
				if !ok || partShare(lanes, float64(spot.from), spot.bars) < 0.99 {
					continue
				}
				spot.bars = min(spot.bars, n)
				s.put(lanes, spot, part, sec.Bar+float64(bar), sec.Bar+sec.Bars, partGain[part], x, sec, rec)
				if !empty(bar) {
					break found
				}
			}
		}
	}
}

// share of a full section each energy asks for.
var fullness = []float64{0.6, 0.8, 1, 1}

// layers fills a section up to what "at once" asks for (Nicole, 2026-12-24:
// "i have 8 songs and when i remake it, it only ever puts like 3 at a time even
// though i have it set to 6"). First what the band itself left out, then other
// songs, those heard least before the rest, so that everything she gave it gets
// on. One bass and at most two singers: more of either is mud, not more music.
func (s *setter) layers(x sceneAt, parts []string, kind string, at, bars float64, r Recipe, sec arrange.Section, rng *rand.Rand, rec *mash.Record) {
	want := int(math.Round(float64(r.atOnce()) * fullness[x.energy]))
	if want <= len(parts) {
		return
	}
	type layer struct {
		song *setSong
		part string
	}
	on := map[layer]bool{}
	for _, part := range parts {
		on[layer{x.host, part}] = true
		if part == "voice" {
			on[layer{x.singer, part}] = true
		}
	}
	n := len(parts)
	for _, part := range []string{"drums", "bass", "music"} {
		if n < want && !on[layer{x.host, part}] && len(x.host.lanes[part]) > 0 {
			s.lay(x.host, part, kind, at, bars, partGain[part], x, sec, rng, rec)
			on[layer{x.host, part}] = true
			n++
		}
	}
	if n >= want {
		return
	}
	// The layers change half way when there is enough to change to.
	halves := 1
	if bars >= 8 && r.Variety >= 0.3 && len(s.songs) > 3 {
		halves = 2
	}
	kinds := []string{"music", "drums", "voice", "music", "music"}
	if !slices.Contains(parts, "voice") {
		kinds = []string{"voice", "music", "drums", "music", "music"}
	}
	gain := map[string]float64{"music": -6, "drums": -7, "voice": -3}
	span := bars / float64(halves)
	for h := range halves {
		on := maps.Clone(on)
		m, deep := n, 0.0
		for _, part := range kinds {
			if m >= want {
				break
			}
			var best *setSong
			low := math.Inf(1)
			for _, y := range s.songs {
				if len(y.lanes[part]) == 0 || on[layer{y, part}] || part != "voice" && y == x.host {
					continue
				}
				if x.most > 0 && !x.here[y] && len(x.here) >= x.most {
					continue
				}
				cost := s.heard[y.g.ID]/8 + s.apart(x.host, y, part) + 0.3*rng.Float64() - s.fondOf(y, part)
				if cost < low {
					best, low = y, cost
				}
			}
			if best == nil {
				continue
			}
			before := len(rec.Blocks)
			s.lay(best, part, kind, at+float64(h)*span, span, gain[part]-deep, x, sec, rng, rec)
			on[layer{best, part}] = true
			if len(rec.Blocks) > before {
				m++
				x.here[best] = true
				if part == "music" {
					deep += 2
				}
			}
		}
	}
}

// apart is how badly a song sits on another as they are tuned on this print, 0
// (the same key) to about 3; drums only mind the stretch.
func (s *setter) apart(host, y *setSong, part string) float64 {
	c := 6 * math.Max(0, warp.Stretch(y.g.Grid.BPM, s.b.p.BPM)-0.12)
	a, ok := tonic(host.g.Key)
	b, ok2 := tonic(y.g.Key)
	if part == "drums" || !ok || !ok2 {
		return c
	}
	d := ((b+int(shiftFor(s.b.p, y.g.ID))-a-int(shiftFor(s.b.p, host.g.ID)))%12 + 12) % 12
	f := (d * 7) % 12
	return c + 0.5*float64(min(f, 12-f))
}

// fondOf is how she feels about a part of a song, about -1 to 1.
func (s *setter) fondOf(y *setSong, part string) float64 {
	v, _ := fond(s.likes, y.lanes[part])
	return v / 2
}

// lay plays one part of one song for a while, from where that part had got to.
func (s *setter) lay(song *setSong, part, kind string, at, bars, gain float64, x sceneAt, sec arrange.Section, rng *rand.Rand, rec *mash.Record) {
	lanes := song.lanes[part]
	if song.unsplit() && part != "voice" {
		if part != "music" && !(part == "drums" && !slices.Contains(x.parts, "music")) {
			return // its one file is the whole band
		}
		lanes = song.lanes["whole"]
	}
	if len(lanes) == 0 {
		return
	}
	// a band moves through its song together, a voice by itself
	key := song.g.ID + " band"
	if part == "voice" {
		key = song.g.ID + " voice"
	}
	// a short song, or one with holes, goes on somewhere else in the section
	for pos := 0; float64(pos) < bars-0.5; {
		n := int(math.Round(bars)) - pos
		where := fmt.Sprintf("%s%s%d", sec.ID, key, pos)
		if x.slot > 0 {
			where += fmt.Sprintf("/%d", x.slot)
		}
		spot, ok := s.now[where]
		if !ok {
			want := 0.0
			if part != "voice" {
				want = wantFull(x)
			}
			if spot, ok = s.next(lanes, key, n, kind, want, part == "voice", rng); !ok {
				return
			}
			spot.bars = min(spot.bars, n)
			s.now[where] = spot
			s.at[key] = spot.from + spot.bars
		}
		spot.bars = min(spot.bars, n) // it may have been found for a longer turn
		s.put(lanes, spot, part, at+float64(pos), at+bars, gain, x, sec, rec)
		s.heard[song.g.ID] += float64(max(1, spot.bars))
		pos += max(1, spot.bars)
	}
}

// put lays the stems of a part from one spot of their song; end is where the
// section does.
func (s *setter) put(lanes []*lane, spot stretch, part string, at, end, gain float64, x sceneAt, sec arrange.Section, rec *mash.Record) {
	for _, l := range lanes {
		if l.share(float64(spot.from), spot.bars) == 0 {
			continue
		}
		s.b.p.Blocks = s.b.p.Blocks[:0]
		s.b.put(l, spot, at)
		for _, b := range s.b.p.Blocks {
			s.n++
			b.ID, b.Section, b.GainDB = fmt.Sprintf("%s-%d", s.id, s.n), sec.ID, gain
			b.OnPurpose = []arrange.Promise{arrange.PromiseAll}
			if b.Offset+b.Bars > l.length+0.01 && !b.Loop {
				b.Bars = math.Max(0.5, l.length-b.Offset)
			}
			if x.open && part != "voice" {
				b.Moves = []arrange.Move{{ID: "open", Kind: arrange.MoveFilterBuild, Bars: b.Bars, Amount: 1, Params: map[string]float64{"from": 0.25, "to": 0.5}}}
			}
			if x.breath && (part == "drums" || part == "bass") && b.Bar+b.Bars >= end-0.01 && b.Bars > 2 {
				b.Moves = append(b.Moves, arrange.Move{ID: "breath", Kind: arrange.MoveDropOut, At: b.Bars - 1, Bars: 1, Amount: 1, Params: map[string]float64{}})
			}
			if x.close {
				b.FadeOut = math.Min(8, b.Bars)
			}
			rec.Blocks = append(rec.Blocks, b)
		}
		for k := range spot.bars {
			s.mark(l.id, spot.from+k)
		}
	}
}

// next is where a part goes on: straight on from where it was when there is
// still music there and it is about as full as asked, else (and for a hook)
// the best place not heard yet.
func (s *setter) next(lanes []*lane, key string, n int, kind string, want float64, voice bool, rng *rand.Rand) (stretch, bool) {
	l := lanes[0]
	if at, ok := s.at[key]; ok && kind != mash.Chorus && float64(at+n) <= l.length+0.5 {
		fresh := 0
		for k := range n {
			if s.used[l.id][at+k] == 0 {
				fresh++
			}
		}
		like, no := liked(s.likes, l, float64(at), float64(n))
		fits := true
		if band := s.bandOf(l); want > 0 && len(band) > 0 {
			fits = math.Abs(math.Min(1, s.fullness(band, at, n))-want) < 0.3
		}
		if partShare(lanes, float64(at), n) >= 0.6 && fresh >= n/2 && !no && like > -0.4 && fits {
			return stretch{at, n, kind}, true
		}
	}
	wanted := map[string]string{mash.Chorus: "chorus", mash.Verse: "verse"}[kind]
	return s.take(lanes, n, wanted, want, voice, rng)
}
