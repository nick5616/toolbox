package mash

import (
	"math"
	"math/rand/v2"
	"slices"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// Coverage. With three songs or more the form alone leaves somebody out, and a
// part that was asked for has to come through: so sections are handed over,
// one part at a time, until every stem is heard for its share.

const (
	// fair is the least share of the bars every usable stem gets (with a margin
	// over the twelve in a hundred promised).
	fair = 0.15
	// wanted is the share a part that was asked for gets.
	wanted = 0.5
)

type owner struct{ song, stem int }

func (m *maker) owners() map[string]owner {
	out := map[string]owner{}
	for i, s := range m.songs {
		for k, st := range s.stems {
			out[st.ID] = owner{i, k}
		}
	}
	return out
}

// sounds reports whether a stem makes itself heard in a bar of its own file.
func (s *song) sounds(k, bar int) bool {
	st := s.stems[k]
	if partOf(st.Role) == partVoice {
		return bar >= 0 && bar < len(s.voiced) && s.voiced[bar] > 0.25
	}
	return tracks.EnergyAt(st.Track, bar) > 0.25
}

// heardOn is how many bars of the record each stem is heard in.
func (m *maker) heardOn(own map[string]owner, skip func(arrange.Block) bool) map[owner]float64 {
	seen := map[owner]map[int]bool{}
	for _, b := range m.rec.Blocks {
		o, ok := own[b.Source]
		if !ok || skip != nil && skip(b) {
			continue
		}
		if seen[o] == nil {
			seen[o] = map[int]bool{}
		}
		for k := int(b.Bar + 0.5); float64(k) < b.Bar+b.Bars-0.5; k++ {
			at := b.Offset + float64(k) - b.Bar
			if b.Loop && b.LoopBars > 0 {
				at = b.Offset + math.Mod(float64(k)-b.Bar, b.LoopBars)
			}
			if m.songs[o.song].sounds(o.stem, int(math.Floor(at+0.5))) {
				seen[o][k] = true
			}
		}
	}
	out := map[owner]float64{}
	for o, v := range seen {
		out[o] = float64(len(v))
	}
	return out
}

func asked(list []string, part int) bool {
	for _, w := range list {
		switch {
		case w == "voice" && part == partVoice, w == "drums" && part == partDrums,
			w == "band" && (part == partBass || part == partMusic || part == partWhole):
			return true
		}
	}
	return false
}

func (m *maker) cover() {
	if len(m.songs) < 3 && len(m.req.Must) == 0 || len(m.songs) < 2 {
		return
	}
	total := 0.0
	for _, s := range m.rec.Sections {
		total = math.Max(total, s.Bar+s.Bars)
	}
	own := m.owners()
	target := map[owner]float64{}
	var all []owner
	for i, s := range m.songs {
		for k, st := range s.stems {
			p := partOf(st.Role)
			has := 0
			for b := range s.bars {
				if s.sounds(k, b) {
					has++
				}
			}
			if has < 4 {
				continue // all but silent
			}
			o := owner{i, k}
			switch {
			case asked(m.req.Must[s.ID], p):
				target[o] = wanted
			case len(m.songs) > 2:
				target[o] = fair
			default:
				continue
			}
			all = append(all, o)
		}
	}
	tried := map[[3]int]bool{}
	for range 80 {
		now := m.heardOn(own, nil)
		var need owner
		short := 0.0
		for _, o := range all {
			if d := target[o] - now[o]/total; d > short {
				open := false
				for k := range m.rec.Sections {
					open = open || !tried[[3]int{o.song, o.stem, k}]
				}
				if open {
					need, short = o, d
				}
			}
		}
		if short == 0 {
			return
		}
		part := partOf(m.songs[need.song].stems[need.stem].Role)
		// the section where somebody has the most to spare
		best, top := -1, math.Inf(-1)
		for k, sec := range m.rec.Sections {
			if tried[[3]int{need.song, need.stem, k}] {
				continue
			}
			edge := k == 0 || k == len(m.rec.Sections)-1
			if part == partVoice && edge {
				continue
			}
			theirs := func(b arrange.Block) bool { return m.replaces(own, b, sec, need.song, part) }
			after := m.heardOn(own, theirs)
			spare, ok := 0.6, true
			for o, v := range now {
				if after[o] < v {
					left := after[o]/total - target[o]
					if target[o] > 0 && left < 0 && left < -short*0.5 {
						ok = false
					}
					spare = math.Min(spare, left)
				}
			}
			if !ok {
				continue
			}
			score := spare
			if sec.Color == "pink" || sec.Color == "blue" {
				score += 0.15
			}
			if edge {
				score -= 0.3
			}
			score += 0.05 * m.rng.Float64()
			if score > top {
				best, top = k, score
			}
		}
		if best < 0 {
			for k := range m.rec.Sections {
				tried[[3]int{need.song, need.stem, k}] = true
			}
			continue
		}
		tried[[3]int{need.song, need.stem, best}] = true
		m.hand(own, m.rec.Sections[best], need, part)
	}
}

// replaces reports whether a block has to make room for a song's part in a
// section: the same part, or a whole mix that holds it.
func (m *maker) replaces(own map[string]owner, b arrange.Block, sec arrange.Section, song, part int) bool {
	o, ok := own[b.Source]
	if !ok || b.Section != sec.ID || o.song == song {
		return false
	}
	p := partOf(m.songs[o.song].stems[o.stem].Role)
	return p == part || part != partVoice && p == partWhole
}

// hand gives one part of a section to a song.
func (m *maker) hand(own map[string]owner, sec arrange.Section, to owner, part int) {
	s := m.songs[to.song]
	n := int(sec.Bars)
	var moves []arrange.Move
	got := false
	m.rec.Blocks = slices.DeleteFunc(m.rec.Blocks, func(b arrange.Block) bool {
		if !m.replaces(own, b, sec, to.song, part) && (own[b.Source] != to || b.Section != sec.ID) {
			return false
		}
		if !got && math.Abs(b.Bar-sec.Bar) < 0.5 {
			moves, got = b.Moves, true
		}
		return true
	})
	// the stretch of the song with the most of it, and the least played
	bar, top := 0, math.Inf(-1)
	for _, r := range s.runs(n) {
		v := 0.0
		for k := r.bar; k < r.bar+n; k++ {
			if s.sounds(to.stem, k) {
				v++
			}
		}
		worst, _ := m.times(to.song, part, r.bar, n)
		if v = v/float64(n) - 0.15*float64(worst) + 0.05*m.rng.Float64(); v > top {
			bar, top = r.bar, v
		}
	}
	if part == partVoice {
		m.sing(to.song, bar, n, sec.Bar, 0, sec.ID, false)
		return
	}
	level := -1.0
	if part == partBass {
		// one bass at a time
		m.rec.Blocks = slices.DeleteFunc(m.rec.Blocks, func(b arrange.Block) bool {
			o, ok := own[b.Source]
			return ok && b.Section == sec.ID && partOf(m.songs[o.song].stems[o.stem].Role) == partBass
		})
	}
	m.backing(to.song, part, bar, n, sec.Bar, level, sec.ID, 0, moves)
}

// Cover hands sections of a record laid by someone else to whoever is heard too
// little or was asked for. n numbers the blocks it adds.
func Cover(req Request, r *Record, seed int64, n int) {
	m := &maker{req: req, bpm: r.BPM, rng: rand.New(rand.NewPCG(uint64(seed), 0xc07e)), used: map[[3]int]int{}, n: n}
	for _, s := range req.Songs {
		if k := know(s, r.BPM); len(k.stems) > 0 && k.bars > 0 {
			m.songs = append(m.songs, k)
		}
	}
	m.sung, m.played, m.rec = make([]float64, len(m.songs)), make([]float64, len(m.songs)), *r
	m.cover()
	*r = m.rec
}
