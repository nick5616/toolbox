package horizon

import (
	"path/filepath"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// Heard is one prepared file as a part of a piece.
type Heard struct {
	Part Part `json:"part"`
	// Prepared is false until arrange.prepare has listened to it.
	Prepared bool    `json:"prepared"`
	Missing  bool    `json:"missing"`
	Problem  string  `json:"problem"`
	Seconds  float64 `json:"seconds"`
}

// Hear describes files as parts: role, length in bars, key and grid. The window
// gives them IDs and pigments.
func (s *Service) Hear(paths []string) ([]Heard, error) {
	if s.m.cfg.Work == nil {
		return nil, core.Errorf(core.CodeInternal, "Listening isn't available")
	}
	out := make([]Heard, len(paths))
	for i, p := range paths {
		name := strings.TrimSuffix(filepath.Base(p), filepath.Ext(p))
		h := Heard{Part: Part{Path: p, Name: name, Role: tracks.GuessRole(p), Friends: []string{}}}
		t, err := s.m.cfg.Work.Tracks().Track(p)
		switch {
		case err != nil:
			h.Missing = true
		case t != nil:
			h.Prepared, h.Problem, h.Seconds = true, t.Grid.Problem, t.DurationMs/1000
			h.Part.Grid, h.Part.Key, h.Part.Bars = t.Grid, t.Key, tracks.Length(t)
			h.Part.Role = roleOf(p, t)
		}
		if s.m.builtin(p) && h.Prepared {
			// what they are is known, not heard: we wrote them
			h.Part.Grid.BPM, h.Part.Grid.FirstMs, h.Part.Grid.Problem, h.Problem = builtinBPM, 0, "", ""
			h.Part.Bars, h.Part.Key = builtinBars, builtinKey
		}
		if h.Part.Role == "" {
			h.Part.Role = arrange.RoleMusic
		}
		out[i] = h
	}
	return out, nil
}

// A loop shorter than this (in bars) is a single hit, not a part that repeats.
const oneShotBars = 0.75

// roleOf guesses from the name first, then from the sound.
func roleOf(path string, t *arrange.Track) arrange.Role {
	r := tracks.GuessRole(path)
	short := tracks.Length(t) > 0 && tracks.Length(t) < oneShotBars
	if short {
		if r == arrange.RoleFX || r == arrange.RoleTexture {
			return r
		}
		return arrange.RoleOneShot
	}
	if r != "" {
		return r
	}
	b := t.Body
	low, noise := mean(b.Low), mean(b.Noise)
	perBar := 0.0
	if n := tracks.Length(t); n > 0 {
		perBar = float64(len(b.Onsets)) / n
	}
	switch {
	case low > 0.6 && noise < 0.3:
		return arrange.RoleBass
	case noise > 0.45 && perBar >= 4:
		return arrange.RoleDrums
	case perBar < 1.5 && noise < 0.3:
		return arrange.RoleTexture
	}
	return arrange.RoleMusic
}

func mean(v []float32) float64 {
	if len(v) == 0 {
		return 0
	}
	s := 0.0
	for _, x := range v {
		s += float64(x)
	}
	return s / float64(len(v))
}
