package horizon

import (
	"context"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/core/arrange/ghost"
	"toolbox/core/arrange/tracks"
	"toolbox/modules/arrangework"
)

// The "Grow a path" job: listen to the sounds, make a piece of them (following
// a shape, or in one of the two song forms), save it as a Horizon project, and
// write mix, stems, sheet and the scroll picture.

// StepSummary is the job's result: what was made and what each file is.
type StepSummary struct {
	export.Result
	Title   string            `json:"title"`
	BPM     float64           `json:"bpm"`
	Key     string            `json:"key"`
	Bars    float64           `json:"bars"`
	Project string            `json:"project"`
	Roles   map[string]string `json:"roles"` // output path → role
}

var kindRoles = map[string]string{
	export.KindMix: "mix", export.KindUnmastered: "unmastered", export.KindStem: "stem",
	export.KindSheet: "sheet", export.KindMIDI: "midi",
}

// listen prepares every file; stems of one song share a beat grid.
func (m *Module) listen(ctx context.Context, job *core.JobContext, paths []string, bpm float64) error {
	d := arrangework.PrepareData{BPM: bpm, Group: len(paths) > 1 && oneSong(paths)}
	for _, p := range paths {
		if _, err := os.Stat(p); err != nil {
			return core.Errorf(core.CodeNotFound, "%s has moved or been deleted", filepath.Base(p))
		}
		d.Files = append(d.Files, arrangework.PrepareFile{Path: p, Role: tracks.GuessRole(p)})
	}
	if len(d.Files) > arrangework.MaxPrepare {
		return core.ValidationError(fmt.Sprintf("At most %d sounds at a time", arrangework.MaxPrepare), nil)
	}
	return m.cfg.Work.EnsurePrepared(ctx, job, d)
}

// oneSong says the files are named like one song's stems: they sit together and
// every name is a part.
func oneSong(paths []string) bool {
	dir := filepath.Dir(paths[0])
	prefix := stemPrefix(paths[0])
	for _, p := range paths {
		if filepath.Dir(p) != dir || tracks.GuessRole(p) == "" || stemPrefix(p) != prefix {
			return false
		}
	}
	return true
}

func stemPrefix(p string) string {
	name := strings.ToLower(strings.TrimSuffix(filepath.Base(p), filepath.Ext(p)))
	if i := strings.LastIndexAny(name, " _-("); i > 0 {
		return strings.TrimRight(name[:i], " _-(")
	}
	return ""
}

