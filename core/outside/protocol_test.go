package outside

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core"
)

func runProto(t *testing.T, mode string, v Vars, job *fakeJob) (Result, error) {
	t.Helper()
	return RunProtocol(context.Background(), fakeManifest(t, KindProtocol, mode), v, job)
}

func TestProtocolRequest(t *testing.T) {
	v := fakeVars(t)
	v.Inputs = []string{"/in/a.wav", "/in/b.wav"}
	v.Options = map[string]any{"q": 5.0, "mode": "fast"}
	v.Extra = map[string]string{"title": "T"}
	job := &fakeJob{}
	res, err := runProto(t, "p_echo", v, job)
	if err != nil {
		t.Fatal(err)
	}
	var req request
	if err := json.Unmarshal([]byte(res.Summary), &req); err != nil {
		t.Fatal(err)
	}
	if req.V != 1 || req.Method != "run" || len(req.Params.Inputs) != 2 || req.Params.Options["q"] != 5.0 ||
		req.Params.OutputDir != v.OutputDir || req.Params.TempDir != v.TempDir || req.Params.DataDir != v.DataDir || req.Params.Vars["title"] != "T" {
		t.Fatalf("request %+v", req)
	}
	// nil collections go out as {} / [].
	res, err = runProto(t, "p_echo", fakeVars(t), &fakeJob{})
	if err != nil || !strings.Contains(res.Summary, `"inputs":[]`) || !strings.Contains(res.Summary, `"options":{}`) || !strings.Contains(res.Summary, `"vars":{}`) {
		t.Fatalf("%q %v", res.Summary, err)
	}
}

func TestProtocolEvents(t *testing.T) {
	v := fakeVars(t)
	v.Inputs = []string{"/in/a.wav"}
	job := &fakeJob{}
	res, err := runProto(t, "p_full", v, job)
	if err != nil {
		t.Fatal(err)
	}
	if len(job.progress) != 2 || job.progress[0] != 0.5 || job.progress[1] != core.IndeterminateProgress || job.msgs[0] != "half" {
		t.Fatalf("progress %v %v", job.progress, job.msgs)
	}
	for _, want := range []string{"stdout: hello", "stderr: warning: careful", "stderr: error: ouch", "stdout: plain text line",
		`stdout: {"no":"event"}`, "stderr: to stderr", "outside the output folder"} {
		if !job.hasLog(want) {
			t.Errorf("missing log %q in %v", want, job.logs)
		}
	}
	if !job.hasLog("won't take") {
		t.Errorf("refused outputs should be logged: %v", job.logs)
	}
	if job.title != "My title" {
		t.Fatalf("title %q", job.title)
	}
	good := filepath.Join(v.OutputDir, "good.txt")
	if len(job.outputs) != 1 || job.outputs[0] != good || len(job.from[0]) != 1 || job.from[0][0] != "/in/a.wav" {
		t.Fatalf("outputs %v %v", job.outputs, job.from)
	}
	if len(res.Outputs) != 1 || res.Outputs[0] != (ResultOutput{Path: good, Role: "main"}) {
		t.Fatalf("result outputs %+v", res.Outputs)
	}
	if res.Summary != "all done" || res.Vars == nil || job.result == nil {
		t.Fatalf("result %+v", res)
	}
	tbl := res.Table
	if len(tbl.Columns) != MaxTableColumns || len(tbl.Rows) != MaxTableRows {
		t.Fatalf("table %d cols %d rows", len(tbl.Columns), len(tbl.Rows))
	}
	if tbl.Rows[0]["c0"] != good || tbl.Rows[1]["c0"] != "" {
		t.Fatalf("file cells %v %v", tbl.Rows[0]["c0"], tbl.Rows[1]["c0"])
	}
	for _, w := range []string{"columns", "rows"} {
		if !job.hasLog(w + "; the rest are dropped") {
			t.Errorf("no warning about %s", w)
		}
	}
}

func TestProtocolOutputFromFilter(t *testing.T) {
	r := &protoRun{m: Manifest{Name: "Fake"}, v: Vars{OutputDir: t.TempDir(), Inputs: []string{"/a", "/b"}}, job: &fakeJob{}}
	p := filepath.Join(r.v.OutputDir, "x.txt")
	_ = os.WriteFile(p, []byte("x"), 0o644)
	r.output(event{Path: p, From: []string{"/b", "/zzz"}})
	r.output(event{Path: p, From: []string{"/zzz"}})
	j := r.job.(*fakeJob)
	if len(j.from) != 2 || len(j.from[0]) != 1 || j.from[0][0] != "/b" || len(j.from[1]) != 2 {
		t.Fatalf("from %v", j.from)
	}
	r.output(event{Path: "relative.txt"})
	if len(j.from) != 2 {
		t.Fatal("relative path should be refused")
	}
}

