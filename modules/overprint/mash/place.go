package mash

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange"
	"toolbox/core/arrange/warp"
)

func (m *maker) add(st Stem, sec string, at, bars, offset, gain float64, moves ...arrange.Move) *arrange.Block {
	m.n++
	if at < 0 {
		offset, bars, at = offset-at, bars+at, 0
	}
	b := arrange.Block{
		ID: fmt.Sprintf("%s-%d", m.req.ID, m.n), Source: st.ID, Bar: at, Bars: bars, Offset: offset, GainDB: gain, Section: sec,
		Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{},
		// Cuts, keys and stretch were all chosen with care here.
		OnPurpose: []arrange.Promise{arrange.PromiseClash, arrange.PromiseStretch, arrange.PromiseTime},
	}
	for i, mv := range moves {
		mv.ID = fmt.Sprintf("m%d", i)
		if mv.Params == nil {
			mv.Params = map[string]float64{}
		}
		b.Moves = append(b.Moves, mv)
	}
	m.rec.Blocks = append(m.rec.Blocks, b)
	return &m.rec.Blocks[len(m.rec.Blocks)-1]
}

func (m *maker) times(song, part, bar, n int) (worst, sum int) {
	for k := bar; k < bar+n; k++ {
		v := m.used[[3]int{song, part, k}]
		worst, sum = max(worst, v), sum+v
	}
	return worst, sum
}

func (m *maker) mark(song, part, bar, n int) {
	for k := bar; k < bar+n; k++ {
		m.used[[3]int{song, part, k}]++
	}
}

// run is n consecutive bars of a song: its section starts are the only places
// it may begin.
type run struct {
	bar   int
	sects []Sect
}

func (s *song) runs(n int) (out []run) {
	for i := range s.Sects {
		r := run{bar: s.Sects[i].Bar}
		have := 0
		for j := i; j < len(s.Sects) && have < n; j++ {
			r.sects = append(r.sects, s.Sects[j])
			have += s.Sects[j].Len
		}
		if have >= n {
			out = append(out, r)
		}
	}
	if len(out) == 0 {
		out = []run{{bar: 0, sects: s.Sects}}
	}
	return out
}

// share is how much of a part plays over n bars, 0..1: of a part with many
// stems, how much of it against its fullest (a lone hi-hat is not the drums).
func (s *song) share(part, bar, n int) float64 {
	v := 0.0
	for k := bar; k < bar+n && k < s.bars; k++ {
		if !s.on[part][k] {
			continue
		}
		if top := s.partTop[part]; top > 0 && k < len(s.partFill[part]) {
			v += math.Min(1, s.partFill[part][k]/top)
		} else {
			v++
		}
	}
	return v / float64(n)
}

// wants scores how well a run is the kind a slot asks for.
func wants(r run, kind string) float64 {
	v := 0.0
	for _, x := range r.sects {
		switch {
		case x.Kind == kind:
			v += 1
		case kind == Intro && x.Kind == Break, kind == Outro && x.Kind == Break, kind == Break && (x.Kind == Intro || x.Kind == Outro):
			v += 0.6
		}
	}
	return v / float64(len(r.sects))
}

func (m *maker) keepsake(i, part, bar, n int) float64 {
	s := m.songs[i]
	v := 0.0
	for _, k := range m.req.Keepsakes {
		if k.Song != s.ID || len(s.stems) == 0 {
			continue
		}
		f := s.stems[0].Grid.BPM / m.ownBPM(s)
		if float64(bar) <= k.Bar*f && float64(bar+n) >= (k.Bar+k.Bars)*f-0.5 {
			_, used := m.times(i, part, bar, n)
			if used == 0 {
				v += 3
			}
		}
	}
	return v
}

func (m *maker) ownBPM(s *song) float64 {
	for _, in := range m.req.Songs {
		if in.ID == s.ID && len(in.Stems) > 0 && in.Stems[0].Grid.BPM > 0 {
			return in.Stems[0].Grid.BPM
		}
	}
	return m.bpm
}

