package angles

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange"
)

// Homes are loops, so they come in whole phrases.
func square(n float64) float64 {
	for _, v := range []float64{8, 4, 2, 1, 0.5, 0.25} {
		if n >= v-1e-9 {
			return v
		}
	}
	return n
}

// setUp casts and finds homes of up to n bars.
func (p *pen) setUp(n float64) cast {
	c := p.casting()
	p.homes(&c, square(n))
	return c
}

// head is the first n bars of a fragment.
func head(f Frag, n float64) Frag {
	f.Bars = math.Min(f.Bars, n)
	return f
}

// cut is [at, at+n) within a fragment.
func cutOf(f Frag, at, n float64) Frag {
	at = math.Min(at, math.Max(0, f.Bars-0.25))
	return Frag{f.Song, f.From + at, math.Min(n, f.Bars-at)}
}

func both(c cast) bool { return c.voice != c.bed }

func titles(c cast) string {
	if both(c) {
		return c.voice.Name + " over " + c.bed.Name
	}
	return c.bed.Name
}

// ---------- the plain mash-up ----------

func straight(p *pen) error {
	c := p.setUp(8)
	if c.bed.Band() == nil {
		return errNothing
	}
	if h := p.host(); h != nil {
		p.hosted(c, h)
		return nil
	}
	intro := c.bed.Tune()
	if p.rng.IntN(2) == 0 {
		intro = c.bed.Rhythm()
	}
	if c.voice.Sings() {
		lines := p.lines(c.voice, c.say, 3)
		if len(lines) == 0 {
			lines = c.voice.takeLines(1, 16, c.voice.loud)
		}
		var chorus, verse []Frag
		if len(lines) > 0 {
			chorus, verse = lines[:1], lines[min(1, len(lines)-1):]
			if p.rng.IntN(2) == 0 && len(lines) > 1 {
				chorus, verse = lines[1:2], lines[:1]
			}
		}
		s := p.section("Intro", 4)
		p.loop(c.home, intro, s.Bar, s.Bars)
		s = p.section("Verse", 8)
		p.loop(c.home, c.bed.Rhythm(), s.Bar, s.Bars)
		p.sing(verse, s.Bar, s.Bars, 1)
		s = p.section("Chorus", 8)
		p.loop(c.home, c.bed.Band(), s.Bar, s.Bars)
		p.sing(chorus, s.Bar, s.Bars, 0)
		s = p.section("Break", 4)
		p.loop(c.home, c.bed.Tune(), s.Bar, s.Bars, filter(0.25, 0.5))
		p.sing(verse, s.Bar, s.Bars, 0)
		s = p.section("Chorus again", 8)
		p.loop(c.home, c.bed.Band(), s.Bar, s.Bars)
		p.sing(chorus, s.Bar, s.Bars, 0)
		s = p.section("Outro", 4)
		p.loop(c.home, intro, s.Bar, s.Bars, fades(0, 4))
		p.out.Name = titles(c)
		p.out.Story = fmt.Sprintf("“%s” sings over “%s”", c.voice.Name, c.bed.Name)
		if !both(c) {
			p.out.Story = fmt.Sprintf("“%s”, taken apart and set again", c.bed.Name)
		}
		return nil
	}
	a, z := c.bed, c.voice
	af, zf := c.home, c.say
	if both(c) && p.rng.IntN(2) == 0 {
		a, z, af, zf = z, a, zf, af
	}
	s := p.section("Intro", 4)
	p.loop(af, a.Tune(), s.Bar, s.Bars, filter(0.3, 0.5))
	if both(c) {
		for i, x := range []Frag{af, zf, af, zf} {
			s = p.section([]string{"One", "Other", "One again", "Other again"}[i], 8)
			p.loop(x, x.Song.Band(), s.Bar, s.Bars, when(i >= 2, move(arrange.MoveEchoOut, -1, 1, 0.7, nil)))
			// the other song's tune keeps a foot in the door
			if i == 3 {
				p.loop(af, a.Rhythm(), s.Bar, s.Bars)
			}
		}
		p.out.Name = a.Name + " / " + z.Name
		p.out.Story = fmt.Sprintf("“%s” and “%s” take turns", a.Name, z.Name)
	} else {
		s = p.section("The feet", 8)
		p.loop(af, a.Rhythm(), s.Bar, s.Bars)
		s = p.section("All of it", 8)
		p.loop(af, a.Band(), s.Bar, s.Bars)
		s = p.section("Cut up", 8)
		p.loop(af, a.Drums, s.Bar, s.Bars, move(arrange.MoveChop, 0, 0, 1, nil))
		p.loop(af, a.Tune(), s.Bar, s.Bars, move(arrange.MoveCallResponse, 0, 0, 1, map[string]float64{"phase": 1}))
		s = p.section("All of it again", 8)
		p.loop(af, a.Band(), s.Bar, s.Bars, move(arrange.MoveWiden, 0, 0, 0.6, nil))
		p.out.Name = a.Name + ", again"
		p.out.Story = fmt.Sprintf("“%s”, taken apart and set again", a.Name)
	}
	s = p.section("Outro", 4)
	p.loop(af, a.Tune(), s.Bar, s.Bars, fades(0, 4))
	return nil
}

