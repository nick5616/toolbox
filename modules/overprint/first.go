package overprint

import (
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/tracks"
	"toolbox/core/arrange/warp"
)

// The first print: a decent, legal version of any set of songs, made without a
// planner so there is something to hear within seconds. Pure and seeded: the
// same songs and seed give the same print. Later planners build on FirstPrint.

// parts are a song's files by what they can do.
type parts struct {
	g                   SongGroup
	voice               []Track
	drums, bass, melody []Track
	mix                 []Track // full mixes and instrumentals, only when there are no parts
}

func (p parts) band() []Track {
	b := slices.Concat(p.drums, p.bass, p.melody)
	if len(b) == 0 {
		return p.mix
	}
	return b
}

// song is one group folded into the print's bars.
type song struct {
	parts
	bars   float64
	trk    map[string]*arrange.Track // refolded
	energy []float64                 // per bar, of the band
	// lines are the sung stretches in bars, breaths under 150 ms joined.
	lines [][2]float64
}

// UsableGroups are the songs that can carry a print (the rest give hits only).
func UsableGroups(doc Document, look Lookup) []SongGroup {
	var out []SongGroup
	for _, g := range doc.Groups {
		if g.HitsOnly || g.Grid.BPM <= 0 {
			continue
		}
		if slices.ContainsFunc(g.Tracks, func(t Track) bool { return look(t.Path) != nil }) {
			out = append(out, g)
		}
	}
	return out
}

func partsOf(g SongGroup, look Lookup) parts {
	p := parts{g: g}
	var whole []Track
	for _, t := range g.Tracks {
		tr := look(t.Path)
		if tr == nil || tr.Silent {
			continue
		}
		switch t.Role {
		case arrange.RoleLeadVocal:
			p.voice = append([]Track{t}, p.voice...)
		case arrange.RoleBackingVocal:
			p.voice = append(p.voice, t)
		case arrange.RoleDrums:
			p.drums = append(p.drums, t)
		case arrange.RoleBass:
			p.bass = append(p.bass, t)
		case arrange.RoleMusic, arrange.RoleLead, arrange.RoleTexture:
			p.melody = append(p.melody, t)
		case arrange.RoleInstrumental, arrange.RoleFullMix:
			whole = append(whole, t)
		}
	}
	// An instrumental beats a full mix; either only stands in for missing parts.
	slices.SortStableFunc(whole, func(a, b Track) int { return gridRank(b.Role) - gridRank(a.Role) })
	if len(whole) > 0 {
		p.mix = whole[:1]
	}
	return p
}

func songOf(p parts, bpm float64, look Lookup) song {
	s := song{parts: p, trk: map[string]*arrange.Track{}}
	for _, t := range p.g.Tracks {
		tr := look(t.Path)
		if tr == nil {
			continue
		}
		own := trackGrid(p.g, t)
		grid, f := warp.Fold(own, bpm)
		s.trk[t.ID] = warp.Refold(tr, grid, f)
		s.bars = math.Max(s.bars, lengthBars(grid, tr.DurationMs))
	}
	n := int(math.Ceil(s.bars))
	s.energy = make([]float64, n)
	band := p.band()
	for i := range s.energy {
		for _, t := range band {
			if tr := s.trk[t.ID]; tr != nil {
				s.energy[i] += tracks.EnergyAt(tr, i) / float64(len(band))
			}
		}
	}
	if len(p.voice) > 0 {
		tr := s.trk[p.voice[0].ID]
		if tr != nil {
			last := -1e9
			for _, ph := range tr.Phrases {
				a, b := tracks.MsBar(tr.Grid, ph.StartMs), tracks.MsBar(tr.Grid, ph.EndMs)
				if (ph.StartMs-last) < floor.GapMs && len(s.lines) > 0 {
					s.lines[len(s.lines)-1][1] = b
				} else {
					s.lines = append(s.lines, [2]float64{a, b})
				}
				last = ph.EndMs
			}
		}
	}
	return s
}

