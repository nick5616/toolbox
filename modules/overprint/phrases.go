package overprint

import (
	"context"
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
	"toolbox/modules/overprint/mash"
)

// Phrase is one line of a voice, or one section of anything else, in the bars
// of its own song.
type Phrase struct {
	Bar   float64 `json:"bar"`
	Bars  float64 `json:"bars"`
	Label string  `json:"label"`
}

// Phrases says where a voice's lines start and end, and where the sections of
// other stems do. The bed snaps and splits with these.
func (s *Service) Phrases(doc Document, source string) []Phrase {
	return phrasesOf(doc, source, s.m.look, s.m.words(context.Background()))
}

func phrasesOf(doc Document, source string, look Lookup, words func(string) []arrange.Word) []Phrase {
	out := []Phrase{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			if t.ID != source {
				continue
			}
			tr := look(t.Path)
			grid := trackGrid(g, t)
			if tr == nil || tr.Silent || grid.BPM <= 0 {
				return out
			}
			if !isVoice(t.Role) {
				// the whole song says where its verses and choruses are
				song := mash.Song{ID: g.ID}
				for _, x := range g.Tracks {
					if tx := look(x.Path); tx != nil {
						song.Stems = append(song.Stems, mash.Stem{ID: x.ID, Role: x.Role, Grid: trackGrid(g, x), Track: tx})
					}
				}
				sects, _ := mash.Read(song, grid.BPM)
				for _, x := range sects {
					label := map[string]string{mash.Intro: "Intro", mash.Verse: "Verse", mash.Chorus: "Chorus", mash.Break: "Break", mash.Outro: "Ending"}[x.Kind]
					out = append(out, Phrase{Bar: float64(x.Bar), Bars: float64(x.Len), Label: label})
				}
				return out
			}
			var said []arrange.Word
			if words != nil {
				said = words(t.Path)
			}
			for _, p := range tr.Phrases {
				from, to := p.StartMs, p.EndMs
				// the line starts on its first sound, when a hit says where
				for _, h := range tr.HitsMs {
					if math.Abs(h-from) <= 120 {
						from = h
						break
					}
				}
				a := math.Floor(tracks.MsBar(grid, from)*16+0.25) / 16
				z := math.Ceil(tracks.MsBar(grid, to)*16-0.25) / 16
				var text []string
				for _, w := range said {
					if mid := (w.StartMs + w.EndMs) / 2; mid >= p.StartMs-80 && mid < p.EndMs+80 {
						text = append(text, strings.TrimSpace(w.Text))
					}
				}
				out = append(out, Phrase{Bar: math.Max(0, a), Bars: math.Max(1.0/16, z-a), Label: strings.Join(text, " ")})
			}
			slices.SortFunc(out, func(a, b Phrase) int { return int(math.Copysign(1, a.Bar-b.Bar)) })
			return out
		}
	}
	return out
}
