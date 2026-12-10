package foundry

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"toolbox/core/foundry/claims/claimfs"
)

// TestMain lets the test binary act as the hook process (re-exec helper).
func TestMain(m *testing.M) {
	if os.Getenv("FOUNDRY_HOOK_HELPER") == "1" {
		os.Exit(RunHook(os.Stdin, os.Stderr, os.Getenv))
	}
	os.Exit(m.Run())
}

type hookEnvT struct {
	claims, project string
}

func newHookEnv(t *testing.T) hookEnvT {
	t.Helper()
	return hookEnvT{claims: t.TempDir(), project: t.TempDir()}
}

func (h hookEnvT) env(item string, extra ...string) []string {
	env := append(os.Environ(), "FOUNDRY_HOOK_HELPER=1",
		EnvItem+"="+item, EnvProject+"=p1", EnvProjectDir+"="+h.project, EnvClaims+"="+h.claims)
	return append(env, extra...)
}

// run starts the hook as its own process and returns exit code and stderr.
func (h hookEnvT) run(t *testing.T, item string, input any, extra ...string) (int, string) {
	t.Helper()
	b, _ := json.Marshal(input)
	cmd := exec.Command(os.Args[0])
	cmd.Env = h.env(item, extra...)
	cmd.Stdin = bytes.NewReader(b)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	err := cmd.Run()
	code := 0
	if err != nil {
		ee, ok := err.(*exec.ExitError)
		if !ok {
			t.Fatal(err)
		}
		code = ee.ExitCode()
	}
	return code, strings.TrimSpace(stderr.String())
}

func toolInput(tool string, ti map[string]any) map[string]any {
	return map[string]any{"session_id": "s", "hook_event_name": "PreToolUse", "tool_name": tool, "tool_input": ti}
}

func TestHookAllowDenyClaim(t *testing.T) {
	h := newHookEnv(t)
	file := filepath.Join(h.project, "src", "app.ts")
	in := toolInput("Edit", map[string]any{"file_path": file, "old_string": "a", "new_string": "b"})

	// Unclaimed: allowed and claimed.
	if code, msg := h.run(t, "F-1", in); code != 0 || msg != "" {
		t.Fatalf("first edit: %d %q", code, msg)
	}
	// The same item again: allowed.
	if code, _ := h.run(t, "F-1", in); code != 0 {
		t.Fatalf("own file denied: %d", code)
	}
	// Another item: denied with the documented message.
	code, msg := h.run(t, "F-2", in)
	want := "src/app.ts is being changed by F-1. Work on other files first; try this one again later."
	if code != 2 || msg != want {
		t.Fatalf("other item: %d %q", code, msg)
	}
	// Write, MultiEdit and NotebookEdit are covered; a different file is free.
	other := filepath.Join(h.project, "src", "other.ts")
	if code, _ := h.run(t, "F-2", toolInput("Write", map[string]any{"file_path": other, "content": "x"})); code != 0 {
		t.Fatal("free file denied")
	}
	if code, _ := h.run(t, "F-1", toolInput("MultiEdit", map[string]any{"file_path": other})); code != 2 {
		t.Fatal("MultiEdit not checked")
	}
	nb := filepath.Join(h.project, "n.ipynb")
	h.run(t, "F-1", toolInput("NotebookEdit", map[string]any{"notebook_path": nb}))
	if code, _ := h.run(t, "F-2", toolInput("NotebookEdit", map[string]any{"notebook_path": nb})); code != 2 {
		t.Fatal("NotebookEdit not checked")
	}
	// Other tools are never held or claimed.
	if code, _ := h.run(t, "F-2", toolInput("Read", map[string]any{"file_path": file})); code != 0 {
		t.Fatal("Read denied")
	}
	// The denial is in the log for the engine.
	ds, err := claimfs.New(h.claims).Denials("p1")
	if err != nil || len(ds) < 2 || ds[0].Item != "F-2" || ds[0].Holder != "F-1" || ds[0].Path != "src/app.ts" {
		t.Fatalf("denials = %+v %v", ds, err)
	}
	holders, _ := claimfs.New(h.claims).Holders("p1")
	var got []string
	for p, it := range holders {
		got = append(got, p+"="+it)
	}
	sort.Strings(got)
	if fmt.Sprint(got) != "[n.ipynb=F-1 src/app.ts=F-1 src/other.ts=F-2]" {
		t.Fatalf("holders = %v", got)
	}
}

func TestHookPathEscapeAndRelative(t *testing.T) {
	h := newHookEnv(t)
	outside := filepath.Join(t.TempDir(), "x.txt")
	if code, msg := h.run(t, "F-1", toolInput("Write", map[string]any{"file_path": outside})); code != 2 || !strings.Contains(msg, "outside the project") {
		t.Fatalf("outside: %d %q", code, msg)
	}
	esc := filepath.Join(h.project, "..", "x.txt")
	if code, _ := h.run(t, "F-1", toolInput("Edit", map[string]any{"file_path": esc})); code != 2 {
		t.Fatal(".. escape allowed")
	}
	// A relative path is read against cwd.
	rel := toolInput("Edit", map[string]any{"file_path": "a.go"})
	rel["cwd"] = h.project
	if code, _ := h.run(t, "F-1", rel); code != 0 {
		t.Fatal("relative path denied")
	}
	if code, _ := h.run(t, "F-2", toolInput("Edit", map[string]any{"file_path": filepath.Join(h.project, "a.go")})); code != 2 {
		t.Fatal("relative claim not shared with the absolute path")
	}
}

