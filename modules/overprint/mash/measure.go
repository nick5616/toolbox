package mash

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// Stats is a record read back, bar by bar.
type Stats struct {
	Seconds float64
	// Share is the running time each stem is heard for.
	Share map[string]float64
	// Voiced is the share of bars outside intro, break and outro with a lead
	// voice or hook; Band the share of those with drums, bass and music.
	Voiced, Band float64
	Hole         int // longest run of bars with nothing
	ShortVocal   int // vocal blocks under four bars outside trade sections
	Reuse        int // most times one source bar is played
	Stretch      map[string]float64
	// Fit is the harmony of each voice over what is under it, and Own the same
	// voices over their own songs.
	Fit, Own float64
	Strip    string
}

// Measure reads a record made from a request.
func Measure(req Request, r Record) Stats {
	st := Stats{Share: map[string]float64{}, Stretch: map[string]float64{}, Seconds: r.Bars * 240 / r.BPM}
	songs := map[string]*song{}
	owner, role, where := map[string]*song{}, map[string]arrange.Role{}, map[string]int{}
	for _, in := range req.Songs {
		s := know(in, r.BPM)
		songs[in.ID] = s
		for k, x := range s.stems {
			owner[x.ID], role[x.ID], where[x.ID] = s, x.Role, k
		}
		if len(in.Stems) > 0 && in.Stems[0].Grid.BPM > 0 && len(s.stems) > 0 {
			st.Stretch[in.ID] = r.BPM/s.stems[0].Grid.BPM - 1
		}
	}
	n := int(math.Ceil(r.Bars))
	// is a block heard in a bar: it covers most of it and is not dropped out
	cover := func(b arrange.Block, bar int) float64 {
		v := math.Min(b.Bar+b.Bars, float64(bar+1)) - math.Max(b.Bar, float64(bar))
		for _, mv := range b.Moves {
			if mv.Kind == arrange.MoveDropOut {
				v -= math.Max(0, math.Min(b.Bar+mv.At+mv.Bars, float64(bar+1))-math.Max(b.Bar+mv.At, float64(bar)))
			}
		}
		return math.Max(0, v)
	}
	source := func(b arrange.Block, bar int) float64 { return b.Offset + float64(bar) - b.Bar }
	sounds := func(b arrange.Block, bar int) bool {
		s := owner[b.Source]
		if s == nil {
			return cover(b, bar) > 0.25
		}
		x := s.stems[where[b.Source]]
		at := source(b, bar)
		if b.Loop && b.LoopBars > 0 {
			at = b.Offset + math.Mod(math.Max(0, float64(bar)-b.Bar), b.LoopBars)
		}
		k := int(math.Floor(at + 0.5))
		if partOf(x.Role) == partVoice {
			return cover(b, bar) > 0.25 && k >= 0 && k < len(s.voiced) && s.voiced[k] > 0.25
		}
		return cover(b, bar) > 0.25 && tracks.EnergyAt(x.Track, k) > 0.25
	}
	heard := map[string][]bool{}
	for _, b := range r.Blocks {
		h := heard[b.Source]
		if h == nil {
			h = make([]bool, n)
			heard[b.Source] = h
		}
		for k := max(0, int(b.Bar)); k < n && float64(k) < b.Bar+b.Bars; k++ {
			h[k] = h[k] || sounds(b, k)
		}
	}
	for id, h := range heard {
		c := 0
		for _, v := range h {
			if v {
				c++
			}
		}
		st.Share[id] = float64(c) / float64(n)
	}
	has := func(bar int, parts ...int) bool {
		for id, h := range heard {
			if h[bar] && owner[id] != nil && slices.Contains(parts, partOf(role[id])) {
				return true
			}
		}
		return false
	}
	body, voiced, full, hole := 0, 0, 0, 0
	for _, sec := range r.Sections {
		core := sec.Color != "teal" && sec.Color != "violet"
		for k := int(sec.Bar); k < int(sec.Bar+sec.Bars); k++ {
			any := false
			for _, h := range heard {
				any = any || h[k]
			}
			if any {
				hole = 0
			} else {
				hole++
				st.Hole = max(st.Hole, hole)
			}
			if !core {
				continue
			}
			body++
			if has(k, partVoice) {
				voiced++
			}
			if has(k, partWhole) || has(k, partDrums) && has(k, partBass) && has(k, partMusic) {
				full++
			}
		}
	}
	if body > 0 {
		st.Voiced, st.Band = float64(voiced)/float64(body), float64(full)/float64(body)
	}
	uses := map[string]int{}
	for _, b := range r.Blocks {
		s := owner[b.Source]
		if s == nil {
			continue
		}
		for k := range int(b.Bars + 0.5) {
			key := fmt.Sprintf("%s %d", b.Source, int(math.Round(b.Offset))+k)
			uses[key]++
			st.Reuse = max(st.Reuse, uses[key])
		}
		if partOf(role[b.Source]) == partVoice && b.Bars < 3.5 && !slices.ContainsFunc(r.Sections, func(x arrange.Section) bool {
			return x.ID == b.Section && x.Color == "sun"
		}) {
			st.ShortVocal++
		}
	}
	// harmony: every voice block over the music under it, and over its own
	sum, own, w := 0.0, 0.0, 0.0
	for _, v := range r.Blocks {
		a := owner[v.Source]
		if a == nil || role[v.Source] != arrange.RoleLeadVocal {
			continue
		}
		for _, b := range r.Blocks {
			c := owner[b.Source]
			if c == nil || partOf(role[b.Source]) != partMusic && partOf(role[b.Source]) != partWhole {
				continue
			}
			from, to := math.Max(v.Bar, b.Bar), math.Min(v.Bar+v.Bars, b.Bar+b.Bars)
			if to-from < 0.5 {
				continue
			}
			vat := v.Offset + from - v.Bar
			rel := int(math.Round(r.Shifts[a.ID] - r.Shifts[c.ID]))
			sum += (to - from) * consonance(a, vat, c, b.Offset+from-b.Bar, to-from, rel)
			own += (to - from) * consonance(a, vat, a, vat, to-from, 0)
			w += to - from
		}
	}
	if w > 0 {
		st.Fit, st.Own = sum/w, own/w
	}
	st.Strip = strip(r, heard, owner, role, req, n)
	return st
}

