package arrangework

import "toolbox/core/arrange"

// Plan turns a score into the sound plan the live engine plays.
func (s *Service) Plan(score arrange.Score, dry bool) (PlanResult, error) {
	return s.m.Plan(score, dry)
}
