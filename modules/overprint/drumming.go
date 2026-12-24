package overprint

import (
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
	"toolbox/core/arrange/warp"
	"toolbox/modules/overprint/drums"
)

// The pattern engine at work: it places the drum one-shots on the sheet. Where
// a song's own drummer plays it only adds hats and percussion, so there is one
// main kick at a time.

// drumMark is in the ID of every block the engine lays, so it can lay again.
const drumMark = "-dr"

func isDrumBlock(id string) bool { return strings.Contains(id, drumMark) }

// Drumming is how a pattern is laid.
type Drumming struct {
	Style    string  `json:"style"`
	Swing    float64 `json:"swing"`
	Humanise float64 `json:"humanise"`
	Fills    bool    `json:"fills"`
	Seed     int64   `json:"seed"`
	// Room is how much it breathes, 0..1 (drums.Options).
	Room float64 `json:"room"`
	// Sections are the ones with a style of their own.
	Sections []SectionBeat `json:"sections"`
}

// SectionBeat is one section's own style; "none" keeps the pattern out of it.
type SectionBeat struct {
	Section string `json:"section"`
	Style   string `json:"style"`
}

// Resting is the room a new pattern gets: less is more (Nicole, 2026-12-24).
const Resting = 0.5

func (d Drumming) own(section string) string {
	for _, b := range d.Sections {
		if b.Section == section {
			return b.Style
		}
	}
	return ""
}

// fitting picks a section's style: quiet ones rest, a verse is light, a chorus
// is whole. Under a song's own drummer it says less still. was is the last
// section's, so two in a row aren't the same.
func fitting(sec arrange.Section, theirs, hats bool, was string, rng *rand.Rand) string {
	pick := func(of ...string) string {
		of = slices.DeleteFunc(of, func(s string) bool { return s == was && len(of) > 1 })
		return of[rng.IntN(len(of))]
	}
	name := strings.ToLower(sec.Name)
	is := func(words ...string) bool {
		return slices.ContainsFunc(words, func(w string) bool { return strings.Contains(name, w) })
	}
	switch {
	case is("intro", "outro", "breakdown"):
		return "none"
	case is("chorus", "hook", "drop") || sec.Color == "pink":
		if theirs && hats {
			return pick("claps", "light")
		} else if theirs {
			return "claps"
		}
		return pick("follow", "back", "floor")
	case is("break", "bridge"):
		if theirs {
			return "none"
		}
		return pick("half", "break")
	case theirs:
		return pick("none", "light", "none")
	}
	return pick("light", "half", "follow")
}

// DrumStyles are the styles on offer.
func DrumStyles() []drums.Style { return slices.Clone(drums.Styles) }

// kit are the one-shots of each kind.
func kit(doc Document) map[string][]Sound {
	out := map[string][]Sound{}
	for _, s := range doc.Sounds {
		if s.Kind == "one-shot" && s.Hit != "" && s.Use != "hand" {
			out[s.Hit] = append(out[s.Hit], s)
		}
	}
	return out
}

// feelOf is how the drums a print uses sit on the bar.
func feelOf(doc Document, p Print, look Lookup) drums.Feel {
	var bars, amt, low []float64
	var pick *Track
	var group SongGroup
	for _, g := range doc.Groups {
		for i, t := range g.Tracks {
			if t.Role != arrange.RoleDrums {
				continue
			}
			used := slices.ContainsFunc(p.Blocks, func(b arrange.Block) bool { return g.has(b.Source) })
			if pick == nil || used {
				pick, group = &g.Tracks[i], g
			}
		}
	}
	if pick == nil {
		return drums.Feel{}
	}
	tr := look(pick.Path)
	if tr == nil {
		return drums.Feel{}
	}
	grid := trackGrid(group, *pick)
	grid, _ = warp.Fold(grid, p.BPM)
	env := tr.Body.Low
	for i, ms := range tr.HitsMs {
		bars = append(bars, tracks.MsBar(grid, ms))
		a, l := 0.6, 0.0
		if i < len(tr.HitsAmt) {
			a = float64(tr.HitsAmt[i])
		}
		if len(env) > 0 && tr.DurationMs > 0 {
			l = float64(env[min(len(env)-1, max(0, int(ms/tr.DurationMs*float64(len(env)))))])
		}
		amt, low = append(amt, a), append(low, l)
	}
	return drums.FeelOf(bars, amt, low)
}

func (g SongGroup) has(track string) bool {
	return slices.ContainsFunc(g.Tracks, func(t Track) bool { return t.ID == track })
}

