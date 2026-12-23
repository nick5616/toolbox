package arrangework

import (
	"toolbox/core"
	"toolbox/core/arrange"
)

// Warps queues the stretching a score still needs (one job; none when
// everything is cached).
func (s *Service) Warps(score arrange.Score) ([]core.Job, error) {
	items := s.m.WarpMissing(score)
	if len(items) == 0 {
		return []core.Job{}, nil
	}
	inputs := make([]string, len(items))
	for i, it := range items {
		inputs[i] = it.Path
	}
	return s.m.Submit(inputs, ActionWarp, warpData{Items: items})
}
