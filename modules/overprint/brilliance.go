package overprint

// Brilliance: ideas about an arrangement that don't occur to people, because
// finding where they would sound beautiful means listening to every bar of
// every song against every other at once. Each idea is a principle (a canon,
// a mirror, a wormhole) and a search: thousands of places are tried and only
// the ones where the notes agree are used.
//
// It works on the blocks of a print each time it is heard, and changes none of
// them on the sheet, so every slider can go back to nothing.

import (
	"encoding/json"
	"fmt"
	"hash/fnv"
	"math"
	"math/bits"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"unicode"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// Brilliance is what is asked of it.
type Brilliance struct {
	Off  bool  `json:"off"`
	Seed int64 `json:"seed"`
	// Amount is how far to go with all of it, 0 (as arranged) to 2 (insanity).
	Amount float64            `json:"amount"`
	Set    map[string]float64 `json:"set"` // by GeniusKind ID, 0..1
}

// GeniusKind is one principle.
type GeniusKind struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Line string `json:"line"`
}

// The principles, in the order they are laid.
const (
	geMirror  = "mirror"
	geTwice   = "never-twice"
	geWorm    = "wormholes"
	geDrift   = "drift"
	geFive    = "five-on-four"
	gePossess = "possessed"
	geCanon   = "canon"
	geShadow  = "shadow"
	geDuet    = "duet"
	geHole    = "the-hole"
	geMark    = "br-"
)

// GeniusKinds are the principles on offer.
var GeniusKinds = []GeniusKind{
	{geWorm, "Wormholes", "for a bar, two songs have exactly the same notes. It goes in through one and out through the other"},
	{geDuet, "Impossible duet", "singers who never met finish each other’s rhymes and tunes"},
	{geCanon, "Canon", "the voice chases itself, at the one distance where every note agrees"},
	{geShadow, "Shadow", "the same melody underneath, twice as slow and an octave down"},
	{gePossess, "Possessed drums", "the drummer stops playing and the singer’s syllables hit the drums instead"},
	{geDrift, "Drift", "two copies of one bar slip apart an eighth at a time until they meet again"},
	{geFive, "Five on four", "a beat in five runs under the four. They land together every fifth bar"},
	{geTwice, "Never twice", "two bands trade half bars in an order that never repeats and always comes out even"},
	{geMirror, "Mirror", "the second half is the first half walking home backwards"},
	{geHole, "The hole", "where the biggest moment should be, there is one voice and nothing else"},
}

// geniusOf is how much of a principle a print gets.
func geniusOf(p Print, id string) float64 {
	if p.Brilliance == nil || p.Brilliance.Off {
		return 0
	}
	v := p.Brilliance.Set[id] * p.Brilliance.Amount
	if math.IsNaN(v) {
		return 0
	}
	return math.Max(0, math.Min(1, v))
}

type hue [12]float64

type genius struct {
	doc   Document
	p     Print
	look  Lookup
	rng   *rand.Rand
	secs  []arrange.Section
	role  map[string]arrange.Role
	group map[string]string
	lanes map[string]*lane
	ids   []string         // the lanes, in order
	bars  map[string][]hue // a lane's harmony bar by bar, as it is tuned here
	marks []Mark
	n     int
	busy  map[string]int // section → ideas in it
}

var (
	geniusMu   sync.Mutex
	geniusKept = map[uint64]geniusDone{}
)

type geniusDone struct {
	blocks []arrange.Block
	marks  []Mark
}

// brilliant is a print with its ideas laid, and where they are.
func brilliant(doc Document, p Print, look Lookup) (Print, []Mark) {
	if p.Brilliance == nil || p.Brilliance.Off || p.BPM <= 0 || len(p.Blocks) == 0 {
		return p, nil
	}
	some := false
	for _, k := range GeniusKinds {
		some = some || geniusOf(p, k.ID) >= 0.01
	}
	if !some {
		return p, nil
	}
	g := newGenius(doc, p, look)
	// the same print is asked for many times between two edits
	h := fnv.New64a()
	known := 0
	for _, l := range g.lanes {
		known += len(l.track.Sung) + len(l.track.Chroma)
	}
	_ = json.NewEncoder(h).Encode([]any{p.Blocks, p.Sections, p.Shifts, p.BPM, p.Brilliance, doc.Groups, known})
	key := h.Sum64()
	geniusMu.Lock()
	done, ok := geniusKept[key]
	geniusMu.Unlock()
	if !ok {
		g.run()
		done = geniusDone{g.p.Blocks, g.marks}
		geniusMu.Lock()
		if len(geniusKept) > 24 {
			clear(geniusKept)
		}
		geniusKept[key] = done
		geniusMu.Unlock()
	}
	p.Blocks = slices.Clone(done.blocks)
	return p, done.marks
}

func newGenius(doc Document, p Print, look Lookup) *genius {
	g := &genius{doc: doc, p: p, look: look, rng: rand.New(rand.NewPCG(uint64(p.Brilliance.Seed), 0xb1a57)), role: map[string]arrange.Role{}, group: map[string]string{}, lanes: map[string]*lane{}, bars: map[string][]hue{}, busy: map[string]int{}}
	g.p.Blocks = slices.Clone(p.Blocks)
	g.secs = (&desk{p: p}).sections()
	for _, x := range doc.Groups {
		if x.HitsOnly || x.Grid.BPM <= 0 {
			continue
		}
		for _, t := range x.Tracks {
			l, err := readLane(doc, t.ID, p.BPM, look)
			if err != nil {
				continue
			}
			// a voice that has been read has its words with it
			g.lanes[t.ID], g.role[t.ID], g.group[t.ID] = l, t.Role, x.ID
			g.ids = append(g.ids, t.ID)
		}
	}
	return g
}

