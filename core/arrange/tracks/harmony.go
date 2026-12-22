package tracks

import (
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange"
)

var names = []string{"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"}

var flats = map[string]int{"Db": 1, "Eb": 3, "Gb": 6, "Ab": 8, "Bb": 10, "Cb": 11, "Fb": 4}

// PitchClass parses the root of a chord or key name: "A#m" → 10, true.
func PitchClass(name string) (int, bool) {
	if len(name) >= 2 {
		if pc, ok := flats[name[:2]]; ok {
			return pc, true
		}
		if i := slices.Index(names, name[:2]); i >= 0 {
			return i, true
		}
	}
	if name == "" {
		return 0, false
	}
	i := slices.Index(names, name[:1])
	return max(i, 0), i >= 0
}

func rootLen(name string) int {
	if len(name) >= 2 && (name[1] == '#' || name[1] == 'b') {
		return 2
	}
	return 1
}

func mod12(v int) int { return ((v % 12) + 12) % 12 }

// Transpose moves a chord ("Dm") or key ("D minor") by semitones; fractions
// round to the nearest. "" and unknown names come back unchanged.
func Transpose(name string, semitones float64) string {
	pc, ok := PitchClass(name)
	if !ok {
		return name
	}
	return names[mod12(pc+int(math.Round(semitones)))] + name[rootLen(name):]
}

// ChordNotes voices a chord as MIDI notes: root and fifth low, root and third
// above ("Dm" → 50 57 62 65). nil for "" or an unknown name.
func ChordNotes(chord string) []int {
	pc, ok := PitchClass(chord)
	if !ok {
		return nil
	}
	rest := chord[rootLen(chord):]
	third := 4
	if strings.HasPrefix(rest, "m") && !strings.HasPrefix(rest, "maj") {
		third = 3
	}
	root := 48 + pc
	return []int{root, root + 7, root + 12, root + 12 + third}
}

// harmonyRank says which source knows the chords best (lower is better).
func harmonyRank(r arrange.Role) int {
	switch r {
	case arrange.RoleMusic:
		return 0
	case arrange.RoleInstrumental:
		return 1
	case arrange.RoleFullMix:
		return 2
	case arrange.RoleTexture:
		return 3
	case arrange.RoleLead:
		return 4
	case arrange.RoleBass:
		return 5
	}
	return -1 // drums, voices, effects and one-shots don't set the harmony
}

// Harmony is a Score's chords for SoundPlan.Chords: per beat, from the best
// harmonic source playing there, at the pitch it sounds, one entry per change.
// trackOf returns a source's prepared track, or nil.
func Harmony(sc arrange.Score, trackOf func(arrange.Source) *arrange.Track) []arrange.SoundChord {
	out := []arrange.SoundChord{}
	if sc.TempoBPM <= 0 {
		return out
	}
	type src struct {
		s arrange.Source
		t *arrange.Track
	}
	sources := map[string]src{}
	for _, s := range sc.Sources {
		if harmonyRank(s.Role) < 0 {
			continue
		}
		if t := trackOf(s); t != nil && len(t.Chords) > 0 {
			sources[s.ID] = src{s, t}
		}
	}
	beatSec := 60 / sc.TempoBPM
	last := ""
	for beat := 0; float64(beat) < sc.Bars*4; beat++ {
		at := float64(beat) / 4 // in bars
		best, chord := 99, ""
		for _, b := range sc.Blocks {
			x, ok := sources[b.Source]
			if !ok || b.Muted || at < b.Bar || at >= b.Bar+b.Bars || harmonyRank(x.s.Role) >= best {
				continue
			}
			if c := blockChord(b, x.t, at-b.Bar); c != "" {
				best, chord = harmonyRank(x.s.Role), Transpose(c, x.s.Shift+b.Shift)
			}
		}
		if chord != "" && chord != last {
			out = append(out, arrange.SoundChord{Sec: float64(beat) * beatSec, Notes: ChordNotes(chord)})
			last = chord
		}
	}
	return out
}

// blockChord is the chord heard `into` bars after a block starts.
func blockChord(b arrange.Block, t *arrange.Track, into float64) string {
	speed := b.Speed
	if speed == 0 {
		speed = 1
	}
	pos := into * speed
	length := Length(t)
	if b.Reverse {
		pos = b.Bars*speed - pos - 0.25
	}
	if b.Loop {
		loop := b.LoopBars
		if loop <= 0 {
			loop = length - b.Offset
		}
		if loop > 0 {
			pos = math.Mod(pos, loop)
		}
	}
	pos += b.Offset
	i := int(math.Floor(pos*4 + 1e-6))
	if i < 0 || i >= len(t.Chords) {
		return ""
	}
	return t.Chords[i]
}
