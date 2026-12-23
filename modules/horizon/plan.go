package horizon

import (
	"cmp"
	"math"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/plan"
)

// What happens next (SPEC "Forks", "Three from here"). The planner
// (core/arrange/plan) makes the versions; this turns the chosen ones into
// paths of the piece's tree. Nothing here saves the document.

// Branch is one way onwards, ready to add to the tree.
type Branch struct {
	Path Path `json:"path"`
	// Context is the four bars before the split, to hear it from.
	Context []arrange.Block `json:"context"`
	From    float64         `json:"from"` // where to start playing
}

// Planning is what the planner is told besides the document.
type Planning struct {
	Tracks map[string]*arrange.Track  // by part ID
	Stages map[string][]arrange.Stage // Bloom stages grown per part (nil = all)
	Taste  plan.Taste
}

const contextBars = 4.0

var forkLengths = []float64{8, 12, 16}

// pathBlocks is the active path's song, without the parts' own levels.
func pathBlocks(d *Document) []arrange.Block {
	if PathByID(d, d.ActiveID) == nil {
		return nil
	}
	have := map[string]bool{}
	for _, p := range d.Parts {
		have[p.ID] = true
	}
	return slices.DeleteFunc(BlocksOf(d, d.ActiveID), func(b arrange.Block) bool { return !have[b.Source] })
}

func songEnd(blocks []arrange.Block) float64 {
	end := 0.0
	for _, b := range blocks {
		end = math.Max(end, b.Bar+b.Bars)
	}
	return end
}

// splitAt is the bar to plan from: the end of the song, or near atBar a phrase
// line where cutting the song off breaks no word.
func splitAt(score arrange.Score, tracks map[string]*arrange.Track, atBar float64) float64 {
	end := math.Ceil(songEnd(score.Blocks) - 1e-9)
	if atBar < 0 || atBar >= end {
		return end
	}
	blocks := score.Blocks
	score.Blocks = nil
	check := floor.NewChecker(score, tracks)
	line := math.Round(atBar/4) * 4
	whole := func(at float64) bool {
		for _, b := range blocks {
			if b.Bar < at && b.Bar+b.Bars > at+1e-9 {
				b.Bars = at - b.Bar
				if !check.Legal([]arrange.Block{b}, 0) {
					return false
				}
			}
		}
		return true
	}
	for _, step := range []float64{0, -4, 4, -8, 8, -1, 1, -2, 2} {
		if at := line + step; at >= 0 && at <= end && whole(at) {
			return at
		}
	}
	return math.Min(line, end)
}

// planInput is the document as the planner reads it, and the bar to plan from
// (atBar below 0 = the end of the song).
func planInput(d *Document, atBar float64, seed int64, with Planning) (plan.Input, float64) {
	score := ScoreOf(d)
	score.Blocks = pathBlocks(d)
	at := splitAt(score, with.Tracks, atBar)
	in := plan.Input{Score: score, Tracks: with.Tracks, Stages: with.Stages, Taste: with.Taste, Stroke: slices.Clone(d.Horizon), Seed: seed}
	slices.SortStableFunc(in.Stroke, func(a, b arrange.Point) int { return cmp.Compare(a.Bar, b.Bar) })
	if p := PathByID(d, d.ActiveID); p != nil {
		in.Locks = slices.Clone(p.Locked)
	}
	if d.Pin != nil && len(d.Pin.Parts) > 0 {
		in.Pin = &plan.Pin{Bar: d.Pin.Bar, Bars: d.Pin.Bars, Parts: d.Pin.Parts}
	}
	// A part muted everywhere has been put away.
	for _, p := range d.Parts {
		muted, heard := false, false
		for _, b := range score.Blocks {
			if b.Source == p.ID {
				muted, heard = muted || b.Muted, heard || !b.Muted
			}
		}
		if muted && !heard {
			in.Without = append(in.Without, p.ID)
		}
	}
	return in, at
}

