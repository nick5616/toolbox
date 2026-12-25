package overprint

// Sections with a key or a tempo of their own. The print stays in bars; a tempo
// map says when each bar is, and the score is cut where either changes. A key
// is a shift laid on the blocks; a tempo is a stretch of the score laid out by
// itself (render.Stretch).

import (
	"fmt"
	"maps"
	"math"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
	"toolbox/core/arrange/warp"
	"toolbox/modules/arrangework"
)

// The tempos a section can have.
const (
	slowest = 40.0
	fastest = 260.0
	// a glide moves in steps of a bar, at most this many
	glideSteps = 8
)

// Leg is a stretch of a print at one tempo.
type Leg struct {
	Bar  float64 `json:"bar"`
	Bars float64 `json:"bars"`
	BPM  float64 `json:"bpm"`
	Sec  float64 `json:"sec"` // when it starts
}

func tuneOf(p Print, section string) (Tune, bool) {
	i := slices.IndexFunc(p.Tunes, func(t Tune) bool { return t.Section == section })
	if i < 0 {
		return Tune{Section: section}, false
	}
	return p.Tunes[i], true
}

// legsOf is a print's tempo map; the window's twin is tools/overprint/time.ts.
func legsOf(p Print) []Leg {
	end := math.Max(p.Bars, endOfPrint(p))
	secs := slices.Clone(p.Sections)
	slices.SortStableFunc(secs, func(a, b arrange.Section) int { return int(math.Copysign(1, a.Bar-b.Bar)) })
	own := func(i int) float64 {
		if i >= 0 && i < len(secs) {
			if t, ok := tuneOf(p, secs[i].ID); ok && t.BPM >= slowest && t.BPM <= fastest {
				return t.BPM
			}
		}
		return p.BPM
	}
	out := []Leg{}
	add := func(bar, bars, bpm float64) {
		if bars <= 1e-9 {
			return
		}
		if n := len(out); n > 0 && math.Abs(out[n-1].BPM-bpm) < 1e-9 {
			out[n-1].Bars = bar + bars - out[n-1].Bar
			return
		}
		out = append(out, Leg{Bar: bar, Bars: bars, BPM: bpm})
	}
	at := 0.0
	for i, s := range secs {
		if s.Bar > at+1e-9 {
			add(at, s.Bar-at, p.BPM)
		}
		from := math.Max(at, s.Bar)
		bars := s.Bar + s.Bars - from
		if bars <= 1e-9 {
			continue
		}
		t, _ := tuneOf(p, s.ID)
		a, z := own(i-1), own(i+1)
		if i == 0 {
			a = own(i)
		}
		if i == len(secs)-1 {
			z = own(i)
		}
		if t.Glide && math.Abs(a-z) > 0.01 {
			n := math.Min(glideSteps, math.Max(1, math.Round(bars)))
			for k := range int(n) {
				share := (float64(k) + 0.5) / n
				add(from+bars*float64(k)/n, bars/n, math.Round(a*math.Pow(z/a, share)*100)/100)
			}
		} else {
			lean := 0.0
			if i+1 < len(secs) {
				if next, _ := tuneOf(p, secs[i+1].ID); !next.Glide && math.Abs(own(i)-z) > 0.01 {
					lean = math.Min(bars, math.Max(0, next.Ease))
				}
			}
			add(from, bars-lean, own(i))
			if lean > 0 {
				n := math.Min(glideSteps, math.Max(1, math.Round(lean)))
				for k := range int(n) {
					share := (float64(k) + 0.5) / n
					add(from+bars-lean+lean*float64(k)/n, lean/n, math.Round(own(i)*math.Pow(z/own(i), share)*100)/100)
				}
			}
		}
		at = from + bars
	}
	if end > at+1e-9 {
		add(at, end-at, p.BPM)
	}
	sec := 0.0
	for i := range out {
		out[i].Sec = sec
		sec += out[i].Bars * 240 / out[i].BPM
	}
	return out
}

// secAt is when a bar of a print is heard.
func secAt(legs []Leg, bar float64) float64 {
	if len(legs) == 0 {
		return 0
	}
	l := legs[0]
	for _, x := range legs {
		if x.Bar > bar+1e-9 {
			break
		}
		l = x
	}
	return l.Sec + (bar-l.Bar)*240/l.BPM
}

// seconds is how long a print runs.
func seconds(p Print) float64 { return secAt(legsOf(p), math.Max(p.Bars, endOfPrint(p))) }

