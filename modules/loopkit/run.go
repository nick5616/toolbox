package loopkit

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/modules/loopkit/material"
)

// Cue is one file of the cue sheet.
type Cue struct {
	Number int    `json:"number"`
	File   string `json:"file"`
	Group  string `json:"group"` // the part, the layer or "hit"
}

// CueSheet is what a game or a person needs to play the kit.
type CueSheet struct {
	Name     string  `json:"name"`
	Kind     string  `json:"kind"`
	TempoBPM float64 `json:"tempoBpm"`
	Key      string  `json:"key"`
	Bars     int     `json:"bars"`
	Switch   string  `json:"switch"`
	Cues     []Cue   `json:"cues"`
}

type kitWriter struct {
	job   *core.JobContext
	dir   string
	sheet CueSheet
	sum   Summary
}

func (w *kitWriter) put(name, group, role string, p material.PCM) error {
	path := core.UniquePath(w.dir, export.SafeName(name), ".wav")
	if err := material.Write(path, p); err != nil {
		return err
	}
	if _, err := w.job.Output(path); err != nil {
		return err
	}
	w.sum.Roles[path] = role
	w.sum.Count++
	w.sheet.Cues = append(w.sheet.Cues, Cue{Number: len(w.sheet.Cues) + 1, File: filepath.Base(path), Group: group})
	return nil
}

// Run implements core.Module.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	o, err := decode(job.Options)
	if err != nil {
		return err
	}
	ffmpeg, err := job.Tool("ffmpeg")
	if err != nil {
		return err
	}
	set, err := material.Read(job.Inputs)
	if err != nil {
		return err
	}
	if len(set.Sounds) == 0 {
		return core.ValidationError("There are no sounds to cut", nil)
	}
	name := export.SafeName(o.Name)
	if o.Name == "" || o.Name == "{name}" {
		name = export.SafeName(strings.TrimSuffix(filepath.Base(job.Inputs[0]), filepath.Ext(job.Inputs[0])))
	}
	if m.cfg.LibraryDir == nil || m.cfg.LibraryDir() == "" {
		return core.Errorf(core.CodeInternal, "No library folder is set")
	}
	root := filepath.Join(m.cfg.LibraryDir(), OutputSubdir)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't make the Loop Kits folder").WithCause(err)
	}
	dir := core.UniquePath(root, name, "")
	if err := os.Mkdir(dir, 0o755); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't make the kit's folder").WithCause(err)
	}
	w := &kitWriter{job: job, dir: dir, sum: Summary{Title: name, Dir: dir, Roles: map[string]string{}}}
	w.sheet = CueSheet{Name: name, Kind: o.Kind, Bars: o.Bars, Switch: "next bar", Cues: []Cue{}}
	job.SetTitle("Cutting " + name)

	if o.Kind == "onesound" {
		err = m.oneSound(ctx, job, o, set, ffmpeg, name, w)
	} else {
		err = m.cut(ctx, job, o, set, ffmpeg, name, w)
	}
	if err != nil {
		return err
	}
	if len(w.sheet.Cues) == 0 {
		return core.ValidationError("Those sounds are silent", nil)
	}
	b, err := json.MarshalIndent(w.sheet, "", "  ")
	if err != nil {
		return fmt.Errorf("cue sheet: %w", err)
	}
	for ext, data := range map[string][]byte{".json": b, ".txt": []byte(w.sheet.text())} {
		p := core.UniquePath(dir, name+" cue sheet", ext)
		if err := os.WriteFile(p, data, 0o644); err != nil {
			return core.Errorf(core.CodeInternal, "Couldn't write the cue sheet").WithCause(err)
		}
		if _, err := job.Output(p); err != nil {
			return err
		}
		w.sum.Roles[p] = "sheet"
	}
	w.sum.BPM, w.sum.Key = w.sheet.TempoBPM, w.sheet.Key
	return job.SetResult(w.sum)
}

func (s CueSheet) text() string {
	var b strings.Builder
	fmt.Fprintf(&b, "%s\n%g BPM  %s\n", s.Name, s.TempoBPM, s.Key)
	if s.Kind != "onesound" {
		fmt.Fprintf(&b, "Every loop is %d bars and starts on the one.\n", s.Bars)
	}
	if s.Kind == "layers" {
		b.WriteString("Swap layers on the next bar line: start the new file at the same point in the loop.\n")
	}
	b.WriteString("\n")
	for _, c := range s.Cues {
		fmt.Fprintf(&b, "%3d  %-8s %s\n", c.Number, c.Group, c.File)
	}
	return b.String()
}

func (m *Module) oneSound(ctx context.Context, job *core.JobContext, o Options, set material.Set, ffmpeg, name string, w *kitWriter) error {
	x := set.Sounds[0]
	p, err := material.Decode(ctx, ffmpeg, x.Path, job.TempDir)
	if err != nil {
		return err
	}
	s, err := study(p)
	if err != nil {
		return err
	}
	bpm := o.TempoBPM
	if bpm == 0 {
		bpm = 100
	}
	job.Progress(0.3, "Making drums out of it")
	k := makeKit(s, bpm, max(4, min(16, o.Bars*2)), max(o.Seed, 1))
	w.sheet.TempoBPM, w.sheet.Key, w.sheet.Bars = bpm, k.key, max(4, min(16, o.Bars*2))
	tempo := export.Tempo(bpm)
	for i, n := range hitNames {
		job.Progress(0.4+0.3*float64(i)/float64(len(hitNames)), "Writing the hits")
		if err := w.put(name+" "+n, "hit", "hit", k.hits[n]); err != nil {
			return err
		}
	}
	for _, n := range loopNames {
		if err := w.put(name+" "+tempo+" "+n, n, "loop", k.loops[n]); err != nil {
			return err
		}
	}
	return nil
}

