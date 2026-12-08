package pipelines

import (
	"encoding/json"
	"slices"
	"testing"

	"toolbox/core"
	"toolbox/modules/glam"
)

func TestGlamPartyPack(t *testing.T) {
	var tpl core.PipelineTemplate
	for _, c := range Templates() {
		if c.ID == TplGlamPartyPack {
			tpl = c
		}
	}
	if tpl.ID == "" {
		t.Fatal("template missing")
	}
	if tpl.Pipeline.Name != "Glam party pack" || tpl.Icon != "sparkles" || !slices.Equal(tpl.Packs, []string{"glam"}) || tpl.Group != core.TemplateGroupCool {
		t.Errorf("template = %+v", tpl)
	}
	steps := tpl.Pipeline.Steps
	if len(steps) != 2 || steps[0].Type != glam.ModuleID || steps[0].From != "input" || steps[1].Type != TypeZip || steps[1].From != "glam" || !steps[1].Keep {
		t.Fatalf("steps = %+v", steps)
	}
	if !slices.Equal(steps[1].Filter.Roles, []string{glam.RoleGlammed}) {
		t.Errorf("zip filter = %+v", steps[1].Filter)
	}
	var st glam.StepOptions
	if err := json.Unmarshal([]byte(steps[0].OptionsJSON), &st); err != nil {
		t.Fatal(err)
	}
	if !st.Mix || !slices.Equal(st.MixCollections, []string{"kawaii", "moods", "y2k"}) || st.Move {
		t.Errorf("glam step = %+v", st)
	}
	if len(tpl.Pipeline.Params) != 1 || tpl.Pipeline.Params[0].Name != glam.CollectionsVar || tpl.Pipeline.Params[0].Label != "Collections" {
		t.Errorf("params = %+v", tpl.Pipeline.Params)
	}
	if tpl.Pipeline.Schedule.Enabled {
		t.Error("the schedule must be off")
	}
	// The step describes cleanly against the real module.
	m := glam.New(glam.Config{})
	if _, err := m.DescribeStep(json.RawMessage(steps[0].OptionsJSON)); err != nil {
		t.Errorf("describe: %v", err)
	}
}
