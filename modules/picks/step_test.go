package picks

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"toolbox/core"
)

func stepReq(t *testing.T, paths []string, o StepOptions) core.StepRequest {
	t.Helper()
	raw, _ := json.Marshal(o)
	files := make([]core.RunFile, len(paths))
	for i, p := range paths {
		files[i] = core.RunFile{Path: p, Kind: core.KindImage}
	}
	vars := map[string]string{"batch": "wedding"}
	return core.StepRequest{RunID: "run1", StepID: "step1", Pipeline: "Proofs to picks", Options: raw,
		Items:   []core.StepItem{{Index: 0, Files: files[:len(files)/2], Vars: vars}, {Index: 1, Files: files[len(files)/2:], Vars: vars}},
		Started: time.Date(2026, 11, 28, 9, 0, 0, 0, time.Local).UnixMilli()}
}

func isWaiting(err error, msg string) bool {
	ae := core.AsAppError(err)
	return ae != nil && ae.Code == core.CodeWaiting && strings.Contains(ae.Message, msg)
}

func TestStepAskWaitsThenExports(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 2, 2, 3)
	o := DefaultStepOptions()
	o.Target = 4
	o.Name = "{pipeline} {date} {batch}"
	req := stepReq(t, s.paths, o)

	if _, err := m.PrepareStep(context.Background(), req); !isWaiting(err, "Pick 4 in Picks") {
		t.Fatalf("first call: %v", err)
	}
	infos, _ := m.docs.List(context.Background())
	if len(infos) != 1 || infos[0].Name != "Proofs to picks 2026-11-28 wedding" {
		t.Fatalf("sessions %+v", infos)
	}
	d := loadDoc(t, m, infos[0].ID)
	if d.Link == nil || *d.Link != (PipelineLink{RunID: "run1", StepID: "step1"}) || len(d.Items) != len(s.paths) || d.Target != 4 {
		t.Fatalf("session %+v", d)
	}
	// Waiting again must not make a second session.
	if _, err := m.PrepareStep(context.Background(), req); !isWaiting(err, "Pick 4") {
		t.Fatalf("second call: %v", err)
	}
	if infos, _ = m.docs.List(context.Background()); len(infos) != 1 {
		t.Fatalf("%d sessions", len(infos))
	}

	// The user picks and presses Done; a restarted module finds the session by its link.
	if _, _, err := m.update(context.Background(), infos[0].ID, func(d *Doc) error {
		for i := 0; i < 4; i++ {
			d.Items[i].State = StatePicked
		}
		d.Done = true
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	m2 := New(Deps{Store: m.d.Store, ProjectsDir: m.d.ProjectsDir})
	jobs, err := m2.PrepareStep(context.Background(), req)
	if err != nil || len(jobs) != 1 {
		t.Fatalf("%v %v", jobs, err)
	}
	eo, ok := jobs[0].Options.(ExportOptions)
	if !ok || eo.ProjectID != infos[0].ID || !eo.List || !eo.Sheet || eo.Copies || len(jobs[0].Inputs) != 0 {
		t.Fatalf("%+v", jobs[0])
	}
	if err := m.Validate(jobs[0].Inputs, mustJSON(eo)); err != nil {
		t.Fatal(err)
	}
	if infos, _ = m.docs.List(context.Background()); len(infos) != 1 {
		t.Fatal("restart made another session")
	}

	// Run it and read the outputs back.
	rec, _, err := runExport(t, m, eo)
	if err != nil {
		t.Fatal(err)
	}
	res, err := m.StepOutputs(core.Job{ResultJSON: string(rec.result), Outputs: outputsOf(rec)})
	if err != nil {
		t.Fatal(err)
	}
	roles := map[string]int{}
	for _, f := range res.Files {
		roles[f.Role]++
		if f.Role == RolePicked && f.OutputID != "" {
			t.Fatalf("a passed-through original has an output id: %+v", f)
		}
		if f.Role != RolePicked && f.OutputID == "" {
			t.Fatalf("export file without an output id: %+v", f)
		}
	}
	if roles[RolePicked] != 4 || roles[RoleList] != 1 || roles[RoleSheet] != 1 {
		t.Fatalf("roles %v", roles)
	}
	if res.Vars["picked_count"] != "4" || strings.Count(res.Vars["list"], "\n") != 4 || !strings.HasPrefix(res.Vars["list"], "DSC09001.jpg") {
		t.Fatalf("vars %q", res.Vars)
	}
}

func mustJSON(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}

func outputsOf(rec *recorder) []core.Output {
	out := []core.Output{}
	for _, p := range rec.files {
		out = append(out, core.Output{ID: "id-" + baseName(p), Path: p})
	}
	return out
}

func baseName(p string) string {
	i := strings.LastIndexAny(p, `/\`)
	return p[i+1:]
}

func TestStepAskDoneWithNothingPicked(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 1, 1, 2)
	req := stepReq(t, s.paths, DefaultStepOptions())
	if _, err := m.PrepareStep(context.Background(), req); !isWaiting(err, "Pick 20") {
		t.Fatal(err)
	}
	infos, _ := m.docs.List(context.Background())
	if _, _, err := m.update(context.Background(), infos[0].ID, func(d *Doc) error { d.Done = true; return nil }); err != nil {
		t.Fatal(err)
	}
	if _, err := m.PrepareStep(context.Background(), req); core.AsAppError(err) == nil || isWaiting(err, "") {
		t.Fatalf("%v", err)
	}
}

func TestStepSuggest(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 3, 2, 3)
	o := DefaultStepOptions()
	o.Mode, o.Target, o.Sheet, o.Copies = StepSuggest, 4, false, true
	req := stepReq(t, s.paths, o)
	if _, err := m.PrepareStep(context.Background(), req); !isWaiting(err, "Analysing the pictures") {
		t.Fatalf("before analysis: %v", err)
	}
	infos, _ := m.docs.List(context.Background())
	runAnalysis(t, m, infos[0].ID, false)

	jobs, err := m.PrepareStep(context.Background(), req)
	if err != nil || len(jobs) != 1 {
		t.Fatalf("%v %v", jobs, err)
	}
	eo := jobs[0].Options.(ExportOptions)
	if eo.Sheet || !eo.Copies || !eo.List {
		t.Fatalf("%+v", eo)
	}
	d := loadDoc(t, m, infos[0].ID)
	if !d.Done || len(d.Picked()) != 4 {
		t.Fatalf("done %v picked %d", d.Done, len(d.Picked()))
	}
	for _, it := range d.Items {
		if it.State == StateSuggested {
			t.Fatal("a suggestion was left")
		}
	}
	// With copies, StepOutputs passes the copies on (with output ids).
	rec, _, err := runExport(t, m, eo)
	if err != nil {
		t.Fatal(err)
	}
	res, err := m.StepOutputs(core.Job{ResultJSON: string(rec.result), Outputs: outputsOf(rec)})
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, f := range res.Files {
		if f.Role == RolePicked {
			n++
			if f.OutputID == "" || !strings.Contains(f.Path, "Pictures") {
				t.Fatalf("expected a registered copy: %+v", f)
			}
		}
		if f.Role == RoleSheet {
			t.Fatal("no sheet was asked for")
		}
	}
	if n != 4 {
		t.Fatalf("%d picked files", n)
	}
	// Calling again (a retry) doesn't re-suggest or make sessions.
	if jobs, err = m.PrepareStep(context.Background(), req); err != nil || len(jobs) != 1 {
		t.Fatalf("retry: %v", err)
	}
}

func TestStepNoFilesAndBadOptions(t *testing.T) {
	m := newTestModule(t, Deps{})
	req := stepReq(t, nil, DefaultStepOptions())
	if _, err := m.PrepareStep(context.Background(), req); err == nil {
		t.Fatal("no files accepted")
	}
	req.Options = json.RawMessage(`{"mode":"nope","target":3}`)
	if _, err := m.PrepareStep(context.Background(), req); err == nil {
		t.Fatal("bad mode accepted")
	}
	if _, err := m.StepOutputs(core.Job{}); err == nil {
		t.Fatal("no result accepted")
	}
}
