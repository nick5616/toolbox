package arrangework

import (
	"toolbox/core"
	"toolbox/core/arrange/bloom"
)

// Bloom queues the growing of each file's stages (one job; cached files finish
// at once).
func (s *Service) Bloom(items []BloomItem) ([]core.Job, error) {
	inputs := make([]string, len(items))
	for i, it := range items {
		inputs[i] = it.Path
	}
	return s.m.Submit(inputs, ActionBloom, bloomData{Items: items})
}

// Stages returns a file's grown stages, or null when it has none yet.
func (s *Service) Stages(path string) (*bloom.Set, error) {
	return bloom.Load(s.m.Cfg.CacheDir, path)
}
