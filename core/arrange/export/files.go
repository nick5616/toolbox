package export

import (
	"math"

	"toolbox/core/arrange"
	"toolbox/core/arrange/bloom"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/render"
)

// Input gathers what render.Build needs from the caches: prepared tracks, grown
// Bloom stages and lengths. warp (nil until there is one) returns the warped and
// shifted copy of a source. Tools use it both to play (render.Build) and to
// export (Run).
func Input(cacheDir string, score arrange.Score, warp func(sourceID string, shift float64) (render.Audio, bool)) render.Input {
	in := render.Input{Score: score, Tracks: map[string]*arrange.Track{}}
	byID := map[string]arrange.Source{}
	for _, s := range score.Sources {
		byID[s.ID] = s
		if t := bloom.PreparedTrack(cacheDir, s.Path); t != nil {
			in.Tracks[s.ID] = t
		}
	}
	in.Audio = func(id string, shift float64) (render.Audio, bool) {
		if warp != nil {
			if a, ok := warp(id, shift); ok {
				return a, true
			}
		}
		s, ok := byID[id]
		if !ok || (shift != 0 && !(s.Bars <= 0)) {
			return render.Audio{}, false
		}
		a := render.Audio{Path: s.Path, Grid: s.Grid}
		if t := in.Tracks[id]; t != nil {
			a.Sec = t.DurationMs / 1000
		}
		if a.Sec <= 0 {
			if r, err := wav.Open(s.Path); err == nil {
				a.Sec = float64(r.Frames) / float64(r.Rate)
				_ = r.Close()
			} else if s.Bars > 0 && s.Grid.BPM > 0 {
				a.Sec = math.Max(0, s.Grid.FirstMs/1000) + s.Bars*240/s.Grid.BPM
			}
		}
		return a, shift == 0
	}
	in.Stages = func(path string) *bloom.Set {
		set, err := bloom.Load(cacheDir, path)
		if err != nil {
			return nil
		}
		return set
	}
	return in
}
