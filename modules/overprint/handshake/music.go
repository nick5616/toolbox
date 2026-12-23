package handshake

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// ---------- same tune ----------

type phraseNotes struct {
	pitch []int
	at    []float64 // beats from the downbeat
}

func (s *song) melody() []phraseNotes {
	p := s.part(arrange.RoleLeadVocal, arrange.RoleLead, arrange.RoleBackingVocal)
	if p == nil {
		return nil
	}
	var out []phraseNotes
	var cur phraseNotes
	end := 0.0
	for _, n := range p.Track.Notes {
		at := tracks.MsBar(p.Grid, n.AtMs) * 4
		pitch := int(math.Round(n.Pitch))
		if len(cur.pitch) > 0 && at-end > 2 {
			out = append(out, cur)
			cur = phraseNotes{}
		}
		// A held note heard twice is one note.
		if len(cur.pitch) > 0 && cur.pitch[len(cur.pitch)-1] == pitch && at-end < 0.05 {
			end = tracks.MsBar(p.Grid, n.AtMs+n.Ms) * 4
			continue
		}
		cur.pitch = append(cur.pitch, pitch)
		cur.at = append(cur.at, at)
		end = tracks.MsBar(p.Grid, n.AtMs+n.Ms) * 4
	}
	if len(cur.pitch) > 0 {
		out = append(out, cur)
	}
	return out
}

// shapeLen is how many notes make a tune recognisable.
const shapeLen = 7

