package horizon

import (
	"fmt"
	"hash/fnv"
	"math"
	"math/rand/v2"
	"slices"
	"sort"
	"strings"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
)

// Grow raises the land under a drawn horizon. It is a pure function: the same
// document, analyses and seed give the same path.
//
// The stroke is the only opinion about shape. Its length is the song's length,
// its height how many parts play and how far along their Bloom they are, its
// density how busy they are. The pinned moment plays exactly as it was made,
// and is not heard whole before it arrives. Every block is checked against the
// craft floor before it is kept, and locked blocks are copied untouched.

// GrowResult is a grown path and what there is to say about it.
type GrowResult struct {
	Path  Path     `json:"path"`
	Pin   *Pin     `json:"pin"`
	Plots []Plot   `json:"plots"`
	Notes []string `json:"notes"`
}

const (
	minBars    = 8
	maxBars    = 512
	pinBars    = 8
	longPart   = 17 // bars: longer than this, a part is walked through, not looped
	maxStretch = 32 // bars: one grabbable stretch
)

type kind int

const (
	kBed kind = iota
	kTexture
	kBeat
	kBass
	kSung
	kLead
	kSpice // one-shots and FX
)

func kindOf(p Part) kind {
	switch {
	case p.Bars <= 0 || p.Role == arrange.RoleOneShot || p.Role == arrange.RoleFX:
		return kSpice
	case p.Role == arrange.RoleDrums:
		return kBeat
	case p.Role == arrange.RoleBass:
		return kBass
	case p.Role == arrange.RoleLeadVocal || p.Role == arrange.RoleBackingVocal:
		return kSung
	case p.Role == arrange.RoleLead:
		return kLead
	case p.Role == arrange.RoleTexture:
		return kTexture
	}
	return kBed
}

// appeal is how much a kind of part wants to play at a height.
func appeal(k kind, h float64) float64 {
	switch k {
	case kBed:
		return 1.05 - 0.2*h
	case kTexture:
		return 0.95 - 0.75*h
	case kBeat:
		return 0.2 + 0.95*h
	case kBass:
		return 0.3 + 0.7*h
	case kSung:
		return 0.2 + 0.85*h
	case kLead:
		return 0.3 + 0.65*h
	}
	return 0
}

// star ranks which pinned part is held back until the pin.
func star(k kind) int {
	switch k {
	case kSung:
		return 5
	case kLead:
		return 4
	case kBed:
		return 3
	case kBeat:
		return 2
	case kBass:
		return 1
	}
	return 0
}

type voice struct {
	part  Part
	kind  kind
	index int
	// seconds of a one-shot, in bars.
	hit float64
}

type grower struct {
	doc    *Document
	seed   int64
	bars   float64
	ph     float64
	n      int
	h, d   []float64
	loops  []voice
	spice  []voice
	locked []arrange.Block
	held   map[string]bool // part IDs that are locked whole
	check  *floor.Checker
	notes  []string
	noted  map[string]bool

	pinAt   int // first phrase of the pin, -1 = none
	pinEnd  int
	pinSet  []int // indexes into loops
	star    int   // index into loops, -1
	present [][]bool
	banded  bool
	// swell is how much louder than usual the whole stems are, bar by bar of
	// the sound itself (dB).
	swell []float64
}

// rnd is a repeatable number in [0,1) for one decision.
func (g *grower) rnd(what ...any) float64 {
	h := fnv.New64a()
	fmt.Fprint(h, what...)
	return rand.New(rand.NewPCG(uint64(g.seed), h.Sum64())).Float64()
}

func (g *grower) note(format string, args ...any) {
	m := fmt.Sprintf(format, args...)
	if !g.noted[m] {
		g.noted[m] = true
		g.notes = append(g.notes, m)
	}
}

// strokeAt reads the horizon at a bar: straight between points, held outside.
func strokeAt(points []arrange.Point, bar float64) (float64, float64) {
	if len(points) == 0 {
		return 0.5, 0.5
	}
	if bar <= points[0].Bar {
		return points[0].Height, points[0].Density
	}
	for i := 1; i < len(points); i++ {
		if bar <= points[i].Bar {
			a, z := points[i-1], points[i]
			t := 1.0
			if z.Bar > a.Bar {
				t = (bar - a.Bar) / (z.Bar - a.Bar)
			}
			return a.Height + (z.Height-a.Height)*t, a.Density + (z.Density-a.Density)*t
		}
	}
	last := points[len(points)-1]
	return last.Height, last.Density
}

