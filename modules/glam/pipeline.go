package glam

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"toolbox/core"
	"toolbox/core/viz"
)

// Pipeline step "Give photos a Glam look" (SPEC §9): one job per photo, role
// "glammed". With Mix on, each photo gets its own look from the main window's
// mixer (seed + the item's index); the step waits while no window can render.

var _ core.Chainable = (*Module)(nil)

// RoleGlammed is the role of the step's outputs.
const RoleGlammed = "glammed"

// CollectionsVar is the optional run parameter (a comma-separated list of
// collection ids) that overrides StepOptions.MixCollections. A run parameter
// can't fill a list option, so the step reads the variable itself.
const CollectionsVar = "collections"

var collectionRe = regexp.MustCompile(`^[a-z0-9-]{1,32}$`)

func decodeStep(raw json.RawMessage) (StepOptions, error) {
	o := DefaultStepOptions()
	if len(bytes.TrimSpace(raw)) == 0 {
		return o, nil
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&o); err != nil {
		return o, core.ValidationError("Invalid options", nil).WithCause(fmt.Errorf("decode options: %w", err))
	}
	if o.MixCollections == nil {
		o.MixCollections = []string{}
	}
	return o, nil
}

func checkStep(o StepOptions) error {
	bad := func(field, msg string) error { return core.ValidationError(msg, map[string]string{field: msg}) }
	if o.Amount < 0 || o.Amount > MaxAmount {
		return bad("amount", "Amount goes from 0 to 150 %")
	}
	if o.Faces != "all" && o.Faces != "largest" {
		return bad("faces", "Pick all faces or the largest")
	}
	if !slices.Contains([]string{"same", "jpg", "png", "webp"}, o.Format) {
		return bad("format", "Pick JPEG, PNG, WebP or the photo's own format")
	}
	if o.Move && (o.MoveSeconds < 2 || o.MoveSeconds > 10) {
		return bad("moveSeconds", "A moving photo lasts 2 to 10 seconds")
	}
	if len(o.MixCollections) > 24 {
		return bad("mixCollections", "Too many collections")
	}
	for _, c := range o.MixCollections {
		if !collectionRe.MatchString(c) {
			return bad("mixCollections", "Unknown collection")
		}
	}
	if o.Mix {
		return nil
	}
	if strings.TrimSpace(o.LookJSON) == "" {
		return bad("look", "Pick a look")
	}
	return CheckLook(o.LookJSON)
}

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultStepOptions() }

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	if err := checkStep(o); err != nil {
		return core.StepInfo{}, err
	}
	summary := "A different mixed look for each photo"
	if !o.Mix {
		name := LookName(o.LookJSON)
		if name == "" {
			name = "chosen look"
		}
		summary = "Look: " + name
	}
	if o.Move {
		summary += fmt.Sprintf(" · %d s loop", o.MoveSeconds)
	}
	prods := []core.StepProduct{{Role: RoleGlammed, Label: "Glam photo", Kind: core.KindImage, Exts: []string{".jpg", ".png", ".webp"}}}
	if o.Move {
		prods = []core.StepProduct{{Role: RoleGlammed, Label: "Moving Glam photo", Kind: core.KindVideo, Exts: []string{".mp4"}}}
	}
	warnings := []string{}
	if !m.ModelPresent(ModelPreset) && m.ModelDir() != "" {
		warnings = append(warnings, "Install the Glam pack from Settings → Tool packs")
	}
	return core.StepInfo{
		Accepts:   m.Descriptor().Accepts,
		Produces:  prods,
		Vars:      []core.StepVar{},
		Templates: []string{},
		Warnings:  warnings,
		Summary:   summary,
	}, nil
}

// collectionsFor is the collections a mixed look draws from: the run's
// {collections} parameter when it has one, else the step's.
func collectionsFor(o StepOptions, vars map[string]string) []string {
	if v := strings.TrimSpace(vars[CollectionsVar]); v != "" {
		var out []string
		for _, c := range strings.Split(v, ",") {
			c = strings.ToLower(strings.TrimSpace(c))
			if collectionRe.MatchString(c) && !slices.Contains(out, c) {
				out = append(out, c)
			}
		}
		if len(out) > 0 {
			return out
		}
	}
	return slices.Clone(o.MixCollections)
}

// mixWildness is how adventurous mixed looks are in a step.
const mixWildness = 0.6

// PrepareStep implements core.Chainable: one job per photo. It waits (with the
// usual "Open Toolbox to render" message) while no window can render.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	if err := checkStep(o); err != nil {
		return nil, err
	}
	host := m.host()
	if err := host.WaitForHost(); err != nil {
		return nil, viz.ErrNoHost()
	}
	items := req.Items
	if len(items) == 0 {
		items = []core.StepItem{req.Item}
	}
	jobs := []core.StepJob{}
	for _, it := range items {
		for j, f := range it.Files {
			opts := Options{
				Amount: o.Amount, Seed: o.Seed, Format: o.Format,
				Faces: FacePick{Mode: o.Faces, IDs: []int{}},
			}
			look := o.LookJSON
			if o.Mix {
				look, err = m.mixFor(ctx, host, viz.GlamMixPlan{
					Seed: o.Seed + uint32(it.Index+j), Collections: collectionsFor(o, it.Vars), Wildness: mixWildness,
				})
				if err != nil {
					return nil, err
				}
				opts.Seed = o.Seed + uint32(it.Index+j)
			}
			opts.LookJSON = look
			if o.Move {
				opts.Action = ActionMove
				opts.Move = &Move{Seconds: o.MoveSeconds}
			}
			jobs = append(jobs, core.StepJob{Inputs: []string{f.Path}, Options: opts})
		}
	}
	return jobs, nil
}

// mixFor asks the main window for a mixed look. The reply is the look's JSON;
// it is checked here because it ends up in a job's options.
func (m *Module) mixFor(ctx context.Context, host Host, plan viz.GlamMixPlan) (string, error) {
	if m.cfg.CacheDir == "" {
		return "", core.Errorf(core.CodeInternal, "The look mixer's folder isn't available")
	}
	root := filepath.Join(m.cfg.CacheDir, "mix-tmp")
	if err := os.MkdirAll(root, 0o755); err != nil {
		return "", core.Errorf(core.CodeInternal, "Couldn't prepare the look mixer").WithCause(err)
	}
	dir, err := os.MkdirTemp(root, "m-")
	if err != nil {
		return "", core.Errorf(core.CodeInternal, "Couldn't prepare the look mixer").WithCause(err)
	}
	defer os.RemoveAll(dir)
	job := core.NewJobContext(core.JobContext{ID: "glam-mix-" + strconv.FormatUint(uint64(plan.Seed), 10), ModuleID: ModuleID, TempDir: dir}, core.JobHooks{})
	reply, err := host.MixLook(ctx, job, plan)
	if err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "", err
	}
	reply = strings.TrimSpace(reply)
	if err := CheckLook(reply); err != nil {
		return "", core.Errorf(core.CodeToolFailed, "The look mixer gave something that isn't a look").WithCause(err)
	}
	return reply, nil
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	for _, out := range job.Outputs {
		res.Files = append(res.Files, core.RunFile{Path: out.Path, Role: RoleGlammed, RoleLabel: "Glam"})
	}
	return res, nil
}
