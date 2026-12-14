package notes

import (
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/core/pipeline"
)

func TestBothStepsAreInTheCatalogue(t *testing.T) {
	e := newEnv(t)
	runner := pipeline.New(pipeline.Config{Reg: e.reg})
	steps := map[string]core.StepType{}
	for _, st := range runner.Catalog() {
		steps[st.ID] = st
	}
	for id, name := range map[string]string{ModuleID: "Append to note", MakeModuleID: "Make a note from template"} {
		st, ok := steps[id]
		if !ok || !st.Auto || st.Name != name || st.ModuleID != JobModuleID {
			t.Errorf("%s = %+v (%v)", id, st, ok)
			continue
		}
		check := runner.Describe(core.Pipeline{Name: "proof", Steps: []core.PipelineStep{{
			ID: "aaaaaaaa", Type: id, From: pipeline.FromInput, OptionsJSON: st.DefaultsJSON,
		}}})
		for _, p := range check.Steps[0].Problems {
			if strings.Contains(p, "isn't available") || strings.Contains(p, "can't run on its own") {
				t.Errorf("%s: %s", id, p)
			}
		}
	}
	if _, ok := steps[JobModuleID]; ok {
		t.Error("the hidden job module must not be a step")
	}
}
