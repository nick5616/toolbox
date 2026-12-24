package overprint

import (
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/tracks"
	"toolbox/core/arrange/warp"
	"toolbox/modules/overprint/mash"
)

// One lane of a print, filled or shuffled by luck. Only whole musical stretches
// are taken, on the song's own phrase grid, and never silence.

// partName groups roles into what a listener hears: one of each at a time.
func partOfRole(r arrange.Role) string {
	switch {
	case isVoice(r):
		return "voice"
	case r == arrange.RoleDrums:
		return "drums"
	case r == arrange.RoleBass:
		return "bass"
	}
	return "music"
}

// lane is one source read at a print's tempo.
type lane struct {
	id, name string
	role     arrange.Role
	group    SongGroup
	loop     bool // a loose loop goes round wherever it is put
	track    *arrange.Track
	grid     arrange.Grid
	factor   float64 // print bars per own bar
	length   float64 // in print bars
	sects    []mash.Sect
	phrases  [][2]float64 // sung lines, in print bars
}

func roleWord(r arrange.Role) string {
	switch r {
	case arrange.RoleLeadVocal:
		return "Vocals"
	case arrange.RoleBackingVocal:
		return "Backing vocals"
	case arrange.RoleDrums:
		return "Drums"
	case arrange.RoleBass:
		return "Bass"
	case arrange.RoleFullMix:
		return "Full song"
	case arrange.RoleInstrumental:
		return "Band"
	}
	return "Music"
}

var errSilent = core.ValidationError("That track has nothing to play: it is silent", nil)

// readLane reads a track or a loose sound for a print at bpm.
func readLane(doc Document, id string, bpm float64, look Lookup) (*lane, error) {
	if bpm <= 0 {
		return nil, core.ValidationError("This print has no tempo", nil)
	}
	nick := nicknames(doc)
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			if t.ID != id {
				continue
			}
			tr := look(t.Path)
			if tr == nil {
				return nil, core.ValidationError("That track hasn't been listened to yet", nil)
			}
			own := trackGrid(g, t)
			if own.BPM <= 0 || tr.Silent {
				return nil, errSilent
			}
			grid, f := warp.Fold(own, bpm)
			l := &lane{id: id, name: nick[g.ID], role: t.Role, group: g, grid: grid, factor: f, track: warp.Refold(tr, grid, f)}
			l.length = lengthBars(grid, tr.DurationMs)
			// the whole song says where its verses and choruses are
			song := mash.Song{ID: g.ID}
			for _, x := range g.Tracks {
				if tx := look(x.Path); tx != nil {
					song.Stems = append(song.Stems, mash.Stem{ID: x.ID, Role: x.Role, Grid: trackGrid(g, x), Track: tx})
				}
			}
			l.sects, _ = mash.Read(song, bpm)
			if isVoice(t.Role) {
				for _, p := range l.track.Phrases {
					l.phrases = append(l.phrases, [2]float64{tracks.MsBar(grid, p.StartMs), tracks.MsBar(grid, p.EndMs)})
				}
				for _, w := range l.track.Words {
					if len(l.track.Phrases) > 0 {
						break
					}
					l.phrases = append(l.phrases, [2]float64{tracks.MsBar(grid, w.StartMs), tracks.MsBar(grid, w.EndMs)})
				}
				slices.SortFunc(l.phrases, func(a, b [2]float64) int { return int(math.Copysign(1, a[0]-b[0])) })
				// lines closer than a breath are one line
				gap := floor.GapMs / (240000 / grid.BPM)
				var merged [][2]float64
				for _, p := range l.phrases {
					if n := len(merged); n > 0 && p[0]-merged[n-1][1] < gap {
						merged[n-1][1] = math.Max(merged[n-1][1], p[1])
						continue
					}
					merged = append(merged, p)
				}
				l.phrases = merged
			}
			return l, nil
		}
	}
	for _, s := range doc.Sounds {
		if s.ID != id {
			continue
		}
		tr := look(s.Path)
		if tr == nil || tr.Silent {
			return nil, errSilent
		}
		l := &lane{id: id, name: baseStem(s.Path), role: soundRole(s), loop: true, track: tr, factor: 1, length: 1}
		if s.Kind == "loop" && s.Grid.BPM > 0 {
			grid, f := warp.Fold(s.Grid, bpm)
			l.grid, l.length, l.track = grid, math.Max(1, s.Bars*f), warp.Refold(tr, grid, f)
		}
		return l, nil
	}
	return nil, core.Errorf(core.CodeNotFound, "That track isn't on the sheet")
}

