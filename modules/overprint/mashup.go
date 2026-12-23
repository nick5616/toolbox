package overprint

import (
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/plan"
	"toolbox/core/arrange/warp"
	"toolbox/modules/overprint/angles"
	"toolbox/modules/overprint/breed"
	"toolbox/modules/overprint/mash"
)

// Every print that isn't a hand-picked angle is a whole record made by the
// mash engine: see modules/overprint/mash.

// mashRequest is a sheet as the engine reads it.
func mashRequest(doc Document, look Lookup) mash.Request {
	req := mash.Request{}
	nick := nicknames(doc)
	for _, g := range UsableGroups(doc, look) {
		s := mash.Song{ID: g.ID, Name: nick[g.ID]}
		for _, t := range g.Tracks {
			s.Stems = append(s.Stems, mash.Stem{ID: t.ID, Role: t.Role, Grid: trackGrid(g, t), Track: look(t.Path), GainDB: t.GainDB})
		}
		req.Songs = append(req.Songs, s)
	}
	for _, s := range doc.Sounds {
		x := mash.Loose{ID: s.ID, Kind: s.Kind, Hit: s.Hit, Use: s.Use, Bars: s.Bars}
		if s.Kind == "loop" {
			x.BPM = s.Grid.BPM
		} else {
			x.Bars = 0
		}
		if t := look(s.Path); t != nil {
			x.Sec = t.DurationMs / 1000
		}
		req.Sounds = append(req.Sounds, x)
	}
	for _, k := range doc.Keepsakes {
		req.Keepsakes = append(req.Keepsakes, mash.Keepsake{Song: k.Group, Bar: k.Bar, Bars: k.Bars})
	}
	switch doc.Finish {
	case "hyperpop":
		req.Faster = 1.1
	case "club":
		req.Faster = 1.02
	}
	return req
}

// pullMash makes a whole record. form and lead are "" and 0 to leave to the seed.
func pullMash(doc Document, look Lookup, o PrintOptions, form string, lead int) (Print, error) {
	if len(UsableGroups(doc, look)) == 0 {
		return Print{}, why(doc, look)
	}
	req := mashRequest(doc, look)
	req.ID, req.Seed, req.Form, req.Lead, req.BPM = newID("p"), o.Seed, form, lead, o.BPM
	if len(o.Shifts) > 0 {
		req.Shifts = map[string]float64{}
		for _, s := range o.Shifts {
			req.Shifts[s.Group] = s.Semitones
		}
	}
	if i := slices.IndexFunc(doc.Handshakes, func(h Handshake) bool { return h.ID == o.Handshake }); i >= 0 {
		h := doc.Handshakes[i]
		req.Thread = &mash.Thread{A: h.A, B: h.B, ABar: h.ABar, BBar: h.BBar, Shift: h.Shift, Fixed: h.Kind == "same-tune" || h.Kind == "same-walk"}
	}
	r, err := mash.Make(req)
	if errors.Is(err, mash.ErrNothing) {
		return Print{}, why(doc, look)
	}
	if err != nil {
		return Print{}, err
	}
	finish := doc.Finish
	if finish == "" {
		finish = "clean"
	}
	m := &maker{seed: o.Seed, count: len(r.Blocks) + 1000, p: Print{
		ID: req.ID, Name: r.Name, Seed: o.Seed, BPM: r.BPM, Bars: r.Bars, Finish: finish, Angle: angles.Plain, State: StateHung,
		Handshake: o.Handshake, Parents: []string{}, Shifts: []Shift{}, Blocks: r.Blocks, Sections: r.Sections, Locked: []string{}, BestBar: r.BestBar,
	}}
	for _, g := range doc.Groups {
		if s, ok := r.Shifts[g.ID]; ok {
			m.p.Shifts = append(m.p.Shifts, Shift{Group: g.ID, Semitones: s})
		}
	}
	m.freeze(doc, o.Frozen, o.Lanes, o.Shifts)
	if !slices.ContainsFunc(o.Frozen, func(b arrange.Block) bool { return isDrumBlock(b.ID) }) {
		m.drum(doc, look)
	}
	m.musts(doc)
	m.excuse(doc, look)
	m.p.Key = printKey(doc, m.p)
	if len(req.Songs) > 1 {
		m.p.Name = recordName(doc, m.p, r.Form)
	}

	s := r.Story + fmt.Sprintf(" at %.0f BPM", m.p.BPM)
	for _, sh := range m.p.Shifts {
		if sh.Semitones != 0 {
			i := slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == sh.Group })
			s += fmt.Sprintf(", %s %+.0f", doc.Groups[i].Name, sh.Semitones)
		}
	}
	s += "."
	if i := slices.IndexFunc(doc.Handshakes, func(h Handshake) bool { return h.ID == o.Handshake }); i >= 0 {
		s += " Built around a thread: " + doc.Handshakes[i].Why
	}
	for _, n := range r.Notes {
		s += " " + strings.TrimSuffix(n, ".") + "."
	}
	for _, g := range doc.Groups {
		if g.HitsOnly || g.Grid.BPM <= 0 || g.Grid.BPM > 0 && warp.Stretch(g.Grid.BPM, m.p.BPM) > 0.14 {
			if !slices.ContainsFunc(m.p.Blocks, func(b arrange.Block) bool { return g.has(b.Source) }) {
				s += fmt.Sprintf(" “%s” isn't on this one: it has no steady beat to print with.", g.Name)
			}
		}
	}
	m.p.Reason = s
	return m.p, nil
}

