// Package floor is the craft floor (SPEC "The craft floor"): the promises every
// version keeps. It checks symbols before anything is rendered and audio after,
// and it never judges shape: nothing here looks for a build, a drop or a climax.
package floor

import (
	"fmt"
	"math"
	"sort"
	"strings"

	"toolbox/core/arrange"
)

// Limits (SPEC "starting points, to be tuned by ear").
const (
	VocalStretch = 0.10
	MusicStretch = 0.15
	VocalShift   = 3.0
	MusicShift   = 4.0
	// ClashMargin is how much worse than its own song a melody may clash.
	ClashMargin = 0.10
	// ownFloor stands in where a melody has no backing of its own to compare.
	ownFloor = 0.05
	// GapMs is the shortest breath a vocal may be cut in.
	GapMs = 150.0
	// StrongNote: a pitch class with this share of a beat's loudest is heard.
	StrongNote = 0.5
)

type note struct {
	at, beats float64 // source beats from the first downbeat
	pc        int
}

type source struct {
	id, group, name string
	role            arrange.Role
	bars            float64
	barMs, firstMs  float64
	shift           float64
	leave           bool
	unsure          bool
	// sung: merged phrases in source bars, gaps under GapMs joined.
	sung [][2]float64
	// notes are the melody (voices and leads), by time.
	notes []note
	// strong is a 12-bit mask of the loud pitch classes in each source beat.
	strong []uint16
	// own is this melody's clash against its own song.
	own float64
	// hasDrums: the source's group has a drum track (a way in).
	hasDrums bool
}

// Checker answers questions about one piece's sounds. Make it once, then ask it
// about as many sets of blocks as you like.
type Checker struct {
	tempo   float64
	bars    float64
	finish  string
	off     map[arrange.Promise]bool
	sources []source
	index   map[string]int
	friends []bool // n×n
	pair    []bool // scratch-free: same group
}

func melody(r arrange.Role) bool {
	return r == arrange.RoleLeadVocal || r == arrange.RoleBackingVocal || r == arrange.RoleLead
}

func vocal(r arrange.Role) bool {
	return r == arrange.RoleLeadVocal || r == arrange.RoleBackingVocal
}

func backing(r arrange.Role) bool {
	switch r {
	case arrange.RoleMusic, arrange.RoleBass, arrange.RoleInstrumental, arrange.RoleTexture, arrange.RoleFullMix:
		return true
	}
	return false
}

// NewChecker prepares a piece. The score's blocks are not read.
func NewChecker(s arrange.Score, tracks map[string]*arrange.Track) *Checker {
	n := len(s.Sources)
	c := &Checker{tempo: s.TempoBPM, bars: s.Bars, finish: s.Finish, off: map[arrange.Promise]bool{}, sources: make([]source, n), index: make(map[string]int, n), friends: make([]bool, n*n)}
	for _, p := range s.OnPurpose {
		c.off[p] = true
	}
	for i, in := range s.Sources {
		t := tracks[in.ID]
		grid := in.Grid
		if grid.BPM <= 0 && t != nil {
			grid = t.Grid
		}
		src := source{id: in.ID, group: in.Group, name: in.Name, role: in.Role, bars: in.Bars, shift: in.Shift, leave: in.LeaveAs, firstMs: grid.FirstMs}
		bpm := grid.BPM
		if bpm <= 0 {
			bpm = s.TempoBPM
		}
		src.barMs = 240000 / bpm
		src.unsure = grid.Problem != "" || (grid.BPM > 0 && !grid.Confirmed && grid.Confidence > 0 && grid.Confidence < 0.5)
		if t != nil {
			src.analyse(t)
		}
		c.sources[i] = src
		c.index[in.ID] = i
	}
	for i, in := range s.Sources {
		for _, f := range in.Friends {
			if j, ok := c.index[f]; ok {
				c.friends[i*n+j], c.friends[j*n+i] = true, true
			}
		}
	}
	for i := range c.sources {
		m := &c.sources[i]
		for j := range c.sources {
			if c.sources[j].group == m.group && c.sources[j].role == arrange.RoleDrums {
				m.hasDrums = true
			}
		}
		if len(m.notes) == 0 {
			continue
		}
		// Its own song: the backing of the same group, as they were made.
		m.own = ownFloor
		if m.group != "" {
			var clash, total float64
			for j := range c.sources {
				b := &c.sources[j]
				if j == i || b.group != m.group || !backing(b.role) || len(b.strong) == 0 {
					continue
				}
				for _, nt := range m.notes {
					cl, tt := clashNote(nt, b.strong, nt.at, 0)
					clash, total = clash+cl, total+tt
				}
			}
			if total > 0 {
				m.own = clash / total
			}
		}
	}
	return c
}

