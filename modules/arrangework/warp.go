package arrangework

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"path/filepath"
	"runtime"
	"sync"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
	"toolbox/core/arrange/warp"
	"toolbox/core/deps"
)

// ActionWarp stretches and shifts files to a piece's tempo and key.
const ActionWarp = "warp"

type warpData struct {
	Items []warp.Spec `json:"items"`
}

// WarpSpecs lists the warped copies a score plays: one per source and shift a
// block uses, unless the file can be played as it is. Of a long file only the
// stretch in use is made.
func WarpSpecs(score arrange.Score) []warp.Spec {
	byID := map[string]arrange.Source{}
	for _, s := range score.Sources {
		byID[s.ID] = s
	}
	type key struct {
		id    string
		shift float64
	}
	var order []key
	use := map[key][2]float64{}
	for _, b := range score.Blocks {
		s, ok := byID[b.Source]
		if !ok || b.Muted || s.Bars <= 0 {
			continue
		}
		k := key{s.ID, shiftOf(s, b)}
		from, to := reads(s, b)
		u, seen := use[k]
		if !seen {
			order = append(order, k)
			u = [2]float64{from, to}
		}
		use[k] = [2]float64{math.Min(u[0], from), math.Max(u[1], to)}
	}
	seen := map[string]bool{}
	out := []warp.Spec{}
	for _, k := range order {
		s := byID[k.id]
		spec := warpSpec(s, k.shift, score.TempoBPM)
		if !warp.Needed(spec) {
			continue
		}
		spec.From, spec.To = window(s, score.TempoBPM, use[k])
		id := spec.Path + "|" + warp.Name(spec)
		if !seen[id] {
			seen[id] = true
			out = append(out, spec)
		}
	}
	return out
}

// reads is the stretch of its source, in source bars, a block plays.
func reads(s arrange.Source, b arrange.Block) (from, to float64) {
	speed := b.Speed
	if speed <= 0 {
		speed = 1
	}
	n := b.Bars * speed
	if b.Loop {
		loop := b.LoopBars
		if loop <= 0 || b.Offset+loop > s.Bars {
			loop = s.Bars - b.Offset
		}
		n = math.Min(n, loop)
	}
	return math.Max(0, b.Offset), math.Min(s.Bars, b.Offset+n)
}

// Short files are stretched whole; windows are cut on eights so that moving a
// block a little doesn't make a new copy.
const (
	wholeSec   = 75.0
	windowBars = 8.0
)

func window(s arrange.Source, tempo float64, use [2]float64) (from, to float64) {
	bar := 240 / tempo
	if s.Bars*bar <= wholeSec {
		return 0, 0
	}
	from = math.Floor(use[0]/windowBars) * windowBars
	to = math.Min(s.Bars, math.Ceil(use[1]/windowBars+1e-9)*windowBars)
	if to <= from || to-from >= 0.7*s.Bars {
		return 0, 0
	}
	return from, to
}

// shiftOf is the shift render.Build will ask for: drums are never shifted.
func shiftOf(s arrange.Source, b arrange.Block) float64 {
	if s.Role == arrange.RoleDrums {
		return 0
	}
	if s.Key == "" {
		return s.Shift
	}
	if s.LeaveAs {
		return s.Shift
	}
	return s.Shift + b.Shift
}

func warpSpec(s arrange.Source, shift, tempo float64) warp.Spec {
	return warp.Spec{
		Path: s.Path, Grid: s.Grid, Tempo: tempo, Shift: math.Round(shift*1000) / 1000,
		Formant: s.Role == arrange.RoleLeadVocal || s.Role == arrange.RoleBackingVocal,
		Swing:   s.Swing, SwingGrid: s.SwingGrid,
	}
}

// warped is the hook export.Input takes: the cached warped copy of a source,
// or false to fall back (varispeed) until it is made.
func (m *Module) warped(score arrange.Score) func(string, float64) (render.Audio, bool) {
	byID := map[string]arrange.Source{}
	for _, s := range score.Sources {
		byID[s.ID] = s
	}
	specs := map[string]warp.Spec{}
	for _, s := range WarpSpecs(score) {
		specs[fmt.Sprintf("%s|%.3f", s.Path, s.Shift)] = s
	}
	return func(id string, shift float64) (render.Audio, bool) {
		s, ok := byID[id]
		if !ok || s.Bars <= 0 {
			return render.Audio{}, false
		}
		want := warpSpec(s, shift, score.TempoBPM)
		spec, ok := specs[fmt.Sprintf("%s|%.3f", want.Path, want.Shift)]
		if !ok {
			return render.Audio{}, false
		}
		key, err := m.Tracks().Key(s.Path)
		if err != nil {
			return render.Audio{}, false
		}
		// A whole copy made earlier serves any window of it.
		r, ok := warp.Lookup(m.Cfg.CacheDir, key, spec)
		if !ok {
			r, ok = warp.Lookup(m.Cfg.CacheDir, key, want)
		}
		if !ok && want.Swing > 0 { // straight until the swung copy is made
			spec.Swing, spec.SwingGrid, want.Swing, want.SwingGrid = 0, 0, 0, 0
			if !warp.Needed(spec) {
				return render.Audio{}, false
			}
			if r, ok = warp.Lookup(m.Cfg.CacheDir, key, spec); !ok {
				r, ok = warp.Lookup(m.Cfg.CacheDir, key, want)
			}
		}
		if !ok {
			return render.Audio{}, false
		}
		return render.Audio{Path: r.Path, Grid: r.Grid, Sec: r.Sec}, true
	}
}

