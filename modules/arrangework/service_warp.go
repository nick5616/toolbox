package arrangework

import (
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/warp"
)

// Warps queues the stretching a score still needs (one job; none when
// everything is cached).
func (s *Service) Warps(score arrange.Score) ([]core.Job, error) {
	return s.m.SubmitWarps(s.m.WarpMissing(score))
}

// SubmitWarps queues making copies, in one job (none when the list is empty).
func (m *Module) SubmitWarps(items []warp.Spec) ([]core.Job, error) {
	if len(items) == 0 {
		return []core.Job{}, nil
	}
	// one file can be wanted at several tempos and keys
	inputs := []string{}
	for _, it := range items {
		if !slices.Contains(inputs, it.Path) {
			inputs = append(inputs, it.Path)
		}
	}
	return m.Submit(inputs, ActionWarp, warpData{Items: items})
}