// shapeAt compares the shapes starting at i and j: how many notes agree, and
// the rhythm's likeness. ok needs every interval but one to be exact and that
// one a semitone out.
func shapeAt(a, b phraseNotes, i, j int) (n int, ok bool) {
	slips := 0
	n = 1
	for i+n < len(a.pitch) && j+n < len(b.pitch) {
		x := a.pitch[i+n] - a.pitch[i+n-1]
		y := b.pitch[j+n] - b.pitch[j+n-1]
		if x != y {
			if abs(x-y) > 1 || slips > 0 {
				break
			}
			slips++
		}
		// rhythm: the step to the next note is about as long
		dx, dy := a.at[i+n]-a.at[i+n-1], b.at[j+n]-b.at[j+n-1]
		if math.Abs(math.Log2((dx+0.1)/(dy+0.1))) > 0.8 {
			break
		}
		n++
	}
	return n, n >= shapeLen
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

func tune(a, b *song) []Found {
	ma, mb := a.melody(), b.melody()
	var out []Found
	for _, x := range ma {
		for _, y := range mb {
			for i := 0; i+shapeLen <= len(x.pitch); i++ {
				for j := 0; j+shapeLen <= len(y.pitch); j++ {
					if i > 0 && j > 0 && x.pitch[i]-x.pitch[i-1] == y.pitch[j]-y.pitch[j-1] {
						continue // already counted from one note back
					}
					n, ok := shapeAt(x, y, i, j)
					if !ok {
						continue
					}
					moving, kinds, leaps := 0, map[int]bool{}, 0
					for k := 1; k < n; k++ {
						d := x.pitch[i+k] - x.pitch[i+k-1]
						kinds[d] = true
						if d != 0 {
							moving++
						}
						if abs(d) > 2 {
							leaps++
						}
					}
					if moving < 3 || len(kinds) < 3 {
						continue // one note over and over, or a plain trill
					}
					diff := make([]int, n)
					for k := range diff {
						diff[k] = x.pitch[i+k] - y.pitch[j+k]
					}
					slices.Sort(diff)
					shift := near(float64(diff[n/2]))
					rarity := 0.45 + 0.03*float64(min(n, 14)) + 0.025*float64(min(len(kinds), 6)) + 0.04*float64(min(leaps, 3))
					apart := "in the same key"
					if shift != 0 {
						apart = fmt.Sprintf("%.0f semitones apart", math.Abs(shift))
						if math.Abs(shift) == 1 {
							apart = "a semitone apart"
						}
					}
					abar, bbar := math.Floor(x.at[i]/4), math.Floor(y.at[j]/4)
					bars := math.Max(1, math.Ceil(x.at[i+n-1]/4-abar))
					out = append(out, Found{Kind: SameTune, A: a.ID, B: b.ID, ABar: math.Max(0, abar), BBar: math.Max(0, bbar), Bars: bars, Rarity: rarity, Shift: shift,
						Why: fmt.Sprintf("The same %d-note tune, %s.", n, apart)})
				}
			}
		}
	}
	return out
}

// ---------- same walk ----------

type chord struct {
	root  int
	minor bool
	name  string
	bar   float64
}

func (s *song) progression() []chord {
	p := s.part(arrange.RoleMusic, arrange.RoleInstrumental, arrange.RoleFullMix, arrange.RoleBass, arrange.RoleTexture)
	if p == nil {
		return nil
	}
	var out []chord
	// Two chords a bar at most: beats 1 and 3.
	for i := 0; i+1 < len(p.Track.Chords); i += 2 {
		name := p.Track.Chords[i]
		if name == "" {
			continue
		}
		root, rest, ok := parseChord(name)
		if !ok {
			continue
		}
		c := chord{root: root, minor: strings.HasPrefix(rest, "m") && !strings.HasPrefix(rest, "maj"), name: name, bar: float64(i) / 4}
		if n := len(out); n > 0 && out[n-1].root == c.root && out[n-1].minor == c.minor {
			continue
		}
		out = append(out, c)
	}
	return out
}

func parseChord(name string) (root int, rest string, ok bool) {
	n := 1
	if len(name) > 1 && (name[1] == '#' || name[1] == 'b') {
		n = 2
	}
	root, ok = tracks.PitchClass(name[:n])
	return root, name[n:], ok
}

const walkLen = 4

// signature is a walk without its key: the steps between roots and each
// chord's colour.
func signature(c []chord) string {
	var b strings.Builder
	for i, x := range c {
		if i > 0 {
			b.WriteString(itoa(float64((x.root - c[i-1].root + 12) % 12)))
		}
		if x.minor {
			b.WriteByte('m')
		} else {
			b.WriteByte('M')
		}
	}
	return b.String()
}

// everywhere are the walks half of all songs take, in every rotation.
var everywhere = func() map[string]bool {
	m := map[string]bool{}
	major := func(r int) chord { return chord{root: r} }
	minor := func(r int) chord { return chord{root: r, minor: true} }
	for _, p := range [][]chord{
		{major(0), major(7), minor(9), major(5)},   // I V vi IV
		{major(0), minor(9), major(5), major(7)},   // I vi IV V
		{major(0), major(5), major(0), major(7)},   // I IV I V
		{major(0), major(5), major(7), major(5)},   // I IV V IV
		{minor(9), major(5), major(0), major(7)},   // vi IV I V
		{minor(0), major(10), major(8), major(10)}, // i VII VI VII
		{minor(0), major(8), major(3), major(10)},  // i VI III VII
	} {
		for k := range walkLen {
			r := append(append([]chord{}, p[k:]...), p[:k]...)
			m[signature(r)] = true
		}
	}
	return m
}()

func walk(a, b *song) []Found {
	pa, pb := a.progression(), b.progression()
	if len(pa) < walkLen || len(pb) < walkLen {
		return nil
	}
	second := map[string]int{}
	for j := 0; j+walkLen <= len(pb); j++ {
		sig := signature(pb[j : j+walkLen])
		if _, ok := second[sig]; !ok {
			second[sig] = j
		}
	}
	countA := map[string]int{}
	for i := 0; i+walkLen <= len(pa); i++ {
		countA[signature(pa[i:i+walkLen])]++
	}
	seen := map[string]bool{}
	var out []Found
	for i := 0; i+walkLen <= len(pa); i++ {
		sig := signature(pa[i : i+walkLen])
		j, ok := second[sig]
		if !ok || seen[sig] {
			continue
		}
		seen[sig] = true
		distinct := map[string]bool{}
		for _, c := range pa[i : i+walkLen] {
			distinct[c.name] = true
		}
		if len(distinct) < 3 {
			continue // two chords to and fro is not a walk
		}
		// A walk longer than four is rarer still.
		n := walkLen
		for i+n < len(pa) && j+n < len(pb) && signature(pa[i:i+n+1]) == signature(pb[j:j+n+1]) && n < 12 {
			n++
		}
		rarity := 0.62 + 0.03*float64(min(n-walkLen, 6))
		if everywhere[sig] {
			rarity = 0.18 + 0.02*float64(min(n-walkLen, 4))
		}
		shift := near(float64(pa[i].root - pb[j].root))
		names := func(c []chord) string {
			s := make([]string, len(c))
			for k, x := range c {
				s[k] = x.name
			}
			return strings.Join(s, " ")
		}
		why := fmt.Sprintf("%s and %s are the same walk.", names(pa[i:i+walkLen]), names(pb[j:j+walkLen]))
		if everywhere[sig] {
			why = fmt.Sprintf("Both walk %s. So does everyone.", names(pa[i:i+walkLen]))
		}
		abar, bbar := math.Floor(pa[i].bar), math.Floor(pb[j].bar)
		out = append(out, Found{Kind: SameWalk, A: a.ID, B: b.ID, ABar: abar, BBar: bbar, Bars: math.Max(2, math.Ceil(pa[i+n-1].bar+0.5-abar)), Rarity: rarity, Shift: shift, Why: why})
	}
	return out
}
