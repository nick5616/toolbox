package pipelines

import (
	"context"
	"encoding/json"
	"slices"
	"testing"

	"toolbox/core"
	"toolbox/core/outside"
	outsidefiles "toolbox/outside"
)

func TestSessionToHighlightsNeedsCHAOS(t *testing.T) {
	has := func(ts []core.PipelineTemplate) bool {
		return slices.ContainsFunc(ts, func(t core.PipelineTemplate) bool { return t.ID == TplSessionHighlights })
	}
	if has(templatesFor([]core.StepType{{ID: "picks"}})) {
		t.Fatal("offered without CHAOS")
	}
	if !has(templatesFor([]core.StepType{{ID: chaosModuleID}})) {
		t.Fatal("not offered with CHAOS")
	}
	if has(Templates()) {
		t.Fatal("the built-in list must not hold outside templates (tests describe it without them)")
	}
	p, err := FromTemplate(TplSessionHighlights, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Steps) != 3 || p.Steps[0].Type != chaosModuleID || p.Steps[0].From != "input" || p.Steps[2].From != p.Steps[0].ID || p.Watch.Enabled {
		t.Fatalf("pipeline: %+v", p)
	}
}

// chaosStep stands in for the CHAOS outside tool: its catalogue manifest's
// descriptor and step shape (outside tools register only at runtime).
type chaosStep struct{ m outside.Manifest }

func (c chaosStep) Descriptor() core.Descriptor                 { return c.m.Descriptor(`C:\CHAOS`) }
func (c chaosStep) Validate([]string, json.RawMessage) error    { return nil }
func (c chaosStep) Run(context.Context, *core.JobContext) error { return nil }
func (c chaosStep) StepDefaults() any                           { return c.m.Defaults() }
func (c chaosStep) DescribeStep(json.RawMessage) (core.StepInfo, error) {
	return core.StepInfo{Accepts: core.Accepts{Extensions: c.m.Accepts.Extensions}, Produces: c.m.Produces, Vars: c.m.Vars,
		Together: true, Secrets: []core.StepSecret{}, Templates: []string{}, Warnings: []string{}}, nil
}
func (c chaosStep) PrepareStep(context.Context, core.StepRequest) ([]core.StepJob, error) {
	return nil, nil
}
func (c chaosStep) StepOutputs(core.Job) (core.StepResult, error) { return core.StepResult{}, nil }

func TestCHAOSTemplatesDescribe(t *testing.T) {
	var m outside.Manifest
	for _, e := range outsidefiles.Catalog() {
		if e.Name == "chaos" {
			var err error
			if m, err = outside.Parse(e.Manifest); err != nil {
				t.Fatal(err)
			}
		}
	}
	runner := realRunner(t, chaosStep{m})
	ts := templatesFor(runner.Catalog())
	for _, id := range []string{TplSessionHighlights, TplChaosReels} {
		i := slices.IndexFunc(ts, func(t core.PipelineTemplate) bool { return t.ID == id })
		if i < 0 {
			t.Fatalf("%s isn't offered with CHAOS registered", id)
		}
		check := runner.Describe(ts[i].Pipeline)
		for _, p := range check.Problems {
			t.Errorf("%s: %s", id, p)
		}
		for k, sc := range check.Steps {
			for _, p := range sc.Problems {
				t.Errorf("%s step %d: %s", id, k+1, p)
			}
		}
	}
}
