package overprint

// Transitions: how one section turns into the next, the way a DJ would do it.
// What leaves thins out and lets go of its bass half way; what comes slips in
// from before the bar it is heard at, high end first, and takes the bass over.
// One voice at a time. Either in bars of its own between the two, or inside the
// last bars of the section that is ending.

import (
	"fmt"
	"math"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
)

// BlendAsk says where and how.
type BlendAsk struct {
	// Section is the one that is ending.
	Section string `json:"section"`
	// Inside does it in the section's own last bars; otherwise the transition is
	// a new section after it.
	Inside bool    `json:"inside"`
	Bars   float64 `json:"bars"`
}

// Blend makes a smooth way from a section into the next.
func (s *Service) Blend(doc Document, id string, ask BlendAsk) (Idea, error) {
	return blend(doc, id, ask, s.m.look)
}

func blend(doc Document, id string, ask BlendAsk, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	i, err := printIndex(doc, id)
	if err != nil {
		return none, err
	}
	b := workOn(doc, doc.Prints[i], look, 1)
	b.p = ready(b)
	p := &b.p
	k := slices.IndexFunc(p.Sections, func(s arrange.Section) bool { return s.ID == ask.Section })
	if k < 0 || k+1 >= len(p.Sections) {
		return none, core.ValidationError("There's no section after this one to go to", nil)
	}
	a, z := p.Sections[k], p.Sections[k+1]
	n := math.Round(ask.Bars)
	if n < 2 || n > 32 {
		n = 8
	}
	if ask.Inside {
		n = math.Max(1, math.Min(n, math.Floor(a.Bars-1)))
		if a.Bars < 2 {
			return none, core.ValidationError(fmt.Sprintf("%s is too short for that", a.Name), nil).WithHint("Add a transition section instead")
		}
	}
	was := slices.Clone(p.Blocks)
	at := z.Bar
	leaving := playingAt(*p, at-0.5)
	coming := playingAt(*p, at+0.25)
	for i, x := range coming { // counted from the line
		coming[i].Offset, coming[i].Bar, coming[i].Bars = math.Max(0, reading(x, at)), at, x.Bar+x.Bars-at
	}
	if len(leaving)+len(coming) == 0 {
		return none, core.ValidationError("Nothing plays on either side of that line", nil)
	}
	// two tempos meet: the bars between them glide
	x, _ := tuneOf(*p, a.ID)
	y, _ := tuneOf(*p, z.ID)
	glides := bpmOr(x, p.BPM) != bpmOr(y, p.BPM)
	from := at - n
	name := "Transition"
	if !ask.Inside {
		from = at
		openGap(p, at, n)
		at += n
	}
	if !ask.Inside || glides {
		id := newID("n")
		p.Sections = slices.Clone(p.Sections)
		if ask.Inside {
			p.Sections[k].Bars -= n
		}
		p.Sections = slices.Insert(p.Sections, k+1, arrange.Section{ID: id, Name: name, Bar: from, Bars: n, Color: "violet"})
		t := x
		t.Section, t.BPM, t.Glide = id, 0, glides
		*p = withTune(*p, t)
	}
	splitAt(p, from)
	b.leave(leaving, coming, from, n, ask.Inside)
	b.come(leaving, coming, from, n)
	ids, _, _ := changed(was, p.Blocks)
	said := fmt.Sprintf("%.0f bars from %s into %s", n, a.Name, z.Name)
	if ask.Inside {
		said = fmt.Sprintf("%s turns into %s over its last %.0f bars", a.Name, z.Name, n)
	}
	return idea(doc, i, *p, made{said: said, touched: ids, from: from, bars: n}), nil
}

func bpmOr(t Tune, bpm float64) float64 {
	if t.BPM > 0 {
		return t.BPM
	}
	return bpm
}

// playingAt are the blocks heard at a bar, one a track.
func playingAt(p Print, bar float64) (out []arrange.Block) {
	for _, x := range p.Blocks {
		if !x.Muted && x.Bar <= bar && x.Bar+x.Bars > bar && !slices.ContainsFunc(out, func(y arrange.Block) bool { return y.Source == x.Source }) {
			out = append(out, x)
		}
	}
	return out
}