// voiceRun picks the sung stretch and, with it, the backing it fits best.
func (m *maker) pair(sl slot) (vbar, dbar, mbar int) {
	n := sl.bars
	var vs []run
	if sl.lead >= 0 {
		vs = m.songs[sl.lead].runs(n)
	} else {
		vs = []run{{}}
	}
	bed := sl.music
	if bed < 0 {
		bed = sl.drums
	}
	var bs []run
	if bed >= 0 {
		bs = m.songs[bed].runs(n)
	} else {
		bs = []run{{}}
	}
	want := sl.kind
	if want == "trade" {
		want = Verse
	}
	var thread *Thread
	if sl.meet {
		thread = m.req.Thread
	}
	top := math.Inf(-1)
	for _, v := range vs {
		base := 0.0
		if sl.lead >= 0 {
			s := m.songs[sl.lead]
			sung := 0.0
			for k := v.bar; k < v.bar+n && k < s.bars; k++ {
				sung += s.voiced[k]
			}
			worst, sum := m.times(sl.lead, partVoice, v.bar, n)
			base = 3*sung/float64(n) + 1.2*wants(v, want) - 0.8*float64(sum)/float64(n) - 20*float64(max(0, worst-2)) + m.keepsake(sl.lead, partVoice, v.bar, n)
			// the song's own order: earlier verses come first
			base -= 0.8 * float64(v.bar) / float64(s.bars)
			if thread != nil {
				base += near(v.bar, n, m.threadBar(sl.lead, thread))
			}
		}
		for _, b := range bs {
			c := base
			if bed >= 0 {
				s := m.songs[bed]
				worst, sum := m.times(bed, partMusic, b.bar, n)
				full := s.share(partMusic, b.bar, n) + s.share(partBass, b.bar, n) + 2*s.share(partWhole, b.bar, n)
				w := want
				if sl.lead >= 0 && want == Intro {
					w = Verse
				}
				c += 1.1*full + 0.6*wants(b, w) - 0.5*float64(sum)/float64(n) - 20*float64(max(0, worst-2))
				// as full as the slot asks: a song of many tracks is thin in places
				c += 2 * fillFit(sl, s.fullness(b.bar, n))
				switch sl.kind { // a record opens on how the song opens, and ends on how it ends
				case Intro:
					c -= 1.5 * float64(b.bar) / float64(s.bars)
				case Outro:
					c += 1.5 * float64(b.bar) / float64(s.bars)
				}
				if sl.lead >= 0 {
					c += 3 * consonance(m.songs[sl.lead], float64(v.bar), s, float64(b.bar), float64(n), m.rel[sl.lead]-m.rel[bed])
					// choruses hit like choruses
					c -= 0.8 * math.Abs(energy(m.songs[sl.lead], v.bar, n)-energy(s, b.bar, n))
				}
				c += m.keepsake(bed, partMusic, b.bar, n)
				if thread != nil {
					c += near(b.bar, n, m.threadBar(bed, thread))
				}
			}
			c += 0.45 * m.rng.Float64()
			if c > top {
				top, vbar, mbar = c, v.bar, b.bar
			}
		}
	}
	dbar = mbar
	if sl.drums >= 0 {
		s := m.songs[sl.drums]
		if sl.drums != bed || s.share(partDrums, mbar, n) < 0.8 || m.keepsake(sl.drums, partDrums, 0, s.bars) > 0 {
			top = math.Inf(-1)
			for _, r := range s.runs(n) {
				worst, sum := m.times(sl.drums, partDrums, r.bar, n)
				c := 3*s.share(partDrums, r.bar, n) + 0.6*wants(r, want) + 0.5*s.share(partBass, r.bar, n) - 0.6*float64(sum)/float64(n) - 20*float64(max(0, worst-2))
				c += m.keepsake(sl.drums, partDrums, r.bar, n)
				if bed >= 0 && bed != sl.drums {
					// their bass has to live with the other song's chords
					c += 3 * m.together(sl.drums, r.bar, bed, mbar, n)
				}
				if c > top {
					top, dbar = c, r.bar
				}
			}
		}
	}
	return vbar, dbar, mbar
}

