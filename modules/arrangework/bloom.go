package arrangework

import (
	"context"
	"encoding/json"
	"path/filepath"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/bloom"
	"toolbox/core/sidecar"
)

// ActionBloom grows the Bloom stages of the job's inputs.
const ActionBloom = "bloom"

// BloomItem is one file to grow. BPM and the rest may be zero: the prepared
// track is used when there is one, else the engine finds out for itself.
type BloomItem struct {
	Path     string       `json:"path"`
	Role     arrange.Role `json:"role"`
	BPM      float64      `json:"bpm"`
	FirstMs  float64      `json:"firstMs"`
	Seed     int64        `json:"seed"`
	Variants int          `json:"variants"`
}

type bloomData struct {
	Items []BloomItem `json:"items"`
}

// BloomOptions is what a file is grown with (so callers can ask whether the
// cache is current).
func (m *Module) BloomOptions(it BloomItem) bloom.Options {
	o := bloom.FromTrack(bloom.PreparedTrack(m.Cfg.CacheDir, it.Path), it.Role)
	if it.BPM > 0 {
		o.BPM, o.FirstMs = it.BPM, it.FirstMs
	}
	if it.Seed != 0 {
		o.Seed = it.Seed
	}
	o.Variants = it.Variants
	return o
}

func init() {
	registerAction(ActionBloom, Action{
		Title: "Growing Bloom stages",
		Validate: func(_ *Module, inputs []string, data json.RawMessage) error {
			d, err := core.DecodeOptionsJSON[bloomData](data)
			if err != nil {
				return err
			}
			if len(d.Items) == 0 || len(d.Items) != len(inputs) {
				return core.ValidationError("Choose a sound to grow", nil)
			}
			for i, it := range d.Items {
				if it.Path != inputs[i] || it.Variants < 0 || it.Variants > 8 || it.BPM < 0 || it.BPM > 400 {
					return core.ValidationError("Invalid options", nil)
				}
			}
			return nil
		},
		Run: runBloom,
	})
}

func runBloom(ctx context.Context, m *Module, job *core.JobContext, data json.RawMessage) error {
	d, err := core.DecodeOptionsJSON[bloomData](data)
	if err != nil {
		return err
	}
	if _, err := job.Tool(sidecar.DepID); err != nil {
		return err
	}
	ffmpeg := ""
	if m.Cfg.Resolve != nil {
		ffmpeg, _ = m.Cfg.Resolve(ctx, "ffmpeg") // only needed for M4A and friends
	}
	n := float64(len(d.Items))
	for i, it := range d.Items {
		part := job.Scoped(float64(i)/n, float64(i+1)/n)
		job.SetTitle("Growing " + filepath.Base(it.Path))
		_, err := bloom.Grow(ctx, m.Cfg.Engine, m.Cfg.CacheDir, ffmpeg, it.Path, m.BloomOptions(it), func(e sidecar.Event) {
			switch e.Kind {
			case "progress":
				part.Progress(e.Pct, e.Msg)
			case "log":
				part.Log(core.StreamSystem, e.Line)
			}
		})
		if err != nil {
			return err
		}
	}
	return job.SetResult(map[string]any{"grown": len(d.Items)})
}