type window struct {
	at    float64
	score float64
}

// windows are n-bar stretches on fours, best first by score.
func (s *song) windows(n float64, score func(at float64) float64) []window {
	var out []window
	for at := 0.0; at+n <= s.bars+0.5 || at == 0; at += 4 {
		out = append(out, window{at, score(at)})
		if at+4 >= s.bars {
			break
		}
	}
	slices.SortStableFunc(out, func(a, b window) int {
		switch {
		case a.score > b.score+1e-9:
			return -1
		case a.score < b.score-1e-9:
			return 1
		}
		return 0
	})
	return out
}

func (s *song) loudness(at, n float64) float64 {
	sum, k := 0.0, 0
	for i := int(at); i < int(at+n) && i < len(s.energy); i++ {
		sum += s.energy[i]
		k++
	}
	if k == 0 {
		return 0
	}
	return sum / float64(k)
}

// sungIn is the share of [at, at+n) with singing, counting only lines that fit.
func (s *song) sungIn(at, n float64) float64 {
	sum := 0.0
	for _, l := range s.lines {
		if l[0] >= at-0.5 && l[1] <= at+n+0.5 {
			sum += l[1] - l[0]
		}
	}
	return sum / n
}

// vocalSpan is the whole lines of an n-bar stretch, cut in the breaths around
// them: from and to in the song's bars.
func (s *song) vocalSpan(at, n float64) (from, to float64, ok bool) {
	first, last := -1, -1
	for i, l := range s.lines {
		if l[0] >= at-0.5 && l[1] <= at+n+0.5 {
			if first < 0 {
				first = i
			}
			last = i
		}
	}
	if first < 0 {
		return 0, 0, false
	}
	from, to = s.lines[first][0]-0.25, s.lines[last][1]+0.25
	if first > 0 {
		from = math.Max(from, (s.lines[first-1][1]+s.lines[first][0])/2)
	}
	if last+1 < len(s.lines) {
		to = math.Min(to, (s.lines[last][1]+s.lines[last+1][0])/2)
	}
	from = math.Max(0, from)
	return from, math.Min(to, s.bars), to-from > 0.25
}

type maker struct {
	rng   *rand.Rand
	seed  int64
	p     Print
	count int
}

func (m *maker) add(t Track, bar, bars, offset float64, loop bool) {
	if bars < 0.25 || bar < 0 {
		return
	}
	m.count++
	m.p.Blocks = append(m.p.Blocks, arrange.Block{
		ID: fmt.Sprintf("%s-%d", m.p.ID, m.count), Source: t.ID, Bar: bar, Bars: bars, Offset: offset, Loop: loop,
		Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{},
		OnPurpose: []arrange.Promise{}, Section: m.p.Sections[len(m.p.Sections)-1].ID, Seed: m.seed + int64(m.count),
	})
}

// play lays a band's files over the current section from bar `from` of the song.
func (m *maker) play(s *song, files []Track, from float64) {
	sec := m.p.Sections[len(m.p.Sections)-1]
	for _, t := range files {
		tr := s.trk[t.ID]
		if tr == nil {
			continue
		}
		length := lengthBars(tr.Grid, tr.DurationMs)
		offset := from
		if offset >= length {
			offset = 0
		}
		loop := offset+sec.Bars > length+0.01
		m.add(t, sec.Bar, sec.Bars, offset, loop)
	}
}

// sing lays the whole lines of the stretch starting at `from` over the current
// section, each where it sits against the bar.
func (m *maker) sing(s *song, from float64) {
	sec := m.p.Sections[len(m.p.Sections)-1]
	a, b, ok := s.vocalSpan(from, sec.Bars)
	if !ok {
		return
	}
	bar := sec.Bar + (a - from)
	for _, t := range s.voice {
		if bar >= 0 {
			m.add(t, bar, b-a, a, false)
		}
	}
}

