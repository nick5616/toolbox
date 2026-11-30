package outside

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRunChecks(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "here.txt")
	_ = os.WriteFile(file, []byte("x"), 0o644)
	self := exe(t)

	// The fake needs its mode, which checks can't set; point a version
	// check at the test binary's own -test.run with no tests (exit 0, no output
	// of interest) and use a wrapper manifest env via the process env.
	t.Setenv("OUTSIDE_FAKE_MODE", "version")

	m := Manifest{Checks: []Check{
		{Exists: "{tool_dir}/here.txt", Message: "no file", Hint: "h1"},
		{Exists: "{tool_dir}", Message: "no folder"},
		{Exists: "{tool_dir}/nope", Message: "missing", Hint: "install it"},
		{Runs: []string{self}, Message: "doesn't run"},
		{Runs: []string{"python", "-V"}, Message: "bare name", Hint: "h2"},
		{Version: []string{self}, Match: `thing 2\.\d+`, Message: "old version"},
		{Version: []string{self}, Match: `thing 3\.`, Message: "wrong version", Hint: "update"},
		{Exists: "{nope}", Message: "unknown var"},
	}}
	got := RunChecks(context.Background(), m, Vars{ToolDir: dir})
	wantOK := []bool{true, true, false, true, false, true, false, false}
	if len(got) != len(wantOK) {
		t.Fatalf("got %d results", len(got))
	}
	for i, ok := range wantOK {
		if got[i].OK != ok {
			t.Errorf("check %d: ok = %v, want %v (%+v)", i, got[i].OK, ok, got[i])
		}
		if ok && (got[i].Message != "" || got[i].Hint != "") {
			t.Errorf("check %d: passing result carries text: %+v", i, got[i])
		}
	}
	if got[2].Message != "missing" || got[2].Hint != "install it" {
		t.Errorf("failing result: %+v", got[2])
	}
	if p, found := FirstProblem(got); !found || p.Message != "missing" {
		t.Errorf("FirstProblem = %+v", p)
	}
	if _, found := FirstProblem(got[:2]); found {
		t.Error("FirstProblem on passing checks")
	}
}

func TestRunChecksExitAndTimeout(t *testing.T) {
	t.Setenv("OUTSIDE_FAKE_MODE", "exit3")
	m := Manifest{Checks: []Check{{Runs: []string{exe(t)}, Message: "exit 3"}}}
	if r := RunChecks(context.Background(), m, Vars{}); r[0].OK {
		t.Fatal("non-zero exit should fail the check")
	}

	t.Setenv("OUTSIDE_FAKE_MODE", "sleep")
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	start := time.Now()
	m = Manifest{Checks: []Check{{Runs: []string{exe(t)}, Message: "slow"}}}
	r := RunChecks(ctx, m, Vars{})
	if r[0].OK || time.Since(start) > 8*time.Second {
		t.Fatalf("cancel should stop the check quickly: %+v after %v", r[0], time.Since(start))
	}
}