func (p *pen) host() *Song {
	for _, s := range p.m.Songs {
		if s.ID == p.m.Host {
			return s
		}
	}
	return nil
}

// hosted borrows a host's shape: how loud each of its eight-bar stretches is
// decides who plays. None of its audio comes with the shape.
func (p *pen) hosted(c cast, h *Song) {
	lines := p.lines(c.voice, c.say, 3)
	n := min(7, max(3, int(h.bars/8)))
	top := 0.0
	for _, e := range h.energy {
		top = math.Max(top, e)
	}
	for i := range n {
		level := h.loud(float64(i)*h.bars/float64(n), 8) / math.Max(top, 1e-9)
		s := p.section(fmt.Sprintf("As “%s” goes: %d", h.Name, i+1), 8)
		switch {
		case level < 0.45:
			p.loop(c.home, c.bed.Tune(), s.Bar, s.Bars, filter(0.3, 0.5))
		case level < 0.72:
			p.loop(c.home, c.bed.Rhythm(), s.Bar, s.Bars)
			p.sing(lines, s.Bar, s.Bars, 1)
		default:
			p.loop(c.home, c.bed.Band(), s.Bar, s.Bars)
			p.sing(lines, s.Bar, s.Bars, 0)
		}
	}
	p.out.Name = titles(c) + ", in " + h.Name + "’s shape"
	p.out.Story = fmt.Sprintf("Built to the shape of “%s”", h.Name)
}

// ---------- the eight ----------

func bassline(p *pen) error {
	c := p.setUp(4)
	lead := c.bed
	for _, s := range []*Song{c.bed, c.voice} {
		if len(s.Bass) > 0 {
			lead = s
			break
		}
	}
	home := c.home
	if lead != c.bed {
		home = c.say
	}
	line := lead.Bass
	var as dress = gain(3)
	if len(line) == 0 {
		line = lead.Band()
		low := filter(0.2, 0.2)
		as = func(b *arrange.Block) { low(b); b.GainDB += 3 }
		p.note("There’s no bass part, so the low end of " + lead.Name + " stands in")
	}
	others := c.voice
	ofrag := c.say
	if others == lead {
		others, ofrag = c.bed, c.home
	}
	drums := c.bed.Drums
	dfrag := c.home
	if len(drums) == 0 {
		drums, dfrag = others.Drums, ofrag
	}
	lines := p.lines(c.voice, c.say, 2)
	answer := []dress{move(arrange.MoveCallResponse, 0, 0, 1, map[string]float64{"phase": 1}), purpose(arrange.PromiseWords), gain(-3)}

	s := p.section("The bass, alone", 4)
	p.loop(home, line, s.Bar, s.Bars, as)
	s = p.section("It asks", 8)
	p.loop(home, line, s.Bar, s.Bars, as)
	p.loop(dfrag, drums, s.Bar, s.Bars, gain(-2))
	p.sing(lines, s.Bar, s.Bars, 1, answer...)
	s = p.section("Everything answers", 8)
	p.loop(home, line, s.Bar, s.Bars, as, move(arrange.MoveWiden, 4, 4, 0.5, nil))
	p.loop(dfrag, drums, s.Bar, s.Bars)
	p.loop(ofrag, others.Melody, s.Bar, s.Bars, move(arrange.MoveGate, 0, 0, 1, map[string]float64{"div": 8}), move(arrange.MoveCallResponse, 0, 0, 1, map[string]float64{"phase": 1}), gain(-2))
	p.sing(lines, s.Bar+4, 4, 0, answer...)
	s = p.section("It gets the last word", 8)
	p.loop(home, line, s.Bar, s.Bars, as, move(arrange.MoveEchoOut, -1, 1, 0.9, nil))
	p.loop(dfrag, drums, s.Bar, 4, filter(0.5, 0.8))
	p.out.Name = "The bassline’s side of " + lead.Name
	p.out.Story = fmt.Sprintf("The bass of “%s” leads and everything else reacts to it", lead.Name)
	return nil
}