// shiftsIn are the songs' semitones in one section: nil = the print's.
func shiftsIn(doc Document, p Print, t Tune) map[string]float64 {
	if t.Host == "" && t.Key == "" && t.Match == "" {
		return nil
	}
	host, ok := hostOf(doc, p)
	if i := slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == t.Host && g.Key != "" }); i >= 0 {
		host, ok = doc.Groups[i], true
	}
	key := host.Key
	if _, valid := tonic(t.Key); valid {
		key, ok = t.Key, true
	}
	if !ok {
		return nil
	}
	how := t.Match
	if how == "" {
		how = doc.KeyMatch
	}
	out := map[string]float64{}
	for _, g := range doc.Groups {
		to := 0.0
		switch {
		case how == "off" || g.Key == "":
		case t.Key == "" && g.ID == host.ID:
		case how == "exact" || t.Key != "": // a key asked for by name is that key
			to, _ = matched(key, g.Key)
		default:
			to = sitsBest(key, g.Key)
		}
		out[g.ID] = to
	}
	return out
}

// tuneScore lays every section's own key on the blocks that play in it.
func tuneScore(doc Document, p Print, s *arrange.Score) {
	group := map[string]string{}
	for _, src := range s.Sources {
		// a track tuned by hand keeps what the hand gave it
		if laneMix(p, src.ID).Key == "" && src.Role != arrange.RoleDrums {
			group[src.ID] = src.Group
		}
	}
	for _, sec := range p.Sections {
		t, ok := tuneOf(p, sec.ID)
		if !ok {
			continue
		}
		to := shiftsIn(doc, p, t)
		if to == nil {
			continue
		}
		s.Blocks = cutAt(s.Blocks, sec.Bar)
		s.Blocks = cutAt(s.Blocks, sec.Bar+sec.Bars)
		for i := range s.Blocks {
			b := &s.Blocks[i]
			if g := group[b.Source]; g != "" && b.Bar > sec.Bar-1e-6 && b.Bar < sec.Bar+sec.Bars-1e-6 {
				b.Shift = to[g] - shiftFor(p, g)
			}
		}
	}
}

// cutAt splits every block that plays across a bar; the halves sound like the whole.
func cutAt(blocks []arrange.Block, bar float64) []arrange.Block {
	out := make([]arrange.Block, 0, len(blocks))
	for _, b := range blocks {
		if b.Bar > bar-1e-6 || b.Bar+b.Bars < bar+1e-6 {
			out = append(out, b)
			continue
		}
		out = append(out, partOfBlock(b, 0, bar-b.Bar))
		at := bar - b.Bar
		if in := intoLoop(b, at); in > 0 {
			// the rest of the pass it was in, then the loop from its top
			n := math.Min(b.Bars-at, (b.LoopBars-in)/speedOf(b))
			rest := partOfBlock(b, at, n)
			rest.Loop, rest.LoopBars, rest.Offset = false, 0, b.Offset+in
			out = append(out, rest)
			if at += n; b.Bars-at < 1e-6 {
				continue
			}
		}
		out = append(out, partOfBlock(b, at, b.Bars-at))
	}
	return out
}

func speedOf(b arrange.Block) float64 {
	if b.Speed <= 0 {
		return 1
	}
	return b.Speed
}

// intoLoop is how far into a pass of its loop a block is, 0 at the top of one.
func intoLoop(b arrange.Block, at float64) float64 {
	if !b.Loop || b.LoopBars <= 0 || b.Reverse {
		return 0
	}
	in := math.Mod(at*speedOf(b), b.LoopBars)
	if in < 1e-6 || b.LoopBars-in < 1e-6 {
		return 0
	}
	return in
}

// partOfBlock is what a block plays over [from, from+n) of itself.
func partOfBlock(b arrange.Block, from, n float64) arrange.Block {
	speed := speedOf(b)
	c := b
	c.Bar, c.Bars = b.Bar+from, n
	if from > 0 {
		c.ID = fmt.Sprintf("%s~%g", b.ID, math.Round(from*1000)/1000)
		c.FadeIn = 0
		if b.FadeIn > from+1e-9 { // still rising: the rest of the way
			c.FadeIn = b.FadeIn - from
		}
	}
	if from+n < b.Bars-1e-6 {
		c.FadeOut = 0
		if left := b.Bars - from - n; b.FadeOut > left+1e-9 {
			c.FadeOut = math.Min(n, b.FadeOut-left)
		}
	}
	switch {
	case b.Loop:
	case b.Reverse:
		c.Offset = b.Offset + (b.Bars-from-n)*speed
	default:
		c.Offset = b.Offset + from*speed
	}
	c.Moves = clipMoves(b.Moves, from, n)
	c.Gain, c.Bloom = partOfCurve(b.Gain, from), partOfCurve(b.Bloom, from)
	c.Effects = []arrange.EffectUse{}
	for _, e := range b.Effects {
		a, z := math.Max(0, e.At), b.Bars
		if e.Bars > 0 {
			z = math.Min(b.Bars, a+e.Bars)
		}
		x, y := math.Max(a, from), math.Min(z, from+n)
		if y-x < 1e-6 {
			continue
		}
		curves := map[string][]arrange.CurvePoint{}
		for id, cv := range e.Curves {
			curves[id] = partOfCurve(cv, x-a)
		}
		e.At, e.Bars, e.Curves = x-from, y-x, curves
		c.Effects = append(c.Effects, e)
	}
	return c
}

