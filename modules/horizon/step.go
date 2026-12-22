package horizon

import (
	"context"
	"math"
	"os"
	"path/filepath"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
	"toolbox/core/sidecar"
	"toolbox/modules/arrangework"
)

// The "Grow a path" step: listen to the sounds, make a piece of them, draw the
// chosen shape, grow it and export it.

func arrangeItem(path string, role arrange.Role) arrangework.BloomItem {
	return arrangework.BloomItem{Path: path, Role: role}
}

// ShapePoints is a ready-made horizon.
func ShapePoints(shape string, bars float64) []arrange.Point {
	heights := map[string][]float64{
		"wave":   {0.35, 0.75, 0.4, 0.9, 0.3},
		"flat":   {0.6, 0.6},
		"valley": {0.8, 0.45, 0.2, 0.55, 0.85},
		"cliff":  {0.4, 0.65, 0.95, 0.2, 0.2},
		"rise":   {0.2, 0.4, 0.6, 0.9, 0.5},
	}
	h, ok := heights[shape]
	if !ok {
		h = heights["rise"]
	}
	out := make([]arrange.Point, len(h))
	for i, v := range h {
		out[i] = arrange.Point{Bar: bars * float64(i) / float64(len(h)-1), Height: v, Density: v}
	}
	return out
}

func (m *Module) runGrow(ctx context.Context, job *core.JobContext, o Options) error {
	if m.cfg.Work == nil {
		return core.Errorf(core.CodeInternal, "Listening isn't available")
	}
	if len(job.Inputs) == 0 {
		return core.ValidationError("Choose some sounds", nil)
	}
	if _, err := job.Tool(sidecar.DepID); err != nil {
		return err
	}
	store := m.cfg.Work.Tracks()
	s := NewService(m)
	for i, path := range job.Inputs {
		job.Progress(0.3*float64(i)/float64(len(job.Inputs)), "Listening to "+filepath.Base(path))
		if t, err := store.Track(path); err == nil && t != nil {
			continue
		}
		key, err := store.Key(path)
		if err != nil {
			return core.Errorf(core.CodeNotFound, "%s has moved or been deleted", filepath.Base(path)).WithCause(err)
		}
		dir := store.KeyDir(key)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return core.Errorf(core.CodeInternal, "Couldn't make the sound cache").WithCause(err)
		}
		file := map[string]any{"path": path, "outDir": dir, "role": tracks.GuessRole(path), "fileKey": key, "words": []any{}}
		if _, err := m.cfg.Work.Cfg.Engine.Call(ctx, "arrange.prepare", map[string]any{"files": []any{file}, "bpm": o.TempoBPM}, nil); err != nil {
			return err
		}
	}
	heard, err := s.Hear(job.Inputs)
	if err != nil {
		return err
	}
	d := NewDocument()
	d.Seed = o.Seed
	d.Finish = o.Finish
	byID := map[string]*arrange.Track{}
	var drumBPM, anyBPM float64
	for i, h := range heard {
		p := h.Part
		p.ID = "p" + core.NewID()
		p.Color = i
		d.Parts = append(d.Parts, p)
		byID[p.ID], _ = store.Track(p.Path)
		if p.Bars > 0 && p.Grid.BPM > 0 {
			if anyBPM == 0 {
				anyBPM = p.Grid.BPM
			}
			if drumBPM == 0 && p.Role == arrange.RoleDrums {
				drumBPM = p.Grid.BPM
			}
		}
		if d.Key == "" && p.Role != arrange.RoleDrums {
			d.Key = p.Key
		}
	}
	for _, v := range []float64{o.TempoBPM, drumBPM, anyBPM} {
		if v > 0 {
			d.TempoBPM = math.Round(v*10) / 10
			break
		}
	}
	bars := float64(o.Bars)
	if bars < minBars {
		bars = 64
	}
	d.Horizon = ShapePoints(o.Shape, bars)
	grown := Grow(d, byID, d.ActiveID, d.Seed)
	d.Paths[0] = grown.Path
	for _, n := range grown.Notes {
		job.Logf("%s", n)
	}
	name := o.Name
	if name == "" {
		name = "Grown piece"
	}
	if _, err := s.Create(name, d); err != nil {
		return err
	}
	res, err := m.export(ctx, job.Scoped(0.4, 1), d, name, ExportChoice{Mix: []string{"wav"}, Stems: o.Stems, Sheet: true})
	if err != nil {
		return err
	}
	return job.SetResult(res)
}
