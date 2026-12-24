package overprint

// Ways to take the edge off a change of section without giving it bars of its
// own: something from the next section slips in early, something from the last
// one hangs on, a voice is pulled in backwards, the tempo leans over. And one
// that listens to every change and does what each needs.

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/warp"
)

// LeadAsk says what comes in early.
type LeadAsk struct {
	// Section is the one that is ending ("" = every one).
	Section string `json:"section"`
	// Part is "music", "drums", "bass" or "voice" of the next section, "hang" for
	// this one's music carrying on into it, or "" for whatever suits the change.
	Part string  `json:"part"`
	Bars float64 `json:"bars"` // 0 = as fits
}

// Lead smooths a change of section, or all of them.
func (s *Service) Lead(doc Document, id string, ask LeadAsk) (Idea, error) {
	return lead(doc, id, ask, s.m.look)
}

func lead(doc Document, id string, ask LeadAsk, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	i, err := printIndex(doc, id)
	if err != nil {
		return none, err
	}
	b := workOn(doc, doc.Prints[i], look, 1)
	b.p = ready(b)
	was := slices.Clone(b.p.Blocks)
	b.p.Blocks = slices.Clone(b.p.Blocks)
	if ask.Section == "" {
		n, from := 0, -1.0
		for k := 0; k+1 < len(b.p.Sections); k++ {
			if b.smooth(k, false) {
				n++
				if from < 0 {
					from = b.p.Sections[k+1].Bar
				}
			}
		}
		if n == 0 {
			return none, core.ValidationError("Every change already flows", nil).WithHint("The + between two sections has more to choose from")
		}
		ids, _, _ := changed(was, b.p.Blocks)
		return idea(doc, i, b.p, made{said: fmt.Sprintf("Smoothed %d of %d changes", n, len(b.p.Sections)-1), touched: ids, from: math.Max(0, from-4), bars: 8}), nil
	}
	k := slices.IndexFunc(b.p.Sections, func(s arrange.Section) bool { return s.ID == ask.Section })
	if k < 0 || k+1 >= len(b.p.Sections) {
		return none, core.ValidationError("There's no section after this one to go to", nil)
	}
	z := b.p.Sections[k+1]
	said := "Smoothed into " + z.Name
	if ask.Part == "" {
		if !b.smooth(k, true) {
			return none, core.ValidationError("Nothing plays there to smooth it with", nil)
		}
	} else {
		n := b.leadBars(k, ask.Bars)
		if !b.bringEarly(k, ask.Part, n) {
			return none, core.ValidationError(map[string]string{
				"hang":  "No music plays at the end of this section to hang on",
				"voice": "No voice starts there",
			}[ask.Part], nil).WithHint("Only what isn't already playing across the line can come in early")
		}
		said = fmt.Sprintf("%s’s %s comes in %s early", z.Name, ask.Part, countBars(n))
		if ask.Part == "hang" {
			said = fmt.Sprintf("%s’s music hangs on for %s", b.p.Sections[k].Name, countBars(n))
		}
	}
	ids, _, _ := changed(was, b.p.Blocks)
	from := math.Max(0, z.Bar-math.Max(ask.Bars, 4))
	return idea(doc, i, b.p, made{said: said, touched: ids, from: from, bars: z.Bar - from + 2}), nil
}

func countBars(n float64) string {
	if n == 1 {
		return "one bar"
	}
	return fmt.Sprintf("%g bars", n)
}

// leadBars is how long a lead-in is: as asked, else by how long the section is.
func (b *desk) leadBars(k int, asked float64) float64 {
	bars := b.p.Sections[k].Bars
	n := asked
	if n <= 0 {
		switch {
		case bars >= 16:
			n = 8
		case bars >= 8:
			n = 4
		default:
			n = 2
		}
	}
	return math.Max(1, math.Min(math.Round(n), math.Floor(bars)))
}

// leadID marks what belongs to the way into a section, so that a new one
// takes the old one's place.
func leadID(section string) string { return "in-" + section + "-" }

