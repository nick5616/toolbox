package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// validate is a small JSON-schema check (type, required, properties,
// additionalProperties:false, enum, items), enough for core/foundry/schema.
func validate(schema map[string]any, v any, where string) error {
	if enum, ok := schema["enum"].([]any); ok {
		found := false
		for _, e := range enum {
			if e == v {
				found = true
			}
		}
		if !found {
			return fmt.Errorf("%s: %v not in %v", where, v, enum)
		}
	}
	typ, _ := schema["type"].(string)
	switch typ {
	case "object":
		obj, ok := v.(map[string]any)
		if !ok {
			return fmt.Errorf("%s: want object, got %T", where, v)
		}
		props, _ := schema["properties"].(map[string]any)
		if req, ok := schema["required"].([]any); ok {
			for _, r := range req {
				if _, has := obj[r.(string)]; !has {
					return fmt.Errorf("%s: missing %q", where, r)
				}
			}
		}
		for k, val := range obj {
			sub, known := props[k].(map[string]any)
			if !known {
				if schema["additionalProperties"] == false {
					return fmt.Errorf("%s: unexpected %q", where, k)
				}
				continue
			}
			if err := validate(sub, val, where+"."+k); err != nil {
				return err
			}
		}
	case "array":
		arr, ok := v.([]any)
		if !ok {
			return fmt.Errorf("%s: want array, got %T", where, v)
		}
		if items, ok := schema["items"].(map[string]any); ok {
			for i, el := range arr {
				if err := validate(items, el, fmt.Sprintf("%s[%d]", where, i)); err != nil {
					return err
				}
			}
		}
	case "string":
		if _, ok := v.(string); !ok {
			return fmt.Errorf("%s: want string, got %T", where, v)
		}
	case "boolean":
		if _, ok := v.(bool); !ok {
			return fmt.Errorf("%s: want boolean, got %T", where, v)
		}
	case "number", "integer":
		if _, ok := v.(float64); !ok {
			return fmt.Errorf("%s: want number, got %T", where, v)
		}
	}
	return nil
}