func TestHookFailsOpen(t *testing.T) {
	h := newHookEnv(t)
	// Missing environment: allow.
	cmd := exec.Command(os.Args[0])
	cmd.Env = append(os.Environ(), "FOUNDRY_HOOK_HELPER=1", EnvItem+"=", EnvProject+"=")
	cmd.Stdin = strings.NewReader(`{"tool_name":"Edit","tool_input":{"file_path":"/x"}}`)
	if err := cmd.Run(); err != nil {
		t.Fatalf("missing env should allow: %v", err)
	}
	// Garbage input: allow.
	cmd = exec.Command(os.Args[0])
	cmd.Env = h.env("F-1")
	cmd.Stdin = strings.NewReader(`not json`)
	if err := cmd.Run(); err != nil {
		t.Fatalf("bad input should allow: %v", err)
	}
	// An Edit without a path: allow.
	if code, _ := h.run(t, "F-1", toolInput("Edit", map[string]any{})); code != 0 {
		t.Fatal("pathless edit denied")
	}
}

func TestHookHoldsUnderQuiet(t *testing.T) {
	h := newHookEnv(t)
	st := claimfs.New(h.claims)
	file := filepath.Join(h.project, "a.go")
	edit := toolInput("Edit", map[string]any{"file_path": file})
	read := toolInput("Read", map[string]any{"file_path": file})
	if err := st.SetQuiet("p1", "verify F-9"); err != nil {
		t.Fatal(err)
	}
	// Reads and read-only shell commands are not held.
	start := time.Now()
	if code, _ := h.run(t, "F-1", read); code != 0 {
		t.Fatal("read held")
	}
	if code, _ := h.run(t, "F-1", toolInput("Bash", map[string]any{"command": "go test ./..."})); code != 0 {
		t.Fatal("go test held")
	}
	if time.Since(start) > 3*time.Second {
		t.Fatal("reads took too long under quiet")
	}
	// An edit holds until the quiet is lifted, then goes through and claims.
	go func() { time.Sleep(900 * time.Millisecond); st.ClearQuiet("p1") }()
	start = time.Now()
	if code, msg := h.run(t, "F-1", edit); code != 0 {
		t.Fatalf("held edit ended with %d %q", code, msg)
	}
	if d := time.Since(start); d < 800*time.Millisecond {
		t.Fatalf("edit returned after %v: it was not held", d)
	}
	if hs, _ := st.Holders("p1"); hs["a.go"] != "F-1" {
		t.Fatalf("holders = %v", hs)
	}
	// A write-like shell command holds; with a short wait it is denied.
	st.SetQuiet("p1", "deploy")
	code, msg := h.run(t, "F-1", toolInput("Bash", map[string]any{"command": "npx prettier --write src"}), "FOUNDRY_HOOK_QUIET_WAIT_MS=700")
	if code != 2 || msg != "Tests are running; try again in a moment." {
		t.Fatalf("write-like under quiet: %d %q", code, msg)
	}
	code, _ = h.run(t, "F-1", toolInput("Bash", map[string]any{"command": "echo hi > out.txt"}), "FOUNDRY_HOOK_QUIET_WAIT_MS=0")
	if code != 2 {
		t.Fatal("redirect not held")
	}
	st.ClearQuiet("p1")
	if code, _ := h.run(t, "F-1", toolInput("Bash", map[string]any{"command": "npx prettier --write src"})); code != 0 {
		t.Fatal("bash held without quiet")
	}
}

func TestHookFastWhenNothingWaits(t *testing.T) {
	h := newHookEnv(t)
	getenv := func(k string) string {
		switch k {
		case EnvItem:
			return "F-1"
		case EnvProject:
			return "p1"
		case EnvProjectDir:
			return h.project
		case EnvClaims:
			return h.claims
		}
		return ""
	}
	input := func(i int) string {
		b, _ := json.Marshal(toolInput("Edit", map[string]any{"file_path": filepath.Join(h.project, fmt.Sprintf("f%d.go", i%5))}))
		return string(b)
	}
	// Warm up, then take the median of many calls (claim, own re-claim and deny paths).
	RunHook(strings.NewReader(input(0)), &bytes.Buffer{}, getenv)
	var ds []time.Duration
	for i := 0; i < 41; i++ {
		start := time.Now()
		RunHook(strings.NewReader(input(i)), &bytes.Buffer{}, getenv)
		ds = append(ds, time.Since(start))
	}
	sort.Slice(ds, func(i, j int) bool { return ds[i] < ds[j] })
	if med := ds[len(ds)/2]; med > 50*time.Millisecond {
		t.Fatalf("median hook time %v, want < 50ms", med)
	}
	t.Logf("median %v, max %v", ds[len(ds)/2], ds[len(ds)-1])
}
