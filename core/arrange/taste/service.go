package taste

// Service is the typed Wails service every tool's taste panel calls.
type Service struct{ s *Store }

// NewService serves one store.
func NewService(s *Store) *Service { return &Service{s: s} }

// State says what it thinks you like.
func (v *Service) State() State { return v.s.State() }

// Pause stops or restarts learning and steering.
func (v *Service) Pause(on bool) (State, error) {
	err := v.s.Pause(on)
	return v.s.State(), err
}

// Reset forgets what it learned.
func (v *Service) Reset() (State, error) {
	err := v.s.Reset()
	return v.s.State(), err
}