func (g *genius) run() {
	for _, k := range []struct {
		id string
		do func(v float64)
	}{
		{geMirror, g.mirror}, {geTwice, g.neverTwice}, {geWorm, g.wormholes}, {geDrift, g.drift}, {geFive, g.five},
		{gePossess, g.possess}, {geCanon, g.canon}, {geShadow, g.shadow}, {geDuet, g.duet}, {geHole, g.hole},
	} {
		if v := geniusOf(g.p, k.id); v >= 0.01 && len(g.secs) > 0 {
			k.do(v)
		}
	}
	g.p.Blocks = slices.DeleteFunc(g.p.Blocks, func(b arrange.Block) bool { return b.Bars < 0.02 })
}

// ---------- what is heard where ----------

func (g *genius) part(source string) string {
	r, ok := g.role[source]
	if !ok {
		return ""
	}
	if r == arrange.RoleFullMix || r == arrange.RoleInstrumental {
		return "whole"
	}
	return partOfRole(r)
}

// hues are a lane's notes bar by bar, moved as its song is on this print, each
// bar as long as the next.
func (g *genius) hues(id string) []hue {
	if h, ok := g.bars[id]; ok {
		return h
	}
	l := g.lanes[id]
	if l == nil {
		return nil
	}
	by := 0
	if g.role[id] != arrange.RoleDrums {
		by = int(math.Round(shiftFor(g.p, g.group[id])))
	}
	out := make([]hue, int(l.length)+1)
	for beat, c := range l.track.Chroma {
		b := beat / 4
		if b >= len(out) {
			break
		}
		for pc, v := range c {
			if pc < 12 {
				out[b][((pc+by)%12+12)%12] += float64(v)
			}
		}
	}
	for b := range out {
		sum := 0.0
		for _, v := range out[b] {
			sum += v * v
		}
		if sum > 1e-9 {
			for pc := range out[b] {
				out[b][pc] /= math.Sqrt(sum)
			}
		}
	}
	g.bars[id] = out
	return out
}

func (g *genius) hueAt(id string, bar float64) hue {
	h := g.hues(id)
	if i := int(math.Floor(bar + 0.01)); i >= 0 && i < len(h) {
		return h[i]
	}
	return hue{}
}

// alike is how much two bars are the same notes, 0..1.
func alike(a, b hue) (v float64) {
	for i := range a {
		v += a[i] * b[i]
	}
	return v
}

// sits is how two notes so many semitones apart sound together.
var sits = [12]float64{1, -1, -0.15, 0.45, 0.6, 0.75, -0.6, 0.9, 0.5, 0.55, -0.1, -0.8}

// agree is how two bars sound on top of each other, about -1..1.
func agree(a, b hue) float64 {
	v, w := 0.0, 0.0
	for i, x := range a {
		if x < 0.15 {
			continue
		}
		for j, y := range b {
			if y < 0.15 {
				continue
			}
			v += x * y * sits[((j-i)%12+12)%12]
			w += x * y
		}
	}
	if w < 1e-6 {
		return 0
	}
	return v / w
}

// bed is everything pitched but the voices, at a bar of the print.
func (g *genius) bed(bar float64) (h hue) {
	for _, b := range g.p.Blocks {
		if p := g.part(b.Source); b.Muted || p != "music" && p != "bass" && p != "whole" || b.Bar > bar+0.01 || b.Bar+b.Bars < bar+0.5 {
			continue
		}
		x := g.hueAt(b.Source, reading(b, bar))
		for i := range h {
			h[i] += x[i]
		}
	}
	return h
}

// tune is what a voice sings in [from, to) of its own bars.
type sungNote struct {
	at, long float64 // bars
	pc       int
	w        float64
}

func (g *genius) tune(id string, from, to float64) (out []sungNote) {
	l := g.lanes[id]
	if l == nil {
		return nil
	}
	by := shiftFor(g.p, g.group[id])
	for _, n := range l.track.Notes {
		a := tracks.MsBar(l.grid, n.AtMs)
		if a < from-0.01 || a >= to {
			continue
		}
		z := tracks.MsBar(l.grid, n.AtMs+n.Ms)
		out = append(out, sungNote{a, math.Max(0.03, z-a), ((int(math.Round(n.Pitch+by)) % 12) + 12) % 12, math.Max(0.2, float64(n.Amt))})
	}
	return out
}

// chorus is how two lines sound together when the second starts later and runs
// at another speed; ok says enough of them overlaps to tell.
func chorus(a, b []sungNote, late, speed float64, up int) (v float64, ok bool) {
	sum, w := 0.0, 0.0
	for _, y := range b {
		s, e := late+y.at/speed, late+(y.at+y.long)/speed
		for _, x := range a {
			over := math.Min(e, x.at+x.long) - math.Max(s, x.at)
			if over <= 0 {
				continue
			}
			k := over * x.w * y.w
			sum += k * sits[((y.pc+up-x.pc)%12+12)%12]
			w += k
		}
	}
	return sum / math.Max(1e-6, w), w > 0.15
}