// has reports whether the lane makes a sound in the bar of its own file
// starting at bar.
func (l *lane) has(bar float64) bool {
	if l.loop {
		return true
	}
	if bar < 0 || bar > l.length-0.5 {
		return false
	}
	if len(l.phrases) > 0 {
		n := 0.0
		for _, p := range l.phrases {
			n += math.Max(0, math.Min(p[1], bar+1)-math.Max(p[0], bar))
		}
		return n >= 0.2
	}
	low := 0.25
	if isVoice(l.role) {
		low = 0.45
	}
	return tracks.EnergyAt(l.track, int(bar)) > low
}

func (l *lane) share(from float64, n int) float64 {
	v := 0.0
	for k := range n {
		if l.has(from + float64(k)) {
			v++
		}
	}
	return v / float64(max(1, n))
}

// cut is the breath nearest a bar line, so a voice is never cut mid-word.
func (l *lane) cut(bar float64) float64 {
	best, far, at := bar, math.Inf(1), 0.0
	gap := func(a, b float64) {
		lo, hi := a+0.03, b-0.03
		if lo > hi {
			lo, hi = (a+b)/2, (a+b)/2
		}
		x := math.Max(lo, math.Min(hi, bar))
		if d := math.Abs(x - bar); x >= bar-1.25 && x <= bar+0.75 && d < far {
			best, far = x, d
		}
	}
	for _, p := range l.phrases {
		if p[0]-at > 0.05 {
			gap(at, p[0])
		}
		at = math.Max(at, p[1])
	}
	if len(l.phrases) > 0 {
		gap(at, math.Max(at, l.length)+2)
	}
	return math.Max(0, best)
}

// whole moves a voice's cut out of the middle of a line: a line that starts
// just before comes along, one that runs over the end is let out or left out.
func (l *lane) whole(from, to float64) (float64, float64) {
	inside := func(at float64) ([2]float64, bool) {
		for _, p := range l.phrases {
			if at > p[0]+0.01 && at < p[1]-0.01 {
				return p, true
			}
		}
		return [2]float64{}, false
	}
	for range 3 {
		if p, ok := inside(from); ok {
			if from-p[0] <= 2 {
				from = math.Max(0, p[0]-0.03)
			} else {
				from = p[1] + 0.02
			}
		}
		if p, ok := inside(to); ok {
			if p[1]-to <= 1 || p[0]-from < 1 {
				to = p[1] + 0.03
			} else {
				to = p[0] - 0.02
			}
		}
	}
	return from, math.Min(to, l.length)
}

// clean reports whether a stretch starts and ends between lines.
func (l *lane) clean(x stretch) bool {
	a, z := l.cut(float64(x.from)), l.cut(float64(x.from+x.bars))
	b, c := l.whole(a, z)
	return math.Abs(b-a) < 0.05 && math.Abs(c-z) < 0.05
}

// stretch is a whole musical stretch of a lane.
type stretch struct {
	from, bars int
	kind       string
}

// stretches are the places a stretch of n bars may be taken from: on the song's
// own sections and fours, starting on sound.
func (l *lane) stretches(n int) []stretch {
	if l.loop {
		return []stretch{{0, n, mash.Verse}}
	}
	step := min(4, n)
	find := func(low float64) (out []stretch) {
		for _, s := range l.sects {
			for b := s.Bar; b < s.Bar+s.Len; b += step {
				if float64(b+n) > l.length+0.5 || l.share(float64(b), n) < low || !(l.has(float64(b)) || n > 1 && l.has(float64(b+1))) {
					continue
				}
				out = append(out, stretch{b, n, s.Kind})
			}
		}
		return out
	}
	low := 0.75
	if isVoice(l.role) {
		low = 0.5
	}
	for _, x := range []float64{low, 0.25} {
		if out := find(x); len(out) > 0 {
			return out
		}
	}
	var out []stretch
	for b := 0; float64(b) < l.length; b++ {
		if l.has(float64(b)) && (n == 1 || l.share(float64(b), n) >= 0.25) {
			out = append(out, stretch{b, n, mash.Verse})
		}
	}
	return out
}

