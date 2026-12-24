package overprint

import (
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
	"toolbox/core/arrange/warp"
	"toolbox/modules/overprint/drums"
)

// The rest of the press: the menu of angles and styles, the pattern, key and
// grid changes, and what the Blueprint draws.

var (
	saidTempo = regexp.MustCompile(`at \d+ BPM(, [+-]\d+ semitones?)?`)
	saidShift = regexp.MustCompile(`(at \d+ BPM), [+-]\d+ semitones?`)
)

// retold keeps a print's few sentences true after its tempo changed: the new
// speed, and what that now costs in place of what it cost before.
func retold(reason string, p Print, advice string) string {
	for _, mark := range []string{" These need", " “"} {
		// the last sentence, when it is the old advice
		if i := strings.LastIndex(reason, mark); i > 0 && strings.Contains(reason[i:], "stretched") || i > 0 && mark == " These need" {
			reason = reason[:i]
		}
	}
	if at := saidTempo.FindStringIndex(reason); at != nil {
		reason = reason[:at[0]] + fmt.Sprintf("at %.0f BPM", p.BPM) + reason[at[1]:]
	}
	if advice != "" {
		reason += " " + strings.TrimSuffix(advice, ".") + "."
	}
	return reason
}

// Menu is what there is to choose from.
type Menu struct {
	// Angles is always empty: twists took their place.
	Angles []Angle       `json:"angles"`
	Styles []drums.Style `json:"styles"`
	Twists []TwistKind   `json:"twists"`
	Sauces []SauceKind   `json:"sauces"`
	Genius []GeniusKind  `json:"genius"`
}

// Angle is what a print once was pulled by.
type Angle struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Promise string `json:"promise"`
}

// Menu returns the twists and drum styles.
func (s *Service) Menu() Menu {
	return Menu{Angles: []Angle{}, Styles: DrumStyles(), Twists: slices.Clone(TwistKinds), Sauces: slices.Clone(SauceKinds), Genius: slices.Clone(GeniusKinds)}
}

// LayDrums replaces a print's drum pattern.
func (s *Service) LayDrums(doc Document, id string, d Drumming) (Document, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return doc, err
	}
	if len(kit(doc)) == 0 && d.Style != "none" {
		return doc, core.ValidationError("A pattern needs drum one-shots", nil).WithHint("Add kick, snare or hat samples, or cut some from a song")
	}
	d.Swing, d.Humanise = math.Min(1, math.Max(0, d.Swing)), math.Min(1, math.Max(0, d.Humanise))
	d.Room = math.Min(1, math.Max(0, d.Room))
	d.Sections = slices.DeleteFunc(slices.Clone(d.Sections), func(b SectionBeat) bool {
		return !slices.ContainsFunc(doc.Prints[i].Sections, func(x arrange.Section) bool { return x.ID == b.Section })
	})
	m := &maker{seed: d.Seed, p: doc.Prints[i], byHand: true}
	m.lay(doc, s.m.look, d)
	m.p.Drums = &d
	doc.Prints = slices.Clone(doc.Prints)
	doc.Prints[i] = m.p
	return doc, nil
}

// LaySections gives sections a style of their own and lays the pattern again in
// those, leaving every other hit where it is. "" goes back to the print's.
func (s *Service) LaySections(doc Document, id string, sections []string, style string) (Document, error) {
	i, err := printIndex(doc, id)
	if err != nil || len(sections) == 0 {
		return doc, err
	}
	if len(kit(doc)) == 0 {
		return doc, core.ValidationError("A pattern needs drum one-shots", nil).WithHint("Add kick, snare or hat samples, or cut some from a song")
	}
	d := Drumming{Style: drums.Auto, Humanise: 0.3, Fills: true, Seed: doc.Prints[i].Seed, Room: Resting}
	if was := doc.Prints[i].Drums; was != nil {
		d = *was
	}
	d.Sections = slices.DeleteFunc(slices.Clone(d.Sections), func(b SectionBeat) bool { return slices.Contains(sections, b.Section) })
	if style != "" {
		for _, x := range sections {
			d.Sections = append(d.Sections, SectionBeat{Section: x, Style: style})
		}
	}
	m := &maker{seed: d.Seed, p: doc.Prints[i], byHand: true}
	m.lay(doc, s.m.look, d, sections...)
	m.p.Drums = &d
	doc.Prints = slices.Clone(doc.Prints)
	doc.Prints[i] = m.p
	return doc, nil
}

