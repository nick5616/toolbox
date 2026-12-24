package arrangework

import (
	"context"
	"path/filepath"

	"toolbox/core"
	"toolbox/core/arrange/pcm"
	"toolbox/core/deps"
)

// SoundFile gets a sound ready for the window to read in pieces: raw 48 kHz
// 16-bit PCM in the cache. Quick when it was done before; cancellable.
func (s *Service) SoundFile(ctx context.Context, path string) (pcm.File, error) {
	if !filepath.IsAbs(path) {
		return pcm.File{}, core.ValidationError("That isn't a file", nil)
	}
	return s.pcm.Prepare(ctx, path)
}

func newPCM(m *Module) *pcm.Cache {
	return pcm.New(filepath.Join(m.Cfg.CacheDir, "pcm"), func(ctx context.Context) (string, error) {
		if m.Cfg.Resolve == nil {
			return "", core.ErrDependencyMissing(deps.FFmpeg, "")
		}
		return m.Cfg.Resolve(ctx, deps.FFmpeg)
	})
}