func (s *source) analyse(t *arrange.Track) {
	bar := s.barMs
	at := func(ms float64) float64 { return (ms - s.firstMs) / bar }
	if vocal(s.role) {
		type iv struct{ a, z float64 }
		var lines []iv
		for _, p := range t.Phrases {
			lines = append(lines, iv{p.StartMs, p.EndMs})
		}
		if len(lines) == 0 {
			for _, w := range t.Words {
				lines = append(lines, iv{w.StartMs, w.EndMs})
			}
		}
		sort.Slice(lines, func(i, j int) bool { return lines[i].a < lines[j].a })
		var merged []iv
		for _, l := range lines {
			if n := len(merged); n > 0 && l.a-merged[n-1].z < GapMs {
				merged[n-1].z = math.Max(merged[n-1].z, l.z)
				continue
			}
			merged = append(merged, l)
		}
		for _, l := range merged {
			s.sung = append(s.sung, [2]float64{at(l.a), at(l.z)})
		}
	}
	if melody(s.role) {
		for _, n := range t.Notes {
			if n.Ms <= 0 {
				continue
			}
			s.notes = append(s.notes, note{at: at(n.AtMs) * 4, beats: n.Ms / bar * 4, pc: ((int(math.Round(n.Pitch)) % 12) + 12) % 12})
		}
		sort.Slice(s.notes, func(i, j int) bool { return s.notes[i].at < s.notes[j].at })
	}
	for _, row := range t.Chroma {
		var mask uint16
		top := float32(0)
		for _, v := range row {
			top = max(top, v)
		}
		if top > 1e-4 {
			for pc, v := range row {
				if pc < 12 && v >= top*StrongNote {
					mask |= 1 << pc
				}
			}
		}
		s.strong = append(s.strong, mask)
	}
}

func rotate(mask uint16, semis int) uint16 {
	semis = ((semis % 12) + 12) % 12
	return (mask<<semis | mask>>(12-semis)) & 0x0fff
}

// clashNote is how long a note (already shifted) sits a semitone from a strong
// backing note, and how long it was compared at all. from is the backing beat
// under the note's start.
func clashNote(n note, strong []uint16, from float64, turn int) (clash, total float64) {
	end := from + n.beats
	for k := int(math.Floor(from)); float64(k) < end; k++ {
		if k < 0 || k >= len(strong) {
			continue
		}
		dur := math.Min(end, float64(k+1)) - math.Max(from, float64(k))
		if dur <= 0 {
			continue
		}
		total += dur
		mask := rotate(strong[k], turn)
		near := uint16(1)<<((n.pc+1)%12) | uint16(1)<<((n.pc+11)%12)
		if mask&near != 0 && mask&(1<<n.pc) == 0 {
			clash += dur
		}
	}
	return clash, total
}

func (c *Checker) allowed(b *arrange.Block, p arrange.Promise) bool {
	if c.off[p] || c.off[arrange.PromiseAll] {
		return true
	}
	for _, v := range b.OnPurpose {
		if v == p || v == arrange.PromiseAll {
			return true
		}
	}
	return false
}

func heard(b *arrange.Block) bool { return !b.Muted && b.GainDB > -60 && b.Bars > 0 }

// found collects breaks; the fast predicate stops at the first.
type found struct {
	list  []arrange.Break
	quick bool
	bad   bool
}

// add reports a break and whether to stop looking. msg is only built when the
// words are wanted.
func (f *found) stop() bool { f.bad = true; return f.quick }

func (f *found) add(p arrange.Promise, bar float64, msg string, blocks ...string) {
	f.list = append(f.list, arrange.Break{Promise: p, Bar: bar, Blocks: blocks, Message: msg})
}