var ordinals = []string{"first", "second", "third", "fourth"}

// where says which stretch of the song this is.
func (l *lane) where(x stretch) string {
	bar := int(math.Round(float64(x.from)/l.factor)) + 1
	if l.loop {
		return "the loop"
	}
	n := 0
	for _, s := range l.sects {
		if s.Kind == x.kind && s.Bar <= x.from {
			n++
		}
	}
	name := map[string]string{mash.Intro: "intro", mash.Verse: "verse", mash.Chorus: "chorus", mash.Break: "break", mash.Outro: "ending"}[x.kind]
	if name == "" || n == 0 || n > 4 {
		return fmt.Sprintf("bar %d of the song", bar)
	}
	if x.kind == mash.Verse || x.kind == mash.Chorus || x.kind == mash.Break {
		name = ordinals[n-1] + " " + name
	}
	return fmt.Sprintf("the %s, from bar %d", name, bar)
}

// ---------- the print being worked on ----------

type desk struct {
	doc  Document
	p    Print
	look Lookup
	rng  *rand.Rand
	info map[string]arrange.Role
}

func workOn(doc Document, p Print, look Lookup, seed int64) *desk {
	b := &desk{doc: doc, p: p, look: look, rng: rand.New(rand.NewPCG(uint64(seed), 0x1a7e)), info: map[string]arrange.Role{}}
	b.p.Blocks = slices.Clone(p.Blocks)
	b.p.Shifts = slices.Clone(p.Shifts)
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			b.info[t.ID] = t.Role
		}
	}
	for _, s := range doc.Sounds {
		b.info[s.ID] = soundRole(s)
	}
	return b
}

func (b *desk) locked(x arrange.Block) bool {
	return slices.Contains(b.p.Locked, x.ID) || slices.Contains(b.p.Locked, x.Source)
}

// sections are the print's, or eights when it has none.
func (b *desk) sections() []arrange.Section {
	if len(b.p.Sections) > 0 {
		s := slices.Clone(b.p.Sections)
		slices.SortStableFunc(s, func(x, y arrange.Section) int { return int(x.Bar - y.Bar) })
		return s
	}
	var out []arrange.Section
	for at := 0.0; at < b.p.Bars; at += 8 {
		out = append(out, arrange.Section{ID: fmt.Sprintf("s%d", len(out)+1), Bar: at, Bars: math.Min(8, b.p.Bars-at)})
	}
	return out
}

func (b *desk) sectionAt(bar float64) arrange.Section {
	var out arrange.Section
	for _, s := range b.sections() {
		if s.Bar <= bar+1e-6 {
			out = s
		}
	}
	return out
}

// covered is how much of [from, to) the blocks that pass keep are heard on.
func (b *desk) covered(from, to float64, keep func(arrange.Block) bool) float64 {
	var s spans
	for _, x := range b.p.Blocks {
		if x.Muted || !keep(x) {
			continue
		}
		a, z := math.Max(from, x.Bar), math.Min(to, x.Bar+x.Bars)
		if z > a {
			s = s.add(a, z)
		}
	}
	return s.total()
}

