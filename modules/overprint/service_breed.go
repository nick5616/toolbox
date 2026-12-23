package overprint

import (
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/plan"
	"toolbox/core/arrange/taste"
	"toolbox/core/arrange/warp"
	"toolbox/modules/overprint/angles"
	"toolbox/modules/overprint/breed"
)

// Breeding (SPEC "Breed"): two prints make four children, each taking sections,
// sounds and moves from both, then the craft floor has its say. The same sheet,
// parents and seed give the same children.

const (
	litter = 4
	tries  = 20
)

// sources are everything a block may play, counted at bpm.
func sources(doc Document, bpm float64) map[string]breed.Source {
	out := map[string]breed.Source{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			out[t.ID] = breed.Source{Group: g.ID, Role: t.Role, Bars: g.Bars * warp.Factor(g.Grid.BPM, bpm)}
		}
	}
	for _, s := range doc.Sounds {
		n := 0.0
		if s.Kind == "loop" {
			n = s.Bars * warp.Factor(s.Grid.BPM, bpm)
		}
		out[s.ID] = breed.Source{Role: soundRole(s), Bars: n}
	}
	return out
}

// at counts a print's blocks in another tempo, each still on the same music.
func at(doc Document, p Print, bpm float64) breed.Parent {
	out := breed.Parent{ID: p.ID, Bars: p.Bars, Sections: p.Sections, Blocks: slices.Clone(p.Blocks)}
	for i := range out.Blocks {
		b := &out.Blocks[i]
		for _, g := range doc.Groups {
			if g.has(b.Source) {
				r := warp.Factor(g.Grid.BPM, bpm) / warp.Factor(g.Grid.BPM, p.BPM)
				b.Offset *= r
				b.LoopBars *= r
			}
		}
	}
	return out
}

func generation(doc Document, id string, seen map[string]bool) int {
	i := slices.IndexFunc(doc.Prints, func(p Print) bool { return p.ID == id })
	if i < 0 || seen[id] {
		return 0
	}
	seen[id] = true
	n := 0
	for _, q := range doc.Prints[i].Parents {
		n = max(n, 1+generation(doc, q, seen))
	}
	return n
}

// litterSeed is the seed of the next breeding of a pair: the sheet's, moved on
// for every child that pair already has.
func litterSeed(doc Document, a, b string) int64 {
	n := 0
	for _, p := range doc.Prints {
		if slices.Contains(p.Parents, a) && slices.Contains(p.Parents, b) {
			n++
		}
	}
	return doc.Seed + int64(n)*101
}

func childID(a, b string, seed int64, k, mutation int) string {
	sum := sha1.Sum(fmt.Appendf(nil, "%s|%s|%d|%d|%d", a, b, seed, k, mutation))
	return "c" + hex.EncodeToString(sum[:6])
}

// locksOf are what two parents have locked; the first wins a disagreement.
func locksOf(doc Document, a, b Print) (frozen []arrange.Block, lanes []string, shifts []Shift, bpm float64) {
	for _, p := range []Print{a, b} {
		f, l := Locked(p)
		if len(f) == 0 {
			continue
		}
		if bpm == 0 {
			bpm = p.BPM
		}
		conv := at(doc, Print{ID: p.ID, BPM: p.BPM, Blocks: f}, bpm).Blocks
		side := "a"
		if p.ID == b.ID {
			side = "b"
		}
		for _, x := range conv {
			if slices.ContainsFunc(frozen, func(o arrange.Block) bool {
				return o.Source == x.Source && o.Bar < x.Bar+x.Bars-1e-6 && o.Bar+o.Bars > x.Bar+1e-6
			}) {
				continue
			}
			if i := strings.IndexByte(x.ID, '~'); i >= 0 {
				x.ID = x.ID[:i]
			}
			x.ID += "-" + p.ID + "~" + side
			x.Section = ""
			frozen = append(frozen, x)
			g := groupOf(doc, x.Source)
			if !slices.ContainsFunc(shifts, func(s Shift) bool { return s.Group == g }) {
				shifts = append(shifts, Shift{Group: g, Semitones: shiftFor(p, g)})
			}
		}
		for _, x := range l {
			if !slices.Contains(lanes, x) {
				lanes = append(lanes, x)
			}
		}
	}
	return frozen, lanes, shifts, bpm
}