// unlead takes off what an earlier lead-in laid.
func (b *desk) unlead(section, part string) {
	pre := leadID(section) + part
	b.p.Blocks = slices.DeleteFunc(b.p.Blocks, func(x arrange.Block) bool { return strings.HasPrefix(x.ID, pre) })
	for i := range b.p.Blocks {
		x := &b.p.Blocks[i]
		if slices.ContainsFunc(x.Moves, func(m arrange.Move) bool { return strings.HasPrefix(m.ID, pre) }) {
			x.Moves = slices.DeleteFunc(slices.Clone(x.Moves), func(m arrange.Move) bool { return strings.HasPrefix(m.ID, pre) })
		}
	}
}

// arriving are the blocks heard at a line, counted from it.
func arriving(p Print, at float64) []arrange.Block {
	coming := playingAt(p, at+0.25)
	for i, x := range coming {
		coming[i].Offset, coming[i].Bar, coming[i].Bars = math.Max(0, reading(x, at)), at, x.Bar+x.Bars-at
	}
	return coming
}

// bringEarly does one of the ways into the section after k. False = nothing there
// for it to use.
func (b *desk) bringEarly(k int, part string, n float64) bool {
	p := &b.p
	a, z := p.Sections[k], p.Sections[k+1]
	b.unlead(z.ID, part)
	at := z.Bar
	id := func() string { return leadID(z.ID) + part + newID("") }
	busy := func(source string, from, to float64) bool {
		return slices.ContainsFunc(p.Blocks, func(x arrange.Block) bool {
			return x.Source == source && !x.Muted && x.Bar < to-eps && x.Bar+x.Bars > from+eps
		})
	}
	done := false
	if part == "hang" {
		n = math.Min(n, z.Bars)
		for _, x := range playingAt(*p, at-0.5) {
			if partOfRole(b.info[x.Source]) != "music" || busy(x.Source, at+0.1, at+n) {
				continue
			}
			y, ok := b.onward(x, at, n, z.ID)
			if !ok {
				continue
			}
			y.ID, y.Gain, y.FadeOut = id(), curve(0, -2, n/2, -8, n, -20), math.Min(1, n/2)
			y.Moves = append(y.Moves, filterMove(0.5, 0.7, 0, n))
			p.Blocks = append(p.Blocks, y)
			done = true
		}
		return done
	}
	if part == "voice" {
		return b.pullIn(k, n, id)
	}
	for _, x := range arriving(*p, at) {
		if partOfRole(b.info[x.Source]) != part {
			continue
		}
		long := n
		if part == "bass" {
			long = math.Max(1, math.Round(n/2))
		}
		from := at - long
		if busy(x.Source, from, at-0.1) {
			continue
		}
		y, ok := b.before(x, from, long, a.ID)
		if !ok {
			continue
		}
		y.ID, y.FadeIn = id(), math.Min(1, long/4)
		switch part {
		case "music":
			// from far off, a little nearer every bar
			y.Gain = curve(0, -16, long*0.6, -6, long, -1)
			y.Moves = append(y.Moves, filterMove(0.68, 0.5, 0, long))
		case "drums":
			y.Gain = curve(0, -9, long*0.5, -3, long, 0)
			y.Moves = append(y.Moves, filterMove(0.68, 0.5, 0, long))
		case "bass":
			y.Gain = curve(0, -4, long/2, 0)
			// two basses at once is mud: the old one lets go
			for i := range p.Blocks {
				w := &p.Blocks[i]
				f, t := math.Max(w.Bar, from), math.Min(w.Bar+w.Bars, at)
				if partOfRole(b.info[w.Source]) == "bass" && !w.Muted && t-f > 0.05 {
					w.Moves = append(slices.Clone(w.Moves), arrange.Move{ID: id(), Kind: arrange.MoveDropOut, At: f - w.Bar, Bars: t - f, Amount: 1, Params: map[string]float64{}, Seed: 1})
				}
			}
		}
		p.Blocks = append(p.Blocks, y)
		done = true
	}
	return done
}