// SetKey moves every pitched part of a print so that it sounds in key.
func (s *Service) SetKey(doc Document, id, key string) (Document, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return doc, err
	}
	p := doc.Prints[i]
	want, ok := tonic(key)
	have, ok2 := tonic(p.Key)
	if !ok || !ok2 {
		return doc, core.ValidationError("This print has no key to move", nil)
	}
	by := float64(((want-have)%12+18)%12) - 6
	p.Shifts = slices.Clone(p.Shifts)
	for _, g := range doc.Groups {
		if g.Key == "" {
			continue
		}
		to := shiftFor(p, g.ID) + by
		for to > 6 {
			to -= 12
		}
		for to < -6 {
			to += 12
		}
		if k := slices.IndexFunc(p.Shifts, func(x Shift) bool { return x.Group == g.ID }); k >= 0 {
			p.Shifts[k].Semitones = to
		} else {
			p.Shifts = append(p.Shifts, Shift{Group: g.ID, Semitones: to})
		}
	}
	p.Key = tracks.Transpose(p.Key, by)
	p.Reason = saidShift.ReplaceAllString(p.Reason, "$1")
	doc.Prints = slices.Clone(doc.Prints)
	doc.Prints[i] = p
	return doc, nil
}

// regrid moves a print's blocks so that each still plays the same moment of a
// song whose grid was old and is now g.Grid.
func regrid(doc Document, p Print, group string, old arrange.Grid) Print {
	i := slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == group })
	if i < 0 || old.BPM <= 0 || doc.Groups[i].Grid.BPM <= 0 || p.BPM <= 0 {
		return p
	}
	g := doc.Groups[i]
	fo, fn := warp.Factor(old.BPM, p.BPM), warp.Factor(g.Grid.BPM, p.BPM)
	p.Blocks = slices.Clone(p.Blocks)
	for k := range p.Blocks {
		b := &p.Blocks[k]
		if !g.has(b.Source) {
			continue
		}
		ms := tracks.BarMs(old, b.Offset/fo)
		b.Offset = math.Max(0, math.Round(tracks.MsBar(g.Grid, ms)*fn*4)/4)
		if b.LoopBars > 0 {
			b.LoopBars = math.Max(0.25, math.Round(b.LoopBars/fo*old.BPM/g.Grid.BPM*fn*4)/4)
		}
	}
	return p
}

// Regrid follows a fixed grid through every print of a song, then re-tunes them.
func (s *Service) Regrid(doc Document, group string, old arrange.Grid) (Document, error) {
	doc.Prints = slices.Clone(doc.Prints)
	for i := range doc.Prints {
		if used, _ := songsIn(doc, doc.Prints[i].Blocks); !slices.ContainsFunc(used, func(g SongGroup) bool { return g.ID == group }) {
			continue
		}
		doc.Prints[i] = regrid(doc, doc.Prints[i], group, old)
		m := &maker{p: doc.Prints[i]}
		m.tune(doc, s.m.look)
		m.p.BestBar = bestBar(doc, m.p)
		doc.Prints[i] = m.p
	}
	return doc, nil
}

// Layout is a print as the Blueprint draws it.
type Layout struct {
	Score  arrange.Score            `json:"score"`
	Bodies map[string]*arrange.Body `json:"bodies"`
}

// Layout returns a print's score, with the blocks as the document has them, and
// each source's picture.
func (s *Service) Layout(doc Document, id string) (Layout, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return Layout{}, err
	}
	p := doc.Prints[i]
	built := BuildScore(doc, p, s.m.look)
	out := Layout{Score: built.Score, Bodies: map[string]*arrange.Body{}}
	have := map[string]bool{}
	for _, src := range built.Score.Sources {
		have[src.ID] = true
		if t := built.Tracks[src.ID]; t != nil {
			out.Bodies[src.ID] = &t.Body
		}
	}
	out.Score.Blocks = []arrange.Block{}
	for _, b := range p.Blocks {
		if have[b.Source] {
			out.Score.Blocks = append(out.Score.Blocks, b)
		}
	}
	if out.Score.Sections == nil {
		out.Score.Sections = []arrange.Section{}
	}
	return out, nil
}
