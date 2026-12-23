package overprint

import (
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"strconv"

	"toolbox/core"
	"toolbox/core/deps"
	"toolbox/core/proc"
)

// The shape of a recording finely enough to cut between two words.

const (
	// waveRate is how many points a second the bed gets.
	waveRate = 200
	pcmRate  = 8000
)

// Wave is a file's peaks: one byte, 0..255, for each 1/Rate second.
type Wave struct {
	Rate  int    `json:"rate"`
	Peaks string `json:"peaks"` // base64
}

// Wave reads a file's peaks, once: they are kept beside its analysis.
func (s *Service) Wave(ctx context.Context, path string) (Wave, error) {
	if !filepath.IsAbs(path) {
		return Wave{}, core.ValidationError("Files must have absolute paths", nil)
	}
	key, err := s.m.cfg.Work.Tracks().Key(path)
	if err != nil {
		return Wave{}, core.Errorf(core.CodeNotFound, "That file isn't there").WithCause(err)
	}
	dir := filepath.Join(s.m.cfg.Work.Cfg.CacheDir, key)
	kept := filepath.Join(dir, "wave-"+strconv.Itoa(waveRate)+".bin")
	b, err := os.ReadFile(kept)
	if err != nil {
		if b, err = s.m.wave(ctx, path, dir); err != nil {
			return Wave{}, err
		}
		// a cache that can't be written only costs time
		_ = os.WriteFile(kept, b, 0o644)
	}
	return Wave{Rate: waveRate, Peaks: base64.StdEncoding.EncodeToString(b)}, nil
}

func (m *Module) wave(ctx context.Context, path, dir string) ([]byte, error) {
	ffmpeg, err := m.cfg.Resolve(ctx, deps.FFmpeg)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	tmp, err := os.CreateTemp(dir, ".wave-*")
	if err != nil {
		return nil, err
	}
	raw := tmp.Name()
	_ = tmp.Close()
	defer os.Remove(raw)
	if _, err := proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: []string{"-v", "error", "-nostdin", "-y", "-i", path, "-map", "a:0", "-ac", "1", "-ar", strconv.Itoa(pcmRate), "-c:a", "pcm_s8", "-f", "s8", raw}}); err != nil {
		return nil, core.Errorf(core.CodeToolFailed, "Couldn't read %s", filepath.Base(path)).WithCause(err)
	}
	pcm, err := os.ReadFile(raw)
	if err != nil {
		return nil, err
	}
	return peaksOf(pcm, pcmRate/waveRate), nil
}

// peaksOf is the loudest sample of every n, 0..255.
func peaksOf(pcm []byte, n int) []byte {
	out := make([]byte, (len(pcm)+n-1)/n)
	for i, b := range pcm {
		v := int(int8(b))
		if v < 0 {
			v = -v
		}
		out[i/n] = max(out[i/n], byte(min(255, v*2)))
	}
	return out
}
