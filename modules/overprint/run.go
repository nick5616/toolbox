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
	"toolbox/core/arrange/export"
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
	if err != nil {
		return nil
	}
	return t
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

// runPrint is the pipeline step "Pull a print".
func (m *Module) runPrint(ctx context.Context, job *core.JobContext, o Options) error {
	if len(job.Inputs) == 0 {
		return core.ValidationError("Add at least one song", map[string]string{"inputs": "Add at least one song"})
	}
	doc := NewDocument()
	doc.Seed = max(o.Seed, 1)
	if o.Finish != "" {
		doc.Finish = o.Finish
	}
	doc.Angle = o.Angle
	if o.Keep > 0 {
		doc.Keep = math.Min(1, math.Max(0.05, o.Keep))
	}
	if o.Mutation > 0 {
		doc.Mutation = min(o.Mutation, 100)
	}
	doc, _, notes := AddFiles(doc, job.Inputs, m.origin(ctx))
	for _, n := range notes {
		job.Logf("%s", n)
	}
	batches := m.batches(ctx, doc, nil)
	if len(batches) == 0 {
		return core.ValidationError("None of these files is there any more", nil)
	}
	for i, d := range batches {
		if err := m.cfg.Work.EnsurePrepared(ctx, job.Scoped(0.4*float64(i)/float64(len(batches)), 0.4*float64(i+1)/float64(len(batches))), d); err != nil {
			return err
		}
	}
	doc, _ = SyncGroups(doc, m.look)
	p, err := Pull(doc, m.look, PrintOptions{Seed: doc.Seed, Words: m.words(ctx)})
	if err != nil {
		return err
	}
	job.Logf("%s", p.Reason)
	doc.Prints = []Print{p}
	name := strings.TrimSpace(o.Name)
	if name == "" || name == "{name}" {
		name = p.Name
	}
	job.SetTitle("Printing " + name)
	return m.write(ctx, job, doc, p, name, ExportChoices{Mix: []string{"wav"}, Stems: o.Stems, MIDI: true})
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
	return m.write(ctx, job, *o.Doc, p, name, choices)
}

// write stretches what needs it, renders the print and writes the Library
// folder (SPEC "Export").
func (m *Module) write(ctx context.Context, job *core.JobContext, doc Document, p Print, name string, c ExportChoices) error {
	built := BuildScore(doc, p, m.look)
	if len(built.Missing) > 0 {
		return core.Errorf(core.CodeNotFound, "A sound has moved or been deleted: %s", filepath.Base(built.Missing[0])).
			WithHint("Relink it, then export again")
	}
	if warps := m.cfg.Work.WarpMissing(built.Score); len(warps) > 0 {
		if err := m.cfg.Work.Warp(ctx, job.Scoped(0.4, 0.6), warps); err != nil {
			return err
		}
	}
	in := m.cfg.Work.RenderInput(built.Score)
	in.Tracks = built.Tracks
	ffmpeg := ""
	if m.cfg.Resolve != nil {
		var err error
		if ffmpeg, err = m.cfg.Resolve(ctx, deps.FFmpeg); err != nil {
			return err
		}
	}
	names := map[string]string{}
	for _, g := range doc.Groups {
		names[g.ID] = g.Name
	}
	res, err := export.Run(ctx, job.Scoped(0.6, 0.98), in, m.cfg.Host, ffmpeg, export.Options{
		Dir: job.OutputDir, Name: name, Mix: c.Mix, Stems: c.Stems, SourceStems: c.SourceStems, DryStems: c.DryStems,
		StemFormat: c.StemFormat, MIDI: c.MIDI, Sheet: true, AskUsed: doc.AskUsed, GroupNames: names,
		TargetLUFS: m.hostLoudness(doc),
	})
	if err != nil {
		return err
	}
	for _, pic := range c.Pictures {
		if !m.staged(pic) {
			continue
		}
		to := filepath.Join(res.Dir, export.SafeName(name)+" "+filepath.Base(pic))
		if err := copyFile(pic, to); err != nil {
			return fmt.Errorf("save the picture: %w", err)
		}
		if _, err := job.OutputFrom(to, job.Inputs...); err != nil {
			return err
		}
		_ = os.Remove(pic)
	}
	notes := res.Notes
	for _, b := range res.Breaks {
		notes = append(notes, b.Message)
	}
	return job.SetResult(ExportResult{Dir: res.Dir, Seconds: res.Seconds, LUFS: res.LUFS, TruePeakDB: res.TruePeakDB, Notes: notes})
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
