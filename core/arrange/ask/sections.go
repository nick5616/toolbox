package ask

import (
	"cmp"
	"fmt"
	"math"
	"slices"

	"toolbox/core/arrange"
)

// cut splits every block that runs across a bar, so sections can be moved.
// Locked blocks refuse.
func (w *work) cut(at float64) error {
	n := len(w.blocks)
	for i := 0; i < n; i++ {
		b := w.blocks[i]
		if !(b.Bar < at-1e-9 && b.Bar+b.Bars > at+1e-9) {
			continue
		}
		if w.locked(b) {
			return fmt.Errorf("something locked runs across that line")
		}
		x := at - b.Bar
		tail := b
		tail.ID = b.ID + "'"
		tail.Bar, tail.Bars, tail.FadeIn = at, b.Bars-x, 0
		src := w.source(b.Source)
		speed := b.Speed
		if speed <= 0 {
			speed = 1
		}
		step := x * speed
		if b.Loop && src != nil && src.Bars > 0 {
			region := b.LoopBars
			if region <= 0 {
				region = src.Bars - b.Offset
			}
			if region > 0 && region < 17 {
				step = math.Mod(step, region)
			}
		}
		tail.Offset = b.Offset + step
		tail.Bloom = slide(b.Bloom, x)
		tail.Gain = slide(b.Gain, x)
		tail.Moves, tail.Effects = []arrange.Move{}, []arrange.EffectUse{}
		w.blocks[i].Bars, w.blocks[i].FadeOut = x, 0
		var keep []arrange.Move
		for _, m := range b.Moves {
			if m.At+m.Bars <= x+1e-9 {
				keep = append(keep, m)
			} else if m.At >= x-1e-9 {
				m.At -= x
				tail.Moves = append(tail.Moves, m)
			}
		}
		if keep == nil {
			keep = []arrange.Move{}
		}
		w.blocks[i].Moves = keep
		w.blocks = append(w.blocks, tail)
	}
	return nil
}

func slide(c []arrange.CurvePoint, by float64) []arrange.CurvePoint {
	out := make([]arrange.CurvePoint, len(c))
	for i, p := range c {
		out[i] = arrange.CurvePoint{At: p.At - by, V: p.V}
	}
	return out
}

func (w *work) sortAll() {
	slices.SortStableFunc(w.blocks, func(a, b arrange.Block) int { return cmp.Compare(a.Bar, b.Bar) })
	slices.SortStableFunc(w.sections, func(a, b arrange.Section) int { return cmp.Compare(a.Bar, b.Bar) })
}

// resize makes section k `want` bars long; what follows moves with it.
func (w *work) resize(k int, want float64) (string, float64, error) {
	s := w.sections[k]
	d := want - s.Bars
	if math.Abs(d) < 1e-9 {
		return "", 0, fmt.Errorf("it is already that long")
	}
	end := s.Bar + s.Bars
	if d < 0 {
		for _, at := range []float64{end + d, end} {
			if err := w.cut(at); err != nil {
				return "", 0, err
			}
		}
		from := end + d
		for _, b := range w.blocks {
			if w.locked(b) && b.Bar >= from-1e-9 {
				return "", 0, fmt.Errorf("it would move or drop something locked")
			}
		}
		w.blocks = slices.DeleteFunc(w.blocks, func(b arrange.Block) bool { return b.Bar >= from-1e-9 && b.Bar+b.Bars <= end+1e-9 })
		for i := range w.blocks {
			if w.blocks[i].Bar >= end-1e-9 {
				w.blocks[i].Bar += d
			}
		}
	} else {
		if err := w.cut(end); err != nil {
			return "", 0, err
		}
		for _, b := range w.blocks {
			if w.locked(b) && b.Bar >= end-1e-9 {
				return "", 0, fmt.Errorf("it would move something locked")
			}
		}
		for i := range w.blocks {
			b := &w.blocks[i]
			switch {
			case b.Bar >= end-1e-9:
				b.Bar += d
			case b.Bar+b.Bars >= end-1e-9:
				if src := w.source(b.Source); b.Loop && src != nil && src.Bars > 0 {
					b.Bars += d // what is sounding at the end carries on
				}
			}
		}
	}
	for i := range w.sections {
		if i != k && w.sections[i].Bar >= end-1e-9 {
			w.sections[i].Bar += d
		}
	}
	w.sections[k].Bars = want
	w.bars += d
	w.sortAll()
	verb := "longer"
	if d < 0 {
		verb = "shorter"
	}
	return fmt.Sprintf("Make “%s” %s: %g bars", clean(s.Name, maxName), verb, want), s.Bar, nil
}

// move takes section k out and puts it back starting near bar `to`.
func (w *work) move(k int, to float64) (string, float64, error) {
	s := w.sections[k]
	to = math.Round(to/4) * 4
	if to > s.Bar && to < s.Bar+s.Bars+1e-9 || math.Abs(to-s.Bar) < 1e-9 {
		return "", 0, fmt.Errorf("it is already there")
	}
	a, z := s.Bar, s.Bar+s.Bars
	for _, at := range []float64{a, z, to} {
		if err := w.cut(at); err != nil {
			return "", 0, err
		}
	}
	shift := func(bar float64) float64 {
		switch {
		case bar >= a-1e-9 && bar < z-1e-9: // the section itself
			if to < a {
				return to + (bar - a)
			}
			return to - s.Bars + (bar - a)
		case to < a && bar >= to-1e-9 && bar < a-1e-9:
			return bar + s.Bars
		case to > a && bar >= z-1e-9 && bar < to-1e-9:
			return bar - s.Bars
		}
		return bar
	}
	for _, b := range w.blocks {
		if w.locked(b) && math.Abs(shift(b.Bar)-b.Bar) > 1e-9 {
			return "", 0, fmt.Errorf("it would move something locked")
		}
	}
	for i := range w.blocks {
		w.blocks[i].Bar = shift(w.blocks[i].Bar)
	}
	for i := range w.sections {
		w.sections[i].Bar = shift(w.sections[i].Bar)
	}
	w.sortAll()
	at := math.Min(a, to)
	return fmt.Sprintf("Move “%s” to %s", clean(s.Name, maxName), barName(shift(a))), at, nil
}
