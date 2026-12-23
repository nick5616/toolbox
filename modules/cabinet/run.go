package cabinet

// "Run through an effect": each file goes through the effect (or a whole rack)
// in the app's window, with the same mixer that plays it live, and lands in
// <library>/Cabinet/ as a 24-bit WAV.

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/media"
)

const (
	renderRate = 48000
	maxTail    = 60.0
)

// probeSeconds is a variable so tests need no ffprobe.
var probeSeconds = func(ctx context.Context, m *Module, path string) (float64, error) {
	if m.cfg.Resolve == nil {
		return 0, core.Errorf(core.CodeDependencyMissing, "FFmpeg is needed to read this file")
	}
	ffprobe, err := m.cfg.Resolve(ctx, "ffprobe")
	if err != nil {
		return 0, err
	}
	info, err := media.Probe(ctx, ffprobe, path)
	if err != nil {
		return 0, err
	}
	if len(info.Audio) == 0 || info.DurationMs <= 0 {
		return 0, core.Errorf(core.CodeValidation, "There's no sound in that file").WithHint(path)
	}
	return float64(info.DurationMs) / 1000, nil
}

// slots are the effects a job runs, in order.
func (o Options) slots() []Slot {
	if len(o.Rack) > 0 {
		return slices.DeleteFunc(slices.Clone(o.Rack), func(s Slot) bool { return s.Off })
	}
	return []Slot{{ID: "fx", Effect: o.Effect, Preset: o.Preset, Params: o.Params, Seed: o.Seed}}
}

// params are the preset's knobs with the given ones on top, all inside range.
func params(e EffectInfo, s Slot) (map[string]float64, error) {
	given := map[string]float64{}
	if s.Preset != "" {
		i := slices.IndexFunc(e.Presets, func(p PresetInfo) bool { return p.ID == s.Preset || p.Name == s.Preset })
		if i < 0 {
			return nil, core.Errorf(core.CodeValidation, "%s has no preset called “%s”", e.Name, s.Preset)
		}
		for k, v := range e.Presets[i].Params {
			given[k] = v
		}
	} else if len(s.Params) == 0 && len(e.Presets) > 0 {
		given = e.Presets[0].Params
	}
	out := map[string]float64{}
	for _, p := range e.Params {
		v, ok := s.Params[p.ID]
		if !ok {
			v, ok = given[p.ID]
		}
		if !ok {
			v = p.Def
		}
		out[p.ID] = p.clamp(v)
	}
	return out, nil
}

// curves reads {"knob":[{"at":0..1,"v":0..1}]} onto a file of seconds length.
func curves(e EffectInfo, raw string, seconds float64) (map[string][]arrange.SoundPoint, error) {
	out := map[string][]arrange.SoundPoint{}
	if strings.TrimSpace(raw) == "" {
		return out, nil
	}
	var drawn map[string][]struct {
		At float64 `json:"at"`
		V  float64 `json:"v"`
	}
	if err := json.Unmarshal([]byte(raw), &drawn); err != nil {
		return nil, core.Errorf(core.CodeValidation, "The drawn knobs don't read").WithCause(err)
	}
	for id, pts := range drawn {
		i := slices.IndexFunc(e.Params, func(p ParamInfo) bool { return p.ID == id })
		if i < 0 {
			return nil, core.Errorf(core.CodeValidation, "%s has no knob called “%s”", e.Name, id)
		}
		for _, pt := range pts {
			at := min(1, max(0, pt.At))
			out[id] = append(out[id], arrange.SoundPoint{Sec: at * seconds, V: e.Params[i].fromNorm(pt.V)})
		}
		slices.SortStableFunc(out[id], func(a, b arrange.SoundPoint) int {
			if a.Sec < b.Sec {
				return -1
			}
			if a.Sec > b.Sec {
				return 1
			}
			return 0
		})
	}
	return out, nil
}