// SongBars is the length a stroke asks for: its end, in whole four-bar phrases.
func SongBars(points []arrange.Point) float64 {
	end := 0.0
	for _, p := range points {
		end = math.Max(end, p.Bar)
	}
	return math.Min(maxBars, math.Max(minBars, math.Round(end/4)*4))
}

func clamp(v, lo, hi float64) float64 { return math.Max(lo, math.Min(hi, v)) }

// Grow makes the path pathID again from the horizon. tracks are by part ID.
// Parts whose every block on the path is muted are left out; locked blocks and
// parts stay exactly as they are.
func Grow(doc Document, tracks map[string]*arrange.Track, pathID string, seed int64) GrowResult {
	old := PathByID(&doc, pathID)
	if old == nil {
		old = &Path{ID: pathID, Blocks: []arrange.Block{}}
	}
	out := Path{
		ID: old.ID, ParentID: old.ParentID, AtBar: 0, Kind: "drawn", Seed: seed,
		Blocks: []arrange.Block{}, Sections: []arrange.Section{}, Locked: append([]string{}, old.Locked...),
		Reason: "Grown from your stroke",
	}
	res := GrowResult{Path: out, Pin: doc.Pin, Plots: []Plot{}, Notes: []string{}}
	if len(doc.Horizon) == 0 {
		res.Path = *old
		return res
	}
	points := slices.Clone(doc.Horizon)
	sort.SliceStable(points, func(i, j int) bool { return points[i].Bar < points[j].Bar })

	g := &grower{doc: &doc, seed: seed, bars: SongBars(points), held: map[string]bool{}, noted: map[string]bool{}, pinAt: -1, star: -1}
	g.ph = 8
	if g.bars < 48 {
		g.ph = 4
	}
	together := len(doc.Parts) > 1 && len(doc.Parts[0].Friends) > 0
	if together && g.bars >= 32 {
		g.ph = 8
	}
	g.n = int(math.Ceil(g.bars / g.ph))
	for i := range g.n {
		from := float64(i) * g.ph
		to := math.Min(g.bars, from+g.ph)
		var h, d float64
		const samples = 16
		for s := range samples {
			x, y := strokeAt(points, from+(to-from)*(float64(s)+0.5)/samples)
			h, d = h+x, d+y
		}
		g.h, g.d = append(g.h, clamp(h/samples, 0, 1)), append(g.d, clamp(d/samples, 0, 1))
	}

	// What stays: locked blocks, and locked parts with all their blocks.
	was := BlocksOf(&doc, pathID)
	muted := map[string]int{}
	sounding := map[string]int{}
	for _, b := range was {
		if slices.Contains(old.Locked, b.ID) || slices.Contains(old.Locked, b.Source) {
			g.locked = append(g.locked, b)
			g.bars = math.Max(g.bars, b.Bar+b.Bars)
		}
		if b.Muted {
			muted[b.Source]++
		} else {
			sounding[b.Source]++
		}
	}
	for _, id := range old.Locked {
		g.held[id] = true
	}

	bySource := map[string]*arrange.Track{}
	for i, p := range doc.Parts {
		t := tracks[p.ID]
		bySource[p.ID] = t
		if g.held[p.ID] || (muted[p.ID] > 0 && sounding[p.ID] == 0) {
			continue
		}
		v := voice{part: p, kind: kindOf(p), index: i}
		if v.kind == kSpice {
			sec := 1.0
			if t != nil && t.DurationMs > 0 {
				sec = t.DurationMs / 1000
			}
			v.hit = math.Max(0.25, math.Ceil(sec*math.Max(40, doc.TempoBPM)/240*4)/4)
			g.spice = append(g.spice, v)
		} else {
			g.loops = append(g.loops, v)
		}
	}
	score := ScoreOf(&doc)
	score.Bars = g.bars
	score.Blocks = nil
	g.check = floor.NewChecker(score, bySource)

	g.placePin()
	g.choose()
	if g.banded = g.band(); g.banded {
		g.layers(loudness(bySource))
		g.swell = swell(g.loops, bySource)
	}
	blocks := g.build(points)
	g.hits(&blocks)

	res.Path.Bars = g.bars
	res.Path.Blocks = append(append([]arrange.Block{}, g.locked...), blocks...)
	sort.SliceStable(res.Path.Blocks, func(i, j int) bool { return res.Path.Blocks[i].Bar < res.Path.Blocks[j].Bar })
	g.silent(res.Path.Blocks)
	res.Path.Sections = g.sections()
	res.Plots = g.plots(res.Path.Blocks)
	res.Notes = append(res.Notes, g.notes...)
	if g.pinAt >= 0 && doc.Pin != nil {
		pin := *doc.Pin
		pin.Bar = float64(g.pinAt) * g.ph
		if pin.Bars <= 0 {
			pin.Bars = pinBars
		}
		res.Pin = &pin
	}
	return res
}