// onHarmony is how a line sits on what plays under it.
func (g *genius) onHarmony(line []sungNote, at, from, speed float64, up int) float64 {
	v, w := 0.0, 0.0
	for _, n := range line {
		h := g.bed(math.Floor(at + (n.at-from)/speed))
		for i, x := range h {
			if x > 0.15 {
				v += n.long * n.w * x * sits[((n.pc+up-i)%12+12)%12]
				w += n.long * n.w * x
			}
		}
	}
	return v / math.Max(1e-6, w)
}

// ---------- laying ----------

func (g *genius) mark(kind, source string, bar, bars float64) {
	g.marks = append(g.marks, Mark{Source: source, Bar: bar, Bars: bars, Twist: geMark + kind})
}

func (g *genius) add(kind string, b arrange.Block) *arrange.Block {
	g.n++
	b.ID = fmt.Sprintf("%s%s-%d", geMark, kind, g.n)
	b.Moves = slices.Clone(b.Moves)
	for k := range b.Moves { // the same every time it is worked out
		b.Moves[k].ID = fmt.Sprintf("%s-m%d", b.ID, k)
	}
	b.OnPurpose = []arrange.Promise{arrange.PromiseAll}
	b.Section = sectionAt(g.secs, b.Bar)
	g.p.Blocks = append(g.p.Blocks, b)
	g.mark(kind, b.Source, b.Bar, b.Bars)
	return &g.p.Blocks[len(g.p.Blocks)-1]
}

// hush silences what matches over [from, to).
func (g *genius) hush(kind string, from, to float64, match func(b arrange.Block) bool) (did bool) {
	for i := range g.p.Blocks {
		b := &g.p.Blocks[i]
		a, z := math.Max(from, b.Bar), math.Min(to, b.Bar+b.Bars)
		if b.Muted || z-a < 0.02 || !match(*b) {
			continue
		}
		g.n++
		b.Moves = append(slices.Clone(b.Moves), arrange.Move{ID: fmt.Sprintf("%s%s-%d", geMark, kind, g.n), Kind: arrange.MoveDropOut, At: a - b.Bar, Bars: z - a, Amount: 1, Params: map[string]float64{}, Seed: 1})
		b.OnPurpose = []arrange.Promise{arrange.PromiseAll}
		g.mark(kind, b.Source, a, z-a)
		did = true
	}
	return did
}

func (g *genius) playing(part string, bar float64) (arrange.Block, bool) {
	best, ok := arrange.Block{}, false
	for _, b := range g.p.Blocks {
		if !b.Muted && !strings.HasPrefix(b.ID, geMark) && g.part(b.Source) == part && b.Bar <= bar+0.01 && b.Bar+b.Bars > bar+0.05 && speedOf(b) == 1 && !b.Reverse && (!ok || b.GainDB > best.GainDB) {
			best, ok = b, true
		}
	}
	return best, ok
}

// pick chooses sections for an idea: a share of those that suit it, the ones
// with the fewest ideas in them first, so that they don't pile up.
func (g *genius) pick(v float64, suits func(i int, s arrange.Section) bool) (out []int) {
	var all []int
	for i, s := range g.secs {
		if suits(i, s) {
			all = append(all, i)
		}
	}
	if len(all) == 0 {
		return nil
	}
	g.rng.Shuffle(len(all), func(i, j int) { all[i], all[j] = all[j], all[i] })
	slices.SortStableFunc(all, func(i, j int) int { return g.busy[g.secs[i].ID] - g.busy[g.secs[j].ID] })
	n := max(1, int(math.Round(v*float64(len(all)))))
	most := 1 + int(math.Round(3*v))
	for _, i := range all[:n] {
		if g.busy[g.secs[i].ID] >= most && len(out) > 0 {
			continue
		}
		g.busy[g.secs[i].ID]++
		out = append(out, i)
	}
	slices.Sort(out)
	return out
}

func (g *genius) sings(s arrange.Section) (arrange.Block, bool) {
	for _, at := range []float64{0.25, 0.5, 0.1, 0.75} {
		if b, ok := g.playing("voice", s.Bar+at*s.Bars); ok {
			return b, true
		}
	}
	return arrange.Block{}, false
}

// ---------- the principles ----------

// wormholes: in the middle of a phrase the band becomes another band, at a bar
// where both have the same notes before, during and after.
func (g *genius) wormholes(v float64) {
	used := map[string]bool{}
	for _, i := range g.pick(v, func(_ int, s arrange.Section) bool { return s.Bars >= 6 }) {
		s := g.secs[i]
		times := 1
		if v > 0.6 && s.Bars >= 16 {
			times = 2
		}
		for t := range times {
			from := s.Bar + float64(t)*s.Bars/float64(times)
			a, ok := g.playing("music", from+1)
			if !ok {
				continue
			}
			long := 1.0
			if v > 0.35 {
				long = 2
			}
			if v > 0.85 {
				long = 4
			}
			var best struct {
				v       float64
				src     string
				at, off float64
			}
			end := math.Min(a.Bar+a.Bars, from+s.Bars/float64(times))
			for id, l := range g.lanes {
				if g.part(id) != "music" || g.group[id] == g.group[a.Source] || used[id+s.ID] {
					continue
				}
				for k := math.Max(from, a.Bar) + 1; k+long+0.9 < end; k++ {
					before, first, after := g.hueAt(a.Source, reading(a, k-1)), g.hueAt(a.Source, reading(a, k)), g.hueAt(a.Source, reading(a, k+long))
					for b := 1.0; b+long+1 < l.length; b++ {
						if !l.has(b) || !l.has(b+long-1) {
							continue
						}
						x := alike(before, g.hueAt(id, b-1)) + 1.2*alike(first, g.hueAt(id, b)) + alike(after, g.hueAt(id, b+long))
						// it goes through on the way to a downbeat
						if math.Mod(k-s.Bar+long, 4) == 0 {
							x += 0.12
						}
						if x > best.v || x == best.v && id < best.src {
							best.v, best.src, best.at, best.off = x, id, k, b
						}
					}
				}
			}
			if best.src == "" || best.v < 2.1 {
				continue
			}
			used[best.src+s.ID] = true
			other := g.group[best.src]
			g.hush(geWorm, best.at, best.at+long, func(b arrange.Block) bool {
				p := g.part(b.Source)
				return p == "music" || p == "bass" || p == "whole"
			})
			for _, id := range g.ids {
				l := g.lanes[id]
				if p := g.part(id); g.group[id] == other && (p == "music" || p == "bass") && l.share(best.off, int(long)) > 0 {
					g.add(geWorm, plainBlock(id, best.at, long, best.off, a.GainDB, ""))
				}
			}
		}
	}
}