// Check returns every broken promise in the blocks, in plain words.
func (c *Checker) Check(blocks []arrange.Block) []arrange.Break {
	f := &found{}
	for i := range blocks {
		c.one(blocks, i, f)
		for j := i + 1; j < len(blocks); j++ {
			c.two(blocks, i, j, f)
		}
	}
	sort.SliceStable(f.list, func(i, j int) bool { return f.list[i].Bar < f.list[j].Bar })
	return f.list
}

// Legal reports whether blocks[i] keeps every promise against the others. It
// allocates nothing: the planner calls it for every move it tries.
func (c *Checker) Legal(blocks []arrange.Block, i int) bool {
	f := found{quick: true}
	c.one(blocks, i, &f)
	for j := 0; j < len(blocks) && !f.bad; j++ {
		if j != i {
			c.two(blocks, i, j, &f)
		}
	}
	return !f.bad
}

// LegalAll is Legal for a whole set.
func (c *Checker) LegalAll(blocks []arrange.Block) bool {
	f := found{quick: true}
	for i := range blocks {
		c.one(blocks, i, &f)
		for j := i + 1; j < len(blocks) && !f.bad; j++ {
			c.two(blocks, i, j, &f)
		}
		if f.bad {
			return false
		}
	}
	return true
}

// one holds the promises a block keeps alone: words and stretch.
func (c *Checker) one(blocks []arrange.Block, i int, f *found) {
	b := &blocks[i]
	k, ok := c.index[b.Source]
	if !ok || !heard(b) {
		return
	}
	s := &c.sources[k]
	if !s.leave && vocal(s.role) && len(s.sung) > 0 && !c.allowed(b, arrange.PromiseWords) {
		c.words(b, s, f)
		if f.bad && f.quick {
			return
		}
	}
	if s.role != arrange.RoleOneShot && s.role != arrange.RoleTexture && s.role != arrange.RoleFX && s.bars > 0 &&
		c.finish != "hyperpop" && !c.allowed(b, arrange.PromiseStretch) {
		c.stretch(b, s, f)
	}
}

func (c *Checker) stretch(b *arrange.Block, s *source, f *found) {
	own := 240000 / s.barMs
	ratio := c.tempo / own
	// Half and double time are free: they're the same groove.
	for ratio > math.Sqrt2 {
		ratio /= 2
	}
	for ratio < 1/math.Sqrt2 {
		ratio *= 2
	}
	limit, shiftLimit := MusicStretch, MusicShift
	if vocal(s.role) {
		limit, shiftLimit = VocalStretch, VocalShift
	}
	if off := math.Abs(ratio - 1); off > limit+1e-6 {
		if f.stop() {
			return
		}
		to := own
		for to > c.tempo*math.Sqrt2 {
			to /= 2
		}
		for to < c.tempo/math.Sqrt2 {
			to *= 2
		}
		f.add(arrange.PromiseStretch, b.Bar, fmt.Sprintf("“%s” would have to stretch %.0f%% to reach %.0f BPM. Try a tempo near %.0f.", s.name, off*100, c.tempo, to), b.ID)
	}
	if s.role == arrange.RoleDrums {
		return // drums are never pitch-shifted
	}
	if semis := math.Abs(s.shift + b.Shift); semis > shiftLimit+1e-6 {
		if f.stop() {
			return
		}
		way := "Try another key."
		if s.hasDrums {
			way = "Try only the drums."
		}
		f.add(arrange.PromiseStretch, b.Bar, fmt.Sprintf("“%s” needs a %.0f-semitone shift. %s", s.name, semis, way), b.ID)
	}
}

// passes is how a block reads its source: from, length and how often.
func (c *Checker) passes(b *arrange.Block, s *source) (from, length, speed float64) {
	speed = b.Speed
	if speed <= 0 {
		speed = 1
	}
	from, length = b.Offset, s.bars-b.Offset
	if b.Loop {
		if b.LoopBars > 0 && b.Offset+b.LoopBars <= s.bars+1e-9 {
			length = b.LoopBars
		}
		if length <= 1e-9 {
			from, length = 0, s.bars
		}
	}
	return from, length, speed
}

