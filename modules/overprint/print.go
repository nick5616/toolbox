package overprint

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/plan"
	"toolbox/core/arrange/tracks"
	"toolbox/core/arrange/warp"
	"toolbox/modules/overprint/angles"
)

// Pulling a print: an angle's recipe writes versions on symbols, the planner
// picks the one that differs most from what already hangs on the wall, the keys
// are chosen and the craft floor has its say. Pure and seeded: the same sheet
// and seed give the same print.

// versions is how many takes of an angle the planner chooses between.
const versions = 16

// PrintOptions are what a pull is asked for beyond the sheet itself.
type PrintOptions struct {
	Seed int64
	// Handshake is the ID of a thread to build the print around ("" = none).
	Handshake string
	// Words returns a file's transcribed words (nil = none).
	Words func(path string) []arrange.Word
	// BPM holds the tempo (0 = chosen for the songs).
	BPM float64
	// Frozen blocks are on the print as they are: what was locked. Lanes are
	// sources only they may play; Shifts hold their songs' keys.
	Frozen []arrange.Block
	Lanes  []string
	Shifts []Shift
}

type maker struct {
	seed  int64
	p     Print
	count int
	// frozen are block IDs nothing may move; held are songs whose key is fixed.
	frozen map[string]bool
	held   map[string]float64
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

// songOf is one group as the recipes see it, counted in the print's bars.
func songOf(g SongGroup, bpm float64, look Lookup, words func(string) []arrange.Word) *angles.Song {
	s := &angles.Song{ID: g.ID, Name: g.Name}
	var whole []Track
	part := func(t Track) (angles.Part, bool) {
		tr := look(t.Path)
		if tr == nil || tr.Silent {
			return angles.Part{}, false
		}
		grid, f := warp.Fold(trackGrid(g, t), bpm)
		return angles.Part{ID: t.ID, Role: t.Role, Track: warp.Refold(tr, grid, f), Bars: lengthBars(grid, tr.DurationMs)}, true
	}
	for _, t := range g.Tracks {
		x, ok := part(t)
		if !ok {
			continue
		}
		switch t.Role {
		case arrange.RoleLeadVocal:
			s.Voice = append([]angles.Part{x}, s.Voice...)
		case arrange.RoleBackingVocal:
			s.Voice = append(s.Voice, x)
		case arrange.RoleDrums:
			s.Drums = append(s.Drums, x)
		case arrange.RoleBass:
			s.Bass = append(s.Bass, x)
		case arrange.RoleMusic, arrange.RoleLead, arrange.RoleTexture:
			s.Melody = append(s.Melody, x)
		case arrange.RoleInstrumental, arrange.RoleFullMix:
			whole = append(whole, t)
		}
	}
	// An instrumental beats a full mix; either only stands in for missing parts.
	slices.SortStableFunc(whole, func(a, b Track) int { return gridRank(b.Role) - gridRank(a.Role) })
	if len(whole) > 0 {
		if x, ok := part(whole[0]); ok {
			s.Mix = []angles.Part{x}
		}
	}
	if len(s.Voice) > 0 && words != nil {
		for _, t := range g.Tracks {
			if t.ID != s.Voice[0].ID {
				continue
			}
			grid, _ := warp.Fold(trackGrid(g, t), bpm)
			for _, w := range words(t.Path) {
				s.Words = append(s.Words, [2]float64{tracks.MsBar(grid, w.StartMs), tracks.MsBar(grid, w.EndMs)})
			}
		}
	}
	return s
}

func fold(g SongGroup, bpm float64) float64 { return warp.Factor(g.Grid.BPM, bpm) }

// material gathers what a recipe may use.
func material(doc Document, usable []SongGroup, bpm float64, look Lookup, o PrintOptions, seed int64) *angles.Material {
	m := &angles.Material{BPM: bpm, Keep: doc.Keep, Finish: doc.Finish, Host: doc.HostID, Seed: seed}
	if m.Keep <= 0 {
		m.Keep = DefaultKeep
	}
	byID := map[string]SongGroup{}
	for _, g := range usable {
		byID[g.ID] = g
		m.Songs = append(m.Songs, songOf(g, bpm, look, o.Words))
	}
	for _, k := range doc.Keepsakes {
		if g, ok := byID[k.Group]; ok {
			f := fold(g, bpm)
			m.Keepsakes = append(m.Keepsakes, angles.Keepsake{Song: g.ID, From: k.Bar * f, Bars: k.Bars * f})
		}
	}
	if i := slices.IndexFunc(doc.Handshakes, func(h Handshake) bool { return h.ID == o.Handshake }); i >= 0 {
		h := doc.Handshakes[i]
		a, aok := byID[h.A]
		b, bok := byID[h.B]
		if aok && bok {
			m.Anchor = &angles.Anchor{A: h.A, B: h.B, ABar: h.ABar * fold(a, bpm), BBar: h.BBar * fold(b, bpm), Bars: math.Max(2, h.Bars*fold(a, bpm))}
		}
	}
	for _, s := range doc.Sounds {
		m.Sounds = append(m.Sounds, angles.Loose{ID: s.ID, Kind: s.Kind, Hit: s.Hit, Use: s.Use})
	}
	return m
}

// songsIn are the groups whose files a set of blocks plays.
func songsIn(doc Document, blocks []arrange.Block) (used []SongGroup, sung map[string]bool) {
	sung = map[string]bool{}
	for _, g := range doc.Groups {
		in := false
		for _, t := range g.Tracks {
			if slices.ContainsFunc(blocks, func(b arrange.Block) bool { return b.Source == t.ID }) {
				in = true
				sung[g.ID] = sung[g.ID] || isVoice(t.Role)
			}
		}
		if in {
			used = append(used, g)
		}
	}
	return used, sung
}

// tempoFor is the tempo the songs in a print ask for, then what the angle and
// the finish make of it.
func tempoFor(doc Document, groups []SongGroup, sung map[string]bool, angle float64) float64 {
	var in []TempoIn
	for _, g := range groups {
		in = append(in, TempoIn{BPM: g.Grid.BPM, Voice: sung[g.ID], Host: g.ID == doc.HostID})
	}
	bpm := ChooseTempo(in)
	if angle > 0 {
		bpm *= angle
	}
	switch doc.Finish {
	case "hyperpop":
		bpm *= 1.12
	case "club":
		// halfway to the floor's own speed, when it is near
		if bpm > 108 && bpm < 125 {
			bpm += (125 - bpm) / 2
		}
	}
	return math.Round(math.Max(60, math.Min(200, bpm))*100) / 100
}

var errNoSongs = core.ValidationError("None of these songs has a beat to print with", nil)

// why says what stops any print at all, and a way in.
func why(doc Document, look Lookup) error {
	if len(doc.Groups) == 0 {
		return core.ValidationError("Add a song first", nil)
	}
	for _, g := range doc.Groups {
		switch {
		case g.Grid.Problem == "not-4-4":
			return core.ValidationError(fmt.Sprintf("“%s” isn't in 4/4, so it can only give hits and textures", g.Name), nil).WithHint("Set its beat grid by hand in Register, or add a song that keeps time")
		case g.HitsOnly || g.Grid.Problem == "drifts":
			return core.ValidationError(fmt.Sprintf("The tempo of “%s” drifts too far to print with", g.Name), nil).WithHint("Set its beat grid by hand in Register, or add a song that keeps time")
		case g.Grid.BPM <= 0 && slices.ContainsFunc(g.Tracks, func(t Track) bool { return look(t.Path) != nil }):
			return core.ValidationError(fmt.Sprintf("No beat was found in “%s”", g.Name), nil).WithHint("Set its beat grid by hand in Register")
		}
	}
	return errNoSongs
}

// FirstPrint makes a print from whatever the sheet holds, by the sheet's angle.
func FirstPrint(doc Document, look Lookup, seed int64) (Print, error) {
	return Pull(doc, look, PrintOptions{Seed: seed})
}

// Pull makes a print. Every block it keeps passes the craft floor; what it had
// to allow or leave out is said in Reason.
func Pull(doc Document, look Lookup, o PrintOptions) (Print, error) {
	usable := UsableGroups(doc, look)
	if len(usable) == 0 {
		return Print{}, why(doc, look)
	}
	angle, ok := angles.ByID(doc.Angle)
	if !ok || angle.ID == angles.Plain {
		return pullMash(doc, look, o, "", 0)
	}
	finish := doc.Finish
	if finish == "" {
		finish = "clean"
	}
	doc.Finish = finish
	seed := o.Seed
	id := newID("p")

	// A first pass finds out who is in it, to choose the tempo.
	sungAll := map[string]bool{}
	for _, g := range usable {
		sungAll[g.ID] = slices.ContainsFunc(g.Tracks, func(t Track) bool { return isVoice(t.Role) })
	}
	bpm := tempoFor(doc, usable, sungAll, angle.Tempo)
	first, err := angles.Build(angle.ID, id, material(doc, usable, bpm, look, o, seed))
	if err != nil {
		return Print{}, explain(err)
	}
	if used, sung := songsIn(doc, first.Blocks); len(used) > 0 {
		bpm = tempoFor(doc, used, sung, angle.Tempo)
	}

	if o.BPM > 0 {
		bpm = o.BPM
	}

	// Several takes, and the planner picks one that differs from the wall.
	var takes []angles.Sheet
	var views []plan.Candidate
	var of []int
	for k := range versions {
		sh, err := angles.Build(angle.ID, id, material(doc, usable, bpm, look, o, seed+int64(k)*7919))
		if err != nil {
			continue
		}
		p := Print{ID: id, BPM: bpm, Bars: sh.Bars, Blocks: sh.Blocks, Sections: sh.Sections, Finish: finish, Seed: seed}
		takes = append(takes, sh)
		if v, ok := View(doc, p, look); ok {
			views, of = append(views, v), append(of, len(takes)-1)
		}
	}
	if len(takes) == 0 {
		return Print{}, explain(err)
	}
	sheet := takes[int(uint64(seed)%uint64(len(takes)))]
	var wall []plan.Candidate
	for _, p := range doc.Prints {
		if v, ok := View(doc, p, look); ok && len(p.Blocks) > 0 {
			wall = append(wall, v)
		}
	}
	if len(wall) > 0 {
		for i := range views {
			views[i].Seed = seed + int64(i)
		}
		if picked := plan.PickBeside(wall, views, 1, plan.Neutral{}); len(picked) > 0 {
			if i := slices.IndexFunc(views, func(v plan.Candidate) bool { return v.Seed == picked[0].Seed }); i >= 0 {
				sheet = takes[of[i]]
			}
		}
	}

	m := &maker{seed: seed, p: Print{
		ID: id, Name: shortened(doc, sheet.Name), Seed: seed, BPM: bpm, Bars: sheet.Bars, Finish: finish, Angle: angle.ID, State: "hung", Handshake: o.Handshake,
		Parents: []string{}, Shifts: []Shift{}, Blocks: sheet.Blocks, Sections: sheet.Sections, Locked: []string{},
	}}
	m.count = len(sheet.Blocks)
	notes := slices.Clone(sheet.Notes)
	m.freeze(doc, o.Frozen, o.Lanes, o.Shifts)
	m.tune(doc, look)
	m.agree(doc)
	notes = append(notes, m.legalise(doc, look)...)
	if len(m.p.Blocks) == 0 {
		return Print{}, core.ValidationError("Nothing in these songs could be printed", nil).WithHint(Suggest(doc, m.p, look))
	}
	if !slices.ContainsFunc(o.Frozen, func(b arrange.Block) bool { return isDrumBlock(b.ID) }) {
		m.drum(doc, look)
	}
	m.everybody(doc, look)
	if s := Suggest(doc, m.p, look); s != "" {
		notes = append(notes, s)
	}
	m.p.BestBar = bestBar(doc, m.p)
	m.p.Reason = describe(doc, m.p, sheet.Story, notes)
	return m.p, nil
}

// explain turns a recipe's refusal into words a person can act on.
func explain(err error) error {
	var nv *angles.NeedsVoice
	if errors.As(err, &nv) {
		return core.ValidationError(nv.Error(), nil)
	}
	if err == nil {
		return errNoSongs
	}
	return err
}

// agree shifts the second song of a handshake print the way the thread says
// they fit.
func (m *maker) agree(doc Document) {
	i := slices.IndexFunc(doc.Handshakes, func(h Handshake) bool { return h.ID == m.p.Handshake })
	if i < 0 {
		return
	}
	h := doc.Handshakes[i]
	if h.Kind != "same-tune" && h.Kind != "same-walk" {
		return
	}
	at := slices.IndexFunc(m.p.Shifts, func(s Shift) bool { return s.Group == h.B })
	if at < 0 {
		return
	}
	want := shiftFor(m.p, h.A) + h.Shift
	for want > 6 {
		want -= 12
	}
	for want < -6 {
		want += 12
	}
	m.p.Shifts[at].Semitones = want
	m.p.Key = printKey(doc, m.p)
}

// View is a print as the planner compares and weighs it: which sounds play in
// which phrases, how loud, with which moves. Distance between two views says
// how different two prints are.
func View(doc Document, p Print, look Lookup) (plan.Candidate, bool) {
	built := BuildScore(doc, p, look)
	score := built.Score
	// Every source takes part, so that any two prints of a sheet line up.
	full := p
	full.Blocks = nil
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			full.Blocks = append(full.Blocks, arrange.Block{ID: "all-" + t.ID, Source: t.ID, Bars: 1})
		}
	}
	for _, s := range doc.Sounds {
		full.Blocks = append(full.Blocks, arrange.Block{ID: "all-" + s.ID, Source: s.ID, Bars: 1})
	}
	all := BuildScore(doc, full, look)
	score.Sources = all.Score.Sources
	score.OnPurpose = []arrange.Promise{arrange.PromiseAll}
	bars := math.Ceil(p.Bars/plan.PhraseBars) * plan.PhraseBars
	type cell struct {
		source string
		phrase int
	}
	cover := map[cell]float64{}
	loud := map[cell]float64{}
	moves := map[cell][]arrange.Move{}
	for _, b := range score.Blocks {
		if b.Muted {
			continue
		}
		for q := int(b.Bar / plan.PhraseBars); float64(q)*plan.PhraseBars < b.Bar+b.Bars-1e-6; q++ {
			from := float64(q) * plan.PhraseBars
			c := cell{b.Source, q}
			cover[c] += math.Min(from+plan.PhraseBars, b.Bar+b.Bars) - math.Max(from, b.Bar)
			loud[c] = b.GainDB
			for _, m := range b.Moves {
				if at := b.Bar + m.At; at >= from && at < from+plan.PhraseBars {
					x := m
					x.At = 0
					x.Bars = math.Min(x.Bars, plan.PhraseBars)
					moves[c] = append(moves[c], x)
				}
			}
			if b.Effects != nil && len(b.Effects) > 0 {
				moves[c] = append(moves[c], arrange.Move{Kind: arrange.MoveKind("effect-" + b.Effects[0].Effect), Bars: 1})
			}
			if b.Shift != 0 {
				moves[c] = append(moves[c], arrange.Move{Kind: "shifted", Bars: 1})
			}
		}
	}
	var seen []arrange.Block
	sounding := map[int]bool{}
	for _, s := range score.Sources {
		for q := range int(bars / plan.PhraseBars) {
			c := cell{s.ID, q}
			if cover[c] < 0.1 {
				continue
			}
			// A part that only flickers reads as further back.
			gain := loud[c] - 9*math.Max(0, 1-cover[c]/2)
			sounding[q] = sounding[q] || s.Bars > 0
			seen = append(seen, arrange.Block{ID: fmt.Sprintf("v-%s-%d", s.ID, q), Source: s.ID, Bar: float64(q) * plan.PhraseBars, Bars: plan.PhraseBars, GainDB: gain, Moves: moves[c]})
		}
	}
	// A print may fall silent on purpose; the planner reads silence as very faint.
	if i := slices.IndexFunc(score.Sources, func(s arrange.Source) bool { return s.Bars > 0 }); i >= 0 {
		for q := range int(bars / plan.PhraseBars) {
			if !sounding[q] {
				seen = append(seen, arrange.Block{ID: fmt.Sprintf("v-quiet-%d", q), Source: score.Sources[i].ID, Bar: float64(q) * plan.PhraseBars, Bars: plan.PhraseBars, GainDB: -50})
			}
		}
	}
	if len(seen) == 0 || bars <= 0 {
		return plan.Candidate{}, false
	}
	score.Blocks = nil
	c := plan.FromBlocks(plan.Input{Score: score, Tracks: built.Tracks, Seed: p.Seed}, plan.Recipe{Bars: bars}, seen)
	return c, len(c.Features) == plan.NumFeatures
}

