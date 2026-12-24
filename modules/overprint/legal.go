package overprint

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/tracks"
	"toolbox/core/arrange/warp"
)

// The craft floor has its say. A first print should be full: where notes clash
// it tries other shifts, then another stretch of the same song, then drums,
// before anything is left out.

// bench holds what checking a print needs, made once.
type bench struct {
	m      *maker
	doc    Document
	look   Lookup
	check  *floor.Checker
	role   map[string]arrange.Role
	group  map[string]string
	gain   map[string]float64
	source map[string]bool
}

func (m *maker) bench(doc Document, look Lookup) *bench {
	b := &bench{m: m, doc: doc, look: look, role: map[string]arrange.Role{}, group: map[string]string{}, gain: map[string]float64{}, source: map[string]bool{}}
	b.retune()
	return b
}

// retune rebuilds the checker after the shifts change.
func (b *bench) retune() {
	full := b.m.p
	full.Blocks = nil
	for _, g := range b.doc.Groups {
		for _, t := range g.Tracks {
			b.role[t.ID], b.group[t.ID], b.gain[t.ID] = t.Role, g.ID, t.GainDB
			full.Blocks = append(full.Blocks, arrange.Block{ID: "all-" + t.ID, Source: t.ID, Bars: 1})
		}
	}
	for _, s := range b.doc.Sounds {
		b.role[s.ID], b.gain[s.ID] = soundRole(s), s.GainDB
		full.Blocks = append(full.Blocks, arrange.Block{ID: "all-" + s.ID, Source: s.ID, Bars: 1})
	}
	built := BuildScore(b.doc, full, b.look)
	b.source = map[string]bool{}
	for _, s := range built.Score.Sources {
		b.source[s.ID] = true
	}
	b.check = floor.NewChecker(built.Score, built.Tracks)
}

// blocks are the print's blocks as they'd be played.
func (b *bench) blocks() []arrange.Block {
	out := make([]arrange.Block, 0, len(b.m.p.Blocks))
	for _, x := range b.m.p.Blocks {
		if !b.source[x.Source] {
			continue
		}
		x.GainDB += b.gain[x.Source]
		out = append(out, x)
	}
	return out
}

func (b *bench) breaks() []arrange.Break { return b.check.Check(b.blocks()) }

// judge is the craft floor's verdict on a laid-out print. A song's own clash is
// measured with all its parts on the table, not just the ones this print took:
// otherwise the same print passes when pulled and fails on the press.
func judge(doc Document, p Print, look Lookup, blocks []arrange.Block) []arrange.Break {
	m := maker{p: p}
	return m.bench(doc, look).check.Check(blocks)
}

func clashes(br []arrange.Break) (n int) {
	for _, x := range br {
		if x.Promise == arrange.PromiseClash {
			n++
		}
	}
	return n
}

// shifts tries moving each song a step or two, keeping what clashes least.
func (b *bench) shifts() {
	low := clashes(b.breaks())
	for i := range b.m.p.Shifts {
		if low == 0 {
			return
		}
		if _, held := b.m.held[b.m.p.Shifts[i].Group]; held {
			continue
		}
		best := b.m.p.Shifts[i].Semitones
		for _, d := range []float64{-1, 1, -2, 2} {
			want := best + d
			if math.Abs(want) > floor.VocalShift {
				continue
			}
			b.m.p.Shifts[i].Semitones = want
			b.retune()
			if n := clashes(b.breaks()); n < low {
				low, best = n, want
			}
			b.m.p.Shifts[i].Semitones = best
		}
		b.retune()
	}
}

// used are the stretches of a song the print already reads, so that trying
// another never takes more of the original than it had.
func (b *bench) used(group string) []float64 {
	var out []float64
	for _, x := range b.m.p.Blocks {
		if b.group[x.Source] == group && !slices.Contains(out, x.Offset) {
			out = append(out, x.Offset)
		}
	}
	return out
}

