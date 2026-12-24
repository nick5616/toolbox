package arrangework

import (
	"toolbox/core/arrange/gather"
	"toolbox/core/arrange/pcm"
)

// Service is the music tools' shared Wails service. Actions add their typed
// methods in their own files (service_<action>.go).
type Service struct {
	folders *gather.Memory
	m       *Module
	pcm     *pcm.Cache
}

// NewService builds the service.
func NewService(m *Module) *Service {
	return &Service{m: m, pcm: newPCM(m), folders: gather.Open(m.Cfg.StateDir)}
}

// CacheDir is where prepared sounds are kept.
func (s *Service) CacheDir() string { return s.m.Cfg.CacheDir }
