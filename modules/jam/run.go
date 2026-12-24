package jam

// The "Replay a performance" job: a session's moves played on other sounds,
// which take the channels in order. The app's window renders it with the same
// mixer that played it.

import (
	"context"
	"math"
	"os"
	"path/filepath"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
)

// ceiling is the live output limiter's -0.5 dBFS. A replay comes back without
// that limiter, so mix and stems are trimmed together and still add up.
const ceiling = 0.944

func (m *Module) run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptionsJSON[Options](job.Options)
	if err != nil {
		return err
	}
	switch {
	case o.Action == "stage":
		return m.runStage(ctx, job, o)
	case o.Action != "replay":
		return core.Errorf(core.CodeValidation, "Jam can't do “%s”", o.Action)
	case o.Moves != "":
		return m.runHouse(ctx, job, o)
	}
	if m.cfg.Host == nil {
		return core.Errorf(core.CodeInternal, "Jam can't render here")
	}
	id := o.Session
	if id == "" {
		all := m.list(o.Project)
		if len(all) == 0 {
			return core.Errorf(core.CodeValidation, "Play something in Jam first: there's no performance to replay").WithHint("Or set Moves to one of the ready-made sets")
		}
		id = all[0].ID
	}
	var version *Version
	if o.Version != "" {
		f, _, err := m.load(id)
		if err != nil {
			return err
		}
		i := slices.IndexFunc(f.Session.Versions, func(v Version) bool { return v.ID == o.Version || v.Name == o.Version })
		if i < 0 {
			return core.Errorf(core.CodeNotFound, "That version is gone")
		}
		version = &f.Session.Versions[i]
	}
	r, f, err := m.rendering(id, version)
	if err != nil {
		return err
	}
	plan := replacing(r.Plan, matched(r.Plan, job.Inputs))
	plan.Stems = o.Stems
	job.SetTitle("Replaying " + f.Session.Name)
	res, err := m.cfg.Host.RenderSound(ctx, job.Scoped(0, 0.85), plan)
	if err != nil {
		return err
	}
	name := cleanName(o.Name)
	if name == "" {
		name = cleanName(f.Session.Name)
	}
	return m.writeTake(job, o, name, plan, res, r.LengthMs, r.Tempo)
}

// writeTake trims, levels and files a rendered performance.
func (m *Module) writeTake(job *core.JobContext, o Options, name string, plan arrange.SoundPlan, res arrange.SoundResult, lengthMs float64, tempo []TempoPoint) error {
	mix, rate, err := readStereo(res.Mix)
	if err != nil {
		return internal(err, "The render didn't arrive")
	}
	// The plan can be longer than the take (see reach); the take's length counts.
	trim := func(pcm [2][]float64, rate int) [2][]float64 {
		n := min(len(pcm[0]), int(math.Round(lengthMs/1000*float64(rate))))
		return [2][]float64{pcm[0][:n], pcm[1][:n]}
	}
	mix = trim(mix, rate)
	gain := 1.0
	for _, side := range mix {
		for _, v := range side {
			if a := math.Abs(v); a*gain > ceiling {
				gain = ceiling / a
			}
		}
	}
	sum := StepSummary{Title: name, Seconds: math.Round(float64(len(mix[0])) / float64(rate)), Roles: map[string]string{}}
	if len(tempo) > 0 {
		sum.BPM = tempo[0].BPM
	}
	role := "mix"
	write := func(path string, pcm [2][]float64) error {
		for _, side := range pcm {
			for i := range side {
				side[i] *= gain
			}
		}
		if err := wav.Write(path, rate, wav.PCM24, pcm[0], pcm[1]); err != nil {
			return internal(err, "Couldn't write the file; is the disk full?")
		}
		sum.Roles[path] = role
		_, err := job.OutputFrom(path, job.Inputs...)
		return err
	}
	if err := write(core.UniquePath(job.OutputDir, name, ".wav"), mix); err != nil {
		return err
	}
	if !o.Stems {
		return job.SetResult(sum)
	}
	role = "stem"
	dir := filepath.Join(job.OutputDir, "Stems")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return internal(err, "Couldn't create the Stems folder")
	}
	for _, lane := range plan.Lanes {
		src, ok := res.Stems[lane.ID]
		if !ok {
			continue
		}
		pcm, sr, err := readStereo(src)
		if err != nil {
			return internal(err, "A stem didn't arrive")
		}
		if err := write(core.UniquePath(dir, name+" "+cleanName(lane.Name), ".wav"), trim(pcm, sr)); err != nil {
			return err
		}
	}
	return job.SetResult(sum)
}

func readStereo(path string) ([2][]float64, int, error) {
	l, r, rate, err := wav.ReadAll(path)
	return [2][]float64{l, r}, rate, err
}

// replacing puts other files where the channels' sounds were, in lane order. A
// lane without a file is silent.
func replacing(plan arrange.SoundPlan, inputs []string) arrange.SoundPlan {
	if len(inputs) == 0 {
		return plan
	}
	buffers := []arrange.SoundBuffer{}
	lanes := slices.Clone(plan.Lanes)
	n := 0
	for i := range lanes {
		if len(lanes[i].Clips) == 0 {
			continue
		}
		if n >= len(inputs) {
			lanes[i].Clips = []arrange.SoundClip{}
			continue
		}
		// only the sound itself: a fitted copy of the old one has no place here
		lanes[i].Clips = lanes[i].Clips[:1]
		id := lanes[i].Clips[0].Buffer
		buffers = append(buffers, arrange.SoundBuffer{ID: id, Path: inputs[n]})
		n++
	}
	plan.Buffers, plan.Lanes = buffers, lanes
	return plan
}
