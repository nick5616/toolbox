// Package handshake finds the places where songs already know each other
// (SPEC "Handshakes"): the same word, tune, walk or feet, an answer, a lock
// and key, a shared breath. It works on what listening found, never on audio,
// and it is key-invariant: every handshake says the shift that makes it fit.
package handshake

import (
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// The kinds, as the document names them.
const (
	SameWord   = "same-word"
	SameTune   = "same-tune"
	SameWalk   = "same-walk"
	Answer     = "answer"
	SameFeet   = "same-feet"
	LockAndKey = "lock-and-key"
	SameBreath = "same-breath"
)

// Part is one file of a song.
type Part struct {
	Role  arrange.Role
	Track *arrange.Track
	// Grid is the file's own grid in the song (the group's, moved by its offset).
	Grid arrange.Grid
}

// Song is a song as the finder hears it.
type Song struct {
	ID    string
	Name  string
	Parts []Part
	// Words are transcribed words in file time of the singing (ms), and
	// WordsGrid is the grid of the file they came from.
	Words     []arrange.Word
	WordsGrid arrange.Grid
}

// Found is one handshake. Bars are each song's own, from its first downbeat.
type Found struct {
	Kind   string
	A, B   string
	ABar   float64
	BBar   float64
	Bars   float64
	Rarity float64 // 0..1
	Shift  float64 // semitones on B that make it fit
	Why    string
}

// Key identifies a handshake across runs.
func (f Found) Key() string {
	return f.Kind + "/" + f.A + "/" + f.B + "/" + itoa(f.ABar*4) + "/" + itoa(f.BBar*4)
}

// perKind is how many handshakes of one kind a pair of songs keeps.
const perKind = 3

// Find returns the handshakes between every pair of songs, rarest first.
func Find(songs []Song) []Found {
	heard := make([]song, len(songs))
	for i, s := range songs {
		heard[i] = listen(s)
	}
	var out []Found
	for i := range heard {
		for j := i + 1; j < len(heard); j++ {
			a, b := &heard[i], &heard[j]
			for _, f := range [][]Found{words(a, b), tune(a, b), walk(a, b), answers(a, b), feet(a, b), lockAndKey(a, b), breath(a, b)} {
				out = append(out, top(f, perKind)...)
			}
		}
	}
	Rank(out)
	// A polite one is said once: three of the same shrug are no better.
	said := map[string]bool{}
	return slices.DeleteFunc(out, func(f Found) bool {
		if f.Rarity >= 0.5 {
			return false
		}
		k := f.Kind + f.A + f.B + f.Why
		was := said[k]
		said[k] = true
		return was
	})
}

// Rank sorts rarest first, and the same way every time.
func Rank(f []Found) {
	slices.SortStableFunc(f, func(a, b Found) int {
		switch {
		case a.Rarity > b.Rarity+1e-9:
			return -1
		case a.Rarity < b.Rarity-1e-9:
			return 1
		}
		return strings.Compare(a.Key(), b.Key())
	})
}

// top keeps the n rarest that don't sit on each other.
func top(f []Found, n int) []Found {
	Rank(f)
	var out []Found
	for _, c := range f {
		if len(out) == n {
			break
		}
		if slices.ContainsFunc(out, func(o Found) bool {
			return math.Abs(o.ABar-c.ABar) < c.Bars && math.Abs(o.BBar-c.BBar) < c.Bars && o.A == c.A && o.B == c.B
		}) {
			continue
		}
		c.Rarity = math.Round(math.Max(0, math.Min(1, c.Rarity))*1000) / 1000
		out = append(out, c)
	}
	return out
}

// song is a Song with what the finders need worked out once.
type song struct {
	Song
	bars float64
	// sixteenths is loudness per 16th note from the downbeat, 0..1.
	level []float64
	// hits is drum weight per 16th.
	hits []float64
}

func (s *song) part(roles ...arrange.Role) *Part {
	for _, r := range roles {
		for i := range s.Parts {
			p := &s.Parts[i]
			if p.Role == r && p.Track != nil && !p.Track.Silent {
				return p
			}
		}
	}
	return nil
}

func listen(in Song) song {
	s := song{Song: in}
	for _, p := range in.Parts {
		if p.Track == nil || p.Grid.BPM <= 0 {
			continue
		}
		s.bars = math.Max(s.bars, tracks.MsBar(p.Grid, p.Track.DurationMs))
	}
	n := int(s.bars * 16)
	if n <= 0 || n > 1<<16 {
		return s
	}
	s.level = make([]float64, n)
	for _, p := range s.Parts {
		tr := p.Track
		if tr == nil || tr.Silent || p.Grid.BPM <= 0 || tr.DurationMs <= 0 {
			continue
		}
		env := tr.Body.Envelope
		for i := range n {
			v := 0.0
			if len(env) > 0 {
				a := int(tracks.BarMs(p.Grid, float64(i)/16) / tr.DurationMs * float64(len(env)))
				b := int(tracks.BarMs(p.Grid, float64(i+1)/16) / tr.DurationMs * float64(len(env)))
				a = max(0, min(a, len(env)-1))
				b = max(a+1, min(b, len(env)))
				for _, x := range env[a:b] {
					v += float64(x)
				}
				v /= float64(b - a)
			} else if bar := i / 16; bar < len(tr.Energy) {
				v = float64(tr.Energy[bar])
			}
			s.level[i] = math.Max(s.level[i], v)
		}
	}
	if d := s.part(arrange.RoleDrums, arrange.RoleFullMix, arrange.RoleInstrumental); d != nil {
		s.hits = make([]float64, n)
		for i, ms := range d.Track.HitsMs {
			k := int(math.Round(tracks.MsBar(d.Grid, ms) * 16))
			amt := 0.6
			if i < len(d.Track.HitsAmt) {
				amt = float64(d.Track.HitsAmt[i])
			}
			if k >= 0 && k < n {
				s.hits[k] = math.Max(s.hits[k], amt)
			}
		}
	}
	return s
}

// near wraps semitones into -6..6 (6 goes up).
func near(st float64) float64 {
	st = math.Mod(st, 12)
	if st > 6 {
		st -= 12
	} else if st <= -6 {
		st += 12
	}
	return st
}

func itoa(v float64) string {
	n := int(math.Round(v))
	neg := n < 0
	if neg {
		n = -n
	}
	b := []byte{}
	for {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
		if n == 0 {
			break
		}
	}
	if neg {
		return "-" + string(b)
	}
	return string(b)
}
