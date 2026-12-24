package arrangework

import (
	"math"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/warp"
)

// FitItem is a sound to be brought to a tempo, its pitch kept or moved.
type FitItem struct {
	// ID names it in the answer ("" = its path).
	ID   string       `json:"id"`
	Path string       `json:"path"`
	Grid arrange.Grid `json:"grid"`
	// Role, Voice and Tone say what a shift does to its formants (arrange.Source).
	Role  arrange.Role `json:"role"`
	Shift float64      `json:"shift"`
	Voice string       `json:"voice"`
	Tone  float64      `json:"tone"`
}

// Fitted is a finished copy: steady at the tempo, its first downbeat at FirstMs.
type Fitted struct {
	ID      string  `json:"id"`
	Path    string  `json:"path"` // the original
	File    string  `json:"file"` // the copy
	FirstMs float64 `json:"firstMs"`
	Sec     float64 `json:"sec"`
}

// FitResult is what is ready now and the job making the rest.
type FitResult struct {
	Ready []Fitted `json:"ready"`
	// Plain are the IDs that can play as they are.
	Plain []string   `json:"plain"`
	Jobs  []core.Job `json:"jobs"`
}

// Fit gives the cached tempo-fitted copy of each whole file and queues one warp
// job for those still to make (ask again when it has finished).
func (s *Service) Fit(items []FitItem, tempo float64) (FitResult, error) {
	out := FitResult{Ready: []Fitted{}, Plain: []string{}, Jobs: []core.Job{}}
	var todo []warp.Spec
	var inputs []string
	for _, it := range items {
		if it.ID == "" {
			it.ID = it.Path
		}
		if math.Abs(it.Shift) > 12 {
			return out, core.ValidationError("A sound can move by 12 semitones at most", nil)
		}
		spec := warpSpec(arrange.Source{Path: it.Path, Grid: it.Grid, Role: it.Role, Voice: it.Voice, Tone: it.Tone}, it.Shift, tempo)
		if !warp.Needed(spec) {
			out.Plain = append(out.Plain, it.ID)
			continue
		}
		key, err := s.m.Tracks().Key(it.Path)
		if err != nil {
			continue // a missing file is reported by the mixer
		}
		if r, ok := warp.Lookup(s.m.Cfg.CacheDir, key, spec); ok {
			out.Ready = append(out.Ready, Fitted{ID: it.ID, Path: it.Path, File: r.Path, FirstMs: r.Grid.FirstMs, Sec: r.Sec})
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
