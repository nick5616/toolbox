package overprint

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/als"
	"toolbox/core/arrange/export"
	"toolbox/core/arrange/render"
	"toolbox/core/deps"
	"toolbox/modules/arrangework"
)

// run dispatches the module's jobs.
func (m *Module) run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[Options](job)
	if err != nil {
		return err
	}
	if m.cfg.Work == nil || m.cfg.Host == nil {
		return core.Errorf(core.CodeInternal, "Overprint isn't set up")
	}
	switch o.Action {
	case "export":
		return m.runExport(ctx, job, o)
	case "lanes":
		return m.runLanes(ctx, job, o)
	case "clip":
		return m.runClip(ctx, job, o)
	case "", "print":
		return m.runPrint(ctx, job, o)
	}
	return core.ValidationError(fmt.Sprintf("Unknown action %q", o.Action), nil)
}

// look reads the cache of prepared sounds.
func (m *Module) look(path string) *arrange.Track {
	if m.cfg.Work == nil {
		return nil
	}
	t, err := m.cfg.Work.Tracks().Track(path)
	if err != nil || t == nil {
		return nil
	}
	return m.withWords(path, t)
}

// withWords puts a voice's words with it, once they have been read.
func (m *Module) withWords(path string, t *arrange.Track) *arrange.Track {
	if len(t.Phrases) == 0 {
		return t
	}
	got, ok := m.sung.Load(path)
	if !ok {
		if w, read := m.cfg.Work.Sung(path); read {
			got, ok = w, true
			m.sung.Store(path, w)
		}
	}
	if !ok {
		return t
	}
	out := *t
	out.Sung, _ = got.([]arrange.Word)
	return &out
}

// batches are the listening jobs a sheet's groups need: one per song, its stems
// heard together. A song with only a voice takes its original along, so it can
// borrow that grid.
func (m *Module) batches(ctx context.Context, doc Document, ids []string) []arrangework.PrepareData {
	origin := m.origin(ctx)
	var out []arrangework.PrepareData
	for _, g := range doc.Groups {
		if len(ids) > 0 && !slices.Contains(ids, g.ID) {
			continue
		}
		d := arrangework.PrepareData{Group: true}
		for _, t := range g.Tracks {
			if _, err := os.Stat(t.Path); err == nil {
				d.Files = append(d.Files, arrangework.PrepareFile{Path: t.Path, Role: t.Role})
			}
		}
		if VocalsOnly(g) && len(d.Files) > 0 {
			if o := origin(d.Files[0].Path); o != "" {
				if _, err := os.Stat(o); err == nil {
					d.Files = append(d.Files, arrangework.PrepareFile{Path: o, Role: arrange.RoleFullMix})
				}
			}
		}
		if len(d.Files) > 0 {
			out = append(out, d)
		}
	}
	return out
}

func (m *Module) runExport(ctx context.Context, job *core.JobContext, o Options) error {
	if o.Doc == nil {
		return core.ValidationError("There's nothing to export", nil)
	}
	i := slices.IndexFunc(o.Doc.Prints, func(p Print) bool { return p.ID == o.Print })
	if i < 0 {
		return core.ValidationError("That print is gone", nil)
	}
	p := o.Doc.Prints[i]
	choices := ExportChoices{Mix: []string{"wav"}, Stems: true}
	if o.Export != nil {
		choices = *o.Export
	}
	name := strings.TrimSpace(o.Name)
	if name == "" {
		name = p.Name
	}
	job.SetTitle("Printing " + name)
	res, _, err := m.write(ctx, job, *o.Doc, p, name, choices)
	if err != nil {
		return err
	}
	return job.SetResult(res)
}