// neverTwice: a second band takes over half bars by the Thue-Morse sequence.
func (g *genius) neverTwice(v float64) {
	for _, i := range g.pick(0.6*v, func(_ int, s arrange.Section) bool { _, ok := g.playing("music", s.Bar+1); return ok && s.Bars >= 4 }) {
		s := g.secs[i]
		a, _ := g.playing("music", s.Bar+1)
		n := int(math.Min(16, math.Min(s.Bars, a.Bar+a.Bars-s.Bar)))
		src, off := g.partner(a, s.Bar, n)
		if src == "" {
			continue
		}
		other := g.group[src]
		step := 0.5
		if v < 0.4 {
			step = 1
		}
		turns := int(float64(n) / step)
		for k := 0; k < turns; {
			on := func(k int) bool { return bits.OnesCount(uint(k))%2 == 1 }
			if !on(k) {
				k++
				continue
			}
			z := k
			for z < turns && on(z) {
				z++
			}
			from, to := s.Bar+float64(k)*step, s.Bar+float64(z)*step
			g.hush(geTwice, from, to, func(b arrange.Block) bool {
				return g.part(b.Source) == "music" && !strings.HasPrefix(b.ID, geMark+geTwice)
			})
			for _, id := range g.ids {
				if g.group[id] == other && g.part(id) == "music" {
					b := g.add(geTwice, plainBlock(id, from, to-from, off+from-s.Bar, a.GainDB, ""))
					b.FadeIn, b.FadeOut = 0.01, 0.02
				}
			}
			k = z
		}
	}
}

// partner is the stretch of another song's music that agrees best with a
// block's for n bars.
func (g *genius) partner(a arrange.Block, at float64, n int) (src string, off float64) {
	top := 0.35
	for _, id := range g.ids {
		l := g.lanes[id]
		if g.part(id) != "music" || g.group[id] == g.group[a.Source] {
			continue
		}
		for b := 0.0; b+float64(n) <= l.length; b += 2 {
			if l.share(b, n) < 0.9 {
				continue
			}
			v := 0.0
			for k := range n {
				x, y := g.hueAt(a.Source, reading(a, at+float64(k))), g.hueAt(id, b+float64(k))
				v += (alike(x, y) + 0.5*agree(x, y)) / float64(n)
			}
			if v > top {
				top, src, off = v, id, b
			}
		}
	}
	return src, off
}

// drift: a bar goes round twice at once, and one of them is always a little
// further on, until both are together again.
func (g *genius) drift(v float64) {
	for _, i := range g.pick(0.5*v, func(_ int, s arrange.Section) bool {
		_, ok := g.playing("music", s.Bar+s.Bars-7)
		return ok && s.Bars >= 8
	}) {
		s := g.secs[i]
		at := s.Bar + s.Bars - 8
		a, ok := g.playing("music", at+0.5)
		if !ok || a.Bar+a.Bars < at+7.9 {
			continue
		}
		// the bar that sounds best against itself moved
		off, top := reading(a, at), math.Inf(-1)
		l := g.lanes[a.Source]
		for k := range 8 {
			o := math.Floor(reading(a, at)) + float64(k)
			if l == nil || !l.has(o) {
				continue
			}
			h := g.hueAt(a.Source, o)
			if x := agree(h, h); x > top {
				off, top = o, x
			}
		}
		g.hush(geDrift, at, at+8, func(b arrange.Block) bool { return g.part(b.Source) == "music" })
		one := plainBlock(a.Source, at, 8, off, a.GainDB-2, "")
		one.Loop, one.LoopBars = true, 1
		g.add(geDrift, one)
		for k := range 8 {
			turn := float64(k+1) / 8
			if k == 7 {
				turn = 0
			}
			from := at + float64(k)
			head := plainBlock(a.Source, from, 1-turn, off+turn, a.GainDB-4, "")
			head.FadeIn, head.FadeOut = 0.01, 0.01
			head.Moves = []arrange.Move{{ID: fmt.Sprintf("%sdrift-w%d", geMark, k), Kind: arrange.MoveWiden, Bars: head.Bars, Amount: 0.8, Params: map[string]float64{}, Seed: 1}}
			g.add(geDrift, head)
			if turn > 0 {
				tail := plainBlock(a.Source, from+1-turn, turn, off, a.GainDB-4, "")
				tail.FadeIn, tail.FadeOut = 0.01, 0.01
				g.add(geDrift, tail)
			}
		}
	}
}