// clear takes the blocks that pass match off [from, to), leaving what lies
// outside; locked blocks stay.
func (b *desk) clear(from, to float64, match func(arrange.Block) bool) {
	var out []arrange.Block
	for _, x := range b.p.Blocks {
		end := x.Bar + x.Bars
		if b.locked(x) || !match(x) || end <= from+1e-6 || x.Bar >= to-1e-6 {
			out = append(out, x)
			continue
		}
		// a pickup or a tail that only leans into the span stays whole
		if x.Bar >= from-1.3 && x.Bar < from && end <= from+0.8 || x.Bar >= to-0.8 && end > to+1 {
			out = append(out, x)
			continue
		}
		if x.Bar < from-0.5 {
			l := x
			l.Bars = from - x.Bar
			l.Moves = clipMoves(x.Moves, 0, l.Bars)
			out = append(out, l)
		}
		if end > to+0.5 {
			r := x
			speed := x.Speed
			if speed <= 0 {
				speed = 1
			}
			if byHand(b.p.ID, x.ID) {
				r.ID = newID("b")
			} else {
				r.ID = x.ID + "~r"
			}
			r.Bar, r.Bars = to, end-to
			if x.Loop && x.LoopBars > 0 {
				r.Offset = x.Offset + math.Mod((to-x.Bar)*speed, x.LoopBars)
			} else {
				r.Offset = x.Offset + (to-x.Bar)*speed
			}
			r.Moves = clipMoves(x.Moves, to-x.Bar, r.Bars)
			out = append(out, r)
		}
	}
	b.p.Blocks = out
}

// clipMoves are the moves over [from, from+bars) of a block, counted from there.
func clipMoves(moves []arrange.Move, from, bars float64) []arrange.Move {
	out := []arrange.Move{}
	for _, m := range moves {
		a, z := math.Max(0, m.At-from), math.Min(bars, m.At+m.Bars-from)
		if z-a > 1e-6 {
			m.At, m.Bars = a, z-a
			out = append(out, m)
		}
	}
	return out
}

// shift gives a song that isn't on the print yet the key that sits best on it.
func (b *desk) shift(g SongGroup) {
	if g.ID == "" || slices.ContainsFunc(b.p.Blocks, func(x arrange.Block) bool { return g.has(x.Source) }) {
		return
	}
	want, ok := tonic(b.p.Key)
	have, ok2 := tonic(g.Key)
	if !ok || !ok2 {
		return
	}
	best, low := 0, 99.0
	for s := -3; s <= 3; s++ {
		// how far apart on the circle of fifths
		d := ((have+s-want)%12 + 12) % 12
		f := (d * 7) % 12
		c := float64(min(f, 12-f)) + 0.2*math.Abs(float64(s))
		if c < low {
			best, low = s, c
		}
	}
	b.p.Shifts = slices.DeleteFunc(b.p.Shifts, func(x Shift) bool { return x.Group == g.ID })
	b.p.Shifts = append(b.p.Shifts, Shift{Group: g.ID, Semitones: float64(best)})
}

// level is the gain a new block of a lane takes: as its lane already has, else
// as the same part has on the print.
func (b *desk) level(l *lane) float64 {
	med := func(keep func(arrange.Block) bool) (float64, bool) {
		var v []float64
		for _, x := range b.p.Blocks {
			if keep(x) {
				v = append(v, x.GainDB)
			}
		}
		if len(v) == 0 {
			return 0, false
		}
		slices.Sort(v)
		return v[len(v)/2], true
	}
	if g, ok := med(func(x arrange.Block) bool { return x.Source == l.id }); ok {
		return g
	}
	if g, ok := med(func(x arrange.Block) bool { return partOfRole(b.info[x.Source]) == partOfRole(l.role) }); ok {
		return g
	}
	return -3
}

