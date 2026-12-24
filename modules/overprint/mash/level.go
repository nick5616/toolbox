package mash

import (
	"math"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// Levels. A bar's energy is its level on a 36 dB scale under the file's loudest
// bar, and the file's loudness says where that scale sits, so every bar of
// every stem has a level in dB without reading any audio.

// headroom keeps the sum of the lanes under full scale.
const headroom = -6.0

// lift is how far a voice sits above where it did in its own song.
const lift = 2.0

func relative(e float64) float64 { return math.Pow(10, 3.6*(e-1)) }

// power is a stem's level in a bar (linear), before any gain.
func (s *song) power(k, bar int) float64 {
	t := s.stems[k].Track
	e := tracks.EnergyAt(t, bar)
	if e <= 0.01 || t.Loudness >= 0 || t.Loudness < -60 {
		return 0
	}
	// the loudness is gated: it speaks for the bars within 10 dB of the rest
	all, c := 0.0, 0.0
	for _, v := range t.Energy {
		if v > 0.01 {
			all, c = all+relative(float64(v)), c+1
		}
	}
	sum, n := 0.0, 0.0
	for _, v := range t.Energy {
		if v > 0.01 && relative(float64(v)) >= 0.1*all/c {
			sum, n = sum+relative(float64(v)), n+1
		}
	}
	if n == 0 {
		return 0
	}
	// loudness weighting hears less of the lows than the mix carries
	weight := map[int]float64{partBass: 3.5, partDrums: 1.5}[partOf(s.stems[k].Role)]
	return math.Pow(10, (t.Loudness+weight+s.stems[k].GainDB)/10) * relative(e) / (sum / n)
}

// sungPower is a voice stem's level over the bars it sings between from and to.
func (s *song) sungPower(k int, from, to float64) float64 {
	sum, n := 0.0, 0.0
	for b := max(0, int(from)); b < s.bars && float64(b) < to; b++ {
		if s.voiced[b] > 0.25 {
			sum, n = sum+s.power(k, b), n+1
		}
	}
	if n == 0 {
		return 0
	}
	return sum / n
}

// ownRatio is how loud a song's singer is against its own band, in dB.
func (s *song) ownRatio() float64 {
	voice, band, n := 0.0, 0.0, 0.0
	for b := range s.bars {
		if s.voiced[b] <= 0.5 {
			continue
		}
		v, x := 0.0, 0.0
		for i, st := range s.stems {
			if partOf(st.Role) == partVoice {
				v += s.power(i, b)
			} else {
				x += s.power(i, b)
			}
		}
		if x > 0 && v > 0 {
			voice, band, n = voice+v, band+x, n+1
		}
	}
	if n == 0 {
		return -5
	}
	return 10 * math.Log10(voice/band)
}

// level puts every voice on top of whatever is under it, where it sat on its
// own band, and leaves room at the top.
// full is, per section, how far above the record's own level it should sit (0 =
// left as it comes: intros, breaks and outros).
func (m *maker) level(full []float64) {
	owner, stem := map[string]*song{}, map[string]int{}
	ratio := map[*song]float64{}
	for _, s := range m.songs {
		ratio[s] = s.ownRatio()
		for k, st := range s.stems {
			owner[st.ID], stem[st.ID] = s, k
		}
	}
	isVoice := func(b arrange.Block) (*song, bool) {
		s := owner[b.Source]
		return s, s != nil && partOf(s.stems[stem[b.Source]].Role) == partVoice
	}
	bandIn := func(sec arrange.Section) float64 {
		under := make([]float64, int(sec.Bars))
		for _, b := range m.rec.Blocks {
			s, voice := isVoice(b)
			if s == nil || voice || b.Section != sec.ID {
				continue
			}
			for i := range under {
				under[i] += s.power(stem[b.Source], int(b.Offset)+i) * math.Pow(10, b.GainDB/10)
			}
		}
		band, n := 0.0, 0.0
		for _, v := range under {
			if v > 0 {
				band, n = band+v, n+1
			}
		}
		if n == 0 {
			return 0
		}
		return band / n
	}
	// The record's own level: its choruses and verses. Sections follow the
	// form, not how loud their stretch of the original happened to be.
	ref, n := 0.0, 0.0
	for i, sec := range m.rec.Sections {
		if b := bandIn(sec); b > 0 && full[i] != 0 {
			ref, n = ref+10*math.Log10(b), n+1
		}
	}
	for i, sec := range m.rec.Sections {
		band := bandIn(sec)
		if band == 0 {
			continue
		}
		if full[i] != 0 && n > 0 {
			ride := math.Max(-5, math.Min(7, ref/n+full[i]-10*math.Log10(band)))
			for k := range m.rec.Blocks {
				b := &m.rec.Blocks[k]
				if s, voice := isVoice(*b); s != nil && !voice && b.Section == sec.ID {
					b.GainDB = math.Round((b.GainDB+ride)*10) / 10
				}
			}
			band = bandIn(sec)
		}
		for i := range m.rec.Blocks {
			b := &m.rec.Blocks[i]
			s := owner[b.Source]
			if s == nil || b.Section != sec.ID || partOf(s.stems[stem[b.Source]].Role) != partVoice {
				continue
			}
			v := s.sungPower(stem[b.Source], b.Offset, b.Offset+b.Bars)
			if v <= 0 {
				continue
			}
			want := math.Max(ratio[s], -6) + lift + 10*math.Log10(band/v)
			if s.stems[stem[b.Source]].Role == arrange.RoleBackingVocal {
				want -= 4
			}
			b.GainDB = math.Round(math.Max(s.gain-4, math.Min(s.gain+11, want))*10) / 10
		}
	}
	for i := range m.rec.Blocks {
		m.rec.Blocks[i].GainDB += headroom
	}
}

// Level sets the levels of blocks laid by someone else: every voice on top of
// what is under it, the bands of the sections at one level, and headroom. full
// is per section, as for a record (0 = left as it comes). Blocks' gains are
// taken as offsets.
func Level(req Request, bpm float64, blocks []arrange.Block, sections []arrange.Section, full []float64) {
	m := &maker{req: req, bpm: bpm}
	for _, s := range req.Songs {
		if k := know(s, bpm); len(k.stems) > 0 && k.bars > 0 {
			m.songs = append(m.songs, k)
		}
	}
	if len(m.songs) == 0 {
		return
	}
	m.balance()
	of := map[string]float64{}
	for _, s := range m.songs {
		for _, st := range s.stems {
			of[st.ID] = s.gain
		}
	}
	for i := range blocks {
		blocks[i].GainDB += of[blocks[i].Source]
	}
	m.rec = Record{Blocks: blocks, Sections: sections}
	m.level(full)
}
