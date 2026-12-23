package horizon

import (
	"cmp"
	"hash/fnv"
	"math"
	"math/rand/v2"
	"slices"
	"strconv"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
)

// Linger (SPEC "Linger"): hold the current idea for twice as long while Bloom
// slowly changes it. What was playing at the end of the idea carries on, what
// follows moves later, locked blocks keep their content, and no new cut is
// made through anything.

// Lingering is the piece with one idea held longer.
type Lingering struct {
	Path Path `json:"path"`
	// Pin and Horizon are the document's, moved along with what they sat on.
	Pin     *Pin            `json:"pin"`
	Horizon []arrange.Point `json:"horizon"`
	At      float64         `json:"at"` // where the added bars start
	Added   float64         `json:"added"`
}

const (
	lingerMax = 32.0
	// The longest a finished song holds an idea, median (SPEC, 25 songs).
	finishedHoldSec = 53.0
	lingerRatio     = 0.6
	walked          = 17.0 // bars: a longer sound is walked through, not restarted
)

// turnBars are the bars where what is playing changes: a part comes, goes or
// becomes another stage. One-shots don't count.
func turnBars(blocks []arrange.Block, end float64) []float64 {
	var out []float64
	prev := ""
	for bar := 0.0; bar < end; bar++ {
		var now []string
		for _, b := range blocks {
			if !b.Muted && b.Loop && b.Bar < bar+0.75 && b.Bar+b.Bars > bar+0.25 {
				now = append(now, b.Source+"/"+string(b.Stage)+"/"+strconv.FormatFloat(b.Speed, 'g', -1, 64))
			}
		}
		slices.Sort(now)
		key := ""
		for _, s := range slices.Compact(now) {
			key += s + " "
		}
		if bar > 0 && key != prev {
			out = append(out, bar)
		}
		prev = key
	}
	return out
}

func longestHold(turns []float64, end float64) float64 {
	at, long := 0.0, 0.0
	for _, t := range turns {
		long, at = math.Max(long, t-at), t
	}
	return math.Max(long, end-at)
}

// ShouldOffer says to offer Linger, which happens once: the piece turns much
// more often than its ghosts do, or than finished songs when it has none. The
// caller sets Document.Lingered once it has asked.
func ShouldOffer(d Document, ghosts []GhostRef) bool {
	if d.Lingered {
		return false
	}
	blocks := pathBlocks(&d)
	end := songEnd(blocks)
	turns := turnBars(blocks, end)
	if end < 32 || len(turns) < 3 {
		return false
	}
	var theirs []float64
	for _, g := range ghosts {
		if g.Bars > 0 {
			theirs = append(theirs, ghostOf(g).Longest())
		}
	}
	ref := finishedHoldSec * d.TempoBPM / 240
	if len(theirs) > 0 {
		slices.Sort(theirs)
		ref = (theirs[(len(theirs)-1)/2] + theirs[len(theirs)/2]) / 2
	}
	return longestHold(turns, end) < lingerRatio*ref
}

// idea is the stretch between turns around a bar (below 0 = the last one).
func idea(turns []float64, at, end float64) (from, to float64) {
	if at < 0 || at >= end {
		at = end - 0.5
	}
	from, to = 0, end
	for _, t := range turns {
		if t <= at {
			from = t
		} else {
			to = t
			break
		}
	}
	return from, to
}

