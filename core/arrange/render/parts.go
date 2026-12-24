package render

import (
	"fmt"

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

// buildParts lays each part out by itself and sets them one after another. The
// first part keeps its lanes' names; later ones get lanes of their own, since a
// lane has one swing and one set of tails.
func buildParts(in Input) (Result, error) {
	var out Result
	bufs := map[string]string{}
	noted := map[string]bool{}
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
		name := func(id string) string {
			if n == 0 {
				return id
			}
			return fmt.Sprintf("%s@%d", id, n)
		}
		end := p.AtSec + p.Sec
		for i, l := range r.Plan.Lanes {
			l.ID = name(l.ID)
			l.SwingFrom = p.AtSec
			for k := range l.Clips {
				c := &l.Clips[k]
				c.ID, c.Buffer = fmt.Sprintf("%s:%d", l.ID, k), own[c.Buffer]
				c.AtSec += p.AtSec
			}
			for k := range l.Duck {
				l.Duck[k].Key = name(l.Duck[k].Key)
			}
			for k := range l.Inserts {
				x := &l.Inserts[k]
				if n > 0 {
					x.ID = name(x.ID)
				}
				for a := range x.Aux {
					x.Aux[a] = name(x.Aux[a])
				}
				if x.ToSec > x.FromSec {
					x.FromSec, x.ToSec = x.FromSec+p.AtSec, x.ToSec+p.AtSec
				}
				for id, c := range x.Curves {
					moved := make([]arrange.SoundPoint, len(c))
					for q, pt := range c {
						moved[q] = arrange.SoundPoint{Sec: pt.Sec + p.AtSec, V: pt.V}
					}
					x.Curves[id] = moved
				}
			}
			info := r.Lanes[i]
			info.ID = l.ID
			out.Plan.Lanes = append(out.Plan.Lanes, l)
			out.Lanes = append(out.Lanes, info)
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
	return out, nil
}