func between(p *pen) error {
	c := p.casting()
	v := c.voice
	if !v.Sings() {
		return noSinging(v)
	}
	p.homes(&c, 2)
	room := p.quiet(c.bed, 2)
	whole := p.lines(c.voice, c.say, 1)
	if len(whole) == 0 {
		whole = v.takeLines(1, 16, v.loud)
	}
	if len(whole) == 0 {
		return noSinging(v)
	}
	// Tails and breaths: the half bar as a line ends and the one before it starts.
	var bits []Frag
	for _, i := range p.rng.Perm(len(v.lines)) {
		if len(bits) == 6 {
			break
		}
		l := v.lines[i]
		at := l[1] - 0.2
		if len(bits)%2 == 1 {
			at = l[0] - 0.3
		}
		if f := v.takeAt(math.Max(0, at), 0.5); f.ok() {
			bits = append(bits, f)
		}
	}
	if len(bits) == 0 {
		bits = []Frag{cutOf(whole[0], whole[0].Bars-0.5, 0.5)}
	}
	bit := func(part Part, f Frag, bar float64, with ...dress) {
		if b := p.put(part, bar, f.Bars, f.From); b != nil {
			purpose(arrange.PromiseWords)(b)
			for _, d := range with {
				d(b)
			}
		}
	}
	air := func(s arrange.Section, from, to, db float64) {
		p.loop(room, c.bed.Tune(), s.Bar, s.Bars, filter(from, to), gain(db), move(arrange.MoveFog, 0, 0, 0.7, nil))
	}
	s := p.section("The room", 8)
	air(s, 0.16, 0.3, -6)
	s = p.section("Breaths", 8)
	air(s, 0.3, 0.3, -8)
	for k, at := range []float64{0, 1.75, 3, 4.5, 5.25, 7} {
		f := bits[k%len(bits)]
		for _, part := range v.Voice {
			bit(part, f, s.Bar+at, move(arrange.MoveEchoOut, 0, 0, 0.8, nil), gain(2))
		}
	}
	s = p.section("A pulse", 8)
	p.loop(room, c.bed.Drums, s.Bar, s.Bars, filter(0.75, 0.55), gain(-3))
	for k := range 4 {
		f := bits[(k+1)%len(bits)]
		for _, part := range v.Voice {
			bit(part, f, s.Bar+float64(k)*2+1.5, func(b *arrange.Block) { b.Reverse = true })
		}
	}
	s = p.section("The line", math.Ceil(whole[0].Bars)+1)
	p.line(whole[0], s.Bar, gain(2))
	s = p.section("Afterwards", 8)
	air(s, 0.3, 0.14, -7)
	for _, part := range v.Voice {
		bit(part, bits[0], s.Bar+1, move(arrange.MoveEchoOut, 0, 0, 1, nil), gain(-4))
		bit(part, bits[len(bits)-1], s.Bar+4.5, move(arrange.MoveEchoOut, 0, 0, 1, nil), gain(-9))
	}
	p.out.Name = "Between the words of " + v.Name
	p.out.Story = fmt.Sprintf("Breaths and tails of “%s” over the room of “%s”; one line gets through", v.Name, c.bed.Name)
	return nil
}

func twentyYears(p *pen) error {
	c := p.setUp(4)
	clear := p.lines(c.voice, c.say, 1)
	old := func(a, z, db float64) []dress {
		return []dress{filter(a, z), gain(db), move(arrange.MoveFog, 0, 0, 0.6, nil)}
	}
	s := p.section("Static", 8)
	p.loop(head(c.home, 2), c.bed.Tune(), s.Bar, s.Bars, append(old(0.2, 0.28, -5), fades(4, 0))...)
	s = p.section("Half remembered", 8)
	p.loop(c.home, c.bed.Tune(), s.Bar, s.Bars, old(0.28, 0.32, -6)...)
	p.loop(c.home, c.bed.Drums, s.Bar, s.Bars, filter(0.22, 0.3), gain(-7))
	s = p.section("The one clear thing", 8)
	if len(clear) > 0 {
		p.sing(clear, s.Bar, s.Bars, 1, gain(2))
		p.loop(head(c.home, 2), c.bed.Tune(), s.Bar, s.Bars, old(0.18, 0.18, -13)...)
	} else {
		p.loop(c.home, c.bed.Tune(), s.Bar, s.Bars, gain(1))
	}
	s = p.section("Going", 8)
	p.loop(head(c.home, 2), c.bed.Tune(), s.Bar, s.Bars, append(old(0.3, 0.12, -7), fades(0, 6), move(arrange.MoveTapeStop, -1, 1, 1, nil))...)
	p.out.Name = titles(c) + ", twenty years later"
	p.out.Story = fmt.Sprintf("“%s” remembered badly, except for one thing", c.voice.Name)
	return nil
}