// musts lays any sound marked Must that has not found a place, on the
// downbeats of the choruses.
func (m *maker) musts(doc Document) {
	for _, s := range doc.Sounds {
		if s.Use != "must" || slices.ContainsFunc(m.p.Blocks, func(b arrange.Block) bool { return b.Source == s.ID }) {
			continue
		}
		for i, sec := range m.p.Sections {
			if i%2 == 1 {
				m.count++
				m.p.Blocks = append(m.p.Blocks, arrange.Block{
					ID: fmt.Sprintf("%s-%d", m.p.ID, m.count), Source: s.ID, Bar: sec.Bar, Bars: 1, Section: sec.ID, GainDB: -2,
					Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{},
					OnPurpose: []arrange.Promise{},
				})
			}
		}
	}
}

// pullBeside is pullMash for a sheet with prints already up: of a few takes,
// the one least like them.
func pullBeside(doc Document, look Lookup, o PrintOptions) (Print, error) {
	var wall []plan.Candidate
	for _, p := range doc.Prints {
		if v, ok := View(doc, p, look); ok && len(p.Blocks) > 0 {
			wall = append(wall, v)
		}
	}
	if len(wall) == 0 || len(o.Frozen) > 0 {
		return pullMash(doc, look, o, "", 0)
	}
	rng := rand.New(rand.NewPCG(uint64(o.Seed), 0xbe51de))
	var takes []Print
	var views []plan.Candidate
	var first error
	for k := range 8 {
		x := o
		if k > 0 {
			x.Seed = 1 + rng.Int64N(1<<30)
		}
		p, err := pullMash(doc, look, x, "", 0)
		if err != nil {
			first = err
			continue
		}
		if v, ok := View(doc, p, look); ok {
			v.Seed = int64(len(takes))
			takes, views = append(takes, p), append(views, v)
		}
	}
	if len(takes) == 0 {
		return Print{}, first
	}
	if got := plan.PickBeside(wall, views, 1, plan.Neutral{}); len(got) > 0 {
		return takes[got[0].Seed], nil
	}
	return takes[0], nil
}

// excuse marks what the engine did knowingly, so the press passes what the
// wall pulled. Nothing is ever taken out.
func (m *maker) excuse(doc Document, look Lookup) {
	b := m.bench(doc, look)
	for range 8 {
		breaks := b.breaks()
		if len(breaks) == 0 {
			return
		}
		for _, br := range breaks {
			for _, id := range br.Blocks {
				i := slices.IndexFunc(m.p.Blocks, func(x arrange.Block) bool { return x.ID == id })
				if i >= 0 && !slices.Contains(m.p.Blocks[i].OnPurpose, br.Promise) {
					m.p.Blocks[i].OnPurpose = append(slices.Clone(m.p.Blocks[i].OnPurpose), br.Promise)
				}
			}
		}
	}
}

// shortest a print may be, in seconds.
const shortest = 60

