package picks

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"toolbox/core"
	"toolbox/core/projectdocs"
)

// stepFiles are the pictures the step was handed, in order, once each.
func stepFiles(req core.StepRequest) []string {
	items := req.Items
	if len(items) == 0 {
		items = []core.StepItem{req.Item}
	}
	seen := map[string]bool{}
	out := []string{}
	for _, it := range items {
		for _, f := range it.Files {
			if !seen[f.Path] {
				seen[f.Path] = true
				out = append(out, f.Path)
			}
		}
	}
	return out
}

func linkKey(l PipelineLink) string { return fmt.Sprintf("%s|%s|%d", l.RunID, l.StepID, l.Item) }

// findLinked returns the session made for this cell.
func (m *Module) findLinked(ctx context.Context, l PipelineLink) (string, Doc, bool) {
	if v, ok := m.links.Load(linkKey(l)); ok {
		id := v.(string)
		if d, err := projectdocs.Get[Doc](ctx, m.docs, id); err == nil && d.Link != nil && *d.Link == l {
			d.Normalize()
			return id, d, true
		}
		m.links.Delete(linkKey(l))
	}
	infos, err := m.docs.List(ctx)
	if err != nil {
		return "", Doc{}, false
	}
	for _, info := range infos {
		d, err := projectdocs.Get[Doc](ctx, m.docs, info.ID)
		if err == nil && d.Link != nil && *d.Link == l {
			d.Normalize()
			m.links.Store(linkKey(l), info.ID)
			return info.ID, d, true
		}
	}
	return "", Doc{}, false
}

// PrepareStep implements core.Chainable.
//
// Ask: the first call makes a session linked to the cell (Doc.Link) and
// returns core.ErrWaiting("Pick {target} in Picks", ...); later calls find it
// by its link and wait until Doc.Done, then return the export job.
// Suggest: makes the session, waits for its analysis (ErrWaiting), applies
// the suggestion as picks and returns the export job.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	link := PipelineLink{RunID: req.RunID, StepID: req.StepID, Item: 0}
	id, doc, ok := m.findLinked(ctx, link)
	if !ok {
		files := stepFiles(req)
		if len(files) == 0 {
			return nil, core.ValidationError("Picks needs pictures to choose from", nil)
		}
		started := time.Now()
		if req.Started > 0 {
			started = time.UnixMilli(req.Started)
		}
		vars := map[string]string{}
		if len(req.Items) > 0 {
			vars = req.Items[0].Vars
		} else if req.Item.Vars != nil {
			vars = req.Item.Vars
		}
		name, _ := core.ExpandVars(o.Name, vars, map[string]string{
			"pipeline": req.Pipeline, "date": started.Format("2006-01-02"),
		})
		if oneLine(name) == "" {
			name = "Picks"
		}
		info, err := m.create(ctx, name, files, o.Target, &link, m.jobs)
		if info.ID == "" {
			return nil, err
		}
		if err != nil {
			// The session exists; only its analysis failed to start.
			return nil, fmt.Errorf("start the picture analysis: %w", err)
		}
		id = info.ID
		m.links.Store(linkKey(link), id)
		doc, err = projectdocs.Get[Doc](ctx, m.docs, id)
		if err != nil {
			return nil, err
		}
		doc.Normalize()
	}

	if !doc.Done {
		switch o.Mode {
		case StepSuggest:
			if doc.Analyzed == 0 {
				return nil, core.ErrWaiting("Analysing the pictures", "Picks is looking at the pictures first")
			}
			doc, _, err = m.update(ctx, id, func(d *Doc) error {
				suggest(d)
				for i := range d.Items {
					if d.Items[i].State == StateSuggested {
						d.Items[i].State = StatePicked
					}
				}
				d.Done = true
				return nil
			})
			if err != nil {
				return nil, err
			}
		default:
			return nil, core.ErrWaitingForYou(fmt.Sprintf("Pick %d in Picks", doc.Target), "Open Picks, choose, then press Done")
		}
	}
	if len(doc.Picked()) == 0 {
		return nil, core.ValidationError("No pictures were picked", nil)
	}
	return []core.StepJob{{Inputs: []string{}, Options: ExportOptions{ProjectID: id, List: true, Sheet: o.Sheet, Copies: o.Copies}}}, nil
}

// StepOutputs implements core.Chainable: the picked pictures (copies when
// exported, else the originals passed through), the list and the sheet.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	var r ExportResult
	if job.ResultJSON == "" || json.Unmarshal([]byte(job.ResultJSON), &r) != nil {
		return res, core.Errorf(core.CodeInternal, "The picks export returned no result")
	}
	outID := map[string]string{}
	for _, out := range job.Outputs {
		outID[out.Path] = out.ID
	}
	useCopies := len(r.Copies) > 0 && len(r.Copies) == len(r.Picked)
	for k, orig := range r.Picked {
		p, id := orig, ""
		if useCopies {
			p = r.Copies[k]
			id = outID[p]
		}
		res.Files = append(res.Files, core.RunFile{Path: p, Name: filepath.Base(p), Kind: core.KindImage,
			Role: RolePicked, RoleLabel: "Picked picture", OutputID: id})
	}
	if r.List != "" {
		res.Files = append(res.Files, core.RunFile{Path: r.List, Name: filepath.Base(r.List), Kind: core.KindDocument,
			Role: RoleList, RoleLabel: "Picks list", OutputID: outID[r.List]})
	}
	if r.Sheet != "" {
		res.Files = append(res.Files, core.RunFile{Path: r.Sheet, Name: filepath.Base(r.Sheet), Kind: core.KindDocument,
			Role: RoleSheet, RoleLabel: "Picks sheet", OutputID: outID[r.Sheet]})
	}
	text := r.Text
	if text == "" && r.List != "" { // a huge session leaves the text out of the result
		if b, err := os.ReadFile(r.List); err == nil {
			text = string(b)
		}
	}
	res.Vars["picked_count"] = fmt.Sprint(r.Count)
	res.Vars["list"], _ = core.CapVar(text)
	return res, nil
}