func (m *Module) runStep(ctx context.Context, job *core.JobContext, o Options) error {
	if m.cfg.Work == nil {
		return core.Errorf(core.CodeInternal, "Listening isn't available")
	}
	if len(job.Inputs) == 0 {
		return core.ValidationError("Choose some sounds", nil)
	}
	job.SetTitle("Listening")
	if err := m.listen(ctx, job.Scoped(0, 0.25), job.Inputs, o.TempoBPM); err != nil {
		return err
	}
	store := m.cfg.Work.Tracks()
	s := NewService(m)
	heard, err := s.Hear(job.Inputs)
	if err != nil {
		return err
	}
	d, byID, err := stepDocument(heard, o, func(p string) *arrange.Track {
		t, _ := store.Track(p)
		return t
	})
	if err != nil {
		return err
	}
	if o.Pick > 0 && o.Pick < len(d.Parts) {
		kept := bestFit(d.Parts, o.Pick, d.Seed)
		for _, p := range d.Parts {
			if !slices.ContainsFunc(kept, func(k Part) bool { return k.ID == p.ID }) {
				job.Logf("Left out this time: %s", p.Name)
			}
		}
		d.Parts = kept
	}

	name := o.Name
	if name == "" || name == "{name}" {
		name = "Grown piece"
	}
	var grown GrowResult
	switch o.Form {
	case "edm", "pop":
		grown, err = buildForm(o.Form, d, byID, o.Bars)
		if err != nil {
			return err
		}
	default:
		bars := float64(o.Bars)
		if bars < minBars {
			bars = 64
		}
		if d.Horizon, err = m.horizonFor(ctx, job, o, bars); err != nil {
			return err
		}
		grown = Grow(d, byID, d.ActiveID, d.Seed)
	}
	d.Paths[0] = grown.Path
	if grown.Pin != nil {
		d.Pin = grown.Pin
	}
	d.Plots = grown.Plots
	for _, n := range grown.Notes {
		job.Logf("%s", n)
	}
	if len(d.Paths[0].Blocks) == 0 {
		return core.ValidationError("Nothing could be made from these sounds", nil).WithHint("Add a loop with a beat")
	}
	info, err := s.Create(name, d)
	if err != nil {
		return err
	}

	sum := StepSummary{Title: name, BPM: d.TempoBPM, Key: d.Key, Project: info.ID, Roles: map[string]string{}}
	job.SetTitle("Growing " + name)
	to := 0.95
	if o.Twin {
		to = 0.6
	}
	res, err := m.export(ctx, job.Scoped(0.3, to), d, name, ExportChoice{Mix: []string{"wav"}, Stems: o.Stems, Sheet: true})
	if err != nil {
		return err
	}
	sum.Result = res
	sum.Bars = ScoreOf(&d).Bars
	for _, f := range res.Files {
		sum.Roles[f.Path] = kindRoles[f.Kind]
	}
	if o.Form == "pop" {
		if err := m.hookCut(ctx, job, &sum, d, name); err != nil {
			return err
		}
	}
	if o.Scroll {
		p := filepath.Join(res.Dir, export.SafeName(name)+" scroll.png")
		if err := writeScroll(p, name, d, byID); err != nil {
			return err
		}
		if _, err := job.OutputFrom(p, job.Inputs...); err != nil {
			return err
		}
		sum.Roles[p] = "picture"
	}
	if o.Twin && o.Form == "" {
		twin := d
		twin.Horizon = slices.Clone(d.Horizon)
		for i := range twin.Horizon {
			twin.Horizon[i].Height = 1 - twin.Horizon[i].Height
			twin.Horizon[i].Density = 1 - twin.Horizon[i].Density
		}
		twin.Paths = slices.Clone(d.Paths)
		twin.Paths[0] = Grow(twin, byID, twin.ActiveID, twin.Seed).Path
		other := name + " upside down"
		if _, err := s.Create(other, twin); err != nil {
			return err
		}
		r2, err := m.export(ctx, job.Scoped(0.6, 0.95), twin, other, ExportChoice{Mix: []string{"wav"}, Stems: o.Stems, Sheet: true})
		if err != nil {
			return err
		}
		for _, f := range r2.Files {
			sum.Roles[f.Path] = kindRoles[f.Kind]
		}
	}
	return job.SetResult(sum)
}