// partOfCurve is a curve counted from a later start.
func partOfCurve(c []arrange.CurvePoint, from float64) []arrange.CurvePoint {
	out := make([]arrange.CurvePoint, len(c))
	for i, p := range c {
		p.At -= from
		out[i] = p
	}
	return out
}

// stretches cuts a built score at every change of tempo; nil when there is none.
func stretches(p Print, s arrange.Score) []arrange.Score {
	legs := legsOf(p)
	if len(legs) < 2 {
		return nil
	}
	blocks := s.Blocks
	for _, l := range legs[1:] {
		blocks = cutAt(blocks, l.Bar)
	}
	var out []arrange.Score
	for i, l := range legs {
		c := s
		c.TempoBPM, c.Bars, c.Blocks, c.Sections = l.BPM, l.Bars, []arrange.Block{}, []arrange.Section{}
		for _, b := range blocks {
			if b.Bar > l.Bar-1e-6 && (b.Bar < l.Bar+l.Bars-1e-6 || i == len(legs)-1) {
				b.Bar = math.Max(0, b.Bar-l.Bar)
				c.Blocks = append(c.Blocks, b)
			}
		}
		out = append(out, c)
	}
	return out
}

// input is everything a print's plan is made from, its tempo changes included.
func (m *Module) input(p Print, built Built) render.Input {
	return withTempos(m.cfg.Work, p, built.Score, built)
}

func withTempos(work *arrangework.Module, p Print, score arrange.Score, built Built) render.Input {
	in := work.RenderInput(score)
	in.Tracks = built.Tracks
	legs := legsOf(p)
	parts := stretches(p, score)
	copies := map[float64]render.Input{}
	for tempo, s := range byCopy(p, parts) {
		copies[tempo] = work.RenderInput(s)
	}
	for i, s := range parts {
		in.Parts = append(in.Parts, render.Stretch{Score: s, Audio: copies[copyTempo(p, s.TempoBPM)].Audio, AtSec: legs[i].Sec, Sec: legs[i].Bars * 240 / legs[i].BPM})
	}
	return sauced(withChains(in, p), p)
}

// warps are the copies a print still waits for, every tempo of it.
func (m *Module) warps(p Print, score arrange.Score) []warp.Spec {
	parts := stretches(p, score)
	if parts == nil {
		return m.cfg.Work.WarpMissing(score)
	}
	var out []warp.Spec
	scores := byCopy(p, parts)
	for _, tempo := range slices.Sorted(maps.Keys(scores)) {
		out = append(out, m.cfg.Work.WarpMissing(scores[tempo])...)
	}
	return out
}

// copyStep is how far apart the tempos are that songs are stretched to. In
// between, everything runs up to one percent fast or slow together, as on a
// turntable: a copy of every stem for every step of every glide would be
// thousands of files.
const copyStep = 1.02

// copyTempo is the tempo of the copies a stretch at bpm plays.
func copyTempo(p Print, bpm float64) float64 {
	k := math.Round(math.Log(bpm/p.BPM) / math.Log(copyStep))
	if k == 0 {
		return p.BPM
	}
	return math.Round(p.BPM*math.Pow(copyStep, k)*1000) / 1000
}

// byCopy gathers the stretches that play the same copies, as one score each.
func byCopy(p Print, parts []arrange.Score) map[float64]arrange.Score {
	out := map[float64]arrange.Score{}
	for _, s := range parts {
		tempo := copyTempo(p, s.TempoBPM)
		c, ok := out[tempo]
		if !ok {
			c = s
			c.TempoBPM, c.Blocks = tempo, nil
		}
		c.Blocks = append(c.Blocks, s.Blocks...)
		out[tempo] = c
	}
	return out
}

// SetTune changes one section's key or tempo; a Tune that says nothing gives
// the section back to the print.
func (s *Service) SetTune(doc Document, id string, t Tune) (Document, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return doc, err
	}
	if t.BPM != 0 && (t.BPM < slowest || t.BPM > fastest) {
		return doc, core.ValidationError(fmt.Sprintf("Between %.0f and %.0f BPM", slowest, fastest), nil)
	}
	if t.Key != "" {
		if _, ok := tonic(t.Key); !ok {
			return doc, core.ValidationError("That isn't a key", nil)
		}
	}
	doc.Prints = slices.Clone(doc.Prints)
	doc.Prints[i] = withTune(doc.Prints[i], t)
	return doc, nil
}

func withTune(p Print, t Tune) Print {
	p.Tunes = slices.DeleteFunc(slices.Clone(p.Tunes), func(x Tune) bool { return x.Section == t.Section })
	if t != (Tune{Section: t.Section}) {
		p.Tunes = append(p.Tunes, t)
	}
	return p
}