func curve(at ...float64) []arrange.CurvePoint {
	out := make([]arrange.CurvePoint, 0, len(at)/2)
	for i := 0; i+1 < len(at); i += 2 {
		out = append(out, arrange.CurvePoint{At: at[i], V: at[i+1]})
	}
	return out
}

func plainBlock(source string, bar, bars, offset, gain float64, section string) arrange.Block {
	return arrange.Block{
		ID: newID("b"), Source: source, Bar: bar, Bars: bars, Offset: offset, GainDB: gain, Section: section,
		Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{},
		// a layered bass drum or a held chord is what a mix sounds like here
		OnPurpose: []arrange.Promise{arrange.PromiseLowEnd, arrange.PromiseClash},
	}
}

func filterMove(from, to, at, bars float64) arrange.Move {
	return arrange.Move{ID: "blend-" + newID("m"), Kind: arrange.MoveFilterBuild, At: at, Bars: bars, Amount: 1, Params: map[string]float64{"from": from, "to": to}, Seed: 1}
}

// leave thins out what doesn't go on.
func (b *desk) leave(leaving, coming []arrange.Block, from, n float64, inside bool) {
	p := &b.p
	section := sectionAt(p.Sections, from)
	for _, x := range leaving {
		part := partOfRole(b.info[x.Source])
		// a track that is on both sides just plays through
		stays := slices.ContainsFunc(coming, func(y arrange.Block) bool { return y.Source == x.Source })
		var mine []*arrange.Block
		if inside {
			for i := range p.Blocks {
				if y := &p.Blocks[i]; y.Source == x.Source && y.Bar >= from-eps && y.Bar < from+n-eps {
					mine = append(mine, y)
				}
			}
		} else if part != "voice" { // its line is sung; the space is the point
			y, ok := b.onward(x, from, n, section)
			if !ok {
				continue
			}
			p.Blocks = append(p.Blocks, y)
			mine = append(mine, &p.Blocks[len(p.Blocks)-1])
		}
		if stays {
			continue
		}
		if !inside && part == "voice" {
			for i := range p.Blocks {
				if y := &p.Blocks[i]; y.Source == x.Source && math.Abs(y.Bar+y.Bars-from) < 1.3 {
					ring(y)
				}
			}
			continue
		}
		for _, y := range mine {
			b.thin(y, part, from, n)
		}
	}
	p.Blocks = slices.DeleteFunc(p.Blocks, func(y arrange.Block) bool { return y.Bars < 0.02 })
}

// ring lets a voice's last word echo away.
func ring(y *arrange.Block) {
	y.Moves = append(slices.Clone(y.Moves), arrange.Move{ID: "blend-" + newID("m"), Kind: arrange.MoveEchoOut, At: math.Max(0, y.Bars-0.25), Bars: math.Min(0.25, y.Bars), Amount: 0.7, Params: map[string]float64{}, Seed: 1})
}

// thin is one leaving block's way out, by what it is.
func (b *desk) thin(y *arrange.Block, part string, from, n float64) {
	at := y.Bar - from // where in the transition it starts
	level := func(points ...float64) {
		g := []arrange.CurvePoint{}
		for i := 0; i+1 < len(points); i += 2 {
			g = append(g, arrange.CurvePoint{At: points[i]*n - at, V: points[i+1]})
		}
		y.Gain = g
	}
	switch part {
	case "bass":
		// the bass changes hands half way
		if stop := from + n/2; y.Bar+y.Bars > stop {
			y.Bars = math.Max(0, stop-y.Bar)
			y.FadeOut = math.Min(0.25, y.Bars)
		}
	case "drums":
		level(0, 0, 0.5, -1, 0.75, -5, 1, -14)
		if a := math.Max(0, n/2-at); y.Bars-a > 0.1 {
			y.Moves = append(slices.Clone(y.Moves), filterMove(0.5, 0.74, a, y.Bars-a))
		}
	case "voice":
		if y.Bar+y.Bars >= from+n-1.3 {
			ring(y)
		}
	default:
		level(0, 0, 0.4, -2, 0.8, -9, 1, -20)
		y.Moves = append(slices.Clone(y.Moves), filterMove(0.5-0.16*at/n, 0.5-0.16*math.Min(1, (at+y.Bars)/n), 0, y.Bars))
		y.FadeOut = math.Min(1, y.Bars/2)
	}
}