// everybody makes a hand-picked angle's print last and use every song: it goes
// round again, and a song the angle left out gets a closing section of its own.
func (m *maker) everybody(doc Document, look Lookup) {
	if m.p.BPM <= 0 || m.p.Bars <= 0 {
		return
	}
	once, blocks, sections := m.p.Bars, slices.Clone(m.p.Blocks), slices.Clone(m.p.Sections)
	for k := 1; m.p.Bars*240/m.p.BPM < shortest; k++ {
		for _, s := range sections {
			s.ID, s.Bar = fmt.Sprintf("%s~%d", s.ID, k), s.Bar+once*float64(k)
			m.p.Sections = append(m.p.Sections, s)
		}
		for _, b := range blocks {
			m.count++
			b.ID, b.Bar = fmt.Sprintf("%s-%d", m.p.ID, m.count), b.Bar+once*float64(k)
			if b.Section != "" {
				b.Section = fmt.Sprintf("%s~%d", b.Section, k)
			}
			m.p.Blocks = append(m.p.Blocks, b)
		}
		m.p.Bars = once * float64(k+1)
	}
	for _, g := range UsableGroups(doc, look) {
		if slices.ContainsFunc(m.p.Blocks, func(b arrange.Block) bool { return g.has(b.Source) }) {
			continue
		}
		at := math.Ceil(m.p.Bars)
		sec := arrange.Section{ID: m.p.ID + "-coda-" + g.ID, Name: g.Name, Bar: at, Bars: 8}
		for _, t := range g.Tracks {
			tr := look(t.Path)
			if tr == nil || tr.Silent {
				continue
			}
			grid, f := warp.Fold(trackGrid(g, t), m.p.BPM)
			x := warp.Refold(tr, grid, f)
			bars := lengthBars(grid, x.DurationMs)
			// the loudest eight bars on its own phrase grid
			from, top := 0.0, -1.0
			for b := 0; float64(b+8) <= bars; b += 8 {
				sum := 0.0
				for k := b; k < b+8 && k < len(x.Energy); k++ {
					sum += float64(x.Energy[k])
				}
				if sum > top {
					from, top = float64(b), sum
				}
			}
			m.count++
			m.p.Blocks = append(m.p.Blocks, arrange.Block{
				ID: fmt.Sprintf("%s-%d", m.p.ID, m.count), Source: t.ID, Bar: at, Bars: math.Min(8, bars), Offset: from, Section: sec.ID,
				Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{},
				OnPurpose: []arrange.Promise{arrange.PromiseAll},
			})
		}
		m.p.Sections = append(m.p.Sections, sec)
		m.p.Bars = at + 8
	}
}

// wallTakes are the candidates for a wall: every form and every song leading.
func wallTakes(doc Document, look Lookup, o PrintOptions, rng *rand.Rand) (out []Print, first error) {
	n := len(UsableGroups(doc, look))
	forms := mash.Forms
	if n == 1 {
		forms = mash.RemixForms
	}
	leads := max(1, min(n, 3))
	for k := range 28 {
		x := o
		x.Seed = 1 + rng.Int64N(1<<30)
		f := forms[(k+k/len(forms))%len(forms)].ID
		p, err := pullMash(doc, look, x, f, 1+(k/len(forms)+k)%leads)
		if err != nil {
			if first == nil {
				first = err
			}
			continue
		}
		out = append(out, p)
	}
	return out, first
}

var errWall = core.ValidationError("Nothing in these songs could be printed", nil)