// five: another kit goes round every five beats under the four.
func (g *genius) five(v float64) {
	for _, i := range g.pick(0.7*v, func(_ int, s arrange.Section) bool { _, ok := g.playing("drums", s.Bar+1); return ok && s.Bars >= 8 }) {
		s := g.secs[i]
		a, _ := g.playing("drums", s.Bar+1)
		src, off := a.Source, math.Floor(reading(a, s.Bar))
		for _, id := range g.shuffled("drums") {
			if g.group[id] != g.group[a.Source] {
				l := g.lanes[id]
				for b := range int(l.length) {
					if b%4 == 0 && l.share(float64(b), 2) >= 0.99 && g.rng.Float64() < 0.2 {
						src, off = id, float64(b)
					}
				}
				break
			}
		}
		bars := math.Min(s.Bars, a.Bar+a.Bars-s.Bar)
		bars -= math.Mod(bars, 5) // it ends where they meet
		if bars < 5 {
			continue
		}
		b := plainBlock(src, s.Bar, bars, off, a.GainDB-7+4*v, "")
		b.Loop, b.LoopBars = true, 1.25
		b.Moves = []arrange.Move{filterMove(0.68, 0.6, 0, bars)}
		g.add(geFive, b)
	}
}

func (g *genius) shuffled(part string) (out []string) {
	for _, id := range g.ids {
		if g.part(id) == part {
			out = append(out, id)
		}
	}
	g.rng.Shuffle(len(out), func(i, j int) { out[i], out[j] = out[j], out[i] })
	return out
}

// possess: the drums play what the voice sings, a hit for every syllable: high
// notes the snare, low ones the kick.
func (g *genius) possess(v float64) {
	long := 2.0
	if v > 0.5 {
		long = 4
	}
	for _, i := range g.pick(0.6*v, func(_ int, s arrange.Section) bool { _, ok := g.sings(s); return ok && s.Bars >= 2*long }) {
		s := g.secs[i]
		from := s.Bar + s.Bars - long
		voice, ok := g.playing("voice", from+0.5)
		drums, ok2 := g.playing("drums", from+0.5)
		if !ok || !ok2 {
			continue
		}
		l, kit := g.lanes[voice.Source], g.lanes[drums.Source]
		if l == nil || kit == nil {
			continue
		}
		var hits []sungNote
		for _, n := range l.track.Notes {
			at := tracks.MsBar(l.grid, n.AtMs)
			hits = append(hits, sungNote{at: at, pc: int(n.Pitch * 10), w: float64(n.Amt)})
		}
		if len(hits) == 0 {
			for k, ms := range l.track.HitsMs {
				if k < len(l.track.HitsAmt) && l.track.HitsAmt[k] > 0.25 {
					hits = append(hits, sungNote{at: tracks.MsBar(l.grid, ms), pc: k % 2, w: 1})
				}
			}
		}
		kick, snare, ok := twoHits(kit)
		if !ok {
			continue
		}
		type beat struct {
			at   float64
			high bool
		}
		var list []beat
		was := 0
		for _, h := range hits {
			at := voice.Bar + (h.at-voice.Offset)/speedOf(voice)
			if at < from-0.02 || at >= from+long-0.02 {
				continue
			}
			// leaning on the grid, without losing the singer
			q := math.Round(at*16) / 16
			at += 0.6 * (q - at)
			if n := len(list); n > 0 && at-list[n-1].at < 0.055 {
				continue
			}
			list = append(list, beat{math.Max(from, at), h.pc > was})
			was = h.pc
		}
		if len(list) < 3 {
			continue
		}
		g.hush(gePossess, from, from+long, func(b arrange.Block) bool { return g.part(b.Source) == "drums" })
		for k, h := range list {
			next := from + long
			if k+1 < len(list) {
				next = list[k+1].at
			}
			off := kick
			if h.high {
				off = snare
			}
			b := plainBlock(drums.Source, h.at, math.Min(0.16, next-h.at), off, drums.GainDB+1, "")
			b.FadeOut = math.Min(0.03, b.Bars/2)
			g.add(gePossess, b)
		}
	}
}

// twoHits are a low and a high hit of a kit: its strongest on the one, and its
// strongest on the two or four.
func twoHits(l *lane) (kick, snare float64, ok bool) {
	var a, b float32
	for i, ms := range l.track.HitsMs {
		if i >= len(l.track.HitsAmt) {
			break
		}
		at, amt := tracks.MsBar(l.grid, ms), l.track.HitsAmt[i]
		in := math.Mod(at+0.02, 1)
		switch {
		case in < 0.04 && amt > a:
			a, kick = amt, math.Max(0, at-0.003)
		case (math.Abs(in-0.27) < 0.025 || math.Abs(in-0.77) < 0.025) && amt > b:
			b, snare = amt, math.Max(0, at-0.003)
		}
	}
	return kick, snare, a > 0 && b > 0
}