// come brings the next section's tracks in early.
func (b *desk) come(leaving, coming []arrange.Block, from, n float64) {
	p := &b.p
	section := sectionAt(p.Sections, from)
	hasBass := slices.ContainsFunc(leaving, func(x arrange.Block) bool { return partOfRole(b.info[x.Source]) == "bass" })
	for _, x := range coming {
		part := partOfRole(b.info[x.Source])
		if part == "voice" || slices.ContainsFunc(leaving, func(y arrange.Block) bool { return y.Source == x.Source }) {
			continue
		}
		start, bars := from, n
		if part == "bass" {
			if !hasBass && n >= 8 {
				start, bars = from+n-4, 4
			} else {
				start, bars = from+n/2, n/2
			}
		}
		y, ok := b.before(x, start, bars, section)
		if !ok {
			continue
		}
		switch part {
		case "bass":
			y.Gain = curve(0, -4, math.Min(2, bars/2), 0)
		case "drums":
			y.Gain = curve(0, -13, bars*0.5, -4, bars, 0)
			y.Moves = append(y.Moves, filterMove(0.76, 0.5, 0, bars*0.75))
		default:
			y.Gain = curve(0, -18, bars*0.5, -6, bars, 0)
			y.Moves = append(y.Moves, filterMove(0.7, 0.5, 0, bars))
		}
		y.FadeIn = math.Min(1, bars/4)
		p.Blocks = append(p.Blocks, y)
	}
}

func sectionAt(secs []arrange.Section, bar float64) string {
	for _, s := range secs {
		if bar >= s.Bar-eps && bar < s.Bar+s.Bars-eps {
			return s.ID
		}
	}
	return ""
}

// onward reads a track on from where it stopped; when nothing plays there it
// goes round its last four bars.
func (b *desk) onward(x arrange.Block, at, n float64, section string) (arrange.Block, bool) {
	l, err := readLane(b.doc, x.Source, b.p.BPM, b.look)
	if err != nil {
		return x, false
	}
	next := reading(x, x.Bar+x.Bars)
	if x.Loop {
		y := plainBlock(x.Source, at, n, x.Offset, x.GainDB, section)
		y.Loop, y.LoopBars, y.Speed = true, x.LoopBars, x.Speed
		return y, true
	}
	y := plainBlock(x.Source, at, n, next, x.GainDB, section)
	y.Speed = x.Speed
	if l.share(math.Round(next), int(n)) >= 0.6 && next+n <= l.length+0.01 {
		return y, true
	}
	back := math.Min(4, math.Max(1, math.Floor(next)))
	y.Offset, y.Loop, y.LoopBars = math.Max(0, next-back), true, back
	return y, l.share(math.Round(y.Offset), int(back)) > 0
}

// before reads a track up to where it comes in; when nothing plays there it
// goes round the first four bars it will play.
func (b *desk) before(x arrange.Block, at, n float64, section string) (arrange.Block, bool) {
	l, err := readLane(b.doc, x.Source, b.p.BPM, b.look)
	if err != nil {
		return x, false
	}
	if from := x.Offset - n; !x.Loop && from >= 0 && l.share(math.Round(from), int(n)) >= 0.75 {
		return plainBlock(x.Source, at, n, from, x.GainDB, section), true
	}
	y := plainBlock(x.Source, at, n, x.Offset, x.GainDB, section)
	y.Loop, y.LoopBars = true, math.Min(4, math.Max(1, math.Floor(x.Bars)))
	if x.Loop && x.LoopBars > 0 {
		y.LoopBars = x.LoopBars
	}
	return y, true
}