func neverGetsThere(p *pen) error {
	c := p.casting()
	if len(c.bed.Band()) == 0 {
		return errNothing
	}
	// Where the chorus is: the loudest stretch. It is never played. What comes
	// before it is.
	best, loud := 4.0, -1.0
	for at := 4.0; at+4 <= c.bed.bars; at += 4 {
		if v := c.bed.loud(at, 8) + 0.3*c.bed.sung(at, 8); v > loud {
			best, loud = at, v
		}
	}
	c.home = c.bed.takeAt(best-4, square(math.Min(4, math.Max(1, c.bed.budget*0.7))))
	c.say = c.home
	if c.voice != c.bed {
		c.say = c.voice.take(square(math.Min(4, math.Max(1, c.voice.budget*0.6))), c.voice.sung)
	}
	lines := p.lines(c.voice, c.say, 2)
	approach := c.home
	// the last bar before it would have arrived
	lip := cutOf(approach, approach.Bars-1, 1)
	round := func(name string, bars, top float64, div float64) {
		s := p.section(name, bars)
		p.loop(approach, c.bed.Rhythm(), s.Bar, bars-1, filter(0.5, top))
		p.loop(approach, c.bed.Melody, s.Bar, bars-1, filter(0.5, top))
		p.sing(lines, s.Bar, bars-1, 0)
		p.loop(lip, c.bed.Band(), s.Bar+bars-1, 1, filter(top, top+0.06),
			move(arrange.MoveStutter, 0, 0.75, 1, map[string]float64{"div": div}), move(arrange.MoveDropOut, 0.75, 0.25, 1, nil), purpose(arrange.PromiseWords, arrange.PromiseClean))
	}
	round("Nearly", 8, 0.68, 8)
	round("Nearly there", 8, 0.76, 16)
	round("Here it comes", 4, 0.84, 16)
	s := p.section("Here it", 4)
	for i, n := range []float64{1, 1, 0.5, 0.5, 0.25, 0.25, 0.25} {
		at := 0.0
		for _, x := range []float64{1, 1, 0.5, 0.5, 0.25, 0.25, 0.25}[:i] {
			at += x
		}
		for _, part := range c.bed.Band() {
			if b := p.put(part, s.Bar+at, n, lip.From); b != nil {
				filter(0.6+0.05*float64(i), 0.62+0.05*float64(i))(b)
				purpose(arrange.PromiseWords, arrange.PromiseClean)(b)
			}
		}
	}
	s = p.section("Not yet", 2)
	p.loop(lip, c.bed.Tune(), s.Bar, 0.25, purpose(arrange.PromiseWords, arrange.PromiseClean), move(arrange.MoveEchoOut, 0, 0, 1, nil))
	p.out.Name = titles(c) + " never gets there"
	p.out.Story = fmt.Sprintf("The climb before the big moment of “%s”, four times over, and never the moment", c.bed.Name)
	return nil
}

// syllable is one short sung thing: a transcribed word if there is one, else the
// start of a line.
func (p *pen) syllable(v *Song) (Frag, bool) {
	var all []float64
	for _, w := range v.Words {
		if n := w[1] - w[0]; n > 0.06 && n < 0.6 {
			all = append(all, w[0])
		}
	}
	if len(all) == 0 {
		tr := v.Voice[0].Track
		if tr != nil {
			for _, l := range v.lines {
				for _, n := range tr.Notes {
					at := barOf(tr, n.AtMs)
					if at >= l[0]-0.05 && at < l[1] && n.Ms > 150 {
						all = append(all, at)
					}
				}
			}
		}
	}
	for _, l := range v.lines {
		all = append(all, l[0])
	}
	// one of the first few good ones, by the seed
	at := all[p.rng.IntN(min(len(all), 12))]
	f := v.takeAt(math.Max(0, at-0.01), 0.25)
	return f, f.ok()
}

func oneWord(p *pen) error {
	c := p.casting()
	v := c.voice
	if !v.Sings() {
		return noSinging(v)
	}
	w, ok := p.syllable(v)
	if !ok {
		return noSinging(v)
	}
	src := v.Voice[0]
	hit := func(bar, n float64, st, db float64, with ...dress) {
		if b := p.put(src, bar, n, w.From); b != nil {
			b.Shift, b.GainDB = st, db
			purpose(arrange.PromiseWords, arrange.PromiseStretch, arrange.PromiseClash)(b)
			for _, d := range with {
				d(b)
			}
		}
	}
	tunes := [][]float64{{0, 3, 5, 3, 7, 5, 3, -2}, {0, 0, 7, 5, 3, 5, 3, 0}, {7, 5, 3, 0, 3, 5, 7, 10}, {0, -2, 0, 3, 0, -5, -2, 0}}
	tune := tunes[p.rng.IntN(len(tunes))]
	roots := [][]float64{{0, 0, -4, -2}, {0, -5, -4, -2}, {0, 3, -2, -4}}[p.rng.IntN(3)]
	// A looped slice is one block, so a whole section is a handful of them.
	loop := func(bar, n, every, st, db float64, with ...dress) {
		if b := p.put(src, bar, n, w.From); b != nil {
			b.Loop, b.LoopBars, b.Shift, b.GainDB = true, every, st, db
			purpose(arrange.PromiseWords, arrange.PromiseStretch, arrange.PromiseClash)(b)
			for _, d := range with {
				d(b)
			}
		}
	}
	kick := func(bar, n float64) { loop(bar, n, 0.25, -12, 1, filter(0.22, 0.18)) }
	hats := func(bar, n float64) {
		loop(bar+0.125, n-0.125, 0.25, 12, -9, filter(0.78, 0.78), move(arrange.MoveGate, 0, 0, 1, map[string]float64{"div": 8}))
	}
	bass := func(bar, n float64, i int) {
		loop(bar, n, 0.375, roots[i%len(roots)]-12, -3, filter(0.3, 0.3))
	}
	sing := func(bar float64, i int) {
		for k, at := range []float64{0, 0.5} {
			hit(bar+at, 0.375, tune[(i*2+k)%len(tune)], -2, move(arrange.MoveWiden, 0, 0, 0.5, nil))
		}
	}
	s := p.section("The word", 4)
	for i := range 4 {
		hit(s.Bar+float64(i), 0.25, 0, 0, when(i == 3, move(arrange.MoveEchoOut, 0, 0, 0.8, nil)))
	}
	s = p.section("It learns to keep time", 8)
	kick(s.Bar, 8)
	hats(s.Bar+4, 4)
	for i := range 8 {
		hit(s.Bar+float64(i)+0.25, 0.25, 0, -4)
	}
	s = p.section("It grows a bass", 8)
	kick(s.Bar, 8)
	hats(s.Bar, 8)
	for i := range 4 {
		bass(s.Bar+float64(i)*2, 2, i)
	}
	s = p.section("It sings", 8)
	kick(s.Bar, 8)
	for i := range 4 {
		bass(s.Bar+float64(i)*2, 2, i)
		hats(s.Bar+float64(i)*2+1, 1)
	}
	for i := range 8 {
		sing(s.Bar+float64(i), i)
	}
	s = p.section("The word, again", 2)
	hit(s.Bar, 0.25, 0, 0)
	hit(s.Bar+1, 0.25, -12, 0, move(arrange.MoveEchoOut, 0, 0, 1, nil))
	p.out.Name = "One word from " + v.Name
	p.out.Story = fmt.Sprintf("One syllable of “%s” plays the kick, the hats, the bass and the tune", v.Name)
	return nil
}