// put lays one stretch of a lane at a print bar.
func (b *desk) put(l *lane, x stretch, at float64) arrange.Block {
	from, to := float64(x.from), float64(x.from+x.bars)
	if isVoice(l.role) && !l.loop {
		from, to = l.whole(l.cut(from), l.cut(to))
	}
	to = math.Min(to, l.length)
	bar := at + from - float64(x.from)
	if bar < 0 {
		from, bar = from-bar, 0
	}
	said := len(l.phrases) == 0 || slices.ContainsFunc(l.phrases, func(p [2]float64) bool { return math.Min(p[1], to)-math.Max(p[0], from) >= 0.2 })
	if to-from < 0.5 || isVoice(l.role) && !said { // the breaths left nothing to say
		from, to, bar = float64(x.from), math.Min(float64(x.from+x.bars), l.length), at
	}
	blk := arrange.Block{
		ID: newID("b"), Source: l.id, Bar: bar, Bars: to - from, Offset: from, GainDB: b.level(l), Section: b.sectionAt(at).ID,
		Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{},
		OnPurpose: []arrange.Promise{arrange.PromiseClash, arrange.PromiseStretch, arrange.PromiseTime},
	}
	if l.loop {
		blk.Bar, blk.Bars, blk.Offset, blk.Loop = at, float64(x.bars), 0, true
	}
	if isVoice(l.role) {
		blk.FadeIn, blk.FadeOut = 0.02, 0.05
		// cut in breaths here, by the song's own bar lines
		blk.OnPurpose = append(blk.OnPurpose, arrange.PromiseWords)
	}
	if l.role == arrange.RoleOneShot { // a hit on every downbeat
		blk.Bar, blk.Bars, blk.Offset, blk.Loop = at, 0.25, 0, false
		for k := 1; k < x.bars; k++ {
			hit := blk
			hit.ID, hit.Bar = newID("b"), at+float64(k)
			b.p.Blocks = append(b.p.Blocks, hit)
		}
	}
	b.p.Blocks = append(b.p.Blocks, blk)
	return blk
}

// pick chooses a stretch of n bars for the print bar at: the kind the section
// there asks for, mostly, and never one of the offsets to avoid.
func (b *desk) pick(l *lane, n int, at float64, used map[int]int, avoid float64) (stretch, bool) {
	list := l.stretches(n)
	for len(list) == 0 && n > 1 {
		n /= 2
		list = l.stretches(n)
	}
	if len(list) == 0 {
		return stretch{}, false
	}
	sec := b.sectionAt(at)
	want := map[string]string{"pink": mash.Chorus, "blue": mash.Verse, "violet": mash.Break, "sun": mash.Chorus}[sec.Color]
	best, top := list[0], math.Inf(-1)
	for _, x := range list {
		s := 2.2 * b.rng.Float64()
		if x.kind == want {
			s += 1
		}
		s += l.share(float64(x.from), x.bars)
		if isVoice(l.role) && l.clean(x) {
			s += 2.5
		}
		s -= 1.5 * float64(used[x.from])
		if avoid >= 0 && math.Abs(float64(x.from)-avoid) < 1.5 {
			s -= 20
		}
		if s > top {
			best, top = x, s
		}
	}
	return best, true
}

// lay covers [from, to) with stretches of a lane, eights and fours.
func (b *desk) lay(l *lane, from, to float64) (first stretch, n int) {
	used := map[int]int{}
	for at := from; at < to-0.5; {
		left := int(math.Round(to - at))
		size := left
		switch {
		case left >= 8:
			size = 8
		case left >= 4:
			size = 4
		}
		x, ok := b.pick(l, max(1, size), at, used, -1)
		if !ok {
			break
		}
		x.bars = min(x.bars, left)
		b.put(l, x, at)
		used[x.from]++
		if n == 0 {
			first = x
		}
		n++
		at += float64(max(1, x.bars))
	}
	return first, n
}

// ---------- fill and shuffle ----------

type made struct {
	said       string
	touched    []string
	from, bars float64
}