// pullIn starts the next section's voice early: the words that lead up to it
// when there are some, else its first word backwards, swelling into the line.
func (b *desk) pullIn(k int, n float64, id func() string) bool {
	p := &b.p
	a, z := p.Sections[k], p.Sections[k+1]
	first := -1
	for i, x := range p.Blocks {
		if partOfRole(b.info[x.Source]) == "voice" && !x.Muted && x.Bar >= z.Bar-1.3 && x.Bar < z.Bar+math.Min(4, z.Bars) && (first < 0 || x.Bar < p.Blocks[first].Bar) {
			first = i
		}
	}
	if first < 0 {
		return false
	}
	x := p.Blocks[first]
	other := slices.ContainsFunc(p.Blocks, func(y arrange.Block) bool {
		return partOfRole(b.info[y.Source]) == "voice" && !y.Muted && y.Bar < x.Bar-eps && y.Bar+y.Bars > x.Bar-1
	})
	if l, err := readLane(b.doc, x.Source, p.BPM, b.look); err == nil && !other && !x.Loop && x.Offset >= 1 && x.Bar >= 1 && l.has(x.Offset-1) {
		y := plainBlock(x.Source, x.Bar-1, 1, x.Offset-1, x.GainDB-3, a.ID)
		y.ID, y.FadeIn = id(), 0.25
		p.Blocks = append(p.Blocks, y)
		return true
	}
	p.Blocks[first].Moves = append(slices.Clone(x.Moves), arrange.Move{ID: id(), Kind: arrange.MoveReverseTail, At: 0, Bars: math.Min(2, math.Max(1, n/2)), Amount: 0.7, Params: map[string]float64{}, Seed: 1})
	return true
}

// smooth does what the change after section k needs. Unless it was asked for
// by name, one that already flows is left alone, and so is a silence before a
// drop: that one is meant.
func (b *desk) smooth(k int, asked bool) bool {
	p := &b.p
	a, z := p.Sections[k], p.Sections[k+1]
	ta, _ := tuneOf(*p, a.ID)
	tz, _ := tuneOf(*p, z.ID)
	x, y := bpmOr(ta, p.BPM), bpmOr(tz, p.BPM)
	n := b.leadBars(k, 0)
	done := false
	if x != y && !ta.Glide && !tz.Glide && tz.Ease == 0 {
		tz.Section, tz.Ease = z.ID, n
		*p = withTune(*p, tz)
		done = true
	}
	if !asked {
		if a.Name == "Transition" || z.Name == "Transition" || ta.Glide {
			return done
		}
		if slices.ContainsFunc(p.Blocks, func(x arrange.Block) bool { return strings.HasPrefix(x.ID, leadID(z.ID)) }) {
			return done
		}
		if len(playingAt(*p, z.Bar-0.1)) == 0 && len(playingAt(*p, z.Bar-2)) > 0 {
			return done
		}
		before, after, both := playingAt(*p, z.Bar-0.5), arriving(*p, z.Bar), 0
		for _, x := range after {
			if slices.ContainsFunc(before, func(y arrange.Block) bool { return y.Source == x.Source }) {
				both++
			}
		}
		// at least half of what plays goes straight across
		if len(before)+len(after) == 0 || both > 0 && 2*both >= max(len(before), len(after)) {
			return done
		}
	}
	switch {
	case b.bringEarly(k, "music", n):
		done = true
	default:
		// nothing new to hear from the next band: its drums come up instead, and
		// this one's music doesn't stop dead
		drums := b.bringEarly(k, "drums", math.Min(n, 4))
		done = b.bringEarly(k, "hang", math.Min(n, 4)) || drums || done
	}
	return b.bringEarly(k, "voice", math.Min(n, 4)) || done
}

// HostAsk makes a song lead: its voice says the key and its drums the tempo.
type HostAsk struct {
	Section string `json:"section"` // "" = every one
	// Host is a song, "sings" for whoever sings in each section, or "" to give
	// them back to the print.
	Host string `json:"host"`
	// Smooth adds a way into every change this makes.
	Smooth bool `json:"smooth"`
}

const hostSings = "sings"

// Host lets songs lead sections.
func (s *Service) Host(doc Document, id string, ask HostAsk) (Idea, error) {
	return host(doc, id, ask, s.m.look)
}