// crossRecords breeds two records section by section: the child keeps one
// parent's form and takes whole sections of the other, so it is as long and as
// full as they are.
func crossRecords(a, b breed.Parent, id string, rng *rand.Rand, mutation int, role map[string]arrange.Role, fresh *breed.Parent) (blocks []arrange.Block, sections []arrange.Section, bars float64) {
	form, other, side := a, b, [2]string{"~a", "~b"}
	if rng.IntN(2) == 1 {
		form, other, side = b, a, [2]string{"~b", "~a"}
	}
	of := func(p breed.Parent, sec arrange.Section) (out []arrange.Block) {
		for _, x := range p.Blocks {
			// a pickup belongs to the section it leads into
			if x.Section == sec.ID {
				out = append(out, x)
			}
		}
		return out
	}
	n := 0
	taken := map[string]bool{}
	swaps := 0
	for i, sec := range form.Sections {
		from, tag, src := sec, side[0], form
		if i%2 == 1 || rng.IntN(3) == 0 {
			// the other parent's nearest section of the same length
			best := -1
			for j, s := range other.Sections {
				if s.Bars == sec.Bars && s.Color == sec.Color && !taken[s.ID] && (best < 0 || absInt(j-i) < absInt(best-i)) {
					best = j
				}
			}
			if best >= 0 {
				from, tag, src = other.Sections[best], side[1], other
				taken[from.ID] = true
				swaps++
			}
		}
		nid := fmt.Sprintf("s%d", i+1)
		// Some of it may come from nowhere: a section neither parent had.
		if fresh != nil && i > 0 && rng.IntN(100) < mutation/2 {
			var like []arrange.Section
			for _, s := range fresh.Sections {
				if s.Bars == sec.Bars && s.Color == sec.Color {
					like = append(like, s)
				}
			}
			if len(like) > 0 {
				from, src, tag = like[rng.IntN(len(like))], *fresh, tag+"x"
			}
		}
		// Mutation: a section may come out changed. Never its voice.
		change := -1
		if rng.IntN(100) < mutation*3/4 && sec.Bars >= 8 {
			change = rng.IntN(4)
		}
		sections = append(sections, arrange.Section{ID: nid, Name: from.Name, Bar: sec.Bar, Bars: sec.Bars, Color: from.Color})
		for _, x := range of(src, from) {
			n++
			t := tag
			part := role[x.Source]
			x.Moves = slices.Clone(x.Moves)
			for k := range x.Moves {
				x.Moves[k].ID = tag[1:2] + x.Moves[k].ID
			}
			move := func(kind arrange.MoveKind, at, over float64, params map[string]float64) {
				x.Moves = append(x.Moves, arrange.Move{ID: tag[1:2] + "wild", Kind: kind, At: math.Max(0, at), Bars: over, Amount: 1, Params: params})
				t = tag + "x"
			}
			switch {
			case change == 0 && part == arrange.RoleDrums:
				move(arrange.MoveDropOut, 0, x.Bars/2, map[string]float64{})
			case change == 1 && part == arrange.RoleDrums:
				x.Speed, t = 0.5, tag+"x"
			case change == 2 && part == arrange.RoleMusic:
				move(arrange.MoveFilterBuild, 0, x.Bars, map[string]float64{"from": 0.15, "to": 0.5})
			case change == 3 && (part == arrange.RoleDrums || part == arrange.RoleMusic):
				move(arrange.MoveStutter, x.Bars-1, 1, map[string]float64{"div": 8})
			}
			x.ID, x.Section, x.Bar = fmt.Sprintf("%s-%d%s", id, n, t), nid, math.Max(0, x.Bar-from.Bar+sec.Bar)
			blocks = append(blocks, x)
		}
		bars = math.Max(bars, sec.Bar+sec.Bars)
	}
	return blocks, sections, bars
}

func absInt(x int) int { return max(x, -x) }

var formWords = map[string]string{"trade": "Trade", "halves": "Halves", "split": "Split", "choruses": "Choruses"}

// leader is the song with the most of a part on a print.
func leader(doc Document, p Print, role arrange.Role) string {
	nick := nicknames(doc)
	best, most := "", 0.0
	for _, g := range doc.Groups {
		n := 0.0
		for _, b := range p.Blocks {
			if !b.Muted && slices.ContainsFunc(g.Tracks, func(t Track) bool { return t.ID == b.Source && t.Role == role }) {
				n += b.Bars
			}
		}
		if n > most {
			best, most = nick[g.ID], n
		}
	}
	return best
}

// recordName says what sets one record apart from the next: its form, who
// sings first and whose drums carry it.
func recordName(doc Document, p Print, form string) string {
	nick := nicknames(doc)
	first, at := "", math.Inf(1)
	for _, b := range p.Blocks {
		for _, g := range doc.Groups {
			if !b.Muted && b.Bar < at && slices.ContainsFunc(g.Tracks, func(t Track) bool { return t.ID == b.Source && isVoice(t.Role) }) {
				first, at = nick[g.ID], b.Bar
			}
		}
	}
	name := formWords[form]
	if name == "" {
		name = "Mix"
	}
	if first != "" {
		name += ": " + first + " first"
	}
	if d := leader(doc, p, arrange.RoleDrums); d != "" {
		name += ", " + d + " drums"
	}
	return name
}

// apart makes a name unlike every other on the sheet by saying the next thing
// that differs: whose chords, then the tempo and key.
func apart(doc Document, p Print) string {
	used := func(name string) bool {
		return slices.ContainsFunc(doc.Prints, func(o Print) bool { return o.ID != p.ID && o.Name == name })
	}
	name := p.Name
	if m := leader(doc, p, arrange.RoleMusic); used(name) && m != "" && len(doc.Groups) > 1 {
		name += ", " + m + " chords"
	}
	if used(name) {
		name += fmt.Sprintf(" · %.0f BPM", p.BPM)
	}
	if used(name) && p.Key != "" {
		name += " " + p.Key
	}
	for n, base := 2, name; used(name); n++ {
		name = fmt.Sprintf("%s · take %d", base, n)
	}
	return name
}
