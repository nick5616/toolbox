package mash

import (
	"math"
	"slices"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// Fullness. A song split into four stems plays all of them nearly all the
// time, but a song exported track by track (forty mixer tracks: a kick, three
// hi-hats, an impact, a pad…) is full in a drop and nearly empty in a break,
// and most of its tracks play for a few bars only. Where a stretch is taken
// from decides how full the record is there, so stretches are chosen for how
// many of the song's tracks really play in them, the loud ones counting for
// more than the ear candy.

// StemWeight is how much a stem adds to how full a bar sounds, 0.15..1: a
// track at -15 LUFS or louder counts whole, a faint one hardly at all.
func StemWeight(t *arrange.Track) float64 {
	if t == nil || t.Silent || t.Loudness >= 0 || t.Loudness < -69 {
		return 0
	}
	return math.Max(0.15, math.Min(1, (t.Loudness+45)/30))
}

// FullTop is the level a song's fullness is measured against: its fullest
// stretches, not one freak bar.
func FullTop(fill []float64) float64 {
	var on []float64
	for _, v := range fill {
		if v > 0 {
			on = append(on, v)
		}
	}
	if len(on) == 0 {
		return 0
	}
	slices.Sort(on)
	return on[min(len(on)-1, len(on)*9/10)]
}

// readFill measures, bar by bar, how full the song's band is, and each part.
func (s *song) readFill() {
	s.fill = make([]float64, s.bars)
	for p := range s.partFill {
		s.partFill[p] = make([]float64, s.bars)
	}
	whole := len(s.parts[partDrums])+len(s.parts[partBass])+len(s.parts[partMusic]) == 0
	for k, st := range s.stems {
		p := partOf(st.Role)
		w := StemWeight(st.Track)
		for b := range s.bars {
			if float64(b) < s.length[k]-0.5 && tracks.EnergyAt(st.Track, b) > 0.3 {
				s.partFill[p][b] += w
				if p != partVoice && (p != partWhole || whole) {
					s.fill[b] += w
				}
			}
		}
	}
	s.fillTop = FullTop(s.fill)
	for p := range s.partFill {
		s.partTop[p] = FullTop(s.partFill[p])
	}
}

// fullness is how full a stretch of the song is against its fullest, 0..1.2.
func (s *song) fullness(bar, n int) float64 {
	if s.fillTop <= 0 || n <= 0 {
		return 0
	}
	v := 0.0
	for k := bar; k < bar+n; k++ {
		if k >= 0 && k < len(s.fill) {
			v += s.fill[k]
		}
	}
	return math.Min(1.2, v/float64(n)/s.fillTop)
}

// wantFull is how full a slot should be: drops and last choruses take the song
// at its fullest, verses a little under, ways in and out and breaks less.
func wantFull(sl slot) float64 {
	if sl.final || sl.meet {
		return 1
	}
	switch sl.kind {
	case Chorus:
		if sl.noDrums {
			return 0.7
		}
		return 1
	case Verse:
		if sl.speed > 0 && sl.speed < 1 {
			return 0.7
		}
		return 0.75
	case "trade":
		return 0.8
	case Intro, Outro:
		return 0.55
	}
	return 0.45
}

// fillFit scores a stretch's fullness for a slot, 0 (wrong) to 1.
func fillFit(sl slot, f float64) float64 {
	return math.Max(0, 1-math.Abs(math.Min(1, f)-wantFull(sl))) - 0.5*math.Max(0, f-1)
}