func (b *desk) fill(l *lane, from, bars float64) (made, error) {
	if len(l.stretches(1)) == 0 {
		return made{}, errSilent
	}
	who := roleWord(l.role)
	out := made{touched: []string{l.id}}
	mine := func(x arrange.Block) bool { return x.Source == l.id }
	part := partOfRole(l.role)
	others := func(x arrange.Block) bool { return x.Source != l.id && partOfRole(b.info[x.Source]) == part }
	b.shift(l.group)
	if bars > 0 { // asked for by hand: it plays there, full stop
		b.clear(from, from+bars, mine)
		start := len(b.p.Blocks)
		x, n := b.lay(l, from, from+bars)
		for i := start; i < len(b.p.Blocks); i++ {
			// her call: a second kit or bass here is meant
			b.p.Blocks[i].OnPurpose = append(b.p.Blocks[i].OnPurpose, arrange.PromiseLowEnd)
		}
		if n == 0 {
			return made{}, errSilent
		}
		out.from, out.bars, out.said = from, bars, who+": "+l.where(x)
		return out, nil
	}
	var free, busy []arrange.Section
	for i, s := range b.sections() {
		if i == 0 && isVoice(l.role) && len(b.p.Sections) > 1 {
			continue
		}
		if s.Bars < 1 || b.covered(s.Bar, s.Bar+s.Bars, mine) > 0.25*s.Bars {
			continue
		}
		if b.covered(s.Bar, s.Bar+s.Bars, others) > 0.25*s.Bars {
			busy = append(busy, s)
			continue
		}
		free = append(free, s)
	}
	total, first := 0.0, -1.0
	var said stretch
	add := func(at, n float64, x stretch) {
		if first < 0 {
			first, said = at, x
			out.from, out.bars = at, n
		}
		total += n
	}
	want := math.Max(16, 0.25*b.p.Bars)
	for _, s := range free {
		if x, n := b.lay(l, s.Bar, s.Bar+s.Bars); n > 0 {
			add(s.Bar, s.Bars, x)
		}
	}
	how := ""
	// a second set of chords may sit under the first, quieter
	if total < want && part == "music" {
		for i, s := range busy {
			if total < want && (i%2 == 1 || len(busy) == 1) {
				start := len(b.p.Blocks)
				if x, n := b.lay(l, s.Bar, s.Bar+s.Bars); n > 0 {
					add(s.Bar, s.Bars, x)
					how = ", under what was there"
					for k := start; k < len(b.p.Blocks); k++ {
						b.p.Blocks[k].GainDB -= 4
					}
				}
			}
		}
	}
	if total < want && isVoice(l.role) { // answer in the other voice's gaps
		for _, s := range busy {
			for at := s.Bar; at+2 <= s.Bar+s.Bars && total < want; at += 2 {
				if b.covered(at, at+2, others) < 0.5 && b.covered(at, at+2, mine) == 0 {
					if x, ok := b.pick(l, 2, at, map[int]int{}, -1); ok {
						b.put(l, x, at)
						add(at, 2, x)
						how = ", answering in the gaps"
					}
				}
			}
		}
	}
	if total < want { // on top of the others, every other section of theirs
		for i, s := range busy {
			if total >= want || i%2 == 0 && len(busy) > 1 || b.covered(s.Bar, s.Bar+s.Bars, mine) > 0 {
				continue
			}
			start := len(b.p.Blocks)
			if x, n := b.lay(l, s.Bar, s.Bar+s.Bars); n > 0 {
				add(s.Bar, s.Bars, x)
				how = ", turned down a little, on top of what was there"
				for k := start; k < len(b.p.Blocks); k++ {
					b.p.Blocks[k].GainDB -= 3
					b.p.Blocks[k].OnPurpose = append(b.p.Blocks[k].OnPurpose, arrange.PromiseLowEnd)
				}
			}
		}
	}
	if total == 0 {
		return made{}, core.ValidationError("It is already playing everywhere it can. Drag over a stretch to put it there", nil)
	}
	out.said = fmt.Sprintf("%s: %s%s", who, l.where(said), how)
	return out, nil
}