// write stretches what needs it, renders the print and writes the Library
// folder (SPEC "Export").
func (m *Module) write(ctx context.Context, job *core.JobContext, doc Document, p Print, name string, c ExportChoices) (ExportResult, []export.File, error) {
	var none ExportResult
	built := BuildScore(doc, p, m.look)
	if len(built.Missing) > 0 {
		return none, nil, core.Errorf(core.CodeNotFound, "A sound has moved or been deleted: %s", filepath.Base(built.Missing[0])).
			WithHint("Relink it, then export again")
	}
	if warps := m.warps(p, built.Score); len(warps) > 0 {
		if err := m.cfg.Work.Warp(ctx, job.Scoped(0.4, 0.6), warps); err != nil {
			return none, nil, err
		}
	}
	in := m.input(p, built)
	ffmpeg := ""
	if m.cfg.Resolve != nil {
		var err error
		if ffmpeg, err = m.cfg.Resolve(ctx, deps.FFmpeg); err != nil {
			return none, nil, err
		}
	}
	names := map[string]string{}
	for _, g := range doc.Groups {
		names[g.ID] = g.Name
	}
	end := 0.98
	if c.Ableton {
		end = 0.9
	}
	songs, hosts := trackList(doc, p)
	res, err := export.Run(ctx, job.Scoped(0.6, end), in, m.cfg.Host, ffmpeg, export.Options{
		Dir: job.OutputDir, Name: name, Mix: c.Mix, Stems: c.Stems, SourceStems: c.SourceStems, DryStems: c.DryStems,
		StemFormat: c.StemFormat, MIDI: c.MIDI, Sheet: true, AskUsed: doc.AskUsed, GroupNames: names,
		TargetLUFS: m.hostLoudness(doc), Songs: songs, Hosts: hosts,
	})
	if err != nil {
		return none, nil, err
	}
	if c.Ableton {
		// The project is a bonus: the export is already written and stays written.
		set, err := m.ableton(ctx, job.Scoped(0.9, 1), doc, p, name, job.OutputDir, res.Lanes)
		if err != nil {
			res.Notes = append(res.Notes, "No Ableton project: "+err.Error())
		} else {
			if _, err := job.OutputFrom(set.Set, job.Inputs...); err != nil {
				return none, nil, err
			}
			res.Files = append(res.Files, export.File{Path: set.Set, Kind: als.KindSet, Name: "Ableton project"})
			res.Notes = append(res.Notes, "Ableton project: “"+filepath.Base(set.Dir)+"”, beside the export folder.")
		}
	}
	for _, pic := range c.Pictures {
		if !m.staged(pic) {
			continue
		}
		to := filepath.Join(res.Dir, export.SafeName(name)+" "+filepath.Base(pic))
		if err := copyFile(pic, to); err != nil {
			return none, nil, fmt.Errorf("save the picture: %w", err)
		}
		if _, err := job.OutputFrom(to, job.Inputs...); err != nil {
			return none, nil, err
		}
		_ = os.Remove(pic)
	}
	notes := res.Notes
	for _, b := range res.Breaks {
		notes = append(notes, b.Message)
	}
	return ExportResult{Dir: res.Dir, Seconds: res.Seconds, LUFS: res.LUFS, TruePeakDB: res.TruePeakDB, Notes: notes}, res.Files, nil
}