// level says the last sixteen bars kept the same parts going and the stroke
// has nothing to say about what comes next.
func level(in plan.Input, at float64) bool {
	if at < 16 || (len(in.Stroke) > 0 && in.Stroke[len(in.Stroke)-1].Bar > at) {
		return false
	}
	var first []string
	for bar := at - 16; bar < at; bar += 4 {
		now := []string{}
		for _, b := range in.Score.Blocks {
			if !b.Muted && b.Loop && b.Bar < bar+3 && b.Bar+b.Bars > bar+1 {
				now = append(now, b.Source)
			}
		}
		slices.Sort(now)
		if now = slices.Compact(now); first == nil {
			first = now
		} else if !slices.Equal(first, now) {
			return false
		}
	}
	return true
}

var branchNames = map[string]string{"stay": "Staying", "turn": "A turn", "leap": "A leap", "ending": "The end"}

// branch makes a chosen version into a path splitting from the active one.
func branch(d *Document, in plan.Input, c plan.Candidate, kind string, seed int64) Branch {
	at := c.From
	parent := PathByID(d, d.ActiveID)
	p := Path{
		ID: "path-" + core.NewID(), ParentID: d.ActiveID, AtBar: at, Kind: kind, Seed: seed,
		Bars: at + c.Bars, Blocks: slices.Clone(c.Blocks), Sections: []arrange.Section{}, Locked: []string{}, Reason: c.Reason,
	}
	if parent != nil {
		p.Locked = append(p.Locked, parent.Locked...)
		for _, s := range parent.Sections {
			if s.Bar < at {
				s.Bars = math.Min(s.Bars, at-s.Bar)
				p.Sections = append(p.Sections, s)
			}
		}
	}
	// Locked blocks come along wherever they are: the split cuts the parent
	// off at this bar, and drawing on never moves or drops what is locked.
	for _, b := range in.Score.Blocks {
		if !slices.Contains(in.Locks, b.ID) && !slices.Contains(in.Locks, b.Source) {
			continue
		}
		if slices.ContainsFunc(p.Blocks, func(x arrange.Block) bool { return x.ID == b.ID }) || b.Bar+b.Bars <= at+1e-9 {
			continue
		}
		if b.Bar < at {
			// The rest of a block the split runs through.
			if slices.Contains(p.Locked, b.ID) {
				p.Locked = append(p.Locked, b.ID+"+")
			}
			b.Offset += (at - b.Bar) * speedOf(b)
			b.Bloom, b.Gain = slideCurve(b.Bloom, at-b.Bar), slideCurve(b.Gain, at-b.Bar)
			b.ID, b.Bars, b.Bar, b.FadeIn, b.Moves = b.ID+"+", b.Bar+b.Bars-at, at, 0, []arrange.Move{}
		}
		p.Blocks = append(p.Blocks, b)
		p.Bars = math.Max(p.Bars, b.Bar+b.Bars)
	}
	slices.SortStableFunc(p.Blocks, func(a, b arrange.Block) int { return cmp.Compare(a.Bar, b.Bar) })
	name := branchNames[kind]
	if name == "" {
		name = "More"
	}
	p.Sections = append(p.Sections, arrange.Section{ID: "s-" + strconv.FormatInt(seed, 36) + "-" + kind, Name: name, Bar: at, Bars: c.Bars})

	out := Branch{Path: p, From: math.Max(0, at-contextBars), Context: []arrange.Block{}}
	for _, b := range in.Score.Blocks {
		if b.Bar < at && b.Bar+b.Bars > out.From {
			if b.Bar < out.From {
				cut := out.From - b.Bar
				b.Offset += cut * speedOf(b)
				b.Bloom, b.Gain = slideCurve(b.Bloom, cut), slideCurve(b.Gain, cut)
				b.Bar, b.Bars, b.FadeIn, b.Moves = out.From, b.Bars-cut, 0, []arrange.Move{}
			}
			b.Bars = math.Min(b.Bars, at-b.Bar)
			out.Context = append(out.Context, b)
		}
	}
	return out
}

