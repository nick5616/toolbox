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
}

// Plain is a single's worth: one band, one voice, a few songs.
var Plain = Recipe{Minutes: 3.5, Busy: 0.35, Variety: 0.5}

func (r *Recipe) or(d Recipe) Recipe {
	if r == nil || r.Minutes <= 0 {
		return d
	}
	return Recipe{Minutes: math.Max(1, math.Min(MaxMinutes, r.Minutes)), Busy: math.Max(0, math.Min(1, r.Busy)), Variety: math.Max(0, math.Min(1, r.Variety))}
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
	hosts, singers := cast(order, first, chapters, rng)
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
			if i == 0 && c > 0 && n > 2 && slices.Contains(x.parts, "voice") {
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
func cast(order []*setSong, first, chapters int, rng *rand.Rand) (hosts, singers []*setSong) {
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
	at := first
	var prev *setSong
	for c := range chapters {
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
		s.lay(song, part, kind, at+a, to-a, partGain[part], x, sec, rng, rec)
	}
	if !x.open && !x.close {
		s.layers(x, parts, kind, at, bars, r, sec, rng, rec)
	}
	s.mend(x, sec, rng, rec)
	rec.Sections = append(rec.Sections, sec)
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
				spot, ok := s.take(lanes, n, "", part == "voice", rng)
				if !ok || lanes[0].share(float64(spot.from), spot.bars) < 0.99 {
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
				cost := s.heard[y.g.ID]/8 + s.apart(x.host, y, part) + 0.3*rng.Float64()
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
		spot, ok := s.now[where]
		if !ok {
			if spot, ok = s.next(lanes, key, n, kind, part == "voice", rng); !ok {
				return
			}
			spot.bars = min(spot.bars, n)
			s.now[where] = spot
			s.at[key] = spot.from + spot.bars
		}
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
// still music there, else (and for a hook) the best place not heard yet.
func (s *setter) next(lanes []*lane, key string, n int, kind string, voice bool, rng *rand.Rand) (stretch, bool) {
	l := lanes[0]
	if at, ok := s.at[key]; ok && kind != mash.Chorus && float64(at+n) <= l.length+0.5 {
		fresh := 0
		for k := range n {
			if s.used[l.id][at+k] == 0 {
				fresh++
			}
		}
		if l.share(float64(at), n) >= 0.6 && fresh >= n/2 {
			return stretch{at, n, kind}, true
		}
	}
	want := map[string]string{mash.Chorus: "chorus", mash.Verse: "verse"}[kind]
	return s.take(lanes, n, want, voice, rng)
}