func schemaFor(t *testing.T, k Kind) map[string]any {
	t.Helper()
	name := ""
	switch k {
	case KindSpec, KindQuickSpec:
		name = "spec"
	case KindBuild, KindFix, KindRework, KindEscalate:
		name = "build"
	default:
		name = string(k)
	}
	b, err := os.ReadFile(filepath.Join("..", "schema", name+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func checkOutput(t *testing.T, k Kind, out json.RawMessage) {
	t.Helper()
	var v any
	if err := json.Unmarshal(out, &v); err != nil {
		t.Fatalf("%s output: %v", k, err)
	}
	if err := validate(schemaFor(t, k), v, string(k)); err != nil {
		t.Errorf("%s output does not match its schema: %v\n%s", k, err, out)
	}
}

type fakeOutcome struct {
	events []Event
	term   string
	res    Result
	err    error
}

func runFake(t *testing.T, f Runner, s Spec) fakeOutcome {
	t.Helper()
	if s.Dir == "" {
		s.Dir = t.TempDir()
	}
	if s.RunID == "" {
		s.RunID = "r1"
	}
	r, err := f.Start(context.Background(), s)
	if err != nil {
		t.Fatal(err)
	}
	evs, terms := drain(r.Events()), drain(r.Terminal())
	res, werr := r.Wait()
	var sb strings.Builder
	for _, b := range within(t, terms, "terminal") {
		sb.Write(b)
	}
	return fakeOutcome{events: within(t, evs, "events"), term: sb.String(), res: res, err: werr}
}

func TestEmbeddedScriptsAreValid(t *testing.T) {
	entries, err := fakeScripts.ReadDir("fakes")
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) < 15 {
		t.Fatalf("only %d embedded scripts", len(entries))
	}
	r := &fakeRun{runCore: &runCore{spec: Spec{ItemID: "F-1", RunID: "x", Model: "m"}}}
	for _, e := range entries {
		name := strings.TrimSuffix(e.Name(), ".jsonl")
		data, _ := fakeScripts.ReadFile("fakes/" + e.Name())
		var p Parser
		var evs []Event
		for _, line := range strings.Split(strings.TrimSpace(string(data)), "\n") {
			line = r.fill(line)
			if strings.HasPrefix(line, `{"$"`) {
				var d fakeDirective
				if err := json.Unmarshal([]byte(line), &d); err != nil || d.Do == "" {
					t.Errorf("%s: bad directive %q", name, line)
				}
				continue
			}
			if !json.Valid([]byte(line)) {
				t.Errorf("%s: invalid JSON line %q", name, line)
			}
			evs = append(evs, p.Parse(line)...)
		}
		if len(evs) == 0 || evs[0].Type != EvInit || evs[0].APIKeySource != "none" {
			t.Errorf("%s: must start with init", name)
		}
		if n := count(evs, EvResult); n != 1 || evs[len(evs)-1].Type != EvResult {
			t.Errorf("%s: want exactly one result, last (got %d)", name, n)
			continue
		}
		res := evs[len(evs)-1].Result
		kind := Kind(strings.SplitN(name, "-", 2)[0])
		if strings.HasSuffix(name, "-limit") {
			if !res.LimitHit || res.ResetsAt == 0 || !res.IsError || count(evs, EvRateLimit) < 1 {
				t.Errorf("%s: limit script result = %+v", name, res)
			}
			continue
		}
		if res.IsError || len(res.Output) == 0 {
			t.Errorf("%s: result %+v", name, res)
			continue
		}
		checkOutput(t, kind, res.Output)
	}
}

func TestFakeEveryKind(t *testing.T) {
	f := NewFake("")
	kinds := []Kind{KindSpec, KindQuickSpec, KindBuild, KindFix, KindRework, KindEscalate, KindVerify, KindCritic, KindRetro, KindScout, KindTriage}
	for _, k := range kinds {
		dir := t.TempDir()
		tr := filepath.Join(dir, "t", "transcript.jsonl")
		o := runFake(t, f, Spec{Kind: k, ItemID: "F-7", Dir: dir, Model: "haiku", Session: "sess-7", Prompt: "do it", Transcript: tr})
		if o.err != nil || o.res.IsError || o.res.Session != "sess-7" {
			t.Errorf("%s: res=%+v err=%v", k, o.res, o.err)
			continue
		}
		checkOutput(t, k, o.res.Output)
		if o.events[0].Type != EvInit || o.events[0].Model != "haiku" {
			t.Errorf("%s: init = %+v", k, o.events[0])
		}
		if !strings.Contains(plain([]byte(o.term)), "✓ done") {
			t.Errorf("%s: terminal lacks the result line:\n%s", k, plain([]byte(o.term)))
		}
		data, err := os.ReadFile(tr)
		if err != nil || strings.Count(string(data), "\n") < 3 {
			t.Errorf("%s: transcript %v", k, err)
		}
		if !k.ReadOnly() {
			if b, err := os.ReadFile(filepath.Join(dir, "foundry-fake", "F-7.txt")); err != nil || !strings.Contains(string(b), "fake agent") {
				t.Errorf("%s: the build wrote no file: %v", k, err)
			}
		} else if _, err := os.Stat(filepath.Join(dir, "foundry-fake")); err == nil {
			t.Errorf("%s: a read-only run wrote files", k)
		}
	}
}

func TestFakeSpecContent(t *testing.T) {
	o := runFake(t, NewFake(""), Spec{Kind: KindSpec, ItemID: "F-1", Prompt: "p"})
	var out struct {
		Acceptance  []json.RawMessage `json:"acceptance"`
		ManualTests []json.RawMessage `json:"manualTests"`
	}
	if err := json.Unmarshal(o.res.Output, &out); err != nil || len(out.Acceptance) != 2 || len(out.ManualTests) != 2 {
		t.Errorf("spec output: %s (%v)", o.res.Output, err)
	}
	var b struct {
		Touched []string `json:"touched"`
	}
	o = runFake(t, NewFake(""), Spec{Kind: KindBuild, ItemID: "F-9", Prompt: "p"})
	if err := json.Unmarshal(o.res.Output, &b); err != nil || len(b.Touched) != 1 || b.Touched[0] != "foundry-fake/F-9.txt" {
		t.Errorf("build touched: %s", o.res.Output)
	}
}

func TestFakeKeywordVariants(t *testing.T) {
	f := NewFake("")
	// verify-fail plays once per item, then the plain verify
	passed := func(o fakeOutcome) bool {
		var v struct {
			Passed bool `json:"passed"`
		}
		_ = json.Unmarshal(o.res.Output, &v)
		return v.Passed
	}
	if passed(runFake(t, f, Spec{Kind: KindVerify, ItemID: "F-1", Prompt: "This should FAIL once"})) {
		t.Error("first verify should fail")
	}
	if !passed(runFake(t, f, Spec{Kind: KindVerify, ItemID: "F-1", Prompt: "This should FAIL once"})) {
		t.Error("second verify should pass")
	}
	if passed(runFake(t, f, Spec{Kind: KindVerify, ItemID: "F-2", Prompt: "fail"})) {
		t.Error("another item fails once too")
	}

	o := runFake(t, f, Spec{Kind: KindBuild, ItemID: "F-3", Prompt: "collide please"})
	if o.res.Denials != 1 {
		t.Errorf("collide denials = %d", o.res.Denials)
	}
	denied := 0
	for _, e := range o.events {
		if e.Type == EvToolResult && e.HookDenied {
			denied++
		}
	}
	if denied != 1 || !strings.Contains(plain([]byte(o.term)), "hook error") {
		t.Errorf("hook denials = %d", denied)
	}

	o = runFake(t, f, Spec{Kind: KindBuild, ItemID: "F-4", Prompt: "I am stuck"})
	var b struct {
		Blocked string `json:"blocked"`
	}
	if err := json.Unmarshal(o.res.Output, &b); err != nil || b.Blocked == "" {
		t.Errorf("stuck: %s", o.res.Output)
	}

	// a fix run alias: "fix" falls back to the build scripts (and its keyword variants)
	o = runFake(t, f, Spec{Kind: KindFix, ItemID: "F-5", Prompt: "collide"})
	if o.res.Denials != 1 {
		t.Errorf("fix+collide denials = %d", o.res.Denials)
	}

	for _, k := range []Kind{KindSpec, KindBuild, KindVerify, KindQuickSpec} {
		o = runFake(t, f, Spec{Kind: k, ItemID: "F-6", Prompt: "usage limit test"})
		if !o.res.LimitHit || o.res.ResetsAt != 4102444800 || !o.res.IsError {
			t.Errorf("%s limit: %+v", k, o.res)
		}
		var rejected bool
		for _, e := range o.events {
			if e.Type == EvRateLimit && e.Limit.Rejected() {
				rejected = true
			}
		}
		if !rejected || !strings.Contains(plain([]byte(o.term)), "✗") || !strings.Contains(plain([]byte(o.term)), "plan limit rejected") {
			t.Errorf("%s limit terminal:\n%s", k, plain([]byte(o.term)))
		}
	}
}

func TestFakeSlowAndCancel(t *testing.T) {
	f := NewFake("")
	r, err := f.Start(context.Background(), Spec{Kind: KindBuild, ItemID: "F-1", Dir: t.TempDir(), Prompt: "slow one"})
	if err != nil {
		t.Fatal(err)
	}
	evs := drain(r.Events())
	drain(r.Terminal())
	time.Sleep(300 * time.Millisecond)
	start := time.Now()
	r.Cancel()
	res, err := r.Wait()
	if err != nil || res.Terminal != "aborted_streaming" || res.ExitCode != 1 || res.Subtype != "error_during_execution" {
		t.Errorf("res=%+v err=%v", res, err)
	}
	if time.Since(start) > 2*time.Second {
		t.Error("cancel should end a sleeping script at once")
	}
	events := within(t, evs, "events")
	if count(events, EvResult) != 1 {
		t.Errorf("results = %d", count(events, EvResult))
	}
}

func TestFakeContextCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	r, err := NewFake("").Start(ctx, Spec{Kind: KindBuild, ItemID: "F-1", Dir: t.TempDir(), Prompt: "slow"})
	if err != nil {
		t.Fatal(err)
	}
	drain(r.Events())
	drain(r.Terminal())
	cancel()
	if _, err := r.Wait(); !errors.Is(err, context.Canceled) {
		t.Errorf("err = %v", err)
	}
}

func TestFakeDirectivesFromDir(t *testing.T) {
	dir := t.TempDir()
	script := strings.Join([]string{
		`{"type":"system","subtype":"init","session_id":"{{session}}","model":"{{model}}"}`,
		`{"$":"write","path":"a/b/c.txt","content":"hi"}`,
		`{"$":"write","path":"../escape.txt","content":"no"}`,
		`{"$":"write","path":"` + strings.ReplaceAll(filepath.Join(dir, "abs.txt"), `\`, `\\`) + `","content":"no"}`,
		`{"$":"sleep","ms":10}`,
		`{"$":"exit","code":7}`,
		`{"type":"result","subtype":"success","session_id":"never"}`,
	}, "\n")
	scripts := t.TempDir()
	if err := os.WriteFile(filepath.Join(scripts, "build.jsonl"), []byte(script), 0o644); err != nil {
		t.Fatal(err)
	}
	proj := filepath.Join(t.TempDir(), "proj")
	if err := os.MkdirAll(proj, 0o755); err != nil {
		t.Fatal(err)
	}
	o := runFake(t, NewFake(scripts), Spec{Kind: KindBuild, Dir: proj, Resume: "resumed", Model: "m"})
	if !errors.Is(o.err, ErrNoResult) || o.res.ExitCode != 7 || o.res.Session != "resumed" {
		t.Errorf("res=%+v err=%v", o.res, o.err)
	}
	if b, err := os.ReadFile(filepath.Join(proj, "a", "b", "c.txt")); err != nil || string(b) != "hi" {
		t.Errorf("written file: %q %v", b, err)
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(proj), "escape.txt")); err == nil {
		t.Error("a write escaped the project folder")
	}
	if _, err := os.Stat(filepath.Join(dir, "abs.txt")); err == nil {
		t.Error("an absolute write was accepted")
	}
	if count(o.events, EvStderr) != 2 {
		t.Errorf("stderr events = %d, want the two refused writes", count(o.events, EvStderr))
	}
	// a custom dir still falls back to the embedded scripts
	o = runFake(t, NewFake(scripts), Spec{Kind: KindTriage, ItemID: "F-1", Prompt: "p"})
	if o.err != nil || o.res.Output == nil {
		t.Errorf("fallback: %+v %v", o.res, o.err)
	}
}

func TestFakeWaitCancelDirective(t *testing.T) {
	scripts := t.TempDir()
	script := `{"type":"system","subtype":"init","session_id":"s"}` + "\n" + `{"$":"wait-cancel"}` + "\n"
	if err := os.WriteFile(filepath.Join(scripts, "build.jsonl"), []byte(script), 0o644); err != nil {
		t.Fatal(err)
	}
	r, err := NewFake(scripts).Start(context.Background(), Spec{Kind: KindBuild, Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	drain(r.Events())
	drain(r.Terminal())
	done := make(chan Result, 1)
	go func() { res, _ := r.Wait(); done <- res }()
	select {
	case <-done:
		t.Fatal("wait-cancel returned before Cancel")
	case <-time.After(200 * time.Millisecond):
	}
	r.Cancel()
	if res := within(t, done, "Wait after Cancel"); res.Terminal != "aborted_streaming" {
		t.Errorf("res = %+v", res)
	}
}

func TestFakeNoScript(t *testing.T) {
	if _, err := NewFake("").Start(context.Background(), Spec{Kind: KindTests, Dir: t.TempDir()}); err == nil {
		t.Error("deterministic kinds have no script")
	}
}

func TestFakeInteractiveArgs(t *testing.T) {
	argv, _, err := NewFake("").InteractiveArgs(Spec{Resume: "x"})
	if err != nil || len(argv) < 3 || !filepath.IsAbs(argv[0]) {
		t.Errorf("argv = %q, err = %v", argv, err)
	}
	if !strings.Contains(strings.Join(argv, " "), "echo") {
		t.Errorf("not an echo loop: %q", argv)
	}
}
