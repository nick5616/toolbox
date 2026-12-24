package render

import (
	"fmt"
	"sort"

	"toolbox/core/arrange"
)

// Tone (SPEC "Rendering"): one bass and one kick own the range below 120 Hz and
// everything else is high-passed there while they play; music dips around the
// voice.

const (
	lowCutHz   = 120.0
	duckDB     = 2.5
	duckLoHz   = 1000.0
	duckHiHz   = 4000.0
	ownsBass   = 1
	ownsKick   = 2
	ownsNoLows = 0
)

func lows(r arrange.Role) int {
	switch r {
	case arrange.RoleBass:
		return ownsBass
	case arrange.RoleDrums:
		return ownsKick
	case arrange.RoleFullMix, arrange.RoleInstrumental:
		return ownsBass | ownsKick
	}
	return ownsNoLows
}

type stretch struct{ from, to float64 }

func merge(s []stretch) []stretch {
	sort.Slice(s, func(i, j int) bool { return s[i].from < s[j].from })
	var out []stretch
	for _, v := range s {
		if n := len(out); n > 0 && v.from <= out[n-1].to+1e-6 {
			out[n-1].to = max(out[n-1].to, v.to)
			continue
		}
		out = append(out, v)
	}
	return out
}

// tone finds, for each stretch between block edges, who owns the low end.
func (b *builder) tone() {
	var edges []float64
	for _, l := range b.lanes {
		for _, u := range l.busy {
			edges = append(edges, u.from, u.to)
		}
	}
	sort.Float64s(edges)
	var sorted []*lane
	for _, id := range b.order {
		sorted = append(sorted, b.lanes[id])
	}
	// Ties go to the source listed first.
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].src < sorted[j].src })
	cuts := map[*lane][]stretch{}
	for i := 0; i+1 < len(edges); i++ {
		from, to := edges[i], edges[i+1]
		if to-from < 1e-6 {
			continue
		}
		mid := (from + to) / 2
		playing := func(l *lane) bool {
			for _, u := range l.busy {
				if mid >= u.from && mid < u.to {
					return true
				}
			}
			return false
		}
		owner := [3]string{} // by bit: source ID owning bass (1) and kick (2)
		taken := 0
		for _, l := range sorted {
			if !playing(l) {
				continue
			}
			bits := lows(l.role) &^ taken
			if bits&ownsBass != 0 {
				owner[ownsBass] = l.info.Source
			}
			if bits&ownsKick != 0 {
				owner[ownsKick] = l.info.Source
			}
			taken |= bits
		}
		if taken == 0 {
			continue
		}
		for _, l := range sorted {
			if !playing(l) || l.leave || l.role == arrange.RoleOneShot || l.role == arrange.RoleFX {
				continue
			}
			if l.info.Source == owner[ownsBass] || l.info.Source == owner[ownsKick] {
				continue
			}
			cuts[l] = append(cuts[l], stretch{from, to})
		}
	}
	for _, l := range sorted {
		for i, s := range merge(cuts[l]) {
			if in, ok := b.lowCut(fmt.Sprintf("%s:low:%d", l.info.ID, i), s.from*b.barSec, s.to*b.barSec); ok {
				l.ins = append(l.ins, in)
			}
		}
	}
}

// duck dips the music's presence band while a lead voice sounds.
func (b *builder) duck() {
	var voices []string
	for i, l := range b.res.Lanes {
		if b.lanes[l.ID].role == arrange.RoleLeadVocal {
			voices = append(voices, b.res.Plan.Lanes[i].ID)
		}
	}
	if len(voices) == 0 {
		return
	}
	for i, l := range b.res.Lanes {
		ln := b.lanes[l.ID]
		switch ln.role {
		case arrange.RoleMusic, arrange.RoleInstrumental, arrange.RoleTexture, arrange.RoleLead:
		default:
			continue
		}
		if ln.leave {
			continue
		}
		for _, v := range voices {
			b.res.Plan.Lanes[i].Duck = append(b.res.Plan.Lanes[i].Duck, arrange.SoundDuck{Key: v, DB: duckDB, LoHz: duckLoHz, HiHz: duckHiHz})
		}
	}
}

// pumpDB is the deepest the drums push everything else down.
const pumpDB = 11.0

// pump dips the bass and the music under every drum hit.
func (b *builder) pump(amount float64) {
	if amount < 0.005 {
		return
	}
	var drums []string
	// a pattern of single hits will do when there is no drum track
	for _, role := range []arrange.Role{arrange.RoleDrums, arrange.RoleOneShot} {
		for i, l := range b.res.Lanes {
			if len(drums) < 4 && b.lanes[l.ID].role == role {
				drums = append(drums, b.res.Plan.Lanes[i].ID)
			}
		}
		if len(drums) > 0 {
			break
		}
	}
	for i, l := range b.res.Lanes {
		ln := b.lanes[l.ID]
		switch ln.role {
		case arrange.RoleMusic, arrange.RoleInstrumental, arrange.RoleTexture, arrange.RoleLead, arrange.RoleBass:
		default:
			continue
		}
		if ln.leave {
			continue
		}
		for _, d := range drums {
			// shared out, so two kits at once don't push twice as deep
			b.res.Plan.Lanes[i].Duck = append(b.res.Plan.Lanes[i].Duck, arrange.SoundDuck{Key: d, DB: pumpDB * min(1, amount) / float64(len(drums))})
		}
	}
}