func (c *Checker) words(b *arrange.Block, s *source, f *found) {
	from, length, speed := c.passes(b, s)
	if length <= 1e-9 || b.Reverse {
		return
	}
	// cut checks one place the voice is cut: x in block bars, at source bar y.
	tol := 40 / s.barMs // a consonant's worth
	cut := func(x, y float64) bool {
		i := sort.Search(len(s.sung), func(i int) bool { return s.sung[i][1] > y+tol })
		if i == len(s.sung) || s.sung[i][0] >= y-tol {
			return false
		}
		if f.stop() {
			return true
		}
		bar := b.Bar + x
		f.add(arrange.PromiseWords, bar, fmt.Sprintf("“%s” is cut in the middle of a line at bar %d. Start or end it in a breath, or mark the cut as a chop.", s.name, int(math.Floor(bar))+1), b.ID)
		return true
	}
	at := func(x float64) float64 { // source bar under block bar x
		y := x * speed
		if b.Loop {
			y = math.Mod(y, length)
		}
		return from + y
	}
	end := b.Bars
	if !b.Loop {
		end = math.Min(end, length/speed)
	}
	if cut(0, from) && f.quick {
		return
	}
	// Where it ends, unless that's the end of the material.
	last := at(end)
	if b.Loop && math.Mod(end*speed, length) < 1e-7 {
		last = from + length
	}
	if last < s.bars-1e-6 && cut(end, last) && f.quick {
		return
	}
	// The loop's own seam, when it comes round.
	if b.Loop && b.Bars*speed > length+1e-7 {
		if cut(length/speed, from+length) && f.quick {
			return
		}
	}
	for m := range b.Moves {
		mv := &b.Moves[m]
		switch mv.Kind {
		case arrange.MoveDropOut, arrange.MoveEchoOut:
			// Echo-out keeps the last beat; only a drop cuts.
			if mv.Kind != arrange.MoveDropOut {
				continue
			}
		case arrange.MoveCallResponse:
			for x := math.Max(0, mv.At) + 1; x < math.Min(end, mv.At+spanBars(mv, end))-1e-7; x++ {
				if cut(x, at(x)) && f.quick {
					return
				}
			}
			continue
		default:
			continue // chop, stutter and tape-stop are deliberate
		}
		x0 := math.Max(0, mv.At)
		x1 := x0 + spanBars(mv, end)
		if x0 < end && cut(x0, at(x0)) && f.quick {
			return
		}
		if x1 < end-1e-7 && cut(x1, at(x1)) && f.quick {
			return
		}
	}
}

func spanBars(m *arrange.Move, total float64) float64 {
	if m.Bars > 0 {
		return m.Bars
	}
	return total - math.Max(0, m.At)
}

// two holds the promises between blocks: one bass and one kick, no accidental
// clash, and no layering on an unsure grid.
func (c *Checker) two(blocks []arrange.Block, i, j int, f *found) {
	a, b := &blocks[i], &blocks[j]
	from := math.Max(a.Bar, b.Bar)
	to := math.Min(a.Bar+a.Bars, b.Bar+b.Bars)
	if to-from <= 1e-6 || !heard(a) || !heard(b) {
		return
	}
	ka, ok1 := c.index[a.Source]
	kb, ok2 := c.index[b.Source]
	if !ok1 || !ok2 || ka == kb {
		return
	}
	x, y := &c.sources[ka], &c.sources[kb]
	n := len(c.sources)
	friends := c.friends[ka*n+kb] || (x.group != "" && x.group == y.group)

	if (x.unsure || y.unsure) && x.role != arrange.RoleTexture && y.role != arrange.RoleTexture && x.role != arrange.RoleOneShot && y.role != arrange.RoleOneShot &&
		!(c.allowed(a, arrange.PromiseTime) && c.allowed(b, arrange.PromiseTime)) {
		if f.stop() {
			return
		}
		who := x
		if !x.unsure {
			who = y
		}
		f.add(arrange.PromiseTime, from, fmt.Sprintf("The beat grid of “%s” isn't confirmed, so it can't be layered in time. Confirm its grid first.", who.name), a.ID, b.ID)
	}

	if !(c.allowed(a, arrange.PromiseLowEnd) || c.allowed(b, arrange.PromiseLowEnd)) {
		bass := func(r arrange.Role) bool {
			return r == arrange.RoleBass || r == arrange.RoleFullMix || r == arrange.RoleInstrumental
		}
		kick := func(r arrange.Role) bool {
			return r == arrange.RoleDrums || r == arrange.RoleFullMix || r == arrange.RoleInstrumental
		}
		// A group's own parts were made to sit together.
		sameSong := x.group != "" && x.group == y.group
		what := ""
		switch {
		case sameSong:
		case bass(x.role) && bass(y.role):
			what = "basses"
		case kick(x.role) && kick(y.role):
			what = "drum kits"
		}
		if what != "" {
			if f.stop() {
				return
			}
			f.add(arrange.PromiseLowEnd, from, fmt.Sprintf("Two %s play at once: “%s” and “%s”. Keep one, or turn this promise off.", what, x.name, y.name), a.ID, b.ID)
		}
	}

	if friends {
		return
	}
	if len(x.notes) > 0 && backing(y.role) {
		c.clash(a, b, x, y, from, to, f)
	} else if len(y.notes) > 0 && backing(x.role) {
		c.clash(b, a, y, x, from, to, f)
	}
}

