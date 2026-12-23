package overprint

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/core/projectdocs"
	"toolbox/modules/arrangework"
	piece "toolbox/modules/loopkit/material"
)

// Pipeline step "Pull a print": every song goes on one sheet. While a song's
// beat grid is only a guess the step waits in Needs you, with a sheet to
// confirm it on, and carries on once that is done.

var _ core.Chainable = (*Module)(nil)

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

func decodeStep(raw json.RawMessage) (Options, error) {
	o := DefaultOptions()
	if len(raw) == 0 {
		return o, nil
	}
	if err := json.Unmarshal(raw, &o); err != nil {
		return o, core.ValidationError("Invalid options", nil).WithCause(err)
	}
	return o, nil
}

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	var picked []string
	for _, t := range twistsFor(o.Angle, 0) {
		k, _ := twistByID(t.ID)
		picked = append(picked, k.Name)
	}
	name := strings.Join(picked, ", ")
	if name == "" {
		if o.Angle != "" {
			return core.StepInfo{}, core.ValidationError("Pick a twist", nil)
		}
		name = "No twist"
	}
	switch {
	case o.Finish != "" && !slices.Contains([]string{"clean", "club", "hyperpop"}, o.Finish):
		return core.StepInfo{}, core.ValidationError("Pick a finish", nil)
	case o.Mutation < 0 || o.Mutation > 100:
		return core.StepInfo{}, core.ValidationError("Mutation goes from 0 to 100", nil)
	case o.Keep < 0 || o.Keep > 1:
		return core.StepInfo{}, core.ValidationError("Keep goes from 0.05 to 1", nil)
	}
	products := []core.StepProduct{
		{Role: "mix", Label: "Mix", Kind: core.KindAudio, Exts: []string{".wav"}},
		{Role: "unmastered", Label: "Unmastered mix", Kind: core.KindAudio, Exts: []string{".wav"}},
	}
	if o.Stems {
		products = append(products, core.StepProduct{Role: "stem", Label: "Stems", Kind: core.KindAudio, Exts: []string{".wav"}, Many: true})
	}
	products = append(products,
		core.StepProduct{Role: "sheet", Label: "Session sheet", Exts: []string{".json", ".txt"}, Many: true},
		core.StepProduct{Role: "midi", Label: "MIDI", Exts: []string{".mid"}})
	if o.Picture {
		products = append(products, core.StepProduct{Role: "picture", Label: "Print picture", Kind: core.KindImage, Exts: []string{".png"}})
	}
	return core.StepInfo{
		Accepts:  core.Accepts{Extensions: core.AudioExtensions},
		Produces: products,
		Vars: []core.StepVar{
			{Name: "title", Label: "Print name"},
			{Name: "bpm", Label: "Tempo", Type: core.ValueNumber},
			{Name: "key", Label: "Key"},
			{Name: "seconds", Label: "Length in seconds", Type: core.ValueNumber},
			{Name: "story", Label: "What it did"},
		},
		Together:  true,
		Templates: []string{"/name"}, Warnings: []string{}, Secrets: []core.StepSecret{},
		Summary: strings.Join([]string{name, o.Finish, "seed " + strconv.FormatInt(o.Seed, 10)}, " · "),
	}, nil
}

// sheetDoc is a fresh sheet holding the step's files, with its options on it.
func (m *Module) sheetDoc(ctx context.Context, o Options, inputs []string) (Document, []string) {
	doc := NewDocument()
	doc.Seed = max(o.Seed, 1)
	if o.Finish != "" {
		doc.Finish = o.Finish
	}
	doc.Angle = o.Angle
	if o.Keep > 0 {
		doc.Keep = math.Min(1, math.Max(0.05, o.Keep))
	}
	doc.Mutation = max(0, min(o.Mutation, 100))
	doc, _, notes := AddFiles(doc, inputs, m.origin(ctx))
	return doc, notes
}

// unsure are the songs whose beat is only a guess and that nobody has set.
func unsure(doc Document) []string {
	var out []string
	for _, g := range doc.Groups {
		if !g.Grid.Confirmed && g.GridFrom != gridByHand && g.Grid.Problem != "not-4-4" {
			out = append(out, g.Name)
		}
	}
	return out
}

