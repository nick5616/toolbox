package horizon

import (
	"toolbox/core/arrange/plan"
	"toolbox/core/arrange/taste"
)

// RecordChoice is told whenever a path is picked over others: a fork walked
// into, an ending, a suggestion taken, a dare kept ("dare") or undone
// ("dare-undone"). passed are the ones left behind.
func (s *Service) RecordChoice(kind string, doc Document, chosen Path, passed []Path) {
	likes := s.m.cfg.Taste
	if likes == nil {
		return
	}
	event := taste.Walked
	if kind == "dare-undone" {
		event = taste.DareUndone
	}
	with := s.planning(&doc)
	learn := func(p Path, e taste.Event) {
		if p.Bars <= 0 || len(p.Blocks) == 0 {
			return
		}
		score := ScoreOf(&doc)
		in := plan.Input{Score: score, Tracks: with.Tracks, Seed: p.Seed}
		from := min(max(p.AtBar, 0), p.Bars)
		if p.Bars-from < 4 {
			from = 0
		}
		c := plan.FromBlocks(in, plan.Recipe{From: from, Bars: p.Bars - from}, p.Blocks)
		// A model that can't be written is no reason to stop anyone.
		_ = likes.Record(e, c.Features)
	}
	learn(chosen, event)
	for _, p := range passed {
		learn(p, taste.Passed)
	}
}