func TestProtocolErrors(t *testing.T) {
	cases := []struct {
		mode string
		code core.ErrorCode
	}{
		{"p_error_validation", core.CodeValidation},
		{"p_error_missing", core.CodeDependencyMissing},
		{"p_error_other", core.CodeToolFailed},
	}
	for _, c := range cases {
		t.Run(c.mode, func(t *testing.T) {
			job := &fakeJob{}
			_, err := runProto(t, c.mode, fakeVars(t), job)
			ae := core.AsAppError(err)
			if ae == nil || ae.Code != c.code || ae.Message != "it broke" || ae.Hint != "fix it" {
				t.Fatalf("err = %#v", err)
			}
			if job.result != nil {
				t.Fatal("no result on error")
			}
		})
	}
}

func TestProtocolNoResult(t *testing.T) {
	_, err := runProto(t, "p_noresult", fakeVars(t), &fakeJob{})
	ae := core.AsAppError(err)
	if ae == nil || ae.Code != core.CodeToolFailed || ae.Message != "Fake stopped without a result" ||
		!strings.Contains(ae.Hint, "line one") || !strings.Contains(ae.Hint, "line two") {
		t.Fatalf("err = %#v", err)
	}
	_, err = runProto(t, "p_result_exit1", fakeVars(t), &fakeJob{})
	if ae := core.AsAppError(err); ae == nil || !strings.Contains(ae.Message, "exited with code 1") {
		t.Fatalf("result with a failing exit: %#v", err)
	}
}

func TestProtocolLongLines(t *testing.T) {
	_, err := runProto(t, "p_bigline", fakeVars(t), &fakeJob{})
	if ae := core.AsAppError(err); ae == nil || ae.Message != "Fake sent a line that is too long" {
		t.Fatalf("json line: %#v", err)
	}
	job := &fakeJob{}
	res, err := runProto(t, "p_bigtext", fakeVars(t), job)
	if err != nil || res.Summary != "fine" || !job.hasLog("line cut") {
		t.Fatalf("text line: %v %+v", err, res)
	}
}

func startCancelled(t *testing.T, mode string, grace time.Duration) (time.Duration, *fakeJob, error) {
	t.Helper()
	old := cancelGrace
	cancelGrace = grace
	t.Cleanup(func() { cancelGrace = old })
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	job := &fakeJob{}
	type out struct{ err error }
	done := make(chan out, 1)
	go func() {
		_, err := RunProtocol(ctx, fakeManifest(t, KindProtocol, mode), fakeVars(t), job)
		done <- out{err}
	}()
	deadline := time.Now().Add(10 * time.Second)
	for !job.hasLog("ready") && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	start := time.Now()
	cancel()
	select {
	case o := <-done:
		return time.Since(start), job, o.err
	case <-time.After(20 * time.Second):
		t.Fatal("RunProtocol didn't return after cancel")
	}
	return 0, nil, nil
}

func TestProtocolCancelGraceful(t *testing.T) {
	took, job, err := startCancelled(t, "p_graceful", 10*time.Second)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
	if took > 5*time.Second || !job.hasLog("cancelled cleanly") {
		t.Fatalf("graceful exit took %v, logs %v", took, job.logs)
	}
}

func TestProtocolCancelKillsAfterGrace(t *testing.T) {
	took, job, err := startCancelled(t, "p_ignore_cancel", 500*time.Millisecond)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
	if took < 400*time.Millisecond || took > 15*time.Second {
		t.Fatalf("kill after grace took %v", took)
	}
	if !job.hasLog("ignoring cancel") {
		t.Fatalf("the tool should have seen $cancel: %v", job.logs)
	}
}

// A tool that sends its result but doesn't exit (worker pools, DLL teardown)
// is stopped after the grace, and its result stands.
func TestProtocolResultThenLinger(t *testing.T) {
	old := cancelGrace
	cancelGrace = 500 * time.Millisecond
	defer func() { cancelGrace = old }()
	job := &fakeJob{}
	start := time.Now()
	res, err := RunProtocol(context.Background(), fakeManifest(t, KindProtocol, "p_result_linger"), fakeVars(t), job)
	if err != nil {
		t.Fatal(err)
	}
	if res.Summary != "done but lingering" || time.Since(start) > 15*time.Second {
		t.Fatalf("result %+v after %v", res, time.Since(start))
	}
}