// cross makes one child of two prints and makes it legal.
func cross(doc Document, look Lookup, a, b Print, seed int64, k, mutation int) (Print, bool) {
	id := childID(a.ID, b.ID, seed, k, mutation)
	frozen, lanes, shifts, bpm := locksOf(doc, a, b)
	rng := rand.New(rand.NewPCG(uint64(seed), uint64(k)+1))
	if bpm == 0 {
		bpm = a.BPM
		switch {
		case rng.IntN(2) == 0:
			bpm = b.BPM
		case math.Abs(a.BPM-b.BPM) < a.BPM*0.08 && float64(rng.IntN(100)) < float64(mutation):
			bpm = math.Round(math.Sqrt(a.BPM * b.BPM))
		}
	}
	records := a.Angle == angles.Plain && b.Angle == angles.Plain
	var c breed.Child
	if records {
		role := map[string]arrange.Role{}
		for _, g := range doc.Groups {
			for _, t := range g.Tracks {
				role[t.ID] = t.Role
			}
		}
		var fresh *breed.Parent
		if mutation > 0 {
			bare := doc
			bare.Prints = nil
			if p, err := pullMash(bare, look, PrintOptions{Seed: seed*977 + int64(k)}, "", 0); err == nil {
				f := at(doc, p, bpm)
				fresh = &f
			}
		}
		c.Blocks, c.Sections, c.Bars = crossRecords(at(doc, a, bpm), at(doc, b, bpm), id, rng, mutation, role, fresh)
	} else {
		c = breed.Cross(at(doc, a, bpm), at(doc, b, bpm), sources(doc, bpm), breed.Options{ID: id, Seed: seed*131 + int64(k), Mutation: mutation})
	}
	if len(c.Blocks) == 0 {
		return Print{}, false
	}
	m := &maker{seed: seed, count: len(c.Blocks) + 1000, p: Print{
		ID: id, Seed: seed + int64(k)*7919, BPM: bpm, Bars: c.Bars, Finish: a.Finish, Angle: a.Angle, State: StateDrawer,
		Parents: []string{a.ID, b.ID}, Shifts: []Shift{}, Blocks: c.Blocks, Sections: c.Sections, Locked: []string{}, Handshake: a.Handshake,
	}}
	if m.p.Handshake == "" {
		m.p.Handshake = b.Handshake
	}
	m.freeze(doc, frozen, lanes, shifts)
	for _, f := range frozen {
		m.p.Locked = append(m.p.Locked, f.ID)
	}
	m.p.Locked = append(m.p.Locked, lanes...)
	if !records {
		m.keepWithin(doc) // Keep only rations the strange angles
	}
	m.hearKeepsakes(doc, a, b)
	m.tune(doc, look)
	m.agree(doc)
	var notes []string
	if records {
		m.excuse(doc, look) // two records are never thinned out
	} else {
		notes = m.legalise(doc, look)
	}
	if !fromBoth(m.p) {
		return Print{}, false
	}
	m.p.BestBar = bestBar(doc, m.p)
	m.p.Reason = inherited(doc, m.p, a, b, notes)
	return m.p, true
}

