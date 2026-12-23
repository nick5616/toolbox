package overprint

import (
	"math"
	"slices"

	"toolbox/core/arrange"
)

// Locked layers (SPEC "Open a print to lock layers"). A lock is a source ID (a
// whole layer) or a block ID. What is locked comes through a reprint or a
// breeding exactly as it was, at the same tempo and in the same key.

// Locked returns a print's locked blocks and locked layers.
func Locked(p Print) (blocks []arrange.Block, lanes []string) {
	for _, b := range p.Blocks {
		if slices.Contains(p.Locked, b.Source) || slices.Contains(p.Locked, b.ID) {
			blocks = append(blocks, b)
		}
	}
	for _, id := range p.Locked {
		if slices.ContainsFunc(p.Blocks, func(b arrange.Block) bool { return b.Source == id }) {
			lanes = append(lanes, id)
		}
	}
	return blocks, lanes
}

func groupOf(doc Document, source string) string {
	for _, g := range doc.Groups {
		if g.has(source) {
			return g.ID
		}
	}
	return ""
}

// freeze puts locked blocks on the print being made, in place of whatever it
// had of those layers or at those moments.
func (m *maker) freeze(doc Document, frozen []arrange.Block, lanes []string, shifts []Shift) {
	if len(frozen) == 0 {
		return
	}
	m.frozen, m.held = map[string]bool{}, map[string]float64{}
	for _, f := range frozen {
		g := groupOf(doc, f.Source)
		m.held[g] = shiftFor(Print{Shifts: shifts}, g)
		m.frozen[f.ID] = true
	}
	m.p.Blocks = slices.DeleteFunc(slices.Clone(m.p.Blocks), func(b arrange.Block) bool {
		if slices.Contains(lanes, b.Source) || m.frozen[b.ID] {
			return true
		}
		return slices.ContainsFunc(frozen, func(f arrange.Block) bool {
			return f.Source == b.Source && f.Bar < b.Bar+b.Bars-1e-6 && f.Bar+f.Bars > b.Bar+1e-6
		})
	})
	m.p.Blocks = append(m.p.Blocks, frozen...)
	end := m.p.Bars
	for _, f := range frozen {
		end = math.Max(end, f.Bar+f.Bars)
	}
	if end > m.p.Bars+1e-6 {
		more := math.Ceil((end-m.p.Bars)/4) * 4
		if n := len(m.p.Sections); n > 0 {
			m.p.Sections = slices.Clone(m.p.Sections)
			m.p.Sections[n-1].Bars += more
		}
		m.p.Bars += more
	}
}
