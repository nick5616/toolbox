package horizon

import (
	"toolbox/core/arrange/floor"
	"toolbox/modules/horizon/crossings"
)

// Crossings finds the places in the active path where neighbours don't belong
// together, with ways across made from the piece's own sounds. at >= 0 asks
// about one bar, however smooth it is. Nothing is saved.
func (s *Service) Crossings(d Document, at float64) []crossings.Join {
	tracks := s.m.heardTracks(&d)
	score := ScoreOf(&d)
	in := crossings.Input{Bars: score.Bars, Key: d.Key, Seed: d.Seed, Blocks: BlocksOf(&d, d.ActiveID)}
	for _, p := range d.Parts {
		in.Parts = append(in.Parts, crossings.Part{ID: p.ID, Name: p.Name, Role: p.Role, Bars: p.Bars, Key: p.Key, Track: tracks[p.ID]})
	}
	score.Blocks = nil
	in.Check = floor.NewChecker(score, tracks)
	out := crossings.Joins(in, at)
	if out == nil {
		out = []crossings.Join{}
	}
	return out
}