// WarpMissing are the warps a score still waits for.
func (m *Module) WarpMissing(score arrange.Score) []warp.Spec {
	out := []warp.Spec{}
	for _, s := range WarpSpecs(score) {
		key, err := m.Tracks().Key(s.Path)
		if err != nil {
			continue // a missing file is reported by the plan
		}
		whole := s
		whole.From, whole.To = 0, 0
		if _, ok := warp.Lookup(m.Cfg.CacheDir, key, s); ok {
			continue
		}
		if _, ok := warp.Lookup(m.Cfg.CacheDir, key, whole); !ok {
			out = append(out, s)
		}
	}
	return out
}

func (m *Module) warpTools(ctx context.Context) (warp.Tools, error) {
	var t warp.Tools
	if m.Cfg.Resolve == nil {
		return t, core.ErrDependencyMissing(deps.RubberBand, "Install it with the Music pack")
	}
	var err error
	if t.RubberBand, err = m.Cfg.Resolve(ctx, deps.RubberBand); err != nil {
		return t, err
	}
	t.FFmpeg, err = m.Cfg.Resolve(ctx, deps.FFmpeg)
	return t, err
}

// warpWorkers is how many copies are stretched at once: Rubber Band uses about
// one core, and the window has to stay quick.
func warpWorkers() int { return max(1, min(4, runtime.NumCPU()/2)) }

// Warp makes every copy that isn't cached, a few at a time, reporting progress
// over the whole lot. It is used by the warp job and by exports.
func (m *Module) Warp(ctx context.Context, job *core.JobContext, items []warp.Spec) error {
	type todo struct {
		key  string
		spec warp.Spec
	}
	var list []todo
	for _, s := range items {
		key, err := m.Tracks().Key(s.Path)
		if err != nil {
			return core.Errorf(core.CodeNotFound, "%s has moved or been deleted", filepath.Base(s.Path)).WithCause(err)
		}
		if _, ok := warp.Lookup(m.Cfg.CacheDir, key, s); !ok {
			list = append(list, todo{key, s})
		}
	}
	if len(list) == 0 {
		return ctx.Err()
	}
	tools, err := m.warpTools(ctx)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var (
		mu    sync.Mutex
		wg    sync.WaitGroup
		first error
		done  = make([]float64, len(list))
		slots = make(chan struct{}, warpWorkers())
	)
	report := func(i int, p float64, msg string) {
		mu.Lock()
		defer mu.Unlock()
		done[i] = p
		sum := 0.0
		for _, v := range done {
			sum += v
		}
		job.Progress(sum/float64(len(done)), msg)
	}
	for i, t := range list {
		slots <- struct{}{}
		if ctx.Err() != nil {
			<-slots
			break
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-slots }()
			err := func() error {
				unlock, err := m.state().locks.lock(ctx, []string{"warp:" + t.key + warp.Name(t.spec)})
				if err != nil {
					return err
				}
				defer unlock()
				if _, ok := warp.Lookup(m.Cfg.CacheDir, t.key, t.spec); ok {
					return nil
				}
				msg := fmt.Sprintf("Stretching %s", filepath.Base(t.spec.Path))
				_, err = warp.Run(ctx, tools, m.Cfg.CacheDir, t.key, t.spec, func(p float64) { report(i, p, msg) })
				return err
			}()
			if err != nil {
				mu.Lock()
				if first == nil {
					first = err
				}
				mu.Unlock()
				cancel()
				return
			}
			report(i, 1, "")
		}()
	}
	wg.Wait()
	if first == nil && ctx.Err() != nil {
		return core.Errorf(core.CodeCancelled, "Cancelled").WithCause(ctx.Err())
	}
	return first
}

func init() {
	registerAction(ActionWarp, Action{
		Title: "Stretching to time",
		Validate: func(_ *Module, inputs []string, data json.RawMessage) error {
			d, err := core.DecodeOptionsJSON[warpData](data)
			if err != nil {
				return err
			}
			if len(d.Items) == 0 || len(d.Items) != len(inputs) {
				return core.ValidationError("Nothing to stretch", nil)
			}
			for i, s := range d.Items {
				if s.Path != inputs[i] || s.Tempo < 20 || s.Tempo > 400 || math.Abs(s.Shift) > 24 || s.Grid.BPM <= 0 {
					return core.ValidationError("Invalid options", nil)
				}
			}
			return nil
		},
		Run: func(ctx context.Context, m *Module, job *core.JobContext, data json.RawMessage) error {
			d, err := core.DecodeOptionsJSON[warpData](data)
			if err != nil {
				return err
			}
			if err := m.Warp(ctx, job, d.Items); err != nil {
				return err
			}
			return job.SetResult(map[string]any{"warped": len(d.Items)})
		},
	})
}

// EnsurePrepared listens to files inside another job (a pipeline step), writing
// the same cache the Prepare job does.
func (m *Module) EnsurePrepared(ctx context.Context, job *core.JobContext, d PrepareData) error {
	raw, err := json.Marshal(d)
	if err != nil {
		return fmt.Errorf("encode prepare: %w", err)
	}
	return runPrepare(ctx, m, job, raw)
}