func (b *desk) shuffle(l *lane, from, bars float64) (made, error) {
	if len(l.stretches(1)) == 0 {
		return made{}, errSilent
	}
	to := from + bars
	if bars <= 0 {
		from, to = 0, b.p.Bars+4
	}
	var was []arrange.Block
	var at spans
	for _, x := range b.p.Blocks {
		if x.Source != l.id || x.Muted || b.locked(x) || x.Bar+x.Bars <= from+1e-6 || x.Bar >= to-1e-6 {
			continue
		}
		was = append(was, x)
		a, z := math.Max(from, math.Round(x.Bar)), math.Min(to, math.Round(x.Bar+x.Bars))
		if z-a >= 1 {
			at = at.add(a, z)
		}
	}
	if len(at) == 0 {
		return b.fill(l, math.Max(0, from), bars)
	}
	// what played at a bar before, and the breaths taken before a drop
	old := func(bar float64) float64 {
		for _, x := range was {
			if x.Bar <= bar+0.8 && x.Bar+x.Bars > bar+0.8 {
				return x.Offset + bar - x.Bar
			}
		}
		return -100
	}
	var drops [][2]float64
	for _, x := range was {
		for _, m := range x.Moves {
			if m.Kind == arrange.MoveDropOut {
				drops = append(drops, [2]float64{x.Bar + m.At, x.Bar + m.At + m.Bars})
			}
		}
	}
	level := b.level(l)
	b.clear(math.Max(0, from), to, func(x arrange.Block) bool { return x.Source == l.id && !x.Muted })
	out := made{touched: []string{l.id}, from: at[0][0], bars: math.Min(16, at[0][1]-at[0][0])}
	used := map[int]int{}
	var said stretch
	trick, count := "", 0
	start := len(b.p.Blocks)
	for _, s := range at {
		for pos := s[0]; pos < s[1]-0.5; {
			left := int(math.Round(s[1] - pos))
			size := left
			switch {
			case left >= 8 && b.rng.IntN(100) < 60:
				size = 8
			case left >= 4:
				size = 4
			}
			x, ok := b.pick(l, max(1, size), pos, used, old(pos))
			if !ok {
				break
			}
			x.bars = min(x.bars, left)
			used[x.from]++
			if count == 0 {
				said = x
			}
			count++
			n := float64(max(1, x.bars))
			roll := b.rng.IntN(100)
			switch {
			case x.bars >= 4 && roll < 18 && !isVoice(l.role) && l.has(float64(x.from+x.bars-3)): // one bar said twice at the end
				y, z := x, x
				y.bars, z.from, z.bars = x.bars-2, x.from+x.bars-3, 1
				b.put(l, y, pos)
				b.put(l, z, pos+n-2)
				b.put(l, z, pos+n-1)
				trick = ", one bar said twice"
			case x.bars >= 8 && roll < 18 && l.has(float64(x.from+x.bars-6)): // a line said twice
				y, z := x, x
				y.bars, z.from, z.bars = x.bars-4, x.from+x.bars-6, 2
				b.put(l, y, pos)
				b.put(l, z, pos+n-4)
				b.put(l, z, pos+n-2)
				trick = ", one line said twice"
			case x.bars >= 4 && roll < 30 && !isVoice(l.role):
				blk := b.put(l, x, pos)
				i := len(b.p.Blocks) - 1
				b.p.Blocks[i].Moves = []arrange.Move{{ID: "chop", Kind: arrange.MoveChop, At: blk.Bars - 2, Bars: 2, Amount: 1, Params: map[string]float64{}, Seed: int64(b.rng.IntN(1 << 30))}}
				trick = ", with a chop"
			case x.bars >= 8 && roll < 42: // a bar's rest
				x.bars--
				b.put(l, x, pos)
				trick = ", with a bar's rest"
			default:
				b.put(l, x, pos)
			}
			pos += n
		}
	}
	if count == 0 {
		return made{}, errSilent
	}
	for i := start; i < len(b.p.Blocks); i++ {
		x := &b.p.Blocks[i]
		x.GainDB = level
		for k, d := range drops {
			a, z := math.Max(x.Bar, d[0]), math.Min(x.Bar+x.Bars, d[1])
			if z-a > 1e-3 {
				x.Moves = append(x.Moves, arrange.Move{ID: fmt.Sprintf("breath%d", k), Kind: arrange.MoveDropOut, At: a - x.Bar, Bars: z - a, Params: map[string]float64{}})
			}
		}
	}
	out.said = fmt.Sprintf("%s: %s%s", roleWord(l.role), l.where(said), trick)
	return out, nil
}

// ---------- a whole song ----------

