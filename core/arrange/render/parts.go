package render

import (
	"fmt"
	"slices"

	"toolbox/core/arrange"
)

// Stretch is a part of a piece at its own tempo. Its score starts at bar 0; its
// Audio gives the copies fitted to that tempo (as Input.Audio does).
type Stretch struct {
	Score arrange.Score
	Audio func(sourceID string, shift float64) (Audio, bool)
	// AtSec is when it starts in the whole piece.
	AtSec float64
	Sec   float64
}

// buildParts lays each part out by itself and sets them one after another. A
// source stays on one lane the whole way: a print whose tempo moves in every
// section would otherwise make hundreds of them, each with devices of its own,
// and no computer plays that.
func buildParts(in Input) (Result, error) {
	var out Result
	bufs := map[string]string{}
	noted := map[string]bool{}
	lanes := map[string]int{} // where each lane is
	chains := map[string][]arrange.SoundInsert{}
	for n, p := range in.Parts {
		sub := in
		sub.Parts, sub.Score, sub.Audio = nil, p.Score, p.Audio
		r, err := Build(sub)
		if err != nil {
			return Result{}, err
		}
		if n == 0 {
			out.Plan = r.Plan
			out.Plan.Buffers, out.Plan.Lanes, out.Plan.Chords = []arrange.SoundBuffer{}, []arrange.SoundLane{}, []arrange.SoundChord{}
			out.Plan.TempoBPM = in.Score.TempoBPM
		}
		out.Plan.Tempos = append(out.Plan.Tempos, arrange.SoundTempo{Sec: p.AtSec, BPM: p.Score.TempoBPM})
		own := map[string]string{} // the part's buffer names to the whole's
		for _, b := range r.Plan.Buffers {
			id, ok := bufs[b.Path]
			if !ok {
				id = fmt.Sprintf("b%d", len(bufs))
				bufs[b.Path] = id
				out.Plan.Buffers = append(out.Plan.Buffers, arrange.SoundBuffer{ID: id, Path: b.Path})
			}
			own[b.ID] = id
		}
		end := p.AtSec + p.Sec
		for i, l := range r.Plan.Lanes {
			for k := range l.Clips {
				c := &l.Clips[k]
				c.ID, c.Buffer = fmt.Sprintf("%s@%d:%d", l.ID, n, k), own[c.Buffer]
				c.AtSec += p.AtSec
			}
			var timed, whole []arrange.SoundInsert
			for _, x := range l.Inserts {
				if x.ToSec <= x.FromSec { // the source's own chain, the whole way through
					whole = append(whole, x)
					continue
				}
				if n > 0 {
					x.ID = fmt.Sprintf("%s@%d", x.ID, n)
				}
				x.FromSec, x.ToSec = x.FromSec+p.AtSec, x.ToSec+p.AtSec
				for id, c := range x.Curves {
					moved := make([]arrange.SoundPoint, len(c))
					for q, pt := range c {
						moved[q] = arrange.SoundPoint{Sec: pt.Sec + p.AtSec, V: pt.V}
					}
					x.Curves[id] = moved
				}
				timed = append(timed, x)
			}
			groove := arrange.SoundGroove{Sec: p.AtSec, Swing: l.Swing, Slice: l.SwingSlice}
			at, seen := lanes[l.ID]
			if !seen {
				lanes[l.ID] = len(out.Plan.Lanes)
				l.Inserts, l.SwingFrom = timed, p.AtSec
				if l.Inserts == nil {
					l.Inserts = []arrange.SoundInsert{}
				}
				if l.Swing > 0 {
					l.Grooves = []arrange.SoundGroove{groove}
				}
				chains[l.ID] = whole
				out.Plan.Lanes = append(out.Plan.Lanes, l)
				out.Lanes = append(out.Lanes, r.Lanes[i])
				continue
			}
			to := &out.Plan.Lanes[at]
			to.Clips = append(to.Clips, l.Clips...)
			to.Inserts = append(to.Inserts, timed...)
			if l.Swing > 0 {
				to.Grooves = append(to.Grooves, groove)
			}
			for _, d := range l.Duck {
				if !slices.Contains(to.Duck, d) {
					to.Duck = append(to.Duck, d)
				}
			}
		}
		for _, c := range r.Plan.Chords {
			if c.Sec < p.Sec {
				c.Sec += p.AtSec
				out.Plan.Chords = append(out.Plan.Chords, c)
			}
		}
		for _, x := range r.Notes {
			if !noted[x] {
				noted[x] = true
				out.Notes = append(out.Notes, x)
			}
		}
		out.Missing = append(out.Missing, r.Missing...)
		out.Plan.Seconds = max(out.Plan.Seconds, end, p.AtSec+r.Plan.Seconds)
	}
	// a source's own chain comes after whatever its blocks do, once
	for i := range out.Plan.Lanes {
		l := &out.Plan.Lanes[i]
		l.Inserts = append(l.Inserts, chains[l.ID]...)
	}
	return out, nil
}