// strip is the record as text: per section, who sings and plays from which of
// their own bars, then a character per bar for each stem.
func strip(r Record, heard map[string][]bool, owner map[string]*song, role map[string]arrange.Role, req Request, n int) string {
	var out strings.Builder
	letter := map[string]string{}
	for i, s := range req.Songs {
		letter[s.ID] = string(rune('A' + i))
	}
	short := map[int]string{partDrums: "dr", partBass: "bs", partMusic: "mu", partVoice: "VOX", partWhole: "mix"}
	for _, sec := range r.Sections {
		fmt.Fprintf(&out, "%4.0f +%-2.0f %-16.16s", sec.Bar, sec.Bars, strings.SplitN(sec.Name, ":", 2)[0])
		for _, b := range r.Blocks {
			if b.Section != sec.ID {
				continue
			}
			if s := owner[b.Source]; s != nil {
				fmt.Fprintf(&out, " %s.%s[%.0f-%.0f]", letter[s.ID], short[partOf(role[b.Source])], b.Offset, b.Offset+b.Bars)
			}
		}
		out.WriteByte('\n')
	}
	for _, in := range req.Songs {
		for _, x := range in.Stems {
			h := heard[x.ID]
			fmt.Fprintf(&out, "%s %-4s ", letter[in.ID], short[partOf(x.Role)])
			for k := range n {
				if k < len(h) && h[k] {
					out.WriteByte('#')
				} else {
					out.WriteByte('.')
				}
			}
			out.WriteByte('\n')
		}
	}
	return out.String()
}