// runLanes writes some lanes of a print to one WAV, through the same mixer and
// ceiling they are heard through.
func (m *Module) runLanes(ctx context.Context, job *core.JobContext, o Options) error {
	if o.Doc == nil {
		return core.ValidationError("There's nothing to export", nil)
	}
	i := slices.IndexFunc(o.Doc.Prints, func(p Print) bool { return p.ID == o.Print })
	if i < 0 {
		return core.ValidationError("That print is gone", nil)
	}
	name := strings.TrimSpace(o.Name)
	if name == "" {
		name = laneName(*o.Doc, o.Lanes)
	}
	job.SetTitle("Exporting " + name)
	p := o.Doc.Prints[i]
	built := BuildScore(*o.Doc, p, m.look)
	if len(built.Missing) > 0 {
		return core.Errorf(core.CodeNotFound, "A sound has moved or been deleted: %s", filepath.Base(built.Missing[0])).
			WithHint("Relink it, then export again")
	}
	only := built.Score
	only.Blocks, only.Sources = nil, nil
	for _, b := range built.Score.Blocks {
		if slices.Contains(o.Lanes, b.Source) {
			only.Blocks = append(only.Blocks, b)
		}
	}
	for _, s := range built.Score.Sources {
		if slices.Contains(o.Lanes, s.ID) {
			only.Sources = append(only.Sources, s)
		}
	}
	if len(only.Blocks) == 0 {
		return core.ValidationError("Those tracks play nothing on this print", nil)
	}
	if warps := m.warps(p, only); len(warps) > 0 {
		if err := m.cfg.Work.Warp(ctx, job.Scoped(0, 0.5), warps); err != nil {
			return err
		}
	}
	in := withTempos(m.cfg.Work, p, only, built)
	in.Mix = true
	res, err := render.Build(in)
	if err != nil {
		return err
	}
	res.Plan.Master = masterFor(only.Finish, p.Seed)
	if err := m.cfg.Host.HostError(); err != nil {
		return err
	}
	out, err := m.cfg.Host.RenderSound(ctx, job.Scoped(0.5, 0.95), res.Plan)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(job.OutputDir, 0o755); err != nil {
		return core.ValidationError("The Library folder can't be written to", nil).WithCause(err)
	}
	stem := filepath.Join(job.OutputDir, export.SafeName(name)+" "+export.Tempo(only.TempoBPM))
	to := stem + ".wav"
	for n := 2; ; n++ {
		if _, err := os.Stat(to); err != nil {
			break
		}
		to = fmt.Sprintf("%s (%d).wav", stem, n)
	}
	if err := copyFile(out.Mix, to); err != nil {
		return fmt.Errorf("save the export: %w", err)
	}
	if _, err := job.OutputFrom(to, job.Inputs...); err != nil {
		return err
	}
	return job.SetResult(ExportResult{Dir: job.OutputDir, Seconds: out.Seconds, Notes: []string{}})
}

// ExportResult is the export job's result.
type ExportResult struct {
	Dir        string   `json:"dir"`
	Seconds    float64  `json:"seconds"`
	LUFS       float64  `json:"lufs"`
	TruePeakDB float64  `json:"truePeakDb"`
	Notes      []string `json:"notes"`
}

// hostLoudness is the host song's level (0 = the finish's own).
func (m *Module) hostLoudness(doc Document) float64 {
	for _, g := range doc.Groups {
		if g.ID != doc.HostID {
			continue
		}
		for _, t := range g.Tracks {
			if tr := m.look(t.Path); tr != nil && (t.Role == arrange.RoleFullMix) && tr.Loudness < 0 {
				return math.Max(-18, math.Min(-8, tr.Loudness))
			}
		}
	}
	return 0
}

func copyFile(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(to)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// ---------- pictures the window draws ----------

const maxPicture = 40 << 20

func (m *Module) stageDir() string { return filepath.Join(m.cfg.StateDir, "overprint-stage") }

// staged reports whether a path is one of our own staged pictures.
func (m *Module) staged(path string) bool {
	rel, err := filepath.Rel(m.stageDir(), path)
	return err == nil && !strings.HasPrefix(rel, "..") && filepath.Ext(path) == ".png"
}

// stage keeps a PNG the window drew until an export takes it. kind is "print"
// or "cover".
func (m *Module) stage(kind, data string) (string, error) {
	if kind != "print" && kind != "cover" {
		return "", core.ValidationError("Unknown picture", nil)
	}
	if len(data) > maxPicture {
		return "", core.ValidationError("That picture is too large", nil)
	}
	b, err := base64.StdEncoding.DecodeString(data)
	if err != nil || len(b) < 24 || binary.BigEndian.Uint32(b) != 0x89504e47 {
		return "", core.ValidationError("That isn't a PNG", nil)
	}
	if err := os.MkdirAll(m.stageDir(), 0o755); err != nil {
		return "", fmt.Errorf("stage picture: %w", err)
	}
	dir, err := os.MkdirTemp(m.stageDir(), "p-*")
	if err != nil {
		return "", fmt.Errorf("stage picture: %w", err)
	}
	p := filepath.Join(dir, kind+".png")
	if err := os.WriteFile(p, b, 0o644); err != nil {
		return "", fmt.Errorf("stage picture: %w", err)
	}
	return p, nil
}