func otherPerson(p *pen) error {
	c := p.casting()
	a := c.voice
	if !a.Sings() {
		return noSinging(a)
	}
	var b *Song
	for _, s := range p.m.Songs {
		if s != a && s.Sings() {
			b = s
		}
	}
	if an := p.m.Anchor; an != nil {
		for _, s := range p.m.Songs {
			if s.ID == an.A && s.Sings() {
				a = s
			}
		}
		for _, s := range p.m.Songs {
			if s.ID == an.B && s.Sings() && s != a {
				b = s
			}
		}
	}
	c.voice, c.bed = a, a
	if len(a.Band()) == 0 {
		for _, s := range p.m.Songs {
			if len(s.Band()) > 0 {
				c.bed = s
			}
		}
	}
	p.homes(&c, 4)
	al := p.lines(a, c.say, 2)
	var bl []Frag
	replying := []dress{move(arrange.MoveWiden, 0, 0, 0.8, nil)}
	if b != nil {
		bh := b.take(square(math.Min(4, math.Max(1, b.budget*0.6))), b.sung)
		if an := p.m.Anchor; an != nil && b.ID == an.B {
			bh = b.takeAt(an.BBar, math.Max(2, an.Bars))
		}
		bl = p.lines(b, bh, 2)
	}
	if len(bl) == 0 {
		b = a
		bl = a.takeLines(2, 6, a.loud)
		replying = []dress{telephone(), move(arrange.MoveFog, 0, 0, 0.5, nil), shift(-4), purpose(arrange.PromiseStretch, arrange.PromiseClash)}
		p.note("Only one voice on the sheet, so the answer is the same singer from far off. Add a second song that sings")
	}
	if len(al) == 0 || len(bl) == 0 {
		return noSinging(a)
	}
	bed := c.bed
	s := p.section("Somebody speaks", 8)
	p.loop(c.home, bed.Tune(), s.Bar, s.Bars, filter(0.34, 0.4), gain(-4))
	p.line(al[0], s.Bar+1)
	s = p.section("Somebody answers", 8)
	p.loop(c.home, bed.Tune(), s.Bar, s.Bars, gain(-3))
	p.loop(c.home, bed.Drums, s.Bar, s.Bars, gain(-5))
	p.line(bl[0], s.Bar+1, replying...)
	s = p.section("Closer", 8)
	p.loop(c.home, bed.Rhythm(), s.Bar, s.Bars, gain(-2))
	p.line(al[len(al)-1], s.Bar)
	p.line(bl[len(bl)-1], s.Bar+4, replying...)
	s = p.section("Talking over each other", 8)
	p.loop(c.home, bed.Band(), s.Bar, s.Bars)
	p.sing(al, s.Bar, s.Bars, 0, move(arrange.MoveCallResponse, 0, 0, 1, map[string]float64{"phase": 0}), purpose(arrange.PromiseWords))
	p.sing(bl, s.Bar, s.Bars, 0, append(slices.Clone(replying), move(arrange.MoveCallResponse, 0, 0, 1, map[string]float64{"phase": 1}), purpose(arrange.PromiseWords))...)
	s = p.section("One of them stops", 6)
	p.loop(c.home, bed.Tune(), s.Bar, s.Bars, filter(0.4, 0.2), gain(-5), fades(0, 4))
	p.line(bl[0], s.Bar, append(slices.Clone(replying), move(arrange.MoveEchoOut, -0.5, 0.5, 1, nil))...)
	p.out.Name = a.Name + " and the other person"
	p.out.Story = fmt.Sprintf("“%s” speaks and “%s” answers", a.Name, b.Name)
	return nil
}