// canon: the voice follows itself. Every distance is tried, and at the far end
// a few intervals, and the pair where the most notes agree is used.
func (g *genius) canon(v float64) {
	for _, i := range g.pick(0.7*v, func(_ int, s arrange.Section) bool { _, ok := g.sings(s); return ok }) {
		s := g.secs[i]
		a, _ := g.sings(s)
		end := math.Min(a.Bar+a.Bars, s.Bar+s.Bars)
		start := math.Max(a.Bar, s.Bar)
		if end-start < 2 {
			continue
		}
		line := g.tune(a.Source, reading(a, start), reading(a, start)+end-start)
		if len(line) < 4 {
			continue
		}
		from := reading(a, start)
		for k := range line {
			line[k].at -= from
		}
		ups := []int{0}
		if v > 0.5 {
			ups = []int{0, -5, 7, -12, 4, 3}
		}
		late, up, top := 0.0, 0, -1.0
		for _, d := range []float64{0.5, 0.75, 1, 1.5, 2, 3, 4} {
			if d > (end-start)/2 {
				break
			}
			for _, u := range ups {
				x, ok := chorus(line, line, d, 1, u)
				if !ok {
					continue
				}
				x += 0.8 * g.onHarmony(line, start+d, 0, 1, u)
				if u == -12 { // the same notes, lower: safe, so not for nothing
					x -= 0.1
				}
				if x > top {
					late, up, top = d, u, x
				}
			}
		}
		if top < 0.35 {
			continue
		}
		b := plainBlock(a.Source, start+late, end-start-late, from, a.GainDB-8+3*v, "")
		b.Shift = float64(up)
		b.FadeOut = 0.2
		b.Moves = []arrange.Move{
			filterMove(0.6, 0.57, 0, b.Bars),
			{ID: geMark + "canon-wide", Kind: arrange.MoveWiden, Bars: b.Bars, Amount: 0.9, Params: map[string]float64{}, Seed: 1},
		}
		g.add(geCanon, b)
	}
}

// shadow: the melody again, twice as slow, an octave down, in a big room.
func (g *genius) shadow(v float64) {
	for _, i := range g.pick(0.6*v, func(_ int, s arrange.Section) bool { _, ok := g.sings(s); return ok && s.Bars >= 4 }) {
		s := g.secs[i]
		a, _ := g.sings(s)
		l := g.lanes[a.Source]
		if l == nil {
			continue
		}
		bars := s.Bars
		// which of its lines, sung that slowly, sits best on what is played here
		off, top := -1.0, 0.1
		for _, ph := range l.phrases {
			o := math.Floor(ph[0]*4) / 4
			if o+bars/2 > l.length || l.share(math.Floor(o), int(math.Max(1, bars/2))) < 0.5 {
				continue
			}
			line := g.tune(a.Source, o, o+bars/2)
			if len(line) < 3 {
				continue
			}
			x := g.onHarmony(line, s.Bar, o, 0.5, 0)
			if o >= a.Offset && o < a.Offset+a.Bars {
				x += 0.25 // its own line here, for choice
			}
			if x > top {
				off, top = o, x
			}
		}
		if off < 0 {
			continue
		}
		b := plainBlock(a.Source, s.Bar, bars, off, a.GainDB-10+4*v, "")
		b.Speed, b.FadeIn, b.FadeOut = 0.5, 0.5, math.Min(2, bars/3)
		b.Moves = []arrange.Move{
			filterMove(0.34, 0.4, 0, bars),
			{ID: geMark + "shadow-fog", Kind: arrange.MoveFog, Bars: bars, Amount: 0.9, Params: map[string]float64{}, Seed: 1},
		}
		g.add(geShadow, b)
	}
}

// duet: where a singer breathes, somebody who never met them answers: with a
// line that rhymes when the words are known, else one that ends on a note that
// answers theirs.
func (g *genius) duet(v float64) {
	type line struct {
		src      string
		from, to float64
		last     string
		pc       int
	}
	var lines []line
	for _, id := range g.shuffled("voice") {
		l := g.lanes[id]
		for _, ph := range l.phrases {
			if ph[1]-ph[0] < 0.4 || ph[1]-ph[0] > 4.2 {
				continue
			}
			x := line{src: id, from: ph[0], to: ph[1], pc: -1}
			for _, w := range l.track.Sung {
				if at := tracks.MsBar(l.grid, (w.StartMs+w.EndMs)/2); at > ph[0]-0.05 && at < ph[1]+0.05 {
					x.last = w.Text
				}
			}
			if n := g.tune(id, ph[0], ph[1]); len(n) > 0 {
				x.pc = n[len(n)-1].pc
			}
			lines = append(lines, x)
		}
	}
	// what is sung on the print, and by whom
	type sung struct {
		src      string
		from, to float64
		last     line
		gain     float64
	}
	var on []sung
	for _, b := range g.p.Blocks {
		if b.Muted || g.part(b.Source) != "voice" || b.Loop || b.Reverse || speedOf(b) != 1 {
			continue
		}
		for _, x := range lines {
			if x.src != b.Source {
				continue
			}
			a, z := b.Bar+x.from-b.Offset, b.Bar+x.to-b.Offset
			if a >= b.Bar-0.05 && z <= b.Bar+b.Bars+0.05 {
				on = append(on, sung{b.Source, a, z, x, b.GainDB})
			}
		}
	}
	slices.SortFunc(on, func(a, b sung) int { return cmpFloat(a.from, b.from) })
	used := map[string]bool{}
	end := math.Max(g.p.Bars, endOfPrint(g.p))
	free := 0.0
	for i, x := range on {
		gapTo := end
		for _, y := range on[i+1:] {
			if y.from > x.from+0.05 {
				gapTo = math.Min(gapTo, y.from)
			}
		}
		if slices.ContainsFunc(on, func(y sung) bool { return y.from < x.to-0.02 && y.to > x.to+0.1 }) || x.to < free {
			continue
		}
		room := gapTo - x.to
		// a line may cut in on the next one when there is a lot of this
		if v > 0.7 {
			room += 0.25
		}
		if room < 0.6 || g.rng.Float64() > 0.25+v {
			continue
		}
		var best line
		top, at := 0.9, 0.0
		for _, y := range lines {
			k := fmt.Sprintf("%s%.2f", y.src, y.from)
			long := y.to - y.from
			if used[k] || g.group[y.src] == g.group[x.src] || long > room+0.1 {
				continue
			}
			// it starts at the same place in the bar as it was sung
			in := y.from - math.Floor(y.from)
			start := math.Floor(x.to) + in
			for start < x.to+0.02 {
				start++
			}
			if start+long > x.to+room+0.1 {
				if start--; start < x.to-0.02 {
					continue
				}
			}
			s := 1.5 * rhymes(x.last.last, y.last)
			if x.last.pc >= 0 && y.pc >= 0 {
				s += 0.6 * sits[((y.pc-x.last.pc)%12+12)%12]
			}
			if notes := g.tune(y.src, y.from, y.to); len(notes) > 0 {
				s += 1.2 * g.onHarmony(notes, start, y.from, 1, 0)
			}
			s += 0.4*long/math.Max(0.6, room) - 0.25*(start-x.to)
			if s > top {
				best, top, at = y, s, start
			}
		}
		if best.src == "" {
			continue
		}
		used[fmt.Sprintf("%s%.2f", best.src, best.from)] = true
		pre := math.Min(0.06, best.from)
		b := plainBlock(best.src, at-pre, best.to-best.from+pre+0.08, best.from-pre, x.gain-1, "")
		b.FadeIn, b.FadeOut = pre/2, 0.05
		g.add(geDuet, b)
		free = at + best.to - best.from
	}
}