// Linger holds the idea at atBar twice as long. ok is false when there is
// nothing playing to hold.
func Linger(d Document, atBar float64, seed int64, with Planning) (Lingering, bool) {
	blocks := pathBlocks(&d)
	end := math.Ceil(songEnd(blocks) - 1e-9)
	if end < 4 {
		return Lingering{}, false
	}
	a, z := idea(turnBars(blocks, end), atBar, end)
	add := math.Max(4, math.Min(lingerMax, math.Floor((z-a)/4)*4))
	parent := PathByID(&d, d.ActiveID)
	locks := []string{}
	if parent != nil {
		locks = parent.Locked
	}
	score := ScoreOf(&d)
	score.Blocks = nil
	check := floor.NewChecker(score, with.Tracks)
	parts := map[string]Part{}
	for _, p := range d.Parts {
		parts[p.ID] = p
	}

	var out, held []arrange.Block
	for _, b := range blocks {
		b.Bloom, b.Gain = slices.Clone(b.Bloom), slices.Clone(b.Gain)
		b.Moves, b.Effects = slices.Clone(b.Moves), slices.Clone(b.Effects)
		switch {
		case b.Bar >= z-1e-9:
			b.Bar += add
			out = append(out, b)
		case b.Bar+b.Bars >= z-1e-9:
			held = append(held, b) // sounding as the idea ends
		default:
			out = append(out, b)
			// Something that came and went inside the repeated stretch does again.
			if b.Bar >= z-add {
				b.ID, b.Bar, b.Moves, b.Effects = b.ID+"~", b.Bar+add, []arrange.Move{}, []arrange.EffectUse{}
				if b.Bar < z+add {
					held = append(held, b)
				}
			}
		}
	}
	for _, b := range held {
		if b.Bar >= z-1e-9 { // a repeat from inside the idea
			if set := append(slices.Clone(out), b); check.Legal(set, len(set)-1) {
				out = append(out, b)
			}
			continue
		}
		long := b
		x := z - b.Bar // where the added bars start, inside the block
		locked := slices.Contains(locks, b.ID) || slices.Contains(locks, b.Source)
		p := parts[b.Source]
		if locked || !b.Loop {
			// Its content never changes; a locked part carries on as a copy.
			out = append(out, b)
			if !b.Loop {
				continue
			}
			c := b
			c.ID, c.Bar, c.Bars, c.FadeIn, c.Moves = b.ID+"~", z, add, 0, []arrange.Move{}
			c.Bloom, c.Gain = slideCurve(b.Bloom, x), slideCurve(b.Gain, x)
			c.Offset = carriedOn(p, b, x)
			if set := append(slices.Clone(out), c); check.Legal(set, len(set)-1) {
				out = append(out, c)
			}
			continue
		}
		long.Bars += add
		long.Gain = insert(b.Gain, x, add, nil, 0)
		for i := range long.Moves {
			if long.Moves[i].At >= x-1e-9 || (long.Moves[i].At+long.Moves[i].Bars >= x-1e-9 && x >= b.Bars-1e-9) {
				long.Moves[i].At += add // what happens at the end still does
			}
		}
		for i := range long.Effects {
			if long.Effects[i].At >= x-1e-9 {
				long.Effects[i].At += add
			}
		}
		if !p.LeaveAs && b.Stage == "" {
			long.Bloom = insert(b.Bloom, x, add, drift(curveAt(b.Bloom, x, arrange.DialBloom), p, seed), arrange.DialBloom)
		}
		if set := append(slices.Clone(out), long); check.Legal(set, len(set)-1) {
			out = append(out, long)
		} else {
			out = append(out, b) // it rests through the added bars
		}
	}
	slices.SortStableFunc(out, func(a, b arrange.Block) int { return cmp.Compare(a.Bar, b.Bar) })

	// The new path carries the whole song (AtBar 0), so nothing is clipped.
	p := Path{
		ID: "path-" + core.NewID(), ParentID: d.ActiveID, AtBar: 0, Kind: "stay", Seed: seed, Bars: songEnd(out),
		Blocks: out, Sections: []arrange.Section{}, Locked: append([]string{}, locks...), Reason: "The same idea, twice as long. It's allowed.",
	}
	if parent != nil {
		p.Bars = math.Max(p.Bars, parent.Bars+add)
		for _, s := range parent.Sections {
			switch {
			case s.Bar >= z-1e-9:
				s.Bar += add
			case s.Bar+s.Bars >= z-1e-9:
				s.Bars += add
			}
			p.Sections = append(p.Sections, s)
		}
	}
	res := Lingering{Path: p, At: z, Added: add, Horizon: []arrange.Point{}}
	if d.Pin != nil {
		pin := *d.Pin
		if pin.Bar >= z {
			pin.Bar += add
		}
		res.Pin = &pin
	}
	if len(d.Horizon) > 0 {
		h, dens := heightAt(d.Horizon, z)
		for _, pt := range d.Horizon {
			if pt.Bar < z {
				res.Horizon = append(res.Horizon, pt)
			}
		}
		res.Horizon = append(res.Horizon, arrange.Point{Bar: z, Height: h, Density: dens}, arrange.Point{Bar: z + add, Height: h, Density: dens})
		for _, pt := range d.Horizon {
			if pt.Bar > z {
				pt.Bar += add
				res.Horizon = append(res.Horizon, pt)
			}
		}
	}
	return res, true
}