func (b *bench) legal(i int) bool {
	blocks := b.blocks()
	id := b.m.p.Blocks[i].ID
	at := slices.IndexFunc(blocks, func(x arrange.Block) bool { return x.ID == id })
	return at < 0 || b.check.Legal(blocks, at)
}

// instead finds something else for a block that fights: another stretch of its
// song, or drums in its place.
func (b *bench) instead(i int) string {
	was := b.m.p.Blocks[i]
	g := b.group[was.Source]
	if g == "" || isVoice(b.role[was.Source]) {
		return ""
	}
	if !was.Loop {
		for n, off := range b.used(g) {
			if n > 8 {
				break
			}
			b.m.p.Blocks[i].Offset = off
			if off != was.Offset && b.legal(i) {
				return "moved a part to another of its stretches where the notes fought"
			}
		}
		b.m.p.Blocks[i] = was
	}
	playing := func(src string) bool {
		return slices.ContainsFunc(b.m.p.Blocks, func(x arrange.Block) bool {
			return x.Source == src && x.ID != was.ID && x.Bar < was.Bar+was.Bars-1e-6 && x.Bar+x.Bars > was.Bar+1e-6
		})
	}
	// Drums never clash. The same song's first, then anybody's.
	groups := slices.Clone(b.doc.Groups)
	slices.SortStableFunc(groups, func(x, y SongGroup) int {
		switch {
		case x.ID == g:
			return -1
		case y.ID == g:
			return 1
		}
		return 0
	})
	for _, o := range groups {
		for _, t := range o.Tracks {
			if t.Role != arrange.RoleDrums || !b.source[t.ID] || playing(t.ID) {
				continue
			}
			b.m.p.Blocks[i].Source = t.ID
			b.m.p.Blocks[i].Shift = 0
			if b.legal(i) {
				return "put drums where the notes fought"
			}
			b.m.p.Blocks[i] = was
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
	b := m.bench(doc, look)
	b.shifts()
	// nothing she put there is ever taken out or moved
	for _, x := range m.p.Blocks {
		if byHand(m.p.ID, x.ID) {
			if m.frozen == nil {
				m.frozen = map[string]bool{}
			}
			m.frozen[x.ID] = true
		}
	}
	find := func(id string) int {
		return slices.IndexFunc(m.p.Blocks, func(x arrange.Block) bool { return x.ID == id })
	}
	// drop removes one block; a locked one is never removed.
	drop := func(id string) bool {
		i := find(id)
		if i < 0 || m.frozen[id] {
			return false
		}
		m.p.Blocks = slices.Delete(m.p.Blocks, i, i+1)
		return true
	}
	excuse := func(ids []string, p arrange.Promise) {
		for _, id := range ids {
			if i := find(id); i >= 0 && !slices.Contains(m.p.Blocks[i].OnPurpose, p) {
				m.p.Blocks[i].OnPurpose = append(m.p.Blocks[i].OnPurpose, p)
			}
		}
	}
	tried := map[string]bool{}
	for range 600 {
		breaks := b.breaks()
		if len(breaks) == 0 {
			break
		}
		br := breaks[0]
		switch br.Promise {
		case arrange.PromiseStretch:
			excuse(br.Blocks, br.Promise)
			note("stretched further than usual, on purpose")
		case arrange.PromiseTime:
			excuse(br.Blocks, br.Promise)
			note("out of register until every grid is confirmed")
		case arrange.PromiseClash:
			// The part that fights is the backing, not the drums or the voice.
			victim := br.Blocks[len(br.Blocks)-1]
			for _, id := range br.Blocks {
				if i := find(id); i >= 0 {
					if r := b.role[m.p.Blocks[i].Source]; harmonic(r) {
						victim = id
					}
				}
			}
			if m.frozen[victim] {
				for _, id := range br.Blocks {
					if find(id) >= 0 && !m.frozen[id] {
						victim = id
					}
				}
			}
			if i := find(victim); i >= 0 && !tried[victim] && !m.frozen[victim] {
				tried[victim] = true
				if done := b.instead(i); done != "" {
					note(done)
					continue
				}
			}
			if drop(victim) {
				note("left a part out where the notes fought")
			} else {
				excuse(br.Blocks, br.Promise)
				note("kept a locked clash, on purpose")
			}
		default:
			victim := br.Blocks[len(br.Blocks)-1]
			for _, id := range br.Blocks {
				if !m.frozen[victim] {
					break
				}
				victim = id
			}
			if drop(victim) {
				note("left a part out to keep it clean")
			} else {
				excuse(br.Blocks, br.Promise)
				note("kept what was locked, on purpose")
			}
		}
	}
	m.fill(b)
	m.p.Key = printKey(doc, m.p)
	return notes
}

// fill gives a section that has gone silent the drums the print already uses.
func (m *maker) fill(b *bench) {
	for _, sec := range m.p.Sections {
		if slices.ContainsFunc(m.p.Blocks, func(x arrange.Block) bool { return x.Bar < sec.Bar+sec.Bars-0.5 && x.Bar+x.Bars > sec.Bar+0.5 }) {
			continue
		}
		for _, x := range m.p.Blocks {
			if b.role[x.Source] != arrange.RoleDrums {
				continue
			}
			c := x
			m.count++
			tag := ""
			if i := strings.IndexByte(x.ID, '~'); i >= 0 {
				tag = x.ID[i:]
			}
			c.ID, c.Bar, c.Bars, c.Section = fmt.Sprintf("%s-%d%s", m.p.ID, m.count, tag), sec.Bar, sec.Bars, sec.ID
			if !c.Loop {
				c.Loop, c.LoopBars = true, x.Bars
			}
			m.p.Blocks = append(m.p.Blocks, c)
			if !b.legal(len(m.p.Blocks) - 1) {
				m.p.Blocks = m.p.Blocks[:len(m.p.Blocks)-1]
				continue
			}
			break
		}
	}
}

// Suggest says what is still in the way of these songs and how to get round
// it, or "".
func Suggest(doc Document, p Print, look Lookup) string {
	used, sung := songsIn(doc, p.Blocks)
	if len(used) == 0 {
		used = UsableGroups(doc, look)
	}
	for _, g := range used {
		if !g.Grid.Confirmed && g.Grid.Confidence > 0 && g.Grid.Confidence < 0.5 {
			return fmt.Sprintf("The beat grid of “%s” is a guess. Put it in register and pull again.", g.Name)
		}
	}
	for _, g := range used {
		s := warp.Stretch(g.Grid.BPM, p.BPM)
		limit := floor.MusicStretch
		if sung[g.ID] {
			limit = floor.VocalStretch
		}
		if s > limit+0.005 && p.Finish != "hyperpop" {
			part := "only its hits"
			if sung[g.ID] {
				part = "only its drums, so the voice isn't stretched"
			}
			return fmt.Sprintf("“%s” is stretched %.0f%% to get to %.0f BPM. If it sounds strained, try %s.", g.Name, s*100, p.BPM, part)
		}
	}
	if len(used) < 2 {
		return ""
	}
	a, ok := tonic(used[0].Key)
	b, ok2 := tonic(used[1].Key)
	if !ok || !ok2 {
		return ""
	}
	d := int(math.Abs(float64((a-b+18)%12 - 6)))
	quiet := false
	for _, g := range used {
		if !sung[g.ID] {
			continue
		}
		quiet = quiet || !slices.ContainsFunc(p.Blocks, func(x arrange.Block) bool {
			return slices.ContainsFunc(g.Tracks, func(t Track) bool { return t.ID == x.Source && isVoice(t.Role) })
		})
	}
	if d >= 5 && quiet {
		return fmt.Sprintf("These need a %d-semitone shift. Try only the drums.", d)
	}
	return ""
}

func tonic(key string) (int, bool) {
	name, mode, ok := strings.Cut(key, " ")
	if !ok {
		return 0, false
	}
	pc, ok := tracks.PitchClass(name)
	// a minor key sits with its relative major
	if mode == "minor" {
		pc = (pc + 3) % 12
	}
	return pc, ok
}