// placePin puts the loved moment where you left it, or on the stroke's summit.
func (g *grower) placePin() {
	pin := g.doc.Pin
	if pin == nil {
		return
	}
	length := pin.Bars
	if length <= 0 {
		length = pinBars
	}
	span := max(1, int(math.Round(length/g.ph)))
	span = min(span, g.n)
	at := -1
	if pin.Bar >= 0 && pin.Bar < g.bars {
		at = int(math.Round(pin.Bar / g.ph))
	} else {
		best := -1.0
		for i := 0; i+span <= g.n; i++ {
			v := 0.0
			for k := range span {
				v += g.h[i+k]
			}
			// A flat line has no summit: then not the very first phrase.
			if i > 0 {
				v += 0.001
			}
			if v > best+1e-9 {
				best, at = v, i
			}
		}
	}
	g.pinAt = max(0, min(at, g.n-span))
	g.pinEnd = g.pinAt + span
	for i, v := range g.loops {
		if slices.Contains(pin.Parts, v.part.ID) {
			g.pinSet = append(g.pinSet, i)
		}
	}
	if len(g.pinSet) > 1 {
		g.star = slices.MaxFunc(g.pinSet, func(a, b int) int { return star(g.loops[a].kind) - star(g.loops[b].kind) })
	}
}

func (g *grower) phraseBlock(v voice, i int) arrange.Block {
	from := float64(i) * g.ph
	b := arrange.Block{
		ID: fmt.Sprintf("try-%s-%d", v.part.ID, i), Source: v.part.ID, Bar: from, Bars: math.Min(g.ph, g.bars-from), Loop: true,
	}
	b.Offset = g.offset(v, from)
	return b
}

// offset walks through long sounds instead of starting them again each time.
func (g *grower) offset(v voice, bar float64) float64 {
	if v.part.Bars < longPart {
		return 0
	}
	usable := math.Floor(v.part.Bars/g.ph) * g.ph
	return math.Mod(math.Floor(bar/g.ph)*g.ph, usable)
}

// fits says whether a part may play in phrase i beside the ones chosen.
func (g *grower) fits(v voice, i int, with []arrange.Block) bool {
	blocks := append(append([]arrange.Block{}, g.locked...), with...)
	b := g.phraseBlock(v, i)
	if _, ok := g.legalize(blocks, b, float64(i)*g.ph, float64(i)*g.ph+b.Bars); ok {
		return true
	}
	return false
}