// stepDocument turns heard files into a fresh document and their analyses by
// part ID. The tempo comes from the options, then the drums, then anything.
func stepDocument(heard []Heard, o Options, track func(string) *arrange.Track) (Document, map[string]*arrange.Track, error) {
	d := NewDocument()
	d.Seed = max(o.Seed, 1)
	if o.Finish != "" {
		d.Finish = o.Finish
	}
	byID := map[string]*arrange.Track{}
	var drumBPM, anyBPM float64
	for i, h := range heard {
		if h.Missing {
			return d, nil, core.Errorf(core.CodeNotFound, "%s has moved or been deleted", h.Part.Name)
		}
		p := h.Part
		p.ID = fmt.Sprintf("p%02d", i+1)
		p.Color = i
		d.Parts = append(d.Parts, p)
		byID[p.ID] = track(p.Path)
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
	foldTempo(&d)
	befriend(&d)
	return d, byID, nil
}

// horizonFor is the stroke to grow under: a ready-made shape, the drawn one, or
// a finished song traced as a ghost.
func (m *Module) horizonFor(ctx context.Context, job *core.JobContext, o Options, bars float64) ([]arrange.Point, error) {
	switch o.Shape {
	case "drawn":
		h, err := parseStroke(o.Stroke)
		if err != nil {
			return nil, err
		}
		return strokePoints(h, bars), nil
	case "ghost":
		if strings.TrimSpace(o.Ghost) == "" {
			return nil, core.ValidationError("Choose the song whose shape to follow", nil)
		}
		if err := m.listen(ctx, job, []string{o.Ghost}, 0); err != nil {
			return nil, err
		}
		t, err := m.cfg.Work.Tracks().Track(o.Ghost)
		if err != nil || t == nil {
			return nil, core.Errorf(core.CodeNotFound, "Couldn't listen to the song to follow")
		}
		g, err := ghost.Make(strings.TrimSuffix(filepath.Base(o.Ghost), filepath.Ext(o.Ghost)), []*arrange.Track{t})
		if err != nil {
			return nil, core.ValidationError("That file has no shape to follow", nil).WithCause(err)
		}
		h := make([]float64, 9)
		for i := range h {
			at := min(len(g.Energy)-1, i*(len(g.Energy)-1)/(len(h)-1))
			h[i] = math.Max(0, math.Min(1, float64(g.Energy[at])))
		}
		return strokePoints(h, bars), nil
	}
	return ShapePoints(o.Shape, bars), nil
}

func strokePoints(h []float64, bars float64) []arrange.Point {
	out := make([]arrange.Point, len(h))
	for i, v := range h {
		out[i] = arrange.Point{Bar: bars * float64(i) / float64(len(h)-1), Height: v, Density: v}
	}
	return out
}

// bestFit keeps the n sounds that get on best: near tempos (or half and double)
// and keys that share notes. The seed picks which old idea leads.
func bestFit(parts []Part, n int, seed int64) []Part {
	score := func(a, b Part) float64 {
		s := 0.0
		if a.Grid.BPM > 0 && b.Grid.BPM > 0 {
			r := a.Grid.BPM / b.Grid.BPM
			for r > 1.42 {
				r /= 2
			}
			for r < 0.71 {
				r *= 2
			}
			s += 1 - math.Min(1, math.Abs(r-1)*8)
		}
		x, xok := tracks.PitchClass(a.Key)
		y, yok := tracks.PitchClass(b.Key)
		if xok && yok {
			if strings.HasSuffix(a.Key, "minor") {
				x += 3
			}
			if strings.HasSuffix(b.Key, "minor") {
				y += 3
			}
			d := ((x-y)*7%12 + 12) % 12 // steps round the circle of fifths
			s += 1 - float64(min(d, 12-d))/6
		} else {
			s += 0.5
		}
		if a.Role != b.Role {
			s += 0.6 // a band, not three basslines
		}
		return s
	}
	rest := slices.Clone(parts)
	sort.SliceStable(rest, func(i, j int) bool { return rest[i].Path < rest[j].Path })
	first := int(uint64(seed) % uint64(len(rest)))
	got := []Part{rest[first]}
	rest = slices.Delete(rest, first, first+1)
	for len(got) < n && len(rest) > 0 {
		best, at := math.Inf(-1), 0
		for i, p := range rest {
			v := 0.0
			for _, q := range got {
				v += score(p, q)
			}
			if v > best {
				best, at = v, i
			}
		}
		got = append(got, rest[at])
		rest = slices.Delete(rest, at, at+1)
	}
	return got
}

// hookCut writes twenty seconds of the finished mix from the first full return.
func (m *Module) hookCut(ctx context.Context, job *core.JobContext, sum *StepSummary, d Document, name string) error {
	at := -1.0
	if p := PathByID(&d, d.ActiveID); p != nil {
		for _, s := range p.Sections {
			if strings.HasPrefix(s.Name, "Hook") {
				at = s.Bar
				break
			}
		}
	}
	i := slices.IndexFunc(sum.Files, func(f export.File) bool { return f.Kind == export.KindMix })
	if at < 0 || i < 0 {
		return nil
	}
	ffmpeg, err := job.Tool("ffmpeg")
	if err != nil {
		return err
	}
	out := filepath.Join(sum.Dir, export.SafeName(name)+" hook.wav")
	from := at * 240 / d.TempoBPM
	if err := cutAudio(ctx, job, ffmpeg, sum.Files[i].Path, out, from, 20); err != nil {
		return err
	}
	if _, err := job.OutputFrom(out, job.Inputs...); err != nil {
		return err
	}
	sum.Roles[out] = "hook"
	return nil
}