// lay replaces a print's pattern, in the sections named (none = all of them).
// It returns how many hits it placed.
func (m *maker) lay(doc Document, look Lookup, d Drumming, only ...string) int {
	here := func(section string) bool { return len(only) == 0 || slices.Contains(only, section) }
	m.p.Blocks = slices.DeleteFunc(slices.Clone(m.p.Blocks), func(b arrange.Block) bool {
		return isDrumBlock(b.ID) && here(b.Section) && !slices.Contains(m.p.Locked, b.ID)
	})
	k := kit(doc)
	if len(k) == 0 {
		return 0
	}
	taken := map[string]bool{}
	for _, b := range m.p.Blocks {
		taken[b.ID] = true
	}
	role := map[string]arrange.Role{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			role[t.ID] = t.Role
		}
	}
	// Sections with something going on get the pattern; the opening doesn't.
	busy := map[string]bool{}
	for i, sec := range m.p.Sections {
		if i > 0 || len(m.p.Sections) == 1 {
			busy[sec.ID] = slices.ContainsFunc(m.p.Blocks, func(b arrange.Block) bool { return b.Bar < sec.Bar+sec.Bars-0.5 && b.Bar+b.Bars > sec.Bar+0.5 })
		}
	}
	feel := feelOf(doc, m.p, look)
	n, id, was := 0, 0, ""
	rng := seeded(d.Seed, "beats")
	for i, sec := range m.p.Sections {
		drummer := slices.ContainsFunc(m.p.Blocks, func(b arrange.Block) bool {
			return !b.Muted && role[b.Source] == arrange.RoleDrums && b.Bar < sec.Bar+sec.Bars-0.5 && b.Bar+b.Bars > sec.Bar+0.5
		})
		style, chosen := d.own(sec.ID), true
		if style == "" {
			style, chosen = d.Style, m.byHand && d.Style != drums.Auto
		}
		if style == drums.Auto {
			style, chosen = fitting(sec, drummer, len(k[drums.Hat])+len(k[drums.Perc]) > 0, was, rng), false
		}
		was = style
		if !here(sec.ID) || style == "none" || !busy[sec.ID] && d.own(sec.ID) == "" {
			continue
		}
		have := map[string]bool{}
		// A pattern asked for by hand is laid whole, over whoever is drumming.
		theirs := !chosen && drummer
		for kind := range k {
			if !theirs || kind == drums.Hat || kind == drums.Perc || kind == drums.Clap || style == "claps" && kind == drums.Snare {
				have[kind] = true
			}
		}
		if len(have) == 0 {
			continue
		}
		for _, h := range drums.Pattern(drums.Options{
			Style: style, Feel: feel, Swing: d.Swing, Humanise: d.Humanise, Fills: d.Fills && !theirs, Room: d.Room,
			From: sec.Bar, Bars: sec.Bars, BPM: m.p.BPM, Have: have, Seed: d.Seed + int64(i),
		}) {
			// A stand-in is one of what there is.
			set := k[h.Kind]
			s := set[int(uint64(d.Seed)%uint64(len(set)))]
			n++
			for id++; taken[fmt.Sprintf("%s%s%d", m.p.ID, drumMark, id)]; id++ {
			}
			m.p.Blocks = append(m.p.Blocks, arrange.Block{
				ID: fmt.Sprintf("%s%s%d", m.p.ID, drumMark, id), Source: s.ID, Bar: h.Bar, Bars: hitBars(s, look, m.p.BPM),
				GainDB: math.Round((20*math.Log10(h.Vel)-3)*10) / 10, Section: sec.ID, Seed: d.Seed + int64(id),
				Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{}, OnPurpose: []arrange.Promise{},
			})
		}
	}
	return n
}

// hitBars is how long a one-shot rings, a beat or two at most.
func hitBars(s Sound, look Lookup, bpm float64) float64 {
	n := 0.25
	if tr := look(s.Path); tr != nil && tr.DurationMs > 0 {
		n = math.Ceil(tr.DurationMs/1000*bpm/240*16) / 16
	}
	return math.Max(0.0625, math.Min(0.5, n))
}

// drum lays the sheet's one-shots on a new print.
func (m *maker) drum(doc Document, look Lookup) {
	if len(kit(doc)) > 0 {
		d := Drumming{Style: drums.Auto, Humanise: 0.3, Fills: true, Seed: m.seed, Room: Resting, Sections: []SectionBeat{}}
		m.lay(doc, look, d)
		m.p.Drums = &d
	}
}