// choose decides which parts play in each phrase.
func (g *grower) choose() {
	n := len(g.loops)
	g.present = make([][]bool, g.n)
	for i := range g.n {
		g.present[i] = make([]bool, n)
	}
	if n == 0 {
		return
	}
	broke := map[int]bool{}
	// Phrases each part has sat out: the longer, the more it is owed, so a
	// stroke that never climbs high still hears everyone.
	rest := make([]int, n)
	for i := range g.n {
		h := g.h[i]
		pinned := g.pinAt >= 0 && i >= g.pinAt && i < g.pinEnd
		want := 1 + int(math.Round(math.Pow(h, 0.9)*float64(n-1)+(g.d[i]-0.5)*0.9))
		want = max(1, min(want, n))
		// The phrase before the pin leaves room for it to be heard arriving.
		if g.pinAt > 0 && i == g.pinAt-1 && len(g.pinSet) > 1 && g.h[g.pinAt] > h+0.03 {
			want = min(want, len(g.pinSet)-1)
		}
		type cand struct {
			i     int
			score float64
		}
		cands := make([]cand, 0, n)
		for k, v := range g.loops {
			s := appeal(v.kind, h)
			// The same choice holds for two phrases, so the set moves slowly.
			s += 0.3 * g.rnd("pick", v.part.ID, i/2)
			if i > 0 && g.present[i-1][k] {
				s += 0.35
			}
			for j := range g.loops {
				if g.present[i][j] && slices.Contains(v.part.Friends, g.loops[j].part.ID) {
					s += 0.25
				}
			}
			s += math.Min(0.07*float64(rest[k]), 0.6)
			if pinned && slices.Contains(g.pinSet, k) {
				s += 10
			}
			if !pinned && k == g.star && i < g.pinAt {
				s -= 0.7
			}
			cands = append(cands, cand{k, s})
		}
		sort.SliceStable(cands, func(a, b int) bool { return cands[a].score > cands[b].score })
		if pinned && len(g.pinSet) > 0 {
			want = len(g.pinSet)
		}
		var chosen []arrange.Block
		count := 0
		for _, c := range cands {
			if count >= want {
				break
			}
			v := g.loops[c.i]
			if !g.fits(v, i, chosen) {
				broke[c.i] = true
				continue
			}
			g.present[i][c.i] = true
			chosen = append(chosen, g.phraseBlock(v, i))
			count++
		}
		for k := range rest {
			if g.present[i][k] {
				rest[k] = 0
			} else {
				rest[k]++
			}
		}
	}
	for k := range g.loops {
		if !broke[k] {
			continue
		}
		used := false
		for i := range g.n {
			used = used || g.present[i][k]
		}
		if !used {
			g.note("%s", g.why(g.loops[k]))
		}
	}
}

// silent notes every loop that ended up nowhere and hasn't been explained: a
// sound never goes missing from a song without a word.
func (g *grower) silent(blocks []arrange.Block) {
	for _, v := range g.loops {
		if slices.ContainsFunc(blocks, func(b arrange.Block) bool { return b.Source == v.part.ID }) {
			continue
		}
		if !slices.ContainsFunc(g.notes, func(n string) bool { return strings.Contains(n, "“"+v.part.Name+"”") }) {
			g.note("“%s” never found room beside the others, so it was left out.", v.part.Name)
		}
	}
}

// why says what stops a part from ever playing.
func (g *grower) why(v voice) string {
	b := g.phraseBlock(v, 0)
	breaks := g.check.Check([]arrange.Block{b})
	if len(breaks) > 0 {
		return breaks[0].Message
	}
	return fmt.Sprintf("“%s” never found room beside the others, so it was left out.", v.part.Name)
}

// legalize tries a block as it is, then gentler versions, inside [lo, hi].
func (g *grower) legalize(others []arrange.Block, b arrange.Block, lo, hi float64) (arrange.Block, bool) {
	try := func(c arrange.Block) bool {
		set := append(append([]arrange.Block{}, others...), c)
		return g.check.Legal(set, len(set)-1)
	}
	if try(b) {
		return b, true
	}
	plain := b
	plain.Moves = []arrange.Move{}
	if try(plain) {
		return plain, true
	}
	// Cuts that fall in a word are moved to a breath.
	for _, ds := range []float64{0, -0.25, 0.25, -0.5, 0.5, -1, 1, -2, 2} {
		for _, de := range []float64{0, -0.25, 0.25, -0.5, 0.5, -1, 1, -2, 2} {
			c := plain
			start := math.Max(lo, b.Bar+ds)
			end := math.Min(hi, b.Bar+b.Bars+de)
			if end-start < 2 {
				continue
			}
			c.Offset = b.Offset + start - b.Bar
			if c.Offset < 0 || (ds != 0 && b.Loop && b.Offset == 0) {
				c.Offset = 0
			}
			c.Bar, c.Bars = start, end-start
			if try(c) {
				return c, true
			}
		}
	}
	return b, false
}