// PrepareStep implements core.Chainable.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	o.Action = "print"
	items := piece.StepItems(req)
	var inputs []string
	vars := map[string]string{}
	for _, it := range items {
		for k, v := range it.Vars {
			vars[k] = v
		}
		for _, f := range it.Files {
			inputs = append(inputs, f.Path)
		}
	}
	if len(inputs) == 0 {
		return nil, core.ValidationError("Add at least one song", nil)
	}
	if m.cfg.Host != nil {
		if err := m.cfg.Host.HostError(); err != nil {
			return nil, err
		}
	}
	if o.Name == "{name}" && len(inputs) > 1 {
		o.Name = piece.PieceName(inputs)
	}
	name, _ := core.ExpandVars(o.Name, vars, core.FileVars(core.RunFile{Path: inputs[0], Name: filepath.Base(inputs[0])}))
	o.Name = strings.TrimSpace(name)
	if o.AskGrid && m.cfg.Work != nil && m.cfg.Store != nil {
		if o.Project, err = m.checkBeats(ctx, req, o, inputs); err != nil {
			return nil, err
		}
	}
	return []core.StepJob{{Inputs: inputs, Options: o}}, nil
}

// checkBeats listens first (as its own background job), then waits for a
// person wherever a beat grid is a guess. It returns the sheet they confirmed
// ("" = there was nothing to ask).
func (m *Module) checkBeats(ctx context.Context, req core.StepRequest, o Options, inputs []string) (string, error) {
	tag := req.RunID
	if len(tag) > 6 {
		tag = tag[len(tag)-6:]
	}
	sheetName := fmt.Sprintf("Check the beat · %s (%s)", strings.TrimSuffix(filepath.Base(inputs[0]), filepath.Ext(inputs[0])), tag)
	docs, err := m.docs.List(ctx)
	if err != nil {
		return "", err
	}
	id := ""
	for _, d := range docs {
		if d.Name == sheetName {
			id = d.ID
		}
	}
	var doc Document
	if id != "" {
		if doc, err = m.document(ctx, id); err != nil {
			return "", err
		}
	} else {
		doc, _ = m.sheetDoc(ctx, o, inputs)
	}
	var missing []arrangework.PrepareData
	for _, b := range m.batches(ctx, doc, nil) {
		if slices.ContainsFunc(b.Files, func(f arrangework.PrepareFile) bool { return m.look(f.Path) == nil }) {
			missing = append(missing, b)
		}
	}
	if len(missing) > 0 {
		if err := m.listenOnce(ctx, req.RunID+"/"+req.StepID, missing); err != nil {
			return "", err
		}
		return "", core.ErrWaiting("Listening to the songs", "")
	}
	doc, _ = SyncGroups(doc, m.look)
	names := unsure(doc)
	if len(names) == 0 {
		return id, nil
	}
	if id == "" {
		info, err := m.docs.Create(ctx, sheetName, doc)
		if err != nil {
			return "", err
		}
		id = info.ID
	}
	return "", core.ErrWaitingForYou(
		"Check the beat of "+quoted(names)+" in Overprint",
		"Open Overprint, the sheet “"+sheetName+"”, and confirm each grid in Register. Or turn off “Ask about unsure beats” on this step.")
}

func quoted(names []string) string {
	for i := range names {
		names[i] = "“" + names[i] + "”"
	}
	return strings.Join(names, " and ")
}

// listenOnce queues the listening for a cell once; a failure comes back so the
// step stops and says why, not loops.
func (m *Module) listenOnce(ctx context.Context, cell string, batches []arrangework.PrepareData) error {
	m.listenMu.Lock()
	defer m.listenMu.Unlock()
	if ids, ok := m.listening[cell]; ok {
		for _, id := range ids {
			j, err := m.cfg.Jobs.Get(ctx, id)
			if err != nil || j.Status == core.JobDone {
				continue
			}
			if j.Status == core.JobFailed || j.Status == core.JobCancelled {
				delete(m.listening, cell)
				msg := "Couldn't listen to the songs"
				if j.Error != "" {
					msg = j.Error
				}
				return core.Errorf(core.CodeToolFailed, "%s", msg)
			}
			return nil // still working
		}
		delete(m.listening, cell) // all done but still not cached: ask again
	}
	var ids []string
	for _, b := range batches {
		var files []string
		for _, f := range b.Files {
			files = append(files, f.Path)
		}
		jobs, err := m.cfg.Work.Submit(files, arrangework.ActionPrepare, b)
		if err != nil {
			return err
		}
		for _, j := range jobs {
			ids = append(ids, j.ID)
		}
	}
	if m.listening == nil {
		m.listening = map[string][]string{}
	}
	m.listening[cell] = ids
	return nil
}

