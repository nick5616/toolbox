package render

import (
	"math"
	"slices"
	"sort"
	"strings"

	"toolbox/core/arrange"
)

var pitchClass = map[string]int{"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}

// ChordNotes turns a label like "Dm", "Bb", "F#m7" or "G major" into MIDI
// notes: a bass note below middle C and the chord around it. nil = unknown.
func ChordNotes(label string, shift float64) []int {
	label = strings.TrimSpace(label)
	n := 1
	if len(label) > 1 && (label[1] == '#' || label[1] == 'b') {
		n = 2
	}
	if label == "" {
		return nil
	}
	root, ok := pitchClass[label[:n]]
	if !ok {
		return nil
	}
	quality := strings.TrimSpace(label[n:])
	third, fifth := 4, 7
	var extra []int
	switch {
	case strings.HasPrefix(quality, "dim"):
		third, fifth = 3, 6
	case strings.HasPrefix(quality, "aug"):
		fifth = 8
	case strings.HasPrefix(quality, "sus2"):
		third = 2
	case strings.HasPrefix(quality, "sus"):
		third = 5
	case strings.HasPrefix(quality, "maj7"):
		extra = []int{11}
	case strings.HasPrefix(quality, "min") || (strings.HasPrefix(quality, "m") && !strings.HasPrefix(quality, "maj")):
		third = 3
		if strings.Contains(quality, "7") {
			extra = []int{10}
		}
	case strings.HasPrefix(quality, "7"):
		extra = []int{10}
	}
	root = ((root+int(math.Round(shift)))%12 + 12) % 12
	base := 48 + root
	if base > 55 {
		base -= 12
	}
	notes := []int{base, base + 12, base + 12 + third, base + 12 + fifth}
	for _, e := range extra {
		notes = append(notes, base+12+e)
	}
	return notes
}

// chords writes the harmony the effects follow: the first pitched source with
// an analysis, along its blocks; else the key's home chord.
func (b *builder) chords() {
	rank := map[arrange.Role]int{arrange.RoleMusic: 0, arrange.RoleInstrumental: 1, arrange.RoleTexture: 2, arrange.RoleFullMix: 3, arrange.RoleBass: 4, arrange.RoleLead: 5, arrange.RoleBackingVocal: 6, arrange.RoleLeadVocal: 7}
	type cand struct {
		rank int
		id   string
	}
	var cands []cand
	for _, s := range b.score.Sources {
		r, ok := rank[s.Role]
		if t := b.in.Tracks[s.ID]; ok && t != nil && len(t.Chords) > 0 {
			cands = append(cands, cand{r, s.ID})
		}
	}
	sort.SliceStable(cands, func(i, j int) bool { return cands[i].rank < cands[j].rank })
	at := map[int]arrange.SoundChord{} // by beat of the song; better sources write first
	for _, c := range cands {
		t, src := b.in.Tracks[c.id], b.srcs[c.id]
		for i := range b.score.Blocks {
			bl := &b.score.Blocks[i]
			if bl.Source != c.id || bl.Muted {
				continue
			}
			r := b.reading(bl, src)
			for _, p := range b.pieces(bl, r) {
				for beat := 0; float64(beat)/4 < p.n-1e-9; beat++ {
					songBeat := int(math.Round((bl.Bar+p.at)*4)) + beat
					if _, done := at[songBeat]; done {
						continue
					}
					k := int(math.Floor((p.src+float64(beat)/4*p.speed)*4 + 1e-6))
					if k < 0 || k >= len(t.Chords) {
						continue
					}
					if notes := ChordNotes(t.Chords[k], src.Shift+bl.Shift); notes != nil {
						at[songBeat] = arrange.SoundChord{Sec: float64(songBeat) * b.barSec / 4, Notes: notes}
					}
				}
			}
		}
	}
	beats := make([]int, 0, len(at))
	for k := range at {
		beats = append(beats, k)
	}
	sort.Ints(beats)
	out := []arrange.SoundChord{}
	for _, k := range beats {
		c := at[k]
		if n := len(out); n > 0 && slices.Equal(out[n-1].Notes, c.Notes) {
			continue
		}
		out = append(out, c)
	}
	if len(out) == 0 {
		key := strings.Fields(b.score.Key)
		if len(key) == 2 {
			label := key[0]
			if strings.EqualFold(key[1], "minor") {
				label += "m"
			}
			if notes := ChordNotes(label, 0); notes != nil {
				out = append(out, arrange.SoundChord{Sec: 0, Notes: notes})
			}
		}
	}
	b.res.Plan.Chords = out
}