func near(bar, n int, at float64) float64 {
	if at >= float64(bar) && at < float64(bar+n) {
		return 20
	}
	return 0
}

func (m *maker) threadBar(i int, t *Thread) float64 {
	s := m.songs[i]
	at := t.ABar
	if s.ID == t.B {
		at = t.BBar
	}
	return at * s.stems[0].Grid.BPM / m.ownBPM(s)
}

func energy(s *song, bar, n int) float64 {
	return mean(s.energy[min(bar, s.bars):min(bar+n, s.bars)])
}

// sing puts n bars of a song's voice on the record, whole words only.
func (m *maker) sing(i, vbar, n int, at, gain float64, sec string, echo bool) {
	s := m.songs[i]
	from, to := s.cut(float64(vbar)), s.cut(float64(vbar+n))
	// never more than the record's own section either side of its pickup
	for _, k := range s.parts[partVoice] {
		st := s.stems[k]
		end := math.Min(to, s.length[k])
		if end-from < 0.5 {
			continue
		}
		var moves []arrange.Move
		if echo {
			moves = append(moves, arrange.Move{Kind: arrange.MoveEchoOut, At: math.Max(0, end-from-1), Bars: math.Min(1, end-from), Amount: 0.6})
		}
		g := s.gain + gain
		if st.Role == arrange.RoleBackingVocal {
			g -= 1
		}
		b := m.add(st, sec, at+from-float64(vbar), end-from, from, g, moves...)
		b.FadeIn, b.FadeOut = 0.02, 0.05
	}
	m.mark(i, partVoice, vbar, n)
	m.sung[i] += float64(n)
}

// backing lays one part of a song under a slot.
func (m *maker) backing(i, part, bar, n int, at, gain float64, sec string, speed float64, moves []arrange.Move) {
	if i < 0 {
		return
	}
	s := m.songs[i]
	if part == partWhole && len(s.parts[partDrums])+len(s.parts[partBass])+len(s.parts[partMusic]) > 0 {
		return // its stems are its band
	}
	for _, k := range s.parts[part] {
		bars := math.Min(float64(n), s.length[k]-float64(bar))
		if bars <= 0 {
			continue
		}
		b := m.add(s.stems[k], sec, at, float64(n), float64(bar), s.gain+gain, slices.Clone(moves)...)
		if speed > 0 && speed != 1 {
			b.Speed = speed
		}
		if bars < float64(n) {
			// a short stem goes round
			b.Loop, b.LoopBars = true, math.Max(1, math.Floor(bars))
		}
	}
	m.mark(i, part, bar, n)
}

