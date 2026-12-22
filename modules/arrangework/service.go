package arrangework

// Service is the music tools' shared Wails service. Actions add their typed
// methods in their own files (service_<action>.go).
type Service struct{ m *Module }

// NewService builds the service.
func NewService(m *Module) *Service { return &Service{m: m} }

// CacheDir is where prepared sounds are kept.
func (s *Service) CacheDir() string { return s.m.Cfg.CacheDir }
