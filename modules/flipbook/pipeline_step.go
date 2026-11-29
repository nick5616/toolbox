package flipbook

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strconv"
	"strings"

	"toolbox/core"
)

// PrepareStep implements core.Chainable: one job over all the run's pictures
// (every merged item's files, in order), the §6 exporter doing the work.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	files := req.Item.Files
	vars := req.Item.Vars
	if len(req.Items) > 0 {
		files = nil
		for _, it := range req.Items {
			files = append(files, it.Files...)
		}
		vars = req.Items[0].Vars
	}
	var inputs []string
	seen := map[string]bool{}
	for _, f := range files {
		if !seen[f.Path] {
			seen[f.Path] = true
			inputs = append(inputs, f.Path)
		}
	}
	if len(inputs) == 0 {
		return nil, core.ValidationError("There are no pictures to animate", nil)
	}
	if err := core.ValidateFileInputs(inputs, Accepts()); err != nil {
		return nil, err
	}
	// {vars} in the name were expanded by the runner for templates; expand any
	// that remain from the item's variables.
	name, _ := core.ExpandVars(o.Name, vars)
	o.Name = strings.TrimSpace(name)
	if o.Name == "" {
		o.Name = "Stop-motion"
	}
	if err := cleanNameCheck("name", o.Name); err != nil {
		return nil, err
	}
	if o.Overlay != "" {
		if _, err := m.projectDir(ctx, o.Overlay); err != nil {
			return nil, core.ValidationError("The flipbook to lay over the pictures doesn't exist any more", nil)
		}
	}
	return []core.StepJob{{Inputs: inputs, Options: JobOptions{Action: ActionStep, Step: &o}}}, nil
}

// StepOutputs implements core.Chainable: the video or GIF, and the variables
// {frames} and {seconds} from the job's result.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	for _, out := range job.Outputs {
		name := out.Name
		if name == "" {
			name = filepath.Base(out.Path)
		}
		role, label := RoleVideo, "Stop-motion video"
		if strings.EqualFold(filepath.Ext(out.Path), ".gif") {
			role, label = RoleImage, "Stop-motion GIF"
		}
		res.Files = append(res.Files, core.RunFile{Path: out.Path, Name: name, Kind: out.Kind, Role: role, RoleLabel: label, OutputID: out.ID})
	}
	if job.ResultJSON != "" {
		var r exportResult
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err == nil {
			res.Vars["frames"] = strconv.Itoa(r.Frames)
			res.Vars["seconds"] = strconv.FormatFloat(float64(int(r.Seconds*100+0.5))/100, 'f', -1, 64)
		}
	}
	return res, nil
}