// clash compares a melody block with a backing block over the bars they share.
func (c *Checker) clash(mb, bb *arrange.Block, m, b *source, from, to float64, f *found) {
	if len(b.strong) == 0 || c.allowed(mb, arrange.PromiseClash) || c.allowed(bb, arrange.PromiseClash) {
		return
	}
	mFrom, mLen, mSpeed := c.passes(mb, m)
	bFrom, bLen, bSpeed := c.passes(bb, b)
	if mLen <= 1e-9 || bLen <= 1e-9 || mb.Reverse || bb.Reverse {
		return
	}
	turn := int(math.Round(b.shift + bb.Shift))
	up := int(math.Round(m.shift + mb.Shift))
	var clash, total float64
	// Each pass of the melody that reaches the shared bars.
	passBars := mLen / mSpeed
	first := 0
	if mb.Loop {
		first = int(math.Floor((from - mb.Bar) / passBars))
	}
	for p := max(0, first); ; p++ {
		start := mb.Bar + float64(p)*passBars // song bar where source bar mFrom plays
		if start >= to-1e-9 || (p > 0 && !mb.Loop) {
			break
		}
		lo := mFrom*4 + math.Max(0, from-start)*mSpeed*4
		hi := mFrom*4 + math.Min(passBars, to-start)*mSpeed*4
		k := sort.Search(len(m.notes), func(i int) bool { return m.notes[i].at >= lo-1e-9 })
		for ; k < len(m.notes) && m.notes[k].at < hi; k++ {
			nt := m.notes[k]
			song := start*4 + (nt.at-mFrom*4)/mSpeed
			// The backing's beat under it.
			y := (song - bb.Bar*4) * bSpeed
			if bb.Loop {
				y = math.Mod(y, bLen*4)
			} else if y >= bLen*4 {
				continue
			}
			nt.pc = ((nt.pc+up)%12 + 12) % 12
			nt.beats = nt.beats / mSpeed * bSpeed
			cl, tt := clashNote(nt, b.strong, bFrom*4+y, turn)
			clash, total = clash+cl, total+tt
		}
	}
	if total <= 0 {
		return
	}
	if share := clash / total; share > m.own+ClashMargin+1e-9 {
		if f.stop() {
			return
		}
		way := "Try another key, or mark them as friends."
		if b.hasDrums {
			way = "Try only the drums, or another key."
		}
		f.add(arrange.PromiseClash, from, fmt.Sprintf("“%s” fights “%s” for %.0f%% of its notes. %s", m.name, b.name, share*100, way), mb.ID, bb.ID)
	}
}

// Summary says in one line why nothing passed: the most common break.
func Summary(breaks []arrange.Break) string {
	count := map[arrange.Promise]int{}
	for _, b := range breaks {
		count[b.Promise]++
	}
	best := 0
	var out []string
	for _, b := range breaks {
		if count[b.Promise] > best {
			best = count[b.Promise]
			out = []string{b.Message}
		}
	}
	return strings.Join(out, " ")
}