func (m *maker) section(name string, bars float64) {
	at := 0.0
	if n := len(m.p.Sections); n > 0 {
		at = m.p.Sections[n-1].Bar + m.p.Sections[n-1].Bars
	}
	m.p.Sections = append(m.p.Sections, arrange.Section{ID: fmt.Sprintf("s%d", len(m.p.Sections)+1), Name: name, Bar: at, Bars: bars})
	m.p.Bars = at + bars
}

// ErrNoSongs is returned when nothing can carry a print.
var errNoSongs = core.ValidationError("None of these songs has a beat to print with", nil)

// FirstPrint makes a print from whatever the sheet holds: one song's singing
// over another's band where there is singing, otherwise the songs taking turns.
// Every block it keeps passes the craft floor; what it had to allow or leave
// out is said in Reason.
func FirstPrint(doc Document, look Lookup, seed int64) (Print, error) {
	usable := UsableGroups(doc, look)
	if len(usable) == 0 {
		return Print{}, errNoSongs
	}
	rng := rand.New(rand.NewPCG(uint64(seed), 0x0f1257))
	all := make([]parts, len(usable))
	var voices, bands []int
	for i, g := range usable {
		all[i] = partsOf(g, look)
		if len(all[i].voice) > 0 {
			voices = append(voices, i)
		}
		if len(all[i].band()) > 0 {
			bands = append(bands, i)
		}
	}
	if len(voices)+len(bands) == 0 {
		return Print{}, errNoSongs
	}
	// Whose voice, over whose band.
	v, b := -1, -1
	if len(voices) > 0 {
		v = voices[rng.IntN(len(voices))]
	}
	others := slices.DeleteFunc(slices.Clone(bands), func(i int) bool { return i == v })
	// A band with real parts is worth more than a whole mix (which already sings).
	stems := slices.DeleteFunc(slices.Clone(others), func(i int) bool { return len(all[i].drums)+len(all[i].bass)+len(all[i].melody) == 0 })
	switch {
	case v >= 0 && len(stems) > 0:
		b = stems[rng.IntN(len(stems))]
	case v >= 0 && len(others) > 0:
		v, b = -1, others[rng.IntN(len(others))] // only whole mixes to set it against: take turns
	case len(bands) > 0:
		b = bands[rng.IntN(len(bands))]
	}
	if b < 0 {
		b = v
	}
	second := b
	if v >= 0 && v != b {
		second = v
	} else if len(others) > 0 {
		second = others[rng.IntN(len(others))]
		if second == b && len(bands) > 1 {
			second = bands[(slices.Index(bands, b)+1)%len(bands)]
		}
	}

	tempo := []TempoIn{{BPM: usable[b].Grid.BPM, Host: usable[b].ID == doc.HostID}}
	if second != b {
		tempo = append(tempo, TempoIn{BPM: usable[second].Grid.BPM, Voice: v == second, Host: usable[second].ID == doc.HostID})
	}
	bpm := ChooseTempo(tempo)
	band := songOf(all[b], bpm, look)
	other := songOf(all[second], bpm, look)

	finish := doc.Finish
	if finish == "" {
		finish = "clean"
	}
	m := &maker{rng: rng, seed: seed, p: Print{
		ID: newID("p"), Seed: seed, BPM: bpm, Finish: finish, State: "hung", Parents: []string{},
		Shifts: []Shift{}, Blocks: []arrange.Block{}, Sections: []arrange.Section{}, Locked: []string{},
	}}

	quiet := band.windows(4, func(at float64) float64 { return -math.Abs(band.loudness(at, 4) - 0.45) })
	loud := band.windows(8, func(at float64) float64 { return band.loudness(at, 8) })
	pick := func(w []window, k int) float64 { return w[k%len(w)].at }
	turn := rng.IntN(2)
	introFiles := slices.Concat(band.melody, band.bass)
	if rng.IntN(2) == 0 || len(introFiles) == 0 {
		introFiles = slices.Concat(band.drums, band.melody)
	}
	if len(introFiles) == 0 {
		introFiles = band.band()
	}

	switch {
	case v >= 0 && len(other.lines) > 0:
		sung := other.windows(8, func(at float64) float64 { return other.sungIn(at, 8)*0.7 + other.sungIn(at, 8)*other.loudness(at, 8) })
		first := sung[0].at
		second := first
		for _, w := range sung[1:] {
			if math.Abs(w.at-first) >= 8 && w.score > 0 {
				second = w.at
				break
			}
		}
		chorus, verse := first, second
		if turn == 1 && len(sung) > 2 {
			chorus, verse = second, first
		}
		backing := slices.Concat(band.drums, band.bass)
		if len(backing) == 0 {
			backing = band.band()
		}
		m.section("Intro", 4)
		m.play(&band, introFiles, pick(quiet, 0))
		m.section("Verse", 8)
		m.play(&band, backing, pick(loud, 1))
		m.sing(&other, verse)
		m.section("Chorus", 8)
		m.play(&band, band.band(), pick(loud, 0))
		m.sing(&other, chorus)
		m.section("Break", 4)
		m.play(&band, band.melody, pick(quiet, 1))
		if len(band.melody) == 0 {
			m.play(&band, backing, pick(quiet, 1))
		}
		m.sing(&other, chorus)
		m.section("Chorus again", 8)
		m.play(&band, band.band(), pick(loud, 0))
		m.sing(&other, chorus)
		m.section("Outro", 4)
		m.play(&band, introFiles, pick(quiet, 0))
		m.p.Name = fmt.Sprintf("%s over %s", other.g.Name, band.g.Name)
	default:
		theirs := other.windows(8, func(at float64) float64 { return other.loudness(at, 8) })
		a, z := &band, &other
		if turn == 1 && second != b {
			a, z = z, a
		}
		win := func(s *song, k int) float64 {
			if s == &other {
				return pick(theirs, k)
			}
			return pick(loud, k)
		}
		m.section("Intro", 4)
		m.play(&band, introFiles, pick(quiet, 0))
		for i, s := range []*song{a, z, a, z} {
			m.section([]string{"One", "Other", "One again", "Other again"}[i], 8)
			k := i / 2
			if a == z {
				k = i
			}
			m.play(s, s.band(), win(s, k))
			if len(s.voice) > 0 {
				m.sing(s, win(s, k))
			}
		}
		m.section("Outro", 4)
		m.play(&band, introFiles, pick(quiet, 0))
		if second == b {
			m.p.Name = band.g.Name + ", again"
		} else {
			m.p.Name = a.g.Name + " / " + z.g.Name
		}
	}

	m.sounds(doc)
	m.tune(doc, look)
	notes := m.legalise(doc, look)
	if len(m.p.Blocks) == 0 {
		return Print{}, core.ValidationError("Nothing in these songs could be printed: check their grids", nil)
	}
	for _, s := range m.p.Sections {
		if strings.HasPrefix(s.Name, "Chorus") || s.Name == "Other" {
			m.p.BestBar = s.Bar
			break
		}
	}
	m.p.Reason = describe(doc, m.p, v, usable, second, b, notes)
	return m.p, nil
}

