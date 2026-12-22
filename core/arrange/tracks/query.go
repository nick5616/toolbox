package tracks

import (
	"math"

	"toolbox/core/arrange"
)

// ChordAt is the chord on a beat (0..3) of a bar, "" when there is none.
func ChordAt(t *arrange.Track, bar, beat int) string {
	i := bar*4 + beat
	if bar < 0 || beat < 0 || beat > 3 || i >= len(t.Chords) {
		return ""
	}
	return t.Chords[i]
}

// ChordAtBar is the chord that holds most of a bar (the earliest wins a tie).
func ChordAtBar(t *arrange.Track, bar int) string {
	best, most := "", 0
	for b := 0; b < 4; b++ {
		c := ChordAt(t, bar, b)
		if c == "" {
			continue
		}
		n := 0
		for k := 0; k < 4; k++ {
			if ChordAt(t, bar, k) == c {
				n++
			}
		}
		if n > most {
			best, most = c, n
		}
	}
	return best
}

// ChromaAtBar is the pitch-class energy of a bar (C first).
func ChromaAtBar(t *arrange.Track, bar int) (out [12]float32) {
	n := 0
	for i := max(0, bar*4); i < bar*4+4 && i < len(t.Chroma); i++ {
		for k := 0; k < 12 && k < len(t.Chroma[i]); k++ {
			out[k] += t.Chroma[i][k]
		}
		n++
	}
	if n > 0 {
		for k := range out {
			out[k] /= float32(n)
		}
	}
	return out
}

// EnergyAt is the bar's level, 0..1 within the file (0 outside it).
func EnergyAt(t *arrange.Track, bar int) float64 {
	if bar < 0 || bar >= len(t.Energy) {
		return 0
	}
	return float64(t.Energy[bar])
}

// BandsAt is the bar's five bands (sub, low, mid, high-mid, high).
func BandsAt(t *arrange.Track, bar int) (out [5]float32) {
	if bar >= 0 && bar < len(t.Bands) {
		copy(out[:], t.Bands[bar])
	}
	return out
}

// NotesBetween are the notes that sound in [fromBar, toBar).
func NotesBetween(t *arrange.Track, fromBar, toBar float64) []arrange.Note {
	a, b := BarMs(t.Grid, fromBar), BarMs(t.Grid, toBar)
	out := []arrange.Note{}
	for _, n := range t.Notes {
		if n.AtMs < b && n.AtMs+n.Ms > a {
			out = append(out, n)
		}
	}
	return out
}

// Gap is a stretch with nobody singing: a safe place to cut.
type Gap struct {
	FromMs float64 `json:"fromMs"`
	ToMs   float64 `json:"toMs"`
}

// PhraseGaps are the silences around the phrases, including before the first
// and after the last, at least minMs long. A track with no phrases is one gap.
func PhraseGaps(t *arrange.Track, minMs float64) []Gap {
	out := []Gap{}
	at := 0.0
	for _, p := range t.Phrases {
		if p.StartMs-at >= minMs {
			out = append(out, Gap{at, p.StartMs})
		}
		at = math.Max(at, p.EndMs)
	}
	if t.DurationMs-at >= minMs {
		out = append(out, Gap{at, t.DurationMs})
	}
	return out
}

// InPhrase reports whether ms falls inside a sung line (a cut there breaks a word).
func InPhrase(t *arrange.Track, ms float64) bool {
	for _, p := range t.Phrases {
		if ms > p.StartMs && ms < p.EndMs {
			return true
		}
	}
	return false
}
