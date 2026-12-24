package arrangework

import (
	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/warp"
)

// FitItem is a sound to be brought to a tempo, pitch kept.
type FitItem struct {
	Path string       `json:"path"`
	Grid arrange.Grid `json:"grid"`
}

// Fitted is a finished copy: steady at the tempo, its first downbeat at FirstMs.
type Fitted struct {
	Path    string  `json:"path"` // the original
	File    string  `json:"file"` // the copy
	FirstMs float64 `json:"firstMs"`
	Sec     float64 `json:"sec"`
}

// FitResult is what is ready now and the job making the rest.
type FitResult struct {
	Ready []Fitted   `json:"ready"`
	Jobs  []core.Job `json:"jobs"`
}

// Fit gives the cached tempo-fitted copy of each whole file and queues one warp
// job for those still to make (ask again when it has finished). Files that can
// play as they are appear in neither list.
func (s *Service) Fit(items []FitItem, tempo float64) (FitResult, error) {
	out := FitResult{Ready: []Fitted{}, Jobs: []core.Job{}}
	var todo []warp.Spec
	var inputs []string
	for _, it := range items {
		spec := warpSpec(arrange.Source{Path: it.Path, Grid: it.Grid}, 0, tempo)
		if !warp.Needed(spec) {
			continue
		}
		key, err := s.m.Tracks().Key(it.Path)
		if err != nil {
			continue // a missing file is reported by the mixer
		}
		if r, ok := warp.Lookup(s.m.Cfg.CacheDir, key, spec); ok {
			out.Ready = append(out.Ready, Fitted{Path: it.Path, File: r.Path, FirstMs: r.Grid.FirstMs, Sec: r.Sec})
			continue
		}
		todo = append(todo, spec)
		inputs = append(inputs, it.Path)
	}
	if len(todo) == 0 {
		return out, nil
	}
	jobs, err := s.m.Submit(inputs, ActionWarp, warpData{Items: todo})
	if err != nil {
		return out, err
	}
	out.Jobs = jobs
	return out, nil
}