// hearKeepsakes brings back a keepsake the parents played and the child lost.
func (m *maker) hearKeepsakes(doc Document, a, b Print) {
	reads := func(p Print, k Fragment) (arrange.Block, bool) {
		for _, g := range doc.Groups {
			if g.ID != k.Group {
				continue
			}
			f := warp.Factor(g.Grid.BPM, p.BPM)
			for _, x := range p.Blocks {
				from, to := span(x, g.Bars*f)
				if !x.Muted && g.has(x.Source) && k.Bar*f >= from-1e-6 && k.Bar*f < to-1e-6 {
					return x, true
				}
			}
		}
		return arrange.Block{}, false
	}
	for _, k := range doc.Keepsakes {
		if _, ok := reads(m.p, k); ok {
			continue
		}
		for side, p := range []Print{a, b} {
			x, ok := reads(p, k)
			if !ok || len(m.p.Sections) == 0 {
				continue
			}
			conv := at(doc, Print{ID: p.ID, BPM: p.BPM, Blocks: []arrange.Block{x}}, m.p.BPM).Blocks[0]
			sec := m.p.Sections[len(m.p.Sections)-1]
			conv.ID = fmt.Sprintf("%s-k%s~%c", m.p.ID, k.ID, 'a'+side)
			conv.Bar, conv.Bars, conv.Section = sec.Bar, math.Min(conv.Bars, sec.Bars), sec.ID
			m.p.Blocks = slices.DeleteFunc(m.p.Blocks, func(o arrange.Block) bool {
				return o.Source == conv.Source && !m.frozen[o.ID] && o.Bar < conv.Bar+conv.Bars-1e-6 && o.Bar+o.Bars > conv.Bar+1e-6
			})
			m.p.Blocks = append(m.p.Blocks, conv)
			break
		}
	}
}

// fromBoth reports whether a child still has something of each parent.
func fromBoth(p Print) bool {
	n := map[string]int{}
	for _, b := range p.Blocks {
		s, _ := breed.Origin(b.ID)
		if !b.Muted {
			n[s]++
		}
	}
	return n["a"] >= 2 && n["b"] >= 2
}

var moveWords = map[arrange.MoveKind]string{
	arrange.MoveFilterBuild: "a filter sweep", arrange.MoveStutter: "a stutter", arrange.MoveChop: "a chop", arrange.MoveCallResponse: "a call and answer",
	arrange.MoveEchoOut: "an echo out", arrange.MoveReverseTail: "a reversed swell", arrange.MoveDropOut: "a drop-out", arrange.MoveTapeStop: "a tape stop",
	arrange.MoveGate: "a gate", arrange.MoveWiden: "a widening", arrange.MoveFog: "a fog", arrange.MoveSaved: "a saved move",
}

var classWords = map[string]string{"voice": "the voice", "drums": "the drums", "bass": "the bass", "music": "the band", "mix": "the whole mix", "extra": "a loose sound"}

// inherited is the sentence that says who gave what.
func inherited(doc Document, p, a, b Print, notes []string) string {
	role := sources(doc, p.BPM)
	var got [2][]string
	add := func(i int, s string) {
		if s != "" && !slices.Contains(got[i], s) {
			got[i] = append(got[i], s)
		}
	}
	wild := 0
	for _, x := range p.Blocks {
		side, w := breed.Origin(x.ID)
		if w {
			wild++
		}
		if side == "" || x.Muted {
			continue
		}
		i := int(side[0] - 'a')
		add(i, classWords[breed.Class(role[x.Source].Role)])
		for _, mv := range x.Moves {
			if mv.ID != "" && (mv.ID[0] == 'a' || mv.ID[0] == 'b') {
				add(int(mv.ID[0]-'a'), moveWords[mv.Kind])
			}
		}
	}
	list := func(v []string) string {
		v = v[:min(len(v), 4)]
		if len(v) < 2 {
			return strings.Join(v, "")
		}
		return strings.Join(v[:len(v)-1], ", ") + " and " + v[len(v)-1]
	}
	s := fmt.Sprintf("From “%s”: %s. From “%s”: %s.", a.Name, list(got[0]), b.Name, list(got[1]))
	if wild > 0 {
		s += " Some of it came from nowhere."
	}
	for _, n := range notes {
		if strings.Contains(n, "stretched") {
			s += " Stretched further than usual, on purpose."
			break
		}
	}
	return s
}