func host(doc Document, id string, ask HostAsk, look Lookup) (Idea, error) {
	none := Idea{Doc: doc, Touched: []string{}}
	i, err := printIndex(doc, id)
	if err != nil {
		return none, err
	}
	b := workOn(doc, doc.Prints[i], look, 1)
	b.p = ready(b)
	p := &b.p
	was := slices.Clone(p.Blocks)
	p.Blocks = slices.Clone(p.Blocks)
	leads := make([]string, len(p.Sections))
	switch ask.Host {
	case hostSings:
		for k, s := range p.Sections {
			leads[k] = b.sings(s)
		}
		// where nobody sings, the one before goes on; the opening waits for the first
		for k := 1; k < len(leads); k++ {
			if leads[k] == "" {
				leads[k] = leads[k-1]
			}
		}
		for k := len(leads) - 2; k >= 0; k-- {
			if leads[k] == "" {
				leads[k] = leads[k+1]
			}
		}
		if len(leads) == 0 || leads[0] == "" {
			return none, core.ValidationError("Nobody sings on this print", nil)
		}
	default:
		if ask.Host != "" && !slices.ContainsFunc(doc.Groups, func(g SongGroup) bool { return g.ID == ask.Host }) {
			return none, core.Errorf(core.CodeNotFound, "That song isn't on the sheet")
		}
		for k := range leads {
			leads[k] = ask.Host
		}
	}
	var touched []int
	said := ""
	for k, s := range p.Sections {
		if ask.Section != "" && s.ID != ask.Section {
			continue
		}
		t := Tune{Section: s.ID}
		if j := slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == leads[k] }); j >= 0 {
			g := doc.Groups[j]
			// a voice was sung over its own band, so the song's key is the voice's
			if t.Host = g.ID; g.Key != "" {
				t.Match = "exact"
			}
			if v := drumTempo(g, p.BPM); v > 0 && math.Abs(v-p.BPM) > 0.05 {
				t.BPM = v
			}
			said = fmt.Sprintf("“%s” leads %s", g.Name, s.Name)
			if g.Key != "" {
				said += " in " + g.Key
			}
			said += fmt.Sprintf(" at %g BPM", math.Round(bpmOr(t, p.BPM)*10)/10)
		} else {
			said = s.Name + " goes with the print again"
		}
		*p = withTune(*p, t)
		touched = append(touched, k)
	}
	if len(touched) == 0 {
		return none, core.Errorf(core.CodeNotFound, "That section is gone")
	}
	if ask.Section == "" {
		said = "Every section goes with the print again"
		if ask.Host != "" {
			said = "Each section follows its singer: the key of the voice, the tempo of the drums"
		}
	}
	// the tempo leans over at every change next to one that moved
	for k := 0; k+1 < len(p.Sections); k++ {
		if !slices.Contains(touched, k) && !slices.Contains(touched, k+1) {
			continue
		}
		ta, _ := tuneOf(*p, p.Sections[k].ID)
		tz, _ := tuneOf(*p, p.Sections[k+1].ID)
		moved := bpmOr(ta, p.BPM) != bpmOr(tz, p.BPM)
		if !moved {
			tz.Ease = 0
			*p = withTune(*p, tz)
		}
		if ask.Smooth && ask.Host != "" && (moved || ta.Host != tz.Host) {
			b.smooth(k, false)
		} else if moved && tz.Ease == 0 && !ta.Glide {
			tz.Ease = b.leadBars(k, 0)
			*p = withTune(*p, tz)
		}
	}
	ids, _, _ := changed(was, p.Blocks)
	at := p.Sections[touched[0]]
	return idea(doc, i, *p, made{said: said, touched: ids, from: at.Bar, bars: at.Bars}), nil
}

// sings is the song whose voice is heard longest in a section ("" = none).
func (b *desk) sings(s arrange.Section) string {
	long := map[string]float64{}
	best := ""
	for _, x := range b.p.Blocks {
		if r := b.info[x.Source]; x.Muted || partOfRole(r) != "voice" {
			continue
		}
		over := math.Min(x.Bar+x.Bars, s.Bar+s.Bars) - math.Max(x.Bar, s.Bar)
		g, ok := songWith(b.doc, x.Source)
		if over <= 0.5 || !ok {
			continue
		}
		if long[g] += over; best == "" || long[g] > long[best] {
			best = g
		}
	}
	return best
}

// drumTempo is a song's own tempo as it falls on a print's: its grid is read
// from its drums whenever it has some.
func drumTempo(g SongGroup, bpm float64) float64 {
	if g.Grid.BPM <= 0 || g.HitsOnly {
		return 0
	}
	v := math.Round(g.Grid.BPM*warp.Factor(g.Grid.BPM, bpm)*100) / 100
	if v < slowest || v > fastest {
		return 0
	}
	return v
}
