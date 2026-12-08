package viz

import (
	"path/filepath"
	"testing"
)

// Phase 25 §8.4: Glam plans carry their face data and parts map as /media URLs;
// faces and mix requests are single JSON answers.
func TestGlamPlans(t *testing.T) {
	urlFor := func(s string) (string, error) { return "/m/" + filepath.Base(s), nil }

	p := RenderPlan{FPS: 1, Mode: ModeOpaque, Edit: &EditPlan{ProjectJSON: "{}"}, Still: &StillPlan{Format: "png"},
		Glam: &GlamPlan{LookJSON: `{"v":1}`, Amount: 1, Faces: "all", FaceData: "/c/faces.json", Parts: "/c/parts.png"}}
	w, err := buildWorkerPlan(p, urlFor)
	if err != nil {
		t.Fatal(err)
	}
	if w.Kind != "edit" || w.Glam == nil || w.Glam.FaceData != "/m/faces.json" || w.Glam.Parts != "/m/parts.png" {
		t.Fatalf("glam plan %+v", w.Glam)
	}
	if p.Glam.FaceData != "/c/faces.json" {
		t.Error("the caller's plan was changed")
	}
	none := p
	g := *p.Glam
	g.FaceData, g.Parts = "", ""
	none.Glam = &g
	if w, _ = buildWorkerPlan(none, urlFor); w.Glam.FaceData != "" || w.Glam.Parts != "" {
		t.Errorf("no face data should stay empty: %+v", w.Glam)
	}

	f := RenderPlan{FPS: 1, Mode: ModeOpaque, GlamFaces: &GlamFacesPlan{Image: "/c/stage.jpg", MaxFaces: 6}}
	if w, err = buildWorkerPlan(f, urlFor); err != nil || w.Kind != "glam-faces" || w.GlamFaces.Image != "/m/stage.jpg" {
		t.Fatalf("faces plan %+v %v", w, err)
	}
	if f.hostKind().eventKind() != "glam-faces" || f.singleEncoder() != "json" || plannedFrames(f) != 1 {
		t.Error("faces requests are single JSON answers")
	}

	m := RenderPlan{FPS: 1, Mode: ModeOpaque, GlamMix: &GlamMixPlan{Seed: 7}}
	if w, err = buildWorkerPlan(m, urlFor); err != nil || w.Kind != "glam-mix" || w.GlamMix.Collections == nil {
		t.Fatalf("mix plan %+v %v", w, err)
	}
	if m.hostKind().eventKind() != "glam-mix" || m.singleEncoder() != "json" {
		t.Error("mix requests are single JSON answers")
	}
}