// childName tells the family and the generation apart.
func childName(doc Document, p Print, k int) string {
	used, _ := songsIn(doc, p.Blocks)
	var names []string
	nick := nicknames(doc)
	for _, g := range used {
		names = append(names, nick[g.ID])
	}
	gen := 0
	for _, q := range p.Parents {
		gen = max(gen, 1+generation(doc, q, map[string]bool{}))
	}
	born := 0
	for _, q := range doc.Prints {
		if len(q.Parents) > 0 && generation(doc, q.ID, map[string]bool{}) == gen {
			born++
		}
	}
	// The part that tells children apart goes first: a caption cuts the end off.
	return fmt.Sprintf("%d%c · %s", gen+1, 'a'+(born+k)%26, strings.Join(names[:min(2, len(names))], " × "))
}

// litterOf makes the four children: many are conceived, and the four least like
// their parents and each other are born, so a family doesn't collapse into one
// print over the generations.
func litterOf(doc Document, look Lookup, a, b Print, seed int64, mutation int) ([]Print, error) {
	var kids []Print
	var views, parents []plan.Candidate
	for _, p := range []Print{a, b} {
		if v, ok := View(doc, p, look); ok {
			parents = append(parents, v)
		}
	}
	for k := range tries {
		c, ok := cross(doc, look, a, b, seed, k, mutation)
		if !ok {
			continue
		}
		if v, ok := View(doc, c, look); ok {
			v.Seed = int64(len(kids))
			kids, views = append(kids, c), append(views, v)
		}
	}
	// Taste is left out: the same parents and seed must give the same children.
	var out []Print
	for _, v := range plan.PickBeside(parents, views, litter, plan.Neutral{}) {
		out = append(out, kids[v.Seed])
	}
	for _, c := range kids {
		if len(out) < litter && !slices.ContainsFunc(out, func(o Print) bool { return o.ID == c.ID }) {
			out = append(out, c)
		}
	}
	if len(out) == 0 {
		return nil, core.ValidationError("These two won't take", nil).WithHint("Unlock a layer, or raise Keep, and try again")
	}
	used := map[string]bool{layoutOf(a.Seed): true, layoutOf(b.Seed): true}
	rng := rand.New(rand.NewPCG(uint64(seed), 0xc41d))
	for i := range out {
		out[i].Name = childName(doc, out[i], i)
		for _, l := range rng.Perm(len(layouts)) {
			if !used[layouts[l]] {
				out[i].Seed = seedFor(layouts[l], out[i].Seed)
				used[layouts[l]] = true
				break
			}
		}
	}
	return out, nil
}

// Breed gives two prints four children. They wait off the wall until they are
// hung, and both parents are learned from.
func (s *Service) Breed(doc Document, aID, bID string) (Hanging, error) {
	if aID == bID {
		return Hanging{Doc: doc}, core.ValidationError("A print needs someone else", nil)
	}
	i, err := printIndex(doc, aID)
	if err != nil {
		return Hanging{Doc: doc}, err
	}
	j, err := printIndex(doc, bID)
	if err != nil {
		return Hanging{Doc: doc}, err
	}
	a, b := doc.Prints[i], doc.Prints[j]
	kids, err := litterOf(doc, s.m.look, a, b, litterSeed(doc, aID, bID), min(max(doc.Mutation, 0), 100))
	if err != nil {
		return Hanging{Doc: doc}, err
	}
	out := Hanging{Added: []string{}}
	doc.Prints = slices.Clone(doc.Prints)
	for _, c := range kids {
		if _, err := printIndex(doc, c.ID); err != nil {
			doc.Prints = append(doc.Prints, c)
		}
		out.Added = append(out.Added, c.ID)
	}
	s.m.learn(doc, a, taste.Bred)
	s.m.learn(doc, b, taste.Bred)
	out.Doc = doc
	return out, nil
}