// StepSummary is the job's result: what was made and what each file is.
type StepSummary struct {
	ExportResult
	Title   string            `json:"title"`
	BPM     float64           `json:"bpm"`
	Key     string            `json:"key"`
	Story   string            `json:"story"`
	Project string            `json:"project"`
	Roles   map[string]string `json:"roles"` // output path → role
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	var r StepSummary
	if job.ResultJSON != "" {
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
			return res, core.Errorf(core.CodeInternal, "Couldn't read what Overprint made").WithCause(err)
		}
	}
	labels := map[string]string{"mix": "Mix", "unmastered": "Unmastered mix", "stem": "Stem", "sheet": "Session sheet", "midi": "MIDI", "picture": "Picture"}
	for _, o := range job.Outputs {
		role, ok := r.Roles[o.Path]
		if !ok {
			role = "mix"
		}
		res.Files = append(res.Files, core.RunFile{Path: o.Path, Name: o.Name, Kind: o.Kind, OutputID: o.ID, Role: role, RoleLabel: labels[role]})
	}
	res.Vars["title"], res.Vars["key"], res.Vars["story"] = r.Title, r.Key, r.Story
	res.Vars["bpm"] = strconv.FormatFloat(r.BPM, 'f', -1, 64)
	res.Vars["seconds"] = strconv.FormatFloat(r.Seconds, 'f', 0, 64)
	return res, nil
}

var kindRoles = map[string]string{
	export.KindMix: "mix", export.KindUnmastered: "unmastered", export.KindStem: "stem",
	export.KindSheet: "sheet", export.KindMIDI: "midi",
}

// runPrint is the job behind "Pull a print".
func (m *Module) runPrint(ctx context.Context, job *core.JobContext, o Options) error {
	if len(job.Inputs) == 0 {
		return core.ValidationError("Add at least one song", map[string]string{"inputs": "Add at least one song"})
	}
	var doc Document
	var err error
	if o.Project != "" {
		if doc, err = m.document(ctx, o.Project); err != nil {
			return err
		}
	} else {
		var notes []string
		doc, notes = m.sheetDoc(ctx, o, job.Inputs)
		for _, n := range notes {
			job.Logf("%s", n)
		}
	}
	batches := m.batches(ctx, doc, nil)
	if len(batches) == 0 {
		return core.ValidationError("None of these files is there any more", nil)
	}
	for i, d := range batches {
		if err := m.cfg.Work.EnsurePrepared(ctx, job.Scoped(0.3*float64(i)/float64(len(batches)), 0.3*float64(i+1)/float64(len(batches))), d); err != nil {
			return err
		}
	}
	doc, _ = SyncGroups(doc, m.look)
	p, err := Pull(doc, m.look, PrintOptions{Seed: doc.Seed, Words: m.words(ctx)})
	if err != nil {
		return err
	}
	job.Logf("%s", p.Reason)
	doc.Prints = append(doc.Prints, p)
	name := strings.TrimSpace(o.Name)
	if name == "" || name == "{name}" {
		name = p.Name
	}
	job.SetTitle("Printing " + name)

	sum := StepSummary{Title: name, BPM: p.BPM, Key: p.Key, Story: p.Reason, Roles: map[string]string{}}
	if m.cfg.Store != nil {
		if o.Project != "" {
			if _, err := m.docs.Save(ctx, o.Project, name, doc); err != nil {
				return err
			}
			sum.Project = o.Project
		} else {
			info, err := m.docs.Create(ctx, name, doc)
			if err != nil {
				return err
			}
			sum.Project = info.ID
		}
	}
	res, files, err := m.write(ctx, job.Scoped(0.3, 0.95), doc, p, name, ExportChoices{Mix: []string{"wav"}, Stems: o.Stems, MIDI: true})
	if err != nil {
		return err
	}
	sum.ExportResult = res
	for _, f := range files {
		sum.Roles[f.Path] = kindRoles[f.Kind]
	}
	if o.Picture {
		path := filepath.Join(res.Dir, export.SafeName(name)+" print.png")
		if err := writePrintPicture(path, name, doc, p, m.lookAll(doc)); err != nil {
			return err
		}
		if _, err := job.OutputFrom(path, job.Inputs...); err != nil {
			return err
		}
		sum.Roles[path] = "picture"
	}
	return job.SetResult(sum)
}

// document loads a saved sheet.
func (m *Module) document(ctx context.Context, id string) (Document, error) {
	return projectdocs.Get[Document](ctx, m.docs, id)
}

// lookAll is every heard file of a sheet by track ID.
func (m *Module) lookAll(doc Document) map[string]*arrange.Track {
	out := map[string]*arrange.Track{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			if tr := m.look(t.Path); tr != nil {
				out[t.ID] = tr
			}
		}
	}
	return out
}