// carriedOn is where a loop has got to x bars into its block.
func carriedOn(p Part, b arrange.Block, x float64) float64 {
	if p.Bars < walked {
		return b.Offset
	}
	usable := math.Floor(p.Bars/4) * 4
	return math.Mod(math.Floor((b.Offset+x*speedOf(b))/4+1e-9)*4, usable)
}

// drift is the slow change across the added bars: out from where the part was
// and back, so both joins are smooth.
func drift(start float64, p Part, seed int64) func(t float64) float64 {
	h := fnv.New64a()
	h.Write([]byte(p.ID))
	r := rand.New(rand.NewPCG(uint64(seed), h.Sum64()))
	depth := 0.7 + 0.8*r.Float64()
	if start > 2.5 && r.Float64() < 0.75 || start > 3.4 {
		depth = -depth
	}
	wobble := 0.4 * (r.Float64() - 0.5)
	lo, hi := 0.4, 4.0
	if p.Role == arrange.RoleLeadVocal || p.Role == arrange.RoleBackingVocal {
		lo, hi = 2.3, 3.3
	}
	return func(t float64) float64 {
		v := start + depth*math.Sin(math.Pi*t) + wobble*math.Sin(3*math.Pi*t)
		return math.Round(math.Max(math.Min(lo, start), math.Min(math.Max(hi, start), v))*20) / 20
	}
}

// heightAt reads the horizon at a bar, held outside its ends.
func heightAt(points []arrange.Point, bar float64) (float64, float64) {
	prev := points[0]
	for _, p := range points {
		if p.Bar >= bar {
			t := 1.0
			if p.Bar > prev.Bar {
				t = (bar - prev.Bar) / (p.Bar - prev.Bar)
			}
			return prev.Height + (p.Height-prev.Height)*t, prev.Density + (p.Density-prev.Density)*t
		}
		prev = p
	}
	return prev.Height, prev.Density
}

// insert opens `add` bars at x in a curve, drawing `value` across them (nil =
// hold). An empty curve with nothing to draw stays empty.
func insert(c []arrange.CurvePoint, x, add float64, value func(float64) float64, empty float64) []arrange.CurvePoint {
	if len(c) == 0 && value == nil {
		return c
	}
	here := curveAt(c, x, empty)
	out := []arrange.CurvePoint{}
	if len(c) == 0 {
		out = append(out, arrange.CurvePoint{At: 0, V: empty})
	}
	for _, p := range c {
		if p.At < x-1e-9 {
			out = append(out, p)
		}
	}
	out = append(out, arrange.CurvePoint{At: x, V: here})
	if value != nil {
		for t := 2.0; t < add-1e-9; t += 2 {
			out = append(out, arrange.CurvePoint{At: x + t, V: value(t / add)})
		}
	}
	out = append(out, arrange.CurvePoint{At: x + add, V: here})
	for _, p := range c {
		if p.At > x+1e-9 {
			out = append(out, arrange.CurvePoint{At: p.At + add, V: p.V})
		}
	}
	return out
}