// dial is where a part stands on its Bloom dial at a height.
func (g *grower) dial(v voice, h, d float64) float64 {
	x := 1 + 2.7*h
	switch v.kind {
	case kBeat:
		if d < 0.3 {
			x -= 0.9
		}
		x = clamp(x, 1, 3.7)
	case kSung:
		x = clamp(x, 2.3, 3.2) // words stay whole
	case kBass:
		x = clamp(x, 1.6, 3.5)
	default:
		x = clamp(x, 0.4, 3.8)
	}
	return x
}

type segment struct {
	from, to float64
	stage    arrange.Stage
}

// runs is where one part plays, phrase by phrase, with its entries, exits and
// the few places it becomes something else.
func (g *grower) runs(k int) []segment {
	v := g.loops[k]
	few := len(g.loops) <= 2
	var out []segment
	add := func(from, to float64, stage arrange.Stage) {
		if to-from < 1 {
			return
		}
		if n := len(out); n > 0 && out[n-1].stage == stage && math.Abs(out[n-1].to-from) < 1e-9 {
			out[n-1].to = to
			return
		}
		out = append(out, segment{from, to, stage})
	}
	others := func(i int) int {
		c := 0
		for j, on := range g.present[i] {
			if on && j != k {
				c++
			}
		}
		return c
	}
	for i := range g.n {
		if !g.present[i][k] {
			continue
		}
		from := float64(i) * g.ph
		to := math.Min(g.bars, from+g.ph)
		pinned := g.pinAt >= 0 && i >= g.pinAt && i < g.pinEnd
		// Not everything arrives or leaves on the same line.
		if !pinned && !g.banded && v.kind != kBeat && g.ph >= 8 && others(i) > 0 {
			if (i == 0 || !g.present[i-1][k]) && i > 0 && g.rnd("late", v.part.ID, i) < 0.3 {
				from += g.ph / 2
			} else if i+1 < g.n && !g.present[i+1][k] && g.rnd("early", v.part.ID, i) < 0.25 {
				to -= g.ph / 2
			}
		}
		// With one or two sounds, change has to come from the sounds themselves.
		if few && !g.banded && !pinned && v.part.Bars < longPart && i > 0 && i < g.n-1 && (v.kind == kBed || v.kind == kTexture || v.kind == kLead) &&
			(i%3 == 2 || g.rnd("odd", v.part.ID, i) < 0.15) {
			stages := []arrange.Stage{arrange.StagePressed, arrange.StageRoots, arrange.StageGoneToSeed}
			s := stages[(i/3+int(g.rnd("stage", v.part.ID)*3))%3]
			mid := from + math.Floor((to-from)/2)
			add(from, mid, "")
			add(mid, to, s)
			continue
		}
		add(from, to, "")
	}
	return out
}

func (g *grower) phraseOf(bar float64) int { return max(0, min(g.n-1, int(bar/g.ph+1e-9))) }

// gainAt is the level the height asks for, in dB. A sound on its own has no
// company to leave or join, so its level has to travel further.
func (g *grower) gainAt(points []arrange.Point, bar float64) float64 {
	h, _ := strokeAt(points, bar)
	slope, floor := 7.0, -5.0
	if len(g.loops) == 1 {
		slope, floor = 13, -9
	}
	return math.Round(clamp((h-0.75)*slope, floor, 0)*10) / 10
}