func plan(o Options, path string, seconds float64) (arrange.SoundPlan, error) {
	tail := min(maxTail, max(0, o.Tail))
	inserts := []arrange.SoundInsert{}
	for i, s := range o.slots() {
		e, ok := effectInfo(s.Effect)
		if !ok {
			return arrange.SoundPlan{}, core.Errorf(core.CodeValidation, "Cabinet has no effect called “%s” yet", s.Effect)
		}
		p, err := params(e, s)
		if err != nil {
			return arrange.SoundPlan{}, err
		}
		drawn := map[string][]arrange.SoundPoint{}
		if i == 0 {
			if drawn, err = curves(e, o.CurvesJSON, seconds); err != nil {
				return arrange.SoundPlan{}, err
			}
		}
		seed := s.Seed
		if seed == 0 {
			seed = o.Seed
		}
		id := s.ID
		if id == "" || slices.ContainsFunc(inserts, func(x arrange.SoundInsert) bool { return x.ID == id }) {
			id = "fx" + string(rune('0'+i%10))
		}
		inserts = append(inserts, arrange.SoundInsert{ID: id, Device: e.ID, Params: p, Curves: drawn, Aux: []string{}, Seed: seed})
	}
	if len(inserts) == 0 {
		return arrange.SoundPlan{}, core.Errorf(core.CodeValidation, "Every effect in that rack is switched off")
	}
	bpm := o.TempoBPM
	if !(bpm >= 40 && bpm <= 300) {
		bpm = 120
	}
	chords := append([]arrange.SoundChord{}, o.Chords...)
	return arrange.SoundPlan{
		Version: arrange.SoundPlanVersion, SampleRate: renderRate, Seconds: seconds + tail, TempoBPM: bpm,
		Buffers: []arrange.SoundBuffer{{ID: "in", Path: path}},
		Lanes: []arrange.SoundLane{{
			ID: "src", Name: "Source", Inserts: inserts, Duck: []arrange.SoundDuck{},
			Clips: []arrange.SoundClip{{ID: "c", Buffer: "in", Sec: seconds, Rate: 1, Env: []arrange.SoundPoint{}}},
		}},
		Master: []arrange.SoundInsert{}, Events: []arrange.SoundEvent{}, Chords: chords,
		Seed: o.Seed, Mix: true,
	}, nil
}

func (o Options) label() string {
	names := []string{}
	for _, s := range o.slots() {
		if n, ok := EffectNames[s.Effect]; ok {
			names = append(names, n)
		}
	}
	return strings.Join(names, " + ")
}

// run renders every input.
func (m *Module) run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptionsJSON[Options](job.Options)
	if err != nil {
		return err
	}
	if m.cfg.Host == nil {
		return core.Errorf(core.CodeInternal, "Nothing here can render sound")
	}
	if len(job.Inputs) == 0 {
		return core.Errorf(core.CodeValidation, "Choose a sound file first")
	}
	label := o.label()
	total := 0.0
	for i, in := range job.Inputs {
		base := strings.TrimSuffix(filepath.Base(in), filepath.Ext(in))
		job.SetTitle(base + " through " + label)
		job.Progress(float64(i)/float64(len(job.Inputs)), "Listening to "+base)
		seconds, err := probeSeconds(ctx, m, in)
		if err != nil {
			return err
		}
		p, err := plan(o, in, seconds)
		if err != nil {
			return err
		}
		res, err := m.cfg.Host.RenderSound(ctx, job, p)
		if err != nil {
			return err
		}
		name := o.Name
		if strings.TrimSpace(name) == "" {
			name = DefaultOptions().Name
		}
		name = cleanName(strings.NewReplacer("{name}", base, "{effect}", label).Replace(name))
		if name == "" {
			name = "Take"
		}
		if err := os.MkdirAll(job.OutputDir, 0o755); err != nil {
			return core.Errorf(core.CodeInternal, "Couldn't create the Cabinet folder").WithCause(err)
		}
		dest := core.UniquePath(job.OutputDir, name, ".wav")
		if err := to24(res.Mix, dest, p.Seconds); err != nil {
			return core.Errorf(core.CodeInternal, "Couldn't save the result").WithCause(err)
		}
		total += p.Seconds
		if _, err := job.Output(dest); err != nil {
			return err
		}
	}
	job.Progress(1, "Done")
	return job.SetResult(StepSummary{Seconds: math.Round(total), Effect: label})
}