func speedOf(b arrange.Block) float64 {
	if b.Speed <= 0 {
		return 1
	}
	return b.Speed
}

// slideCurve moves a curve's origin `by` bars later.
func slideCurve(c []arrange.CurvePoint, by float64) []arrange.CurvePoint {
	out := make([]arrange.CurvePoint, len(c))
	for i, p := range c {
		out[i] = arrange.CurvePoint{At: p.At - by, V: p.V}
	}
	return out
}

// Forks are up to three next stretches from a bar (below 0 = the end) that
// differ in kind: stay, turn and leap. The same seed gives the same three;
// another seed is "Again".
func Forks(d Document, atBar float64, seed int64, with Planning) []Branch {
	in, at := planInput(&d, atBar, seed, with)
	out := []Branch{}
	var chosen []plan.Candidate
	hold := level(in, at)
	for _, kind := range []plan.Kind{plan.KindStay, plan.KindTurn, plan.KindLeap} {
		all := plan.Grow(in, plan.Recipe{From: at, Bars: 16, Lengths: forkLengths, Kind: kind, Hold: hold, Tries: 100})
		picked := plan.PickBeside(chosen, fitting(all), 1, with.Taste)
		if len(picked) == 0 {
			continue
		}
		chosen = append(chosen, picked[0])
		out = append(out, branch(&d, in, picked[0], string(kind), seed))
	}
	return out
}

// fitting drops the versions that stray far from the stroke or the level,
// unless that leaves too few to choose from.
func fitting(all []plan.Candidate) []plan.Candidate {
	out := slices.DeleteFunc(slices.Clone(all), func(c plan.Candidate) bool { return c.Fit < 0.6 })
	if len(out) < 12 {
		return all
	}
	return out
}

// ThreeEndings are three complete ways to finish from a bar. With a stroke
// drawn ahead they reach its end; else each has its own length.
func ThreeEndings(d Document, atBar float64, seed int64, with Planning) []Branch {
	in, at := planInput(&d, atBar, seed, with)
	rec := plan.Recipe{From: at, Bars: 24, Lengths: []float64{16, 24, 32}, End: true, Hold: level(in, at)}
	if n := len(in.Stroke); n > 0 && in.Stroke[n-1].Bar >= at+8 {
		rec.Lengths, rec.Bars, rec.Exact = nil, math.Round((in.Stroke[n-1].Bar-at)/4)*4, true
	}
	all := fitting(plan.Grow(in, rec))
	var chosen []plan.Candidate
	out := []Branch{}
	for len(chosen) < 3 {
		// No two end the same way while there's another way left.
		pool := slices.DeleteFunc(slices.Clone(all), func(c plan.Candidate) bool {
			return slices.ContainsFunc(chosen, func(x plan.Candidate) bool { return endOf(x) == endOf(c) })
		})
		if len(pool) == 0 {
			pool = all
		}
		picked := plan.PickBeside(chosen, pool, 1, with.Taste)
		if len(picked) == 0 {
			break
		}
		chosen = append(chosen, picked[0])
		out = append(out, branch(&d, in, picked[0], "ending", seed))
	}
	return out
}

func endOf(c plan.Candidate) string {
	for _, m := range c.Moves {
		if strings.HasPrefix(m, "end-") {
			return m
		}
	}
	return ""
}