// curves samples Bloom and level every half phrase across a block.
func (g *grower) curves(v voice, points []arrange.Point, b *arrange.Block) {
	step := g.ph / 2
	few := len(g.loops) <= 2 && !g.banded
	at := []float64{0}
	for x := math.Floor(b.Bar/step+1) * step; x < b.Bar+b.Bars-1e-9; x += step {
		at = append(at, x-b.Bar)
	}
	at = append(at, b.Bars)
	pinFrom, pinTo := -1.0, -1.0
	if g.pinAt >= 0 {
		pinFrom, pinTo = float64(g.pinAt)*g.ph, float64(g.pinEnd)*g.ph
	}
	var bloom, gain []arrange.CurvePoint
	flatB, flatG := true, true
	for _, a := range at {
		bar := b.Bar + a
		h, d := strokeAt(points, math.Min(bar, g.bars-0.01))
		x := g.dial(v, h, d)
		slot := int(math.Round(bar / step))
		switch {
		case few:
			// Up, then down: one sound has to travel to stay interesting.
			// Alone, it also takes the whole dial: low ground is nearly a
			// seed, high ground overgrown.
			if len(g.loops) == 1 && v.kind != kBeat && v.kind != kSung && v.kind != kBass {
				x = clamp(0.3+3.7*h, 0.3, 4)
			}
			swing := 0.35 + g.rnd("breathe", v.part.ID, slot)
			if (slot+v.index)%2 == 0 {
				swing = -swing
			}
			x += swing
		case slot%2 == 1:
			x += 0.6 * (g.rnd("breathe", v.part.ID, slot) - 0.5)
		}
		x = clamp(x, 0, 4)
		if bar < pinFrom {
			x = math.Min(x, 3) // nothing overgrows before the moment it's for
		}
		db := g.gainAt(points, bar)
		if v.part.Bars >= longPart {
			x = arrange.DialBloom
			db = bandGain(h)
		}
		if g.banded {
			// Level follows the stroke; Bloom stays near the sound as made.
			x = clamp(x, 2.4, 3.5)
			// A whole stem has its own life, and growing stages of four
			// minutes costs gigabytes: it plays as it was made.
			if v.part.Bars >= longPart {
				x = arrange.DialBloom
			}
			db = bandGain(h)
		}
		if pinFrom >= 0 && bar >= pinFrom && bar <= pinTo && b.Bar < pinTo && b.Bar+b.Bars > pinFrom {
			x, db = arrange.DialBloom, 0 // exactly as you pinned it
		}
		if g.banded && v.part.Bars >= longPart {
			// A song has its own quiet and loud stretches: even them out, so
			// what you hear is your line.
			db = math.Round((db-g.swellAt(b.Offset+a))*10) / 10
		}
		x = math.Round(x*20) / 20
		if x != arrange.DialBloom {
			flatB = false
		}
		if db != 0 {
			flatG = false
		}
		bloom = append(bloom, arrange.CurvePoint{At: a, V: x})
		gain = append(gain, arrange.CurvePoint{At: a, V: db})
	}
	if !flatB && b.Stage == "" && !v.part.LeaveAs && v.part.Bars < longPart {
		b.Bloom = bloom
	}
	if !flatG {
		b.Gain = gain
	}
}

// build turns the runs into blocks, adds the small moves at the joins, and
// keeps only what the craft floor allows.
func (g *grower) build(points []arrange.Point) []arrange.Block {
	var blocks []arrange.Block
	// Parts that hold the others up are checked first, so they are the ones kept.
	order := make([]int, len(g.loops))
	for i := range order {
		order[i] = i
	}
	sort.SliceStable(order, func(a, b int) bool { return appeal(g.loops[order[a]].kind, 0.6) > appeal(g.loops[order[b]].kind, 0.6) })
	for _, k := range order {
		v := g.loops[k]
		n := 0
		for _, seg := range g.runs(k) {
			// Long stretches are cut where the loop comes round, so they can be grabbed.
			step := math.Inf(1)
			if v.part.Bars > 0 && math.Mod(maxStretch, v.part.Bars) < 1e-6 {
				step = maxStretch
			}
			for from := seg.from; from < seg.to-1e-9; from += step {
				to := math.Min(seg.to, from+step)
				b := arrange.Block{
					ID: fmt.Sprintf("g%d-%s-%d", g.seed, v.part.ID, n), Source: v.part.ID, Bar: from, Bars: to - from, Loop: true,
					Offset: g.offset(v, from), Stage: seg.stage, Seed: g.seed + int64(n),
					Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{},
					Effects: []arrange.EffectUse{}, OnPurpose: []arrange.Promise{},
				}
				if v.part.LeaveAs {
					b.Stage = ""
				}
				g.curves(v, points, &b)
				if !v.part.LeaveAs {
					g.moves(v, &b)
				}
				g.edges(&b)
				lo, hi := from, to
				kept, ok := g.legalize(append(append([]arrange.Block{}, g.locked...), blocks...), b, lo, hi)
				if !ok && g.banded && v.kind == kSung {
					kept, ok = g.breathe(append(append([]arrange.Block{}, g.locked...), blocks...), b)
				}
				if !ok || g.covered(kept) {
					continue
				}
				blocks = append(blocks, kept)
				n++
			}
		}
	}
	return blocks
}

