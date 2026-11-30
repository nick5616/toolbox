package pipelines

import (
	"slices"
	"testing"

	"toolbox/core"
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
