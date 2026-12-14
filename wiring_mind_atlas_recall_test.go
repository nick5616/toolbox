package main

import (
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/core/pipeline"
	"toolbox/modules/atlas"
	"toolbox/modules/chat"
	"toolbox/modules/pipelines"
	"toolbox/modules/recall"
)

// Atlas and Recall are pipeline steps (the same proof as TestEveryToolIsAPipelineStep,
// for the two tools that wire themselves from wiring_mind_*.go), and Recall is a
// variant of Local Chat.
func TestAtlasAndRecallAreSteps(t *testing.T) {
	reg := core.NewRegistry()
	if err := chat.Register(reg, chat.New(chat.Config{})); err != nil {
		t.Fatal(err)
	}
	if err := atlas.Register(reg, atlas.New(atlas.NewBuilder(atlas.Config{}), nil)); err != nil {
		t.Fatal(err)
	}
	if err := recall.Register(reg, recall.New(recall.NewEngine(recall.Config{}))); err != nil {
		t.Fatal(err)
	}
	runner := pipeline.New(pipeline.Config{Reg: reg})
	if _, err := pipelines.Register(reg, pipelines.Config{Runner: runner}); err != nil {
		t.Fatal(err)
	}
	steps := map[string]core.StepType{}
	for _, st := range runner.Catalog() {
		steps[st.ID] = st
	}
	for _, id := range []string{atlas.ModuleID, recall.ModuleID} {
		d, ok := reg.Descriptor(id)
		if !ok {
			t.Fatalf("%s isn't registered", id)
		}
		if d.Category != core.CategoryMind || d.Status != core.StatusReady {
			t.Errorf("%s: category %q status %q", id, d.Category, d.Status)
		}
		st, ok := steps[id]
		if !ok || !st.Auto {
			t.Fatalf("%s isn't an automatic step", id)
		}
		from := pipeline.FromInput
		if id == recall.ModuleID {
			from = pipeline.FromNone
		}
		check := runner.Describe(core.Pipeline{Name: "proof", Steps: []core.PipelineStep{{ID: "aaaaaaaa", Type: id, From: from, OptionsJSON: st.DefaultsJSON}}})
		for _, p := range check.Steps[0].Problems {
			if strings.Contains(p, "isn't available") || strings.Contains(p, "can't run on its own") {
				t.Errorf("%s: %s", id, p)
			}
		}
	}
	if d, _ := reg.Descriptor(recall.ModuleID); d.Base != chat.ModuleID {
		t.Errorf("Recall is a variant of %q, not %q", d.Base, chat.ModuleID)
	}
	if d, _ := reg.Descriptor(atlas.ModuleID); !d.Accepts.Any {
		t.Error("Atlas takes any file (Send to → Atlas is Show in Atlas)")
	}
}
