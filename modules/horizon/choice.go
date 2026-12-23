package horizon

// RecordChoice is told whenever a path is picked over others: a fork walked
// into, an ending, a suggestion taken, a dare kept.
func (s *Service) RecordChoice(kind string, p Path) { s.m.recordChoice(kind, p) }

// recordChoice is where taste (core/arrange/taste) is to be wired in.
func (m *Module) recordChoice(kind string, path Path) {}