// sounds lays loose sounds on: the ones that must be used always, one or two of
// the ones that may.
func (m *maker) sounds(doc Document) {
	optional := 0
	sections := slices.Clone(m.p.Sections)
	for _, s := range doc.Sounds {
		if s.Use == "hand" || s.Use == "can" && (optional >= 2 || m.rng.IntN(2) == 0) {
			continue
		}
		if s.Use == "can" {
			optional++
		}
		t := Track{ID: s.ID, Path: s.Path}
		put := func(sec arrange.Section, bar, bars float64, loop bool) {
			m.p.Sections = append(m.p.Sections[:0], sections...)
			i := slices.IndexFunc(sections, func(x arrange.Section) bool { return x.ID == sec.ID })
			// add() files the block under the last section.
			m.p.Sections = m.p.Sections[:i+1]
			m.add(t, bar, bars, 0, loop)
			m.p.Sections = append(m.p.Sections[:0], sections...)
		}
		for i, sec := range sections {
			chorus := strings.HasPrefix(sec.Name, "Chorus") || sec.Name == "Other"
			switch s.Kind {
			case "one-shot":
				if i > 0 && (chorus || s.Use == "must") {
					put(sec, sec.Bar, 1, false)
				}
			case "riser":
				if chorus && sec.Bar >= 2 {
					put(sec, sec.Bar-2, 2, false)
				}
			case "vocal-tag":
				if i == len(sections)-1 || i == 0 && s.Use == "must" {
					put(sec, sec.Bar, 1, false)
				}
			default: // loops and textures sit under the first chorus
				if chorus {
					put(sec, sec.Bar, sec.Bars, true)
				}
			}
			if (s.Kind == "loop" || s.Kind == "texture") && chorus {
				break
			}
		}
	}
}

