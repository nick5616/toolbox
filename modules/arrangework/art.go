package arrangework

import (
	"context"
	"path/filepath"
	"strings"
	"sync"

	"toolbox/core"
	"toolbox/core/arrange/art"
)

// OutputFinder knows Toolbox's own outputs by their path.
type OutputFinder interface {
	OutputByPath(ctx context.Context, path string) (core.Output, bool, error)
}

// Seen this run: a song's art doesn't change while she works.
var (
	artMu   sync.Mutex
	artSeen = map[string][]string{}
)

// SongArt gives the telling colours of each song's album art, strongest first,
// as "#rrggbb" (a song is its files). A song without art, or whose art is black
// and white, has none.
func (s *Service) SongArt(songs [][]string) ([][]string, error) {
	ctx := context.Background()
	out := make([][]string, len(songs))
	for i := range out {
		out[i] = []string{}
	}
	if s.m.Cfg.Resolve == nil {
		return out, nil
	}
	ffmpeg, err := s.m.Cfg.Resolve(ctx, "ffmpeg")
	if err != nil {
		return out, nil //nolint:nilerr // colours are an extra: without FFmpeg the usual ones stay
	}
	for i, files := range songs {
		places := art.Places(files, s.m.madeFrom(ctx))
		key := strings.Join(places, "|")
		artMu.Lock()
		found, ok := artSeen[key]
		artMu.Unlock()
		if !ok {
			found = art.Colors(ctx, ffmpeg, places)
			artMu.Lock()
			artSeen[key] = found
			artMu.Unlock()
		}
		out[i] = append(out[i], found...)
	}
	return out, nil
}

// SongCovers gives each song's album art as a square picture on disk ("" =
// none).
func (s *Service) SongCovers(songs [][]string) ([]string, error) {
	ctx := context.Background()
	out := make([]string, len(songs))
	if s.m.Cfg.Resolve == nil {
		return out, nil
	}
	ffmpeg, err := s.m.Cfg.Resolve(ctx, "ffmpeg")
	if err != nil {
		return out, nil //nolint:nilerr // pictures are an extra
	}
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup
	for i, files := range songs {
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			out[i] = art.Cover(ctx, ffmpeg, art.Places(files, s.m.madeFrom(ctx)), filepath.Join(s.m.Cfg.CacheDir, "covers"))
		}()
	}
	wg.Wait()
	return out, nil
}

// madeFrom is the one file an output of Toolbox was made from.
func (m *Module) madeFrom(ctx context.Context) art.Origin {
	return func(path string) string {
		if m.Cfg.Outputs == nil || m.Cfg.Lineage == nil {
			return ""
		}
		o, ok, err := m.Cfg.Outputs.OutputByPath(ctx, path)
		if err != nil || !ok {
			return ""
		}
		in, err := m.Cfg.Lineage.OutputInputs(ctx, o.ID)
		if err != nil || len(in) != 1 {
			return ""
		}
		return in[0]
	}
}