// covered says a locked block of the same part already sits there.
func (g *grower) covered(b arrange.Block) bool {
	for _, l := range g.locked {
		if l.Source == b.Source && b.Bar < l.Bar+l.Bars-1e-9 && b.Bar+b.Bars > l.Bar+1e-9 {
			return true
		}
	}
	return false
}

// edges fade the song's own beginning and end when the stroke starts or ends low.
func (g *grower) edges(b *arrange.Block) {
	points := g.doc.Horizon
	if h, _ := strokeAt(points, 0); b.Bar < 1e-9 && h < 0.3 {
		b.FadeIn = math.Min(2, b.Bars/2)
	}
	if h, _ := strokeAt(points, g.bars); b.Bar+b.Bars > g.bars-1e-9 && h < 0.45 {
		b.FadeOut = math.Min(4, b.Bars/2)
	}
}

// moves are what happens at the joins: a breath before a rise, an echo over a
// fall, a swell into the pin.
func (g *grower) moves(v voice, b *arrange.Block) {
	add := func(kind arrange.MoveKind, at, bars, amount float64, params map[string]float64) {
		if params == nil {
			params = map[string]float64{}
		}
		b.Moves = append(b.Moves, arrange.Move{
			ID: fmt.Sprintf("%s-%d", kind, len(b.Moves)), Kind: kind, At: at, Bars: bars, Amount: amount, Params: params, Seed: g.seed,
		})
	}
	end := b.Bar + b.Bars
	for i := 1; i < g.n; i++ {
		edge := float64(i) * g.ph
		rise := g.h[i] - g.h[i-1]
		pin := i == g.pinAt
		// Only joins this block reaches or starts on.
		if edge <= b.Bar+1e-9 || edge > end+1e-9 {
			if pin && math.Abs(edge-b.Bar) < 1e-9 && g.star >= 0 && g.loops[g.star].part.ID == v.part.ID {
				add(arrange.MoveReverseTail, 0, 1, 0.55, nil)
			}
			continue
		}
		at := edge - b.Bar
		switch {
		case v.kind == kBeat && (rise > 0.12 || (pin && rise > 0.05)):
			if g.d[i-1] > 0.7 && g.rnd("stutter", i) < 0.6 {
				add(arrange.MoveStutter, at-0.5, 0.5, 1, map[string]float64{"div": 8})
			} else {
				add(arrange.MoveDropOut, at-0.25, 0.25, 1, nil)
			}
		case (v.kind == kBed || v.kind == kTexture) && rise > 0.18 && at >= 2:
			add(arrange.MoveFilterBuild, at-2, 2, 0.9, map[string]float64{"from": 0.18, "to": 0.5})
		case (v.kind == kSung || v.kind == kLead) && rise < -0.18 && math.Abs(edge-end) < 1e-9:
			add(arrange.MoveEchoOut, at-1, 1, 0.6, nil)
		case v.kind == kBass && pin && rise > 0.15:
			add(arrange.MoveDropOut, at-0.25, 0.25, 1, nil)
		}
	}
	// A busy, high stretch gets a chopped bar now and then.
	if v.kind == kBeat || v.kind == kLead {
		for i := g.phraseOf(b.Bar); i < g.n && float64(i+1)*g.ph <= end+1e-9; i++ {
			pinned := i >= g.pinAt && i < g.pinEnd && g.pinAt >= 0
			if !pinned && float64(i)*g.ph >= b.Bar && g.d[i] > 0.72 && g.rnd("chop", v.part.ID, i) < 0.35 {
				add(arrange.MoveChop, float64(i+1)*g.ph-b.Bar-1, 1, 0.6, map[string]float64{"div": 8})
			}
		}
	}
}

