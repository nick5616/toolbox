package horizon

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/als"
	"toolbox/core/arrange/bloom"
	"toolbox/core/arrange/export"
	"toolbox/core/arrange/render"
	"toolbox/core/sidecar"
)

// ExportPiece queues writing a saved piece to <library>/Horizon.
func (s *Service) ExportPiece(id string, c ExportChoice) ([]core.Job, error) {
	d, err := s.Get(id)
	if err != nil {
		return nil, err
	}
	if len(ScoreOf(&d).Blocks) == 0 {
		return nil, core.ValidationError("There's nothing to export yet: drop a sound in first", nil)
	}
	if err := gone(d); err != nil {
		return nil, err
	}
	return s.m.submit(partPaths(d), Options{Action: "export", Project: id, Export: &c})
}

// gone names the sounds the song plays that aren't where they were.
func gone(d Document) error {
	heard := map[string]bool{}
	for _, b := range ScoreOf(&d).Blocks {
		heard[b.Source] = heard[b.Source] || !b.Muted
	}
	var names []string
	for _, p := range d.Parts {
		if _, err := os.Stat(p.Path); heard[p.ID] && errors.Is(err, fs.ErrNotExist) {
			names = append(names, "“"+p.Name+"”")
		}
	}
	if len(names) == 0 {
		return nil
	}
	verb := "has"
	if len(names) > 1 {
		verb = "have"
	}
	return core.Errorf(core.CodeNotFound, "%s %s moved or been deleted. Relink, then export again", strings.Join(names, " and "), verb)
}

func partPaths(d Document) []string {
	out := []string{}
	for _, p := range d.Parts {
		out = append(out, p.Path)
	}
	return out
}

func (m *Module) library() (string, error) {
	if m.cfg.LibraryDir == nil || m.cfg.LibraryDir() == "" {
		return "", core.Errorf(core.CodeInternal, "No library folder is set")
	}
	return filepath.Join(m.cfg.LibraryDir(), OutputSubdir), nil
}

func (m *Module) runExport(ctx context.Context, job *core.JobContext, o Options) error {
	if o.Export == nil {
		return core.ValidationError("Choose what to export", nil)
	}
	p, err := m.docs.Load(ctx, o.Project)
	if err != nil {
		return err
	}
	d, err := m.document(ctx, o.Project)
	if err != nil {
		return err
	}
	job.SetTitle("Exporting " + p.Name)
	res, err := m.export(ctx, job, d, p.Name, *o.Export)
	if err != nil {
		return err
	}
	return job.SetResult(res)
}

// export renders a document, growing any Bloom stages it still needs first, so
// what is written is what the strokes ask for.
func (m *Module) export(ctx context.Context, job *core.JobContext, d Document, name string, c ExportChoice) (export.Result, error) {
	var none export.Result
	if m.cfg.Work == nil {
		return none, core.Errorf(core.CodeInternal, "There's nothing to render with")
	}
	ffmpeg, err := job.Tool("ffmpeg")
	if err != nil {
		return none, err
	}
	dir, err := m.library()
	if err != nil {
		return none, err
	}
	score := ScoreOf(&d)
	levelled(score.Blocks, level8(&d, NewService(m).heard(&d)))
	in := m.cfg.Work.RenderInput(score)
	if err := m.grow(ctx, job.Scoped(0, 0.2), in, ffmpeg); err != nil {
		return none, err
	}
	// Sounds at another tempo or shifted are stretched first, so they keep
	// their pitch. Without Rubber Band they play faster or slower, and the
	// result says so.
	if err := m.cfg.Work.Warp(ctx, job.Scoped(0.2, 0.4), m.cfg.Work.WarpMissing(score)); err != nil {
		if core.AsAppError(err).Code != core.CodeDependencyMissing {
			return none, err
		}
		job.Log(core.StreamStderr, "Rubber Band is missing: "+err.Error())
	}
	rest := job.Scoped(0.4, 1)
	res, err := export.Run(ctx, rest, withChains(m.cfg.Work.RenderInput(score), &d), m.cfg.Host, ffmpeg, export.Options{
		Dir: dir, Name: name, Mix: c.Mix, Stems: c.Stems || c.Ableton, SourceStems: c.SourceStems, DryStems: c.DryStems,
		StemFormat: c.StemFormat, MIDI: c.MIDI, Sheet: c.Sheet, AskUsed: d.AskUsed,
	})
	if err != nil || !c.Ableton {
		return res, err
	}
	// The set is a bonus: the stems are already written and stay written.
	set, err := als.AddToExport(m.cfg.StateDir, res, score)
	if err != nil {
		res.Notes = append(res.Notes, "No Live Set: "+err.Error())
		job.Log(core.StreamStderr, "No Live Set: "+err.Error())
		return res, nil
	}
	if _, err := job.Output(set.Path); err != nil {
		return res, err
	}
	res.Files = append(res.Files, set)
	return res, nil
}

// grow makes the Bloom stages the piece reads and doesn't have yet.
func (m *Module) grow(ctx context.Context, job *core.JobContext, in render.Input, ffmpeg string) error {
	plan, err := render.Build(in)
	if err != nil || len(plan.Missing) == 0 {
		return err
	}
	if _, err := job.Tool(sidecar.DepID); err != nil {
		return err
	}
	roles := map[string]arrange.Role{}
	for _, s := range in.Score.Sources {
		roles[s.Path] = s.Role
	}
	for i, path := range plan.Missing {
		part := job.Scoped(float64(i)/float64(len(plan.Missing)), float64(i+1)/float64(len(plan.Missing)))
		job.Progress(float64(i)/float64(len(plan.Missing)), "Growing "+filepath.Base(path))
		it := arrangeItem(path, roles[path])
		if _, err := bloom.Grow(ctx, m.cfg.Work.Cfg.Engine, m.cfg.Work.Cfg.CacheDir, ffmpeg, path, m.cfg.Work.BloomOptions(it), func(e sidecar.Event) {
			if e.Kind == "progress" {
				part.Progress(e.Pct, e.Msg)
			}
		}); err != nil {
			return err
		}
	}
	return nil
}