// bring makes a song's parts plainly heard: in at least half the print they are
// the band and the voice, and whoever had that part there makes room.
func (b *desk) bring(group string, parts []string) (made, error) {
	i := slices.IndexFunc(b.doc.Groups, func(g SongGroup) bool { return g.ID == group })
	if i < 0 {
		return made{}, core.Errorf(core.CodeNotFound, "That song isn't on the sheet")
	}
	g := b.doc.Groups[i]
	wants := func(r arrange.Role) string {
		p := partOfRole(r)
		for _, w := range parts {
			if w == p || w == "band" && (p == "bass" || p == "music") {
				return w
			}
		}
		return ""
	}
	var lanes []*lane
	for _, t := range g.Tracks {
		if wants(t.Role) == "" || slices.Contains(b.p.Locked, t.ID) {
			continue
		}
		if l, err := readLane(b.doc, t.ID, b.p.BPM, b.look); err == nil && len(l.stretches(1)) > 0 {
			lanes = append(lanes, l)
		}
	}
	if len(lanes) == 0 {
		return made{}, core.ValidationError("“"+nicknames(b.doc)[group]+"” has nothing like that to bring in", nil)
	}
	b.shift(g)
	secs := b.sections()
	order := make([]int, 0, len(secs))
	// choruses first, then every other section, then the rest
	for _, pass := range []func(int) bool{
		func(k int) bool { return secs[k].Color == "pink" },
		func(k int) bool { return k%2 == 1 },
		func(int) bool { return true },
	} {
		for k := range secs {
			if pass(k) && !slices.Contains(order, k) {
				order = append(order, k)
			}
		}
	}
	out := made{}
	var under []string
	total := 0.0
	cursor := map[string]map[int]int{}
	for _, k := range order {
		if total >= 0.55*b.p.Bars {
			break
		}
		s := secs[k]
		done := false
		heard := map[string]bool{}
		for _, l := range lanes {
			part := partOfRole(l.role)
			if slices.ContainsFunc(b.p.Blocks, func(x arrange.Block) bool {
				return b.locked(x) && partOfRole(b.info[x.Source]) == part && x.Bar < s.Bar+s.Bars && x.Bar+x.Bars > s.Bar
			}) {
				continue
			}
			if !heard[part] {
				heard[part] = true
				// whoever has that part there stays, and sits back
				var others []string
				for _, x := range b.p.Blocks {
					r := b.info[x.Source]
					if !g.has(x.Source) && shared(x, s.Bar, s.Bar+s.Bars) > 0.25 && (partOfRole(r) == part || part != "voice" && (r == arrange.RoleFullMix || r == arrange.RoleInstrumental)) && !slices.Contains(others, x.Source) {
						others = append(others, x.Source)
					}
				}
				for _, o := range others {
					if b.carve(o, s.Bar, s.Bar+s.Bars, func(y *arrange.Block) bool { y.GainDB -= 7; return true }) > 0 && !slices.Contains(under, b.nameOf(o)) {
						under = append(under, b.nameOf(o))
						out.touched = append(out.touched, o)
					}
				}
			}
			if cursor[l.id] == nil {
				cursor[l.id] = map[int]int{}
			}
			for at := s.Bar; at < s.Bar+s.Bars-0.5; at += 8 {
				n := int(math.Min(8, s.Bar+s.Bars-at))
				x, ok := b.pick(l, n, at, cursor[l.id], -1)
				if !ok {
					break
				}
				x.bars = min(x.bars, n)
				cursor[l.id][x.from]++
				b.put(l, x, at)
				done = true
			}
			if done && !slices.Contains(out.touched, l.id) {
				out.touched = append(out.touched, l.id)
			}
		}
		if done {
			total += s.Bars
			if out.bars == 0 || s.Bar < out.from {
				out.from, out.bars = s.Bar, s.Bars
			}
		}
	}
	if total == 0 {
		return made{}, core.ValidationError("Everything it would replace is locked", nil)
	}
	words := []string{}
	for _, w := range parts {
		words = append(words, map[string]string{"voice": "voice", "drums": "drums", "band": "band"}[w])
	}
	out.said = fmt.Sprintf("Brought in the %s of “%s”: %.0f of %.0f bars", strings.Join(words, " and "), nicknames(b.doc)[group], total, b.p.Bars)
	if len(under) > 0 {
		out.said += ". Turned down under it: the " + strings.Join(under, ", the ")
	}
	return out, nil
}