func (m *Module) cut(ctx context.Context, job *core.JobContext, o Options, set material.Set, ffmpeg, name string, w *kitWriter) error {
	set.Sounds = set.Stems()
	if o.TempoBPM > 0 {
		set.BPM = o.TempoBPM
	}
	if err := set.Listen(ctx, job.Scoped(0, 0.5), m.cfg.Work); err != nil {
		return err
	}
	w.sheet.TempoBPM, w.sheet.Key = set.BPM, set.Key
	audio := make([]material.PCM, len(set.Sounds))
	for i, x := range set.Sounds {
		job.Progress(0.5+0.2*float64(i)/float64(len(set.Sounds)), "Reading "+x.Name)
		p, err := material.Decode(ctx, ffmpeg, x.Path, job.TempDir)
		if err != nil {
			return err
		}
		audio[i] = p
	}
	tempo := export.Tempo(set.BPM)
	if o.Kind == "cells" {
		n := 0
		for i, x := range set.Sounds {
			if x.Role == arrange.RoleOneShot {
				n++
				if err := w.put(fmt.Sprintf("%s %02d %s", name, n, x.Name), "hit", "loop", audio[i]); err != nil {
					return err
				}
				continue
			}
			for _, l := range material.Loops(audio[i], x.Track, set.BPM, o.Bars, o.PerPart) {
				n++
				part := partWord(x)
				if err := w.put(fmt.Sprintf("%s %s %02d %s", name, tempo, n, part), part, "loop", l.Audio); err != nil {
					return err
				}
			}
		}
		return nil
	}
	for _, l := range layers(audio, set.Sounds, set.BPM, o.Bars) {
		if err := w.put(name+" "+tempo+" "+l.name, l.name, "loop", l.audio); err != nil {
			return err
		}
	}
	return nil
}

// partWord names a loop by the job it does, in words the other steps read.
func partWord(x material.Sound) string {
	switch x.Role {
	case arrange.RoleDrums:
		return "drums"
	case arrange.RoleBass:
		return "bass"
	case arrange.RoleLeadVocal, arrange.RoleBackingVocal:
		return "vocals"
	case arrange.RoleLead:
		return "lead"
	case arrange.RoleTexture:
		return "pad"
	case arrange.RoleFX:
		return "fx"
	}
	return "music"
}

type layer struct {
	name  string
	audio material.PCM
}

// layers makes three loops of one length from the fullest stretch of a theme:
// what is left when the drums and bass go, then with them held back, then all
// of it. The same bars in each, so a game can swap between them on any bar.
func layers(audio []material.PCM, sounds []material.Sound, bpm float64, bars int) []layer {
	n := int(math.Round(material.BarFrames(bpm) * float64(bars)))
	first := 0
	longest := 0
	for i, x := range sounds {
		longest = max(longest, audio[i].Len())
		if first == 0 && x.Track != nil && x.Track.Grid.FirstMs > 0 {
			first = int(x.Track.Grid.FirstMs / 1000 * material.Rate)
		}
	}
	// the stretch where the most is going on
	best, at := -1.0, first
	for from := first; from == first || from+n <= longest; from += n {
		sum := 0.0
		for _, a := range audio {
			sum += a.Cut(from, n).Level()
		}
		if sum > best {
			best, at = sum, from
		}
	}
	var rhythm, low, rest []material.PCM
	for i, x := range sounds {
		c := audio[i].Cut(at, n)
		switch x.Role {
		case arrange.RoleDrums, arrange.RoleOneShot:
			rhythm = append(rhythm, c)
		case arrange.RoleBass:
			low = append(low, c)
		default:
			rest = append(rest, c)
		}
	}
	sum := func(sets ...[]material.PCM) material.PCM {
		out := silence(n)
		for _, set := range sets {
			for _, p := range set {
				mixAt(out, p, 0, 1)
			}
		}
		return out
	}
	full := sum(rhythm, low, rest)
	var calm, tense, danger material.PCM
	if len(rhythm)+len(low) == 0 || len(rest) == 0 {
		// Only one kind of sound: the three states are three ways of hearing it.
		calm = biquad(biquad(clone(full), "low", 900, 0.7), "low", 900, 0.7).Gain(0.7)
		tense = biquad(biquad(clone(full), "high", 140, 0.7), "low", 4500, 0.7).Gain(0.85)
		danger = clone(full)
		mixAt(danger, biquad(clone(full), "low", 110, 1.1), 0, 0.8)
	} else {
		calm = biquad(sum(rest), "low", 2400, 0.7).Gain(0.8)
		tense = sum(rest)
		mixAt(tense, biquad(sum(rhythm), "high", 3500, 0.8), 0, 0.9)
		mixAt(tense, biquad(sum(low), "low", 400, 0.7), 0, 0.75)
		danger = clone(full)
		mixAt(danger, biquad(sum(rhythm), "low", 130, 1.1), 0, 0.5)
	}
	// one gain for all three, so calm stays quieter than danger
	peak := math.Max(calm.Peak(), math.Max(tense.Peak(), danger.Peak()))
	g := 0.9 / math.Max(peak, 0.05)
	g = math.Min(g, 4)
	return []layer{{"calm", calm.Gain(g).Declick()}, {"tense", tense.Gain(g).Declick()}, {"danger", danger.Gain(g).Declick()}}
}