// hits places the one-shots: on the pin, and where the land rises sharply.
func (g *grower) hits(blocks *[]arrange.Block) {
	if len(g.spice) == 0 {
		return
	}
	var at []float64
	if g.pinAt >= 0 {
		at = append(at, float64(g.pinAt)*g.ph)
	}
	for i := 1; i < g.n; i++ {
		if g.h[i]-g.h[i-1] > 0.15 && i != g.pinAt {
			at = append(at, float64(i)*g.ph)
		}
	}
	if len(at) == 0 {
		at = []float64{0}
	}
	sort.Float64s(at)
	for n, bar := range at {
		v := g.spice[n%len(g.spice)]
		b := arrange.Block{
			ID: fmt.Sprintf("g%d-%s-%d", g.seed, v.part.ID, n), Source: v.part.ID, Bar: bar, Bars: math.Min(v.hit, g.bars-bar),
			Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{},
			Effects: []arrange.EffectUse{}, OnPurpose: []arrange.Promise{}, Seed: g.seed,
		}
		others := append(append([]arrange.Block{}, g.locked...), *blocks...)
		if kept, ok := g.legalize(others, b, bar, bar+b.Bars); ok && !g.covered(kept) && b.Bars > 0 {
			*blocks = append(*blocks, kept)
		}
	}
}

// sections name stretches of the song for the scroll and the session sheet.
func (g *grower) sections() []arrange.Section {
	out := []arrange.Section{}
	for i := range g.n {
		name := "Low ground"
		h := g.h[i]
		var next float64 = h
		if i+1 < g.n {
			next = g.h[i+1]
		}
		switch {
		case g.pinAt >= 0 && i >= g.pinAt && i < g.pinEnd:
			name = "The gold bit"
		case i == 0:
			name = "Way in"
		case i == g.n-1:
			name = "Way out"
		case next-h > 0.1:
			name = "Climbing"
		case g.h[i-1]-h > 0.1:
			name = "Going down"
		case h > 0.66:
			name = "High ground"
		case h > 0.36:
			name = "Open country"
		}
		from := float64(i) * g.ph
		bars := math.Min(g.ph, g.bars-from)
		if n := len(out); n > 0 && out[n-1].Name == name {
			out[n-1].Bars += bars
			continue
		}
		out = append(out, arrange.Section{ID: fmt.Sprintf("s%d", i), Name: name, Bar: from, Bars: bars})
	}
	return out
}

// plots are the places with no sound yet, each with a note about the sound that
// would live there.
func (g *grower) plots(blocks []arrange.Block) []Plot {
	out := []Plot{}
	type want struct {
		role  arrange.Role
		words string
	}
	var last want
	for i := range g.n {
		from := float64(i) * g.ph
		to := math.Min(g.bars, from+g.ph)
		filled := false
		for _, b := range blocks {
			filled = filled || (!b.Muted && b.Bar < to-1e-9 && b.Bar+b.Bars > from+1e-9)
		}
		if filled {
			last = want{}
			continue
		}
		h, d := g.h[i], g.d[i]
		w := want{}
		switch {
		case h < 0.3:
			w.role, w.words = arrange.RoleTexture, "something held, nothing below 200 Hz"
		case h < 0.55:
			w.role, w.words = arrange.RoleMusic, "chords or a figure, nothing below 120 Hz"
		case h < 0.75:
			w.role, w.words = arrange.RoleLead, "a melody with room around it"
		default:
			w.role, w.words = arrange.RoleDrums, "drums, the whole kit"
		}
		density := "steady"
		if d < 0.35 {
			density = "sparse"
		} else if d > 0.65 {
			density = "busy"
		}
		way := "level"
		var a, z float64
		a, _ = strokeAt(g.doc.Horizon, from)
		z, _ = strokeAt(g.doc.Horizon, to)
		if z-a > 0.08 {
			way = "rising"
		} else if a-z > 0.08 {
			way = "falling"
		}
		w.words = strings.Join([]string{density, w.words, way}, ", ")
		if n := len(out); n > 0 && w == last {
			out[n-1].Bars = to - out[n-1].Bar
			out[n-1].Note = plotNote(out[n-1].Bars, g.doc.Key, w.words)
			continue
		}
		last = w
		out = append(out, Plot{
			ID: fmt.Sprintf("plot%d", i), Bar: from, Bars: to - from, Key: g.doc.Key, Role: w.role, Note: plotNote(to-from, g.doc.Key, w.words),
		})
	}
	return out
}

func plotNote(bars float64, key, words string) string {
	parts := []string{fmt.Sprintf("%g bars", bars)}
	if key != "" {
		parts = append(parts, key)
	}
	return strings.Join(append(parts, words), ", ") + "."
}
