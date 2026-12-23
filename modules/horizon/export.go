package horizon

import (
	"context"
	"fmt"
	"os"
	"path/filepath"

	"toolbox/core"
	"toolbox/core/arrange"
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
	return s.m.submit(partPaths(d), Options{Action: "export", Project: id, Export: &c})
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
	in := m.cfg.Work.RenderInput(score)
	if err := m.grow(ctx, job.Scoped(0, 0.2), in, ffmpeg); err != nil {
		return none, err
	}
	rest := job.Scoped(0.2, 1)
	return export.Run(ctx, rest, m.cfg.Work.RenderInput(score), &apart{AudioHost: m.cfg.Host}, ffmpeg, export.Options{
		Dir: dir, Name: name, Mix: c.Mix, Stems: c.Stems, SourceStems: c.SourceStems, DryStems: c.DryStems,
		StemFormat: c.StemFormat, MIDI: c.MIDI, Sheet: c.Sheet, AskUsed: d.AskUsed,
	})
}

// apart gives every render of a job its own folder. A host names its stem files
// by lane, so the dry render would otherwise write over the wet one, and the
// "with effects" stems and mixes would come out dry.
type apart struct {
	arrange.AudioHost
	n int
}

func (a *apart) RenderSound(ctx context.Context, job *core.JobContext, plan arrange.SoundPlan) (arrange.SoundResult, error) {
	own := *job
	a.n++
	own.TempDir = filepath.Join(job.TempDir, fmt.Sprintf("render-%d", a.n))
	if err := os.MkdirAll(own.TempDir, 0o700); err != nil {
		return arrange.SoundResult{}, fmt.Errorf("create render folder: %w", err)
	}
	return a.AudioHost.RenderSound(ctx, &own, plan)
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