func nextDoor(p *pen) error {
	c := p.setUp(4)
	lines := p.lines(c.voice, c.say, 2)
	room := func(name string, bars float64, with ...dress) {
		s := p.section(name, bars)
		p.loop(c.home, c.bed.Band(), s.Bar, s.Bars, with...)
		p.sing(lines, s.Bar, s.Bars, 1, with...)
	}
	wall := []dress{filter(0.15, 0.19), gain(-4), move(arrange.MoveFog, 0, 0, 0.25, nil)}
	room("Through the wall", 16, wall...)
	room("Somebody opens the door", 8, move(arrange.MoveFilterBuild, 0, 0.5, 1, map[string]float64{"from": 0.2, "to": 0.5}), gain(1), move(arrange.MoveWiden, 0, 0, 0.7, nil))
	room("And shuts it", 8, move(arrange.MoveFilterBuild, 0, 0.25, 1, map[string]float64{"from": 0.5, "to": 0.16}), move(arrange.MoveFilterBuild, 0.25, 0, 1, map[string]float64{"from": 0.16, "to": 0.13}), gain(-5), move(arrange.MoveFog, 0, 0, 0.3, nil))
	p.out.Name = titles(c) + ", next door"
	p.out.Story = "Heard through a wall, with the door open for eight bars"
	return nil
}

func speedrun(p *pen) error {
	total := math.Max(16, math.Round(p.m.BPM/4)) // sixty seconds of bars
	songs := slices.Clone(p.m.Songs)
	p.rng.Shuffle(len(songs), func(i, j int) { songs[i], songs[j] = songs[j], songs[i] })
	var cuts []Frag
	for k := 0; k < 14; k++ {
		s := songs[k%len(songs)]
		if len(s.Band()) == 0 || s.room() < 1 {
			continue
		}
		f := s.take(2, func(at, n float64) float64 { return s.loud(at, n) + 0.5*s.sung(at, n) - 1*(1-s.fresh(at, at+n)/n) })
		if f.ok() && !slices.ContainsFunc(cuts, func(o Frag) bool { return o.Song == f.Song && math.Abs(o.From-f.From) < 0.5 }) {
			cuts = append(cuts, f)
		}
	}
	if len(cuts) == 0 {
		return errNothing
	}
	part := func(f Frag, bar, n float64, with ...dress) {
		p.loop(f, f.Song.Band(), bar, n, with...)
		if f.Song.Sings() && f.Song.sung(f.From, math.Max(f.Bars, 1)) >= 0 {
			for _, v := range f.Song.Voice {
				if b := p.put(v, bar, math.Min(n, f.Bars), f.From); b != nil {
					purpose(arrange.PromiseWords)(b)
					for _, d := range with {
						d(b)
					}
				}
			}
		}
	}
	at, i := 0.0, 0
	for at < total-4 {
		s := p.section(fmt.Sprintf("Split %d", len(p.out.Sections)+1), math.Min(8, total-4-at))
		for x := 0.0; x < s.Bars; x += 2 {
			part(cuts[i%len(cuts)], s.Bar+x, math.Min(2, s.Bars-x), when(x+2 >= s.Bars, move(arrange.MoveStutter, -0.25, 0.25, 1, map[string]float64{"div": 16})))
			i++
		}
		at += s.Bars
	}
	s := p.section("Three, two, one", 4)
	for k := range 4 {
		f := cuts[(i+k)%len(cuts)]
		part(head(f, 1), s.Bar+float64(k), 1, when(k == 3, move(arrange.MoveEchoOut, -0.25, 0.25, 1, nil)))
	}
	names := make([]string, len(songs))
	for k, x := range songs {
		names[k] = x.Name
	}
	p.out.Name = strings.Join(names, " + ") + ", any %"
	p.out.Story = fmt.Sprintf("%d good parts in a minute", len(cuts))
	return nil
}

// ---------- the six that aren't in the spec ----------

func voicemail(p *pen) error {
	c := p.casting()
	if !c.voice.Sings() {
		return noSinging(c.voice)
	}
	p.homes(&c, 2)
	messages := p.lines(c.voice, c.say, 5)
	if both(c) && c.bed.Sings() {
		for i, l := range c.bed.takeLines(2, 4, c.bed.loud) {
			messages = slices.Insert(messages, min(len(messages), 1+i*2), l)
		}
	}
	if len(messages) == 0 {
		return noSinging(c.voice)
	}
	hold := []dress{telephone(), gain(-13)}
	s := p.section("Please hold", 4)
	p.loop(c.home, c.bed.Tune(), s.Bar, s.Bars, telephone(), gain(-8), fades(1, 0))
	for i, l := range messages {
		s = p.section(fmt.Sprintf("Message %d", i+1), math.Ceil(l.Bars)+2)
		p.line(l, s.Bar, telephone(), gain(2))
		p.loop(c.home, c.bed.Tune(), s.Bar+s.Bars-2, 2, hold...)
	}
	s = p.section("Nobody picks up", 6)
	p.loop(c.home, c.bed.Tune(), s.Bar, s.Bars, telephone(), gain(-9), fades(0, 3))
	p.loop(c.home, c.bed.Drums, s.Bar, 1, telephone(), gain(-6), move(arrange.MoveEchoOut, 0.5, 0.5, 1, nil))
	p.out.Name = c.voice.Name + " left a message"
	p.out.Story = fmt.Sprintf("%d lines of “%s” down a bad phone line", len(messages), c.voice.Name)
	return nil
}