// tune chooses the shifts for the blocks as they now lie.
func (m *maker) tune(doc Document, look Lookup) {
	built := BuildScore(doc, m.p, look)
	shifts := Shifts(built.Score, built.Tracks)
	m.p.Shifts = []Shift{}
	for _, g := range doc.Groups {
		if s, ok := shifts[g.ID]; ok {
			m.p.Shifts = append(m.p.Shifts, Shift{Group: g.ID, Semitones: s})
		}
	}
	m.p.Key = printKey(doc, m.p)
}

// printKey is the band's key as it sounds.
func printKey(doc Document, p Print) string {
	role := map[string]arrange.Role{}
	group := map[string]SongGroup{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			role[t.ID], group[t.ID] = t.Role, g
		}
	}
	for _, b := range p.Blocks {
		if r := role[b.Source]; harmonic(r) && group[b.Source].Key != "" {
			g := group[b.Source]
			return tracks.Transpose(g.Key, shiftFor(p, g.ID))
		}
	}
	return ""
}

// legalise removes or excuses whatever breaks the craft floor, and says so.
func (m *maker) legalise(doc Document, look Lookup) []string {
	var notes []string
	note := func(s string) {
		if !slices.Contains(notes, s) {
			notes = append(notes, s)
		}
	}
	find := func(id string) int {
		return slices.IndexFunc(m.p.Blocks, func(b arrange.Block) bool { return b.ID == id })
	}
	var dropped []arrange.Block
	drop := func(id string) {
		if i := find(id); i >= 0 {
			dropped = append(dropped, m.p.Blocks[i])
			m.p.Blocks = slices.Delete(m.p.Blocks, i, i+1)
		}
	}
	excuse := func(ids []string, p arrange.Promise) {
		for _, id := range ids {
			if i := find(id); i >= 0 && !slices.Contains(m.p.Blocks[i].OnPurpose, p) {
				m.p.Blocks[i].OnPurpose = append(m.p.Blocks[i].OnPurpose, p)
			}
		}
	}
	for range 400 {
		built := BuildScore(doc, m.p, look)
		check := floor.NewChecker(built.Score, built.Tracks)
		breaks := check.Check(built.Score.Blocks)
		if len(breaks) == 0 {
			break
		}
		br := breaks[0]
		roles := map[string]arrange.Role{}
		for _, s := range built.Score.Sources {
			roles[s.ID] = s.Role
		}
		roleOf := func(id string) arrange.Role {
			if i := find(id); i >= 0 {
				return roles[m.p.Blocks[i].Source]
			}
			return ""
		}
		switch br.Promise {
		case arrange.PromiseStretch:
			excuse(br.Blocks, br.Promise)
			note("stretched further than usual, on purpose")
		case arrange.PromiseTime:
			excuse(br.Blocks, br.Promise)
			note("out of register until every grid is confirmed")
		case arrange.PromiseClash:
			// Take out the part that fights, keeping the drums and the voice.
			victim := br.Blocks[len(br.Blocks)-1]
			if roleOf(victim) == arrange.RoleDrums {
				victim = br.Blocks[0]
			}
			drop(victim)
			note("left a part out where the notes fought")
		default:
			drop(br.Blocks[len(br.Blocks)-1])
			note("left a part out to keep it clean")
		}
	}
	if m.restore(doc, look, dropped) < len(dropped) {
		return notes
	}
	// everything came back from elsewhere in its song: nothing was left out
	return slices.DeleteFunc(notes, func(n string) bool { return strings.HasPrefix(n, "left a part out") })
}