// Life grows a whole piece of the given length from the sounds with nothing
// but Bloom: the parts stay, and live. It is how one short loop becomes a song.
func Life(d Document, bars float64, seed int64, with Planning) (Branch, bool) {
	bars = math.Max(16, math.Round(bars/4)*4)
	d.Horizon = nil
	in, _ := planInput(&d, -1, seed, with)
	// Only what is locked survives being grown again.
	in.Stroke = nil
	in.Score.Blocks = slices.DeleteFunc(in.Score.Blocks, func(b arrange.Block) bool {
		return !slices.Contains(in.Locks, b.ID) && !slices.Contains(in.Locks, b.Source)
	})
	rec := plan.Recipe{Bars: bars, Only: []string{"bloom", "stage"}, MinMoves: 2, MaxMoves: 1 + int(bars/12), Tries: 60, Abrupt: true, Base: lifeShape}
	best, most := plan.Candidate{}, -1.0
	for _, c := range plan.Grow(in, rec) {
		if v := unrepeated(c, bars); v > most {
			best, most = c, v
		}
	}
	if most < 0 {
		return Branch{}, false
	}
	best.Reason = "One idea, living a whole life."
	out := branch(&d, in, best, "drawn", seed)
	out.Path.ParentID, out.Path.AtBar, out.Path.Sections = "", 0, []arrange.Section{}
	return out, true
}

// lifeShape gives every part one long arc, from a small start to somewhere and
// back down again, with its own wobble. Where the top falls is the seed's.
func lifeShape(d *plan.Draft, r *rand.Rand) {
	n := d.Phrases()
	peak := 0.3 + 0.6*r.Float64()
	low, high, end := 0.6+0.8*r.Float64(), 3.3+0.7*r.Float64(), 0.4+2*r.Float64()
	at := func(t float64) float64 {
		if t < peak {
			return low + (high-low)*t/peak
		}
		return high + (end-high)*(t-peak)/(1-peak)
	}
	for i := range d.Parts() {
		if !d.Shapeable(i) || d.Class(i) == plan.ClassHit {
			continue
		}
		prev := at(0)
		for p := range n {
			c := d.Cell(i, p)
			next := math.Max(0.3, math.Min(4, at(float64(p+1)/float64(n))+0.9*(r.Float64()-0.5)))
			c.On, c.Bloom, c.BloomTo = true, prev, next
			prev = next
		}
	}
}

// unrepeated is how different the two most alike eight-bar stretches are.
func unrepeated(c plan.Candidate, bars float64) float64 {
	var sig [][]float64
	for from := 0.0; from < bars-1e-9; from += 8 {
		var row []float64
		for x := from; x < math.Min(bars, from+8); x++ {
			row = append(row, dialAt(c.Blocks, x+0.5))
		}
		sig = append(sig, row)
	}
	least := 4.0
	for i := range sig {
		for j := range i {
			m := 0.0
			for k := range min(len(sig[i]), len(sig[j])) {
				m = math.Max(m, math.Abs(sig[i][k]-sig[j][k]))
			}
			least = math.Min(least, m)
		}
	}
	return least
}

// dialAt is the mean of what is playing at a bar: its dial, with off-dial
// stages told apart.
func dialAt(blocks []arrange.Block, bar float64) float64 {
	sum, n := 0.0, 0.0
	for _, b := range blocks {
		if b.Muted || bar < b.Bar || bar >= b.Bar+b.Bars {
			continue
		}
		v := curveAt(b.Bloom, bar-b.Bar, arrange.DialBloom)
		switch b.Stage {
		case arrange.StagePressed:
			v = 5
		case arrange.StageRoots:
			v = 6
		case arrange.StageGoneToSeed:
			v = 7
		}
		sum, n = sum+v, n+1
	}
	if n == 0 {
		return -1
	}
	return sum / n
}

func curveAt(c []arrange.CurvePoint, x, empty float64) float64 {
	if len(c) == 0 {
		return empty
	}
	if x <= c[0].At {
		return c[0].V
	}
	for i := 1; i < len(c); i++ {
		if x <= c[i].At {
			a, z := c[i-1], c[i]
			if z.At <= a.At {
				return z.V
			}
			return a.V + (z.V-a.V)*(x-a.At)/(z.At-a.At)
		}
	}
	return c[len(c)-1].V
}