func (m *maker) place(slots []slot) {
	at := 0.0
	for k, sl := range slots {
		sec := fmt.Sprintf("s%d", k+1)
		n := sl.bars
		vbar, dbar, mbar := m.pair(sl)
		var next *slot
		if k+1 < len(slots) {
			next = &slots[k+1]
		}
		level := map[string]float64{Intro: -2, Verse: -1.5, Chorus: 0, Break: -2, Outro: -1.5, "trade": -0.5}[sl.kind]
		var rhythm, mel []arrange.Move
		drop := func(mv *[]arrange.Move, bars float64) {
			*mv = append(*mv, arrange.Move{Kind: arrange.MoveDropOut, At: float64(n) - bars, Bars: bars})
		}
		// the way into a chorus: a breath; into the last one, only the voice
		if next != nil && (next.kind == Chorus || next.final) {
			switch {
			case next.final || next.meet || strings.Contains(next.name, "rop"):
				drop(&rhythm, 1)
				drop(&mel, 1)
			case sl.kind != Chorus:
				drop(&rhythm, 0.25)
			case k%2 == 0:
				drop(&rhythm, 0.5)
			}
		}
		if sl.build {
			mel = append(mel, arrange.Move{Kind: arrange.MoveFilterBuild, Bars: float64(n), Amount: 1, Params: map[string]float64{"from": 0.2, "to": 0.5}})
		}
		if !sl.noDrums {
			g := level
			if sl.kind == Intro {
				g = -1
			}
			m.backing(sl.drums, partDrums, dbar, n, at, g, sec, sl.speed, rhythm)
		}
		if !sl.noBass && sl.drums >= 0 {
			// the bass belongs to the music's harmony when the two differ
			i, bar := sl.drums, dbar
			if sl.music >= 0 && (sl.music == sl.drums || m.rec.Form != "split" || m.songs[i].share(partBass, bar, n) < 0.5) {
				i, bar = sl.music, mbar
			}
			if j := sl.bassFrom - 1; j >= 0 && sl.music >= 0 && len(m.songs[j].parts[partBass]) > 0 {
				// a third song's bass, where it lives with these chords
				top := 0.25
				for _, r := range m.songs[j].runs(n) {
					if v := m.together(j, r.bar, sl.music, mbar, n); v > top && m.songs[j].share(partBass, r.bar, n) > 0.6 {
						top, i, bar = v, j, r.bar
					}
				}
			}
			m.backing(i, partBass, bar, n, at, level, sec, 0, rhythm)
		}
		if sl.music >= 0 {
			m.backing(sl.music, partMusic, mbar, n, at, level, sec, 0, mel)
			m.backing(sl.music, partWhole, mbar, n, at, level, sec, 0, mel)
			m.played[sl.music] += float64(n)
		}
		echo := next == nil || next.lead != sl.lead
		switch {
		case sl.kind == "trade" && sl.answer >= 0:
			other, _, _ := m.pair(slot{kind: Chorus, bars: n / 2, lead: sl.answer, drums: -1, music: -1})
			for h := 0; h*4 < n; h++ {
				who, bar := sl.lead, vbar+(h/2)*4
				if h%2 == 1 {
					who, bar = sl.answer, other+(h/2)*4
				}
				m.sing(who, bar, 4, at+float64(h*4), 0, sec, true)
			}
		case sl.final && sl.answer >= 0 && sl.answer != sl.lead:
			// the lead takes the first eight, the other voice answers
			half := n / 2
			if half < 8 {
				half = n
			}
			m.sing(sl.lead, vbar, half, at, 0, sec, false)
			if half < n {
				other, _, _ := m.pair(slot{kind: Chorus, bars: n - half, lead: sl.answer, drums: -1, music: sl.music})
				m.sing(sl.answer, other, n-half, at+float64(half), 0, sec, true)
			}
		case sl.lead >= 0 && sl.kind == Intro:
			// a taste of the hook, the second half of the intro
			hook, _, _ := m.pair(slot{kind: Chorus, bars: 4, lead: sl.lead, drums: -1, music: sl.music})
			m.sing(sl.lead, hook, 4, at+float64(n-4), -2, sec, true)
		case sl.lead >= 0:
			m.sing(sl.lead, vbar, n, at, 0, sec, echo)
		}
		if k == len(slots)-1 {
			for i := range m.rec.Blocks {
				if b := &m.rec.Blocks[i]; b.Section == sec {
					b.FadeOut = math.Min(4, b.Bars)
				}
			}
		}
		color := map[string]string{Intro: "teal", Verse: "blue", Chorus: "pink", Break: "violet", Outro: "teal", "trade": "sun"}[sl.kind]
		m.rec.Sections = append(m.rec.Sections, arrange.Section{ID: sec, Name: m.label(sl), Bar: at, Bars: float64(n), Color: color})
		if (sl.final || sl.meet) && (m.rec.BestBar == 0 || sl.meet) {
			m.rec.BestBar = at
		}
		at += float64(n)
	}
}

func (m *maker) label(sl slot) string {
	if sl.meet || len(m.songs) == 1 || sl.lead < 0 || sl.kind == Intro || sl.kind == "trade" || sl.final {
		return sl.name
	}
	return sl.name + ": " + m.songs[sl.lead].Name
}