// rhymes is how well two words rhyme: from the last vowel sound on.
func rhymes(a, b string) float64 {
	tail := func(w string) (string, string) {
		w = strings.ToLower(strings.TrimFunc(w, func(r rune) bool { return !unicode.IsLetter(r) }))
		w = strings.TrimSuffix(w, "'")
		body := w
		// a silent e doesn't sound
		if len(body) > 3 && strings.HasSuffix(body, "e") && !strings.ContainsRune("aeiouy", rune(body[len(body)-2])) {
			body = body[:len(body)-1] + "'"
		}
		at := -1
		for i := len(body) - 1; i >= 0; i-- {
			if strings.ContainsRune("aeiouy", rune(body[i])) {
				at = i
			} else if at >= 0 {
				break
			}
		}
		if at < 0 {
			return w, ""
		}
		return w, body[at:]
	}
	x, s := tail(a)
	y, t := tail(b)
	switch {
	case x == "" || y == "" || s == "" || t == "":
		return 0
	case x == y:
		return 0.7 // the same word is an echo, not a rhyme
	case s == t && len(s) > 1:
		return 1
	case s == t:
		return 0.6
	case len(s) > 1 && len(t) > 1 && s[0] == t[0] && s[len(s)-1] == t[len(t)-1]:
		return 0.4
	}
	return 0
}

// mirror: sections of the second half take the bands of the first, last first.
func (g *genius) mirror(v float64) {
	n := len(g.secs)
	if n < 4 {
		return
	}
	was := slices.Clone(g.p.Blocks)
	for i := (n + 1) / 2; i < n-1; i++ {
		if g.rng.Float64() > 0.25+v {
			continue
		}
		s, from := g.secs[i], g.secs[n-1-i]
		var copies []arrange.Block
		for _, b := range was {
			p := g.part(b.Source)
			a, z := math.Max(b.Bar, from.Bar), math.Min(b.Bar+b.Bars, from.Bar+math.Min(from.Bars, s.Bars))
			if p == "" || p == "voice" || b.Muted || z-a < 0.5 {
				continue
			}
			c := partOfBlock(b, a-b.Bar, z-a)
			c.Bar = s.Bar + a - from.Bar
			if from.Bars < s.Bars && z >= from.Bar+from.Bars-0.01 && !c.Loop && !c.Reverse { // a shorter one goes round
				c.Loop, c.LoopBars = true, c.Bars
				c.Bars = s.Bar + s.Bars - c.Bar
			}
			// far enough gone, the harmony itself walks backwards
			if v > 0.6 && p == "music" && !c.Loop && c.Bars >= 2 {
				c.Reverse = true
				c.GainDB--
			}
			copies = append(copies, c)
		}
		if len(copies) == 0 {
			continue
		}
		g.hush(geMirror, s.Bar, s.Bar+s.Bars, func(b arrange.Block) bool {
			p := g.part(b.Source)
			return p != "" && p != "voice" && !strings.HasPrefix(b.ID, geMark)
		})
		for _, c := range copies {
			c.Moves = slices.Clone(c.Moves)
			g.add(geMirror, c)
		}
		g.busy[s.ID]++
	}
}