// passes reports whether the print still keeps the floor with b added, and
// adds it if so.
func (m *maker) passes(doc Document, look Lookup, b arrange.Block) bool {
	m.p.Blocks = append(m.p.Blocks, b)
	built := BuildScore(doc, m.p, look)
	if len(floor.NewChecker(built.Score, built.Tracks).Check(built.Score.Blocks)) == 0 {
		return true
	}
	m.p.Blocks = m.p.Blocks[:len(m.p.Blocks)-1]
	return false
}

// restore tries each band part that was left out from other places in its song
// (the notes that fought may not be there), and gives a section that would be
// silent the drums. It returns how many came back.
func (m *maker) restore(doc Document, look Lookup, dropped []arrange.Block) int {
	length := map[string]float64{}
	role := map[string]arrange.Role{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			role[t.ID] = t.Role
			if tr := look(t.Path); tr != nil {
				grid, _ := warp.Fold(trackGrid(g, t), m.p.BPM)
				length[t.ID] = lengthBars(grid, tr.DurationMs)
			}
		}
	}
	back := 0
	for _, b := range dropped {
		if isVoice(role[b.Source]) || b.Loop {
			continue
		}
		tries := 0
		for off := 0.0; off+b.Bars <= length[b.Source]+0.01 && tries < 24; off += 4 {
			tries++
			c := b
			c.Offset = off
			if m.passes(doc, look, c) {
				back++
				break
			}
		}
	}
	for _, sec := range m.p.Sections {
		if slices.ContainsFunc(m.p.Blocks, func(b arrange.Block) bool { return b.Bar < sec.Bar+sec.Bars-0.5 && b.Bar+b.Bars > sec.Bar+0.5 }) {
			continue
		}
		// the nearest drums the print already uses carry it
		for _, b := range m.p.Blocks {
			if role[b.Source] != arrange.RoleDrums {
				continue
			}
			c := b
			m.count++
			c.ID, c.Bar, c.Bars, c.Section = fmt.Sprintf("%s-%d", m.p.ID, m.count), sec.Bar, sec.Bars, sec.ID
			c.Loop = c.Offset+c.Bars > length[c.Source]+0.01
			if m.passes(doc, look, c) {
				break
			}
		}
	}
	return back
}

func describe(doc Document, p Print, voice int, usable []SongGroup, second, band int, notes []string) string {
	var s string
	switch {
	case voice >= 0 && second != band:
		s = fmt.Sprintf("“%s” sings over “%s” at %.0f BPM", usable[second].Name, usable[band].Name, p.BPM)
		if up := shiftFor(p, usable[second].ID) - shiftFor(p, usable[band].ID); up != 0 {
			word := "semitones"
			if math.Abs(up) == 1 {
				word = "semitone"
			}
			s += fmt.Sprintf(", %+.0f %s", up, word)
		}
	case second != band:
		s = fmt.Sprintf("“%s” and “%s” take turns at %.0f BPM", usable[band].Name, usable[second].Name, p.BPM)
	default:
		s = fmt.Sprintf("“%s”, taken apart and set again at %.0f BPM", usable[band].Name, p.BPM)
	}
	s += "."
	for _, n := range notes {
		s += " " + strings.ToUpper(n[:1]) + n[1:] + "."
	}
	return s
}