// bestBar is where a print's best eight seconds start: the moment a thread was
// pulled for, else the fullest section.
func bestBar(doc Document, p Print) float64 {
	if i := slices.IndexFunc(p.Sections, func(s arrange.Section) bool { return s.Name == "Where they meet" }); i >= 0 {
		return p.Sections[i].Bar
	}
	best, n := 0.0, -1.0
	for _, s := range p.Sections {
		sum := 0.0
		for _, b := range p.Blocks {
			if !isDrumBlock(b.ID) && !b.Muted {
				sum += math.Max(0, math.Min(b.Bar+b.Bars, s.Bar+s.Bars)-math.Max(b.Bar, s.Bar))
			}
		}
		if sum/s.Bars > n+1e-9 {
			best, n = s.Bar, sum/s.Bars
		}
	}
	return best
}

// describe is the print's few sentences: what was done and what it cost.
func describe(doc Document, p Print, story string, notes []string) string {
	s := fmt.Sprintf("%s at %.0f BPM", story, p.BPM)
	used, sung := songsIn(doc, p.Blocks)
	var voice, band string
	for _, g := range used {
		if sung[g.ID] && voice == "" {
			voice = g.ID
		} else if band == "" {
			band = g.ID
		}
	}
	if voice != "" && band != "" {
		if up := shiftFor(p, voice) - shiftFor(p, band); up != 0 && p.Angle != "one-word" {
			word := "semitones"
			if math.Abs(up) == 1 {
				word = "semitone"
			}
			s += fmt.Sprintf(", %+.0f %s", up, word)
		}
	}
	s += "."
	if i := slices.IndexFunc(doc.Handshakes, func(h Handshake) bool { return h.ID == p.Handshake }); i >= 0 {
		s += " Built around a thread: " + doc.Handshakes[i].Why
	}
	for _, n := range notes {
		if n = strings.TrimSuffix(n, "."); n != "" {
			r, size := utf8.DecodeRuneInString(n)
			s += " " + string(unicode.ToUpper(r)) + n[size:] + "."
		}
	}
	return s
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
	for i := range m.p.Shifts {
		if st, ok := m.held[m.p.Shifts[i].Group]; ok {
			m.p.Shifts[i].Semitones = st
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