func lastStanding(p *pen) error {
	c := p.setUp(4)
	lines := p.lines(c.voice, c.say, 2)
	type player struct {
		name  string
		frag  Frag
		parts []Part
		voice bool
	}
	var crew []player
	add := func(name string, f Frag, parts []Part) {
		if len(parts) > 0 {
			crew = append(crew, player{name: name, frag: f, parts: parts})
		}
	}
	add("the drums", c.home, c.bed.Drums)
	add("the bass", c.home, c.bed.Bass)
	add("the music", c.home, c.bed.Melody)
	if len(crew) == 0 {
		add("the band", c.home, c.bed.Band())
	}
	if both(c) {
		add("the other drummer", c.say, c.voice.Drums)
		add("the other music", c.say, c.voice.Melody)
	}
	p.rng.Shuffle(len(crew), func(i, j int) { crew[i], crew[j] = crew[j], crew[i] })
	if len(lines) > 0 {
		at := p.rng.IntN(2)
		crew = slices.Insert(crew, len(crew)-min(at, len(crew)), player{name: "the voice", voice: true})
	}
	// Two drummers at once is a fight: the second sits out while the first is here.
	length := 8.0
	if len(crew) > 3 {
		length = 4
	}
	for gone := 0; gone < len(crew); gone++ {
		name := "Everybody"
		if gone > 0 {
			name = "Without " + crew[gone-1].name
		}
		n := length
		if gone == 0 || gone == len(crew)-1 {
			n = 8
		}
		s := p.section(name, n)
		drummer := false
		for _, m := range crew[gone:] {
			if m.voice {
				p.sing(lines, s.Bar, s.Bars, 1, when(gone == len(crew)-1, move(arrange.MoveEchoOut, -1, 1, 0.8, nil)))
				continue
			}
			isDrums := m.parts[0].Role == arrange.RoleDrums
			if isDrums && drummer {
				continue
			}
			drummer = drummer || isDrums
			p.loop(m.frag, m.parts, s.Bar, s.Bars, when(gone == len(crew)-1, fades(0, 2)))
		}
	}
	p.out.Name = titles(c) + ", last one standing"
	p.out.Story = fmt.Sprintf("Everybody starts; one leaves every %d bars", int(length))
	return nil
}

func stuck(p *pen) error {
	c := p.setUp(4)
	lines := p.lines(c.voice, c.say, 2)
	home := c.home
	// With one song its own singing is caught along with it.
	sung := c.bed.Band()
	if !both(c) {
		sung = slices.Concat(sung, c.voice.Voice)
	}
	groove := func(bar, n, at, loop float64, with ...dress) {
		f := cutOf(home, at, loop)
		p.loop(f, sung, bar, n, append(with, purpose(arrange.PromiseWords))...)
		if both(c) && len(lines) > 0 {
			// The other singer is caught too.
			l := lines[0]
			for _, v := range c.voice.Voice {
				if b := p.put(v, bar, n, l.From); b != nil {
					b.Loop, b.LoopBars = n > loop, math.Min(loop, l.Bars)
					if !b.Loop {
						b.LoopBars = 0
					}
					purpose(arrange.PromiseWords)(b)
					for _, d := range with {
						d(b)
					}
				}
			}
		}
	}
	first := float64(p.rng.IntN(max(1, int(home.Bars))))
	s := p.section("It catches", 8)
	groove(s.Bar, s.Bars, first, 1)
	s = p.section("Further in", 8)
	for k := range 4 {
		groove(s.Bar+float64(k)*2, 2, math.Mod(first+0.25*float64(k+1), math.Max(1, home.Bars-0.75)), 1)
	}
	s = p.section("Tighter", 4)
	groove(s.Bar, 2, first, 0.5, filter(0.5, 0.62))
	groove(s.Bar+2, 1, first, 0.25, filter(0.62, 0.72))
	groove(s.Bar+3, 1, first, 0.125, filter(0.72, 0.84))
	s = p.section("It skips free", 8)
	p.loop(home, c.bed.Band(), s.Bar, s.Bars)
	p.sing(lines, s.Bar, s.Bars, 0)
	s = p.section("Caught again", 2)
	groove(s.Bar, 2, first, 0.75, move(arrange.MoveTapeStop, -1, 1, 1, nil))
	p.out.Name = titles(c) + " is stuck"
	p.out.Story = "One bar catches, tightens, skips free and catches again"
	return nil
}

func backwards(p *pen) error {
	c := p.setUp(8)
	lines := p.lines(c.voice, c.say, 3)
	home := c.home
	step := 2.0
	if home.Bars < 4 {
		step = math.Max(0.25, home.Bars/4)
	}
	n := max(1, int(math.Round(home.Bars/step)))
	names := []string{"Last thing first", "Before that", "Further back", "Further still"}
	// Always four steps back: a short memory goes round again.
	for count := range len(names) {
		k := n - 1 - count%n
		s := p.section(names[count], 4)
		f := cutOf(home, float64(k)*step, step)
		p.loop(f, c.bed.Rhythm(), s.Bar, s.Bars, when(count == 0, filter(0.2, 0.5)))
		p.loop(f, c.bed.Melody, s.Bar, s.Bars, move(arrange.MoveReverseTail, 0, 1, 1, nil))
		if len(lines) > 0 {
			l := lines[((len(lines)-1-count)%len(lines)+len(lines))%len(lines)]
			p.sing([]Frag{l}, s.Bar, s.Bars, 0, move(arrange.MoveReverseTail, 0, 0.5, 1, nil))
		}
	}
	s := p.section("Where it began", 8)
	p.loop(home, c.bed.Band(), s.Bar, s.Bars)
	p.sing(lines, s.Bar, s.Bars, 0)
	p.out.Name = titles(c) + ", walking backwards"
	p.out.Story = "Told last thing first"
	return nil
}