// loose uses the sounds marked Must, on downbeats, under sections and into drops.
func (m *maker) loose(slots []slot) {
	var drops []float64
	for i, s := range m.rec.Sections {
		if slots[i].kind == Chorus {
			drops = append(drops, s.Bar)
		}
	}
	if len(drops) == 0 {
		drops = []float64{0}
	}
	for n, x := range m.req.Sounds {
		if x.Use != "must" || x.Kind == "one-shot" && x.Hit != "" {
			continue // the drum engine lays a kit
		}
		bars := x.Bars * warp.Factor(x.BPM, m.bpm)
		if bars <= 0 {
			bars = x.Sec * m.bpm / 240
		}
		if bars <= 0 {
			bars = 1
		}
		st := Stem{ID: x.ID}
		switch x.Kind {
		case "loop", "texture":
			for i, s := range m.rec.Sections {
				if i%3 == n%3 {
					b := m.add(st, s.ID, s.Bar, s.Bars, 0, x.GainDB-4)
					b.Loop = true
				}
			}
		case "riser":
			for _, at := range drops {
				m.add(st, "", math.Max(0, at-bars), math.Min(bars, at+bars), 0, x.GainDB-2)
			}
		default:
			for i, at := range drops {
				if i%2 == n%2 || len(drops) < 3 {
					m.add(st, "", at, bars, 0, x.GainDB-2)
				}
			}
		}
	}
}

// account says, in a sentence each, which stems could not be used and why.
func (m *maker) account() {
	for _, in := range m.req.Songs {
		for _, st := range in.Stems {
			if slices.ContainsFunc(m.rec.Blocks, func(b arrange.Block) bool { return b.Source == st.ID }) {
				continue
			}
			why := "there was no place for it"
			switch {
			case st.Track == nil:
				why = "it hasn't been listened to yet"
			case st.Track.Silent:
				why = "it is silent"
			case st.Grid.BPM <= 0:
				why = "it has no beat"
			}
			m.rec.Notes = append(m.rec.Notes, fmt.Sprintf("The %s of “%s” isn't on this one: %s", strings.ReplaceAll(string(st.Role), "-", " "), in.Name, why))
		}
	}
}

func (m *maker) title() {
	name := func(i int) string { return m.songs[i].Name }
	order := m.casting()
	form := m.rec.Form
	for _, f := range append(slices.Clone(Forms), RemixForms...) {
		if f.ID == form {
			m.rec.Story = f.Name
		}
	}
	switch {
	case len(m.songs) == 1:
		m.rec.Name = name(0) + " (" + strings.ToLower(m.rec.Story) + ")"
		m.rec.Story += ": " + name(0) + " pulled apart and put back in a new order"
	case len(m.songs) == 2:
		x, y := name(order[0]), name(order[1])
		m.rec.Name = x + " over " + y
		if form == "halves" {
			m.rec.Name = x + ", then " + y
		}
		m.rec.Story += ": " + x + " sings first, over " + y
		if form == "split" {
			m.rec.Name = x + " × " + y
		}
		if form == "choruses" {
			m.rec.Name = x + " vs " + y
		}
	default:
		m.rec.Name = name(order[0]) + " and everybody"
		m.rec.Story += fmt.Sprintf(": %d songs, taking turns", len(m.songs))
	}
}

// together is how alike the harmony of two backings is, beat by beat, as keyed
// for the record.
func (m *maker) together(a, abar, b, bbar, n int) float64 {
	x, y := m.songs[a], m.songs[b]
	rel := m.rel[a] - m.rel[b]
	sum, c := 0.0, 0
	for k := range 4 * n {
		i, j := 4*abar+k, 4*bbar+k
		if i >= len(x.chroma) || j >= len(y.chroma) {
			break
		}
		var turned [12]float64
		for pc, v := range x.chroma[i] {
			turned[((pc+rel)%12+12)%12] = v
		}
		sum, c = sum+cos(turned[:], y.chroma[j][:]), c+1
	}
	if c == 0 {
		return 0
	}
	return sum / float64(c)
}