// hole: at the golden section of the print everything stops for one voice, and
// what comes back is heard backwards first.
func (g *genius) hole(v float64) {
	end := math.Max(g.p.Bars, endOfPrint(g.p))
	times := []float64{0.618}
	if v > 0.65 {
		times = append(times, 0.382)
	}
	long := []float64{0.5, 1, 2, 4}[min(3, int(v*4))]
	for _, t := range times {
		best, far := -1, math.Inf(1)
		for i, s := range g.secs {
			d := math.Abs(s.Bar - t*end)
			if strings.Contains(strings.ToLower(s.Name), "chorus") || s.Color == "pink" {
				d -= 12
			}
			if i > 0 && s.Bars > long+1 && d < far {
				best, far = i, d
			}
		}
		if best < 0 {
			continue
		}
		s := g.secs[best]
		_, alone := g.playing("voice", s.Bar+long/2)
		g.hush(geHole, s.Bar, s.Bar+long, func(b arrange.Block) bool {
			p := g.part(b.Source)
			return p != "voice" && (alone || p != "music")
		})
		land := s.Bar + long
		if a, ok := g.playing("music", land+0.1); ok && alone {
			b := plainBlock(a.Source, land-math.Min(1, long), math.Min(1, long), reading(a, land), a.GainDB-3, "")
			b.Reverse = true
			b.Gain = curve(0, -24, b.Bars, 0)
			g.add(geHole, b)
		}
		g.busy[s.ID]++
	}
}

// ---------- choosing for her ----------

// dream is a mixture of principles for a seed: a few that carry it and maybe a
// trace of others.
func dream(rng *rand.Rand) map[string]float64 {
	out := map[string]float64{}
	n := 2 + rng.IntN(3)
	for k, i := range rng.Perm(len(GeniusKinds)) {
		if k < n {
			out[GeniusKinds[i].ID] = math.Round((0.45+0.5*rng.Float64())*20) / 20
		}
	}
	return out
}

// wonder is how good a brilliant print is: the notes agree, nothing is empty or
// a crowd, and a lot of it is somewhere nobody would have gone.
func (g *genius) wonder() float64 {
	end := int(math.Max(g.p.Bars, endOfPrint(g.p)))
	good, bars := 0.0, 0.0
	for bar := range end {
		var hs []hue
		loud, voices := 0, 0
		for _, b := range g.p.Blocks {
			at := float64(bar) + 0.5
			if b.Muted || b.Bar > at || b.Bar+b.Bars <= at || slices.ContainsFunc(b.Moves, func(m arrange.Move) bool {
				return m.Kind == arrange.MoveDropOut && b.Bar+m.At <= at && b.Bar+m.At+m.Bars > at
			}) {
				continue
			}
			loud++
			switch p := g.part(b.Source); p {
			case "music", "bass", "whole":
				hs = append(hs, g.hueAt(b.Source, reading(b, float64(bar))))
			case "voice":
				voices++
			}
		}
		x := 0.5
		for i := range hs {
			for j := range i {
				x += (agree(hs[i], hs[j]) - 0.35) / float64(max(1, len(hs)-1))
			}
		}
		switch {
		case loud == 0:
			x -= 2
		case loud > 7:
			x -= 0.4 * float64(loud-7)
		}
		if voices > 2 {
			x -= 0.5 * float64(voices-2)
		}
		good += x
		bars++
	}
	touched, kinds := 0.0, map[string]bool{}
	for _, m := range g.marks {
		touched += m.Bars
		kinds[m.Twist] = true
	}
	return good/math.Max(1, bars) + 0.5*math.Min(1, touched/math.Max(1, bars)) + 0.12*float64(len(kinds))
}

// Dream looks for the mixture that makes the most of a print: it tries many,
// listens to each on paper, and gives back the best.
func (s *Service) Dream(doc Document, id string, amount float64, seed int64) (Brilliance, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return Brilliance{}, err
	}
	got, ok := dreamFor(doc, doc.Prints[i], s.m.look, amount, seed, 40)
	if !ok {
		return got, core.ValidationError("There isn't enough on this print to work with yet", nil)
	}
	return got, nil
}

func dreamFor(doc Document, p Print, look Lookup, amount float64, seed int64, tries int) (Brilliance, bool) {
	rng := seeded(seed, "dream")
	best, top := Brilliance{Seed: seed, Amount: amount, Set: map[string]float64{}}, math.Inf(-1)
	var known *genius
	for range tries {
		b := Brilliance{Seed: 1 + rng.Int64N(1<<30), Amount: amount, Set: dream(rng)}
		q := p
		q.Brilliance = &b
		g := known
		if g == nil {
			g = newGenius(doc, q, look)
			known = g
		}
		x := *g
		x.p, x.rng, x.marks, x.n, x.busy = q, rand.New(rand.NewPCG(uint64(b.Seed), 0xb1a57)), nil, 0, map[string]int{}
		x.p.Blocks = slices.Clone(p.Blocks)
		x.run()
		if v := x.wonder(); len(x.marks) > 0 && v > top {
			best, top = b, v
		}
	}
	return best, !math.IsInf(top, -1)
}

// KeepBrilliance puts the ideas on the sheet as blocks of their own, to edit.
func (s *Service) KeepBrilliance(doc Document, id string) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	i, err := printIndex(doc, id)
	if err != nil {
		return none, err
	}
	was := doc.Prints[i]
	p, marks := brilliant(doc, was, s.m.look)
	if len(marks) == 0 {
		return none, core.ValidationError("There's nothing of it on this print yet", nil)
	}
	p.Brilliance = nil
	for k := range p.Blocks {
		if x := &p.Blocks[k]; strings.HasPrefix(x.ID, geMark) {
			x.ID = newID("b")
		}
	}
	ids, from, bars := changed(was.Blocks, p.Blocks)
	return idea(doc, i, p, made{said: "It’s on the sheet now, every piece of it yours to move", touched: ids, from: from, bars: bars}), nil
}