func thrown(p *pen) error {
	c := p.casting()
	v := c.voice
	if !v.Sings() {
		return noSinging(v)
	}
	p.homes(&c, 4)
	var bits []Frag
	seen := 0
	for _, w := range v.Words {
		if n := w[1] - w[0]; n > 0.1 && n < 0.75 && seen%3 == 0 && len(bits) < 6 {
			if f := v.takeAt(math.Max(0, w[0]-0.02), math.Ceil((n+0.04)*8)/8); f.ok() {
				bits = append(bits, f)
			}
		}
		seen++
	}
	for _, i := range p.rng.Perm(len(v.lines)) {
		if len(bits) >= 6 {
			break
		}
		if f := v.takeAt(math.Max(0, v.lines[i][0]-0.03), 0.375); f.ok() {
			bits = append(bits, f)
		}
	}
	if len(bits) == 0 {
		return noSinging(v)
	}
	throw := func(f Frag, bar, fb float64) {
		for _, part := range v.Voice {
			if b := p.put(part, bar, f.Bars, f.From); b != nil {
				purpose(arrange.PromiseWords)(b)
				effect("echo", map[string]float64{"time": 0.4, "feedback": fb / 1.1, "mix": 0.55})(b)
			}
		}
	}
	s := p.section("Still", 8)
	p.loop(c.home, c.bed.Rhythm(), s.Bar, s.Bars)
	s = p.section("Thrown", 8)
	p.loop(c.home, c.bed.Rhythm(), s.Bar, s.Bars)
	for k, at := range []float64{1.5, 3.75, 5.5, 7.25} {
		throw(bits[k%len(bits)], s.Bar+at, 0.6)
	}
	s = p.section("Deeper", 8)
	p.loop(c.home, c.bed.Drums, s.Bar, s.Bars, filter(0.3, 0.42))
	p.loop(c.home, c.bed.Bass, s.Bar, s.Bars, move(arrange.MoveCallResponse, 0, 0, 1, map[string]float64{"phase": 1}))
	for k, at := range []float64{0.5, 2.5, 3.25, 4.5, 6, 6.75} {
		throw(bits[(k+2)%len(bits)], s.Bar+at, 0.78)
	}
	s = p.section("Still again", 8)
	p.loop(c.home, c.bed.Rhythm(), s.Bar, s.Bars)
	p.loop(c.home, c.bed.Melody, s.Bar, s.Bars, filter(0.3, 0.5), gain(-6))
	throw(bits[0], s.Bar+3.5, 0.7)
	throw(bits[0], s.Bar+7.5, 0.95)
	p.out.Name = v.Name + " thrown at " + c.bed.Name
	p.out.Story = fmt.Sprintf("Single words of “%s” thrown into the echo over “%s”", v.Name, c.bed.Name)
	return nil
}

func lighthouse(p *pen) error {
	c := p.setUp(2)
	beam := p.lines(c.voice, c.say, 1)
	dark := p.quiet(c.bed, 2)
	n := 2.0
	if len(beam) > 0 {
		n = math.Min(4, math.Ceil(beam[0].Bars))
	}
	flash := func(bar float64) {
		p.loop(head(c.home, n), c.bed.Band(), bar, n, move(arrange.MoveWiden, 0, 0, 0.8, nil))
		if len(beam) > 0 {
			p.line(beam[0], bar, gain(1))
		}
	}
	for i, period := range []float64{8, 8, 4, 4, 2, 2} {
		period = math.Max(period, n)
		s := p.section(fmt.Sprintf("Turn %d", i+1), period+n)
		p.loop(dark, c.bed.Tune(), s.Bar, period, filter(0.17, 0.26), gain(-7), move(arrange.MoveFog, 0, 0, 0.5, nil))
		if i >= 2 {
			p.loop(dark, c.bed.Drums, s.Bar, period, filter(0.2, 0.3), gain(-9))
		}
		flash(s.Bar + period)
	}
	s := p.section("It stays lit", n*2)
	flash(s.Bar)
	flash(s.Bar + n)
	p.out.Name = titles(c) + ", lighthouse"
	p.out.Story = "One clear moment, coming round sooner each time"
	return nil
}

func noSinging(s *Song) error {
	return &NeedsVoice{s.Name}
}

// NeedsVoice is what an angle built on singing says when nobody sings.
type NeedsVoice struct{ Song string }

func (e *NeedsVoice) Error() string {
	return "This angle is built on a voice, and no song on the sheet has one. Add a vocal stem, or split a song"
}
