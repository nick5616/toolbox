package agent

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

// TestMain lets the test binary play the claude CLI: when FAKE_CLAUDE is set
// it speaks stream-json on stdio (the re-exec helper pattern).
func TestMain(m *testing.M) {
	if mode := os.Getenv("FAKE_CLAUDE"); mode != "" {
		fakeCLI(mode)
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func emit(v any) {
	b, _ := json.Marshal(v)
	fmt.Fprintln(os.Stdout, string(b))
}

func initLine() map[string]any {
	return map[string]any{"type": "system", "subtype": "init", "session_id": "sess-1", "model": "claude-haiku-5-5",
		"permissionMode": "acceptEdits", "apiKeySource": "none", "claude_code_version": "9.9.9"}
}

func resultLine(sub, terminal string, isErr bool) map[string]any {
	return map[string]any{"type": "result", "subtype": sub, "is_error": isErr, "session_id": "sess-1",
		"result": "done", "structured_output": map[string]any{"ok": true}, "total_cost_usd": 0.05,
		"num_turns": 2, "duration_ms": 1234, "terminal_reason": terminal,
		"usage":      map[string]any{"input_tokens": 10, "output_tokens": 20, "cache_read_input_tokens": 300, "cache_creation_input_tokens": 40},
		"modelUsage": map[string]any{"claude-haiku-5-5": map[string]any{"costUSD": 0.05}}}
}

func fakeCLI(mode string) {
	if dump := os.Getenv("FAKE_CLAUDE_DUMP"); dump != "" {
		env := map[string]string{}
		for _, kv := range os.Environ() {
			if i := strings.IndexByte(kv, '='); i > 0 {
				env[kv[:i]] = kv[i+1:]
			}
		}
		cwd, _ := os.Getwd()
		b, _ := json.Marshal(map[string]any{"args": os.Args[1:], "env": env, "cwd": cwd})
		_ = os.WriteFile(dump, b, 0o644)
	}
	in := bufio.NewReaderSize(os.Stdin, 1<<20)
	switch mode {
	case "noresult":
		emit(initLine())
		fmt.Fprintln(os.Stderr, "boom: not signed in")
		os.Exit(3)
	case "hang":
		emit(initLine())
		time.Sleep(time.Minute)
		return
	}
	prompt, _ := in.ReadString('\n') // the user line
	if p := os.Getenv("FAKE_CLAUDE_PROMPT"); p != "" {
		_ = os.WriteFile(p, []byte(prompt), 0o644)
	}
	emit(initLine())
	switch mode {
	case "interrupt":
		for {
			l, err := in.ReadString('\n')
			if err != nil {
				return
			}
			if strings.Contains(l, `"subtype":"interrupt"`) && strings.Contains(l, `"request_id":"int-1"`) {
				emit(map[string]any{"type": "control_response", "response": map[string]any{"subtype": "success", "request_id": "int-1"}})
				emit(resultLine("error_during_execution", "aborted_streaming", true))
				os.Exit(1)
			}
		}
	case "bigline":
		emit(map[string]any{"type": "assistant", "message": map[string]any{"content": []any{map[string]any{"type": "text", "text": strings.Repeat("y", 1500<<10)}}}})
	case "many":
		for i := 0; i < 5000; i++ {
			emit(map[string]any{"type": "assistant", "message": map[string]any{"content": []any{map[string]any{"type": "text", "text": fmt.Sprintf("msg %d", i)}}}})
		}
	default:
		emit(map[string]any{"type": "assistant", "message": map[string]any{"content": []any{map[string]any{"type": "text", "text": "Working on it."}}}})
		emit(map[string]any{"type": "assistant", "message": map[string]any{"content": []any{map[string]any{"type": "tool_use", "id": "t1", "name": "Edit", "input": map[string]any{"file_path": "a.txt"}}}}})
		emit(map[string]any{"type": "user", "message": map[string]any{"content": []any{map[string]any{"type": "tool_result", "tool_use_id": "t1", "content": "ok"}}}})
	}
	emit(resultLine("success", "completed", false))
	// the CLI exits when stdin closes after the result
	for {
		if _, err := in.ReadString('\n'); err != nil {
			return
		}
	}
}

type dumpInfo struct {
	Args []string          `json:"args"`
	Env  map[string]string `json:"env"`
	Cwd  string            `json:"cwd"`
}

func readDump(t *testing.T, path string) dumpInfo {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var d dumpInfo
	if err := json.Unmarshal(b, &d); err != nil {
		t.Fatal(err)
	}
	return d
}

func startFake(t *testing.T, mode string, s Spec) (Run, string) {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("FAKE_CLAUDE", mode)
	dump := filepath.Join(dir, "dump.json")
	t.Setenv("FAKE_CLAUDE_DUMP", dump)
	if s.Dir == "" {
		s.Dir = dir
	}
	r, err := NewClaudeCode(os.Args[0]).Start(context.Background(), s)
	if err != nil {
		t.Fatal(err)
	}
	return r, dump
}

func drain[T any](ch <-chan T) <-chan []T {
	out := make(chan []T, 1)
	go func() {
		var all []T
		for v := range ch {
			all = append(all, v)
		}
		out <- all
	}()
	return out
}

func within[T any](t *testing.T, ch <-chan T, what string) T {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(30 * time.Second):
		t.Fatalf("timed out waiting for %s", what)
		panic("unreachable")
	}
}

func TestRunHappyPath(t *testing.T) {
	t.Setenv("CLAUDECODE", "1")
	t.Setenv("CLAUDE_CODE_ENTRYPOINT", "cli")
	t.Setenv("CLAUDE_PID", "42")
	t.Setenv("ANTHROPIC_API_KEY", "leaked-key")
	t.Setenv("KEEP_ME", "yes")
	tr := filepath.Join(t.TempDir(), "deep", "transcript.jsonl")
	promptFile := filepath.Join(t.TempDir(), "prompt.txt")
	t.Setenv("FAKE_CLAUDE_PROMPT", promptFile)

	r, dump := startFake(t, "ok", Spec{
		Kind: KindBuild, ItemID: "F-12", RunID: "r1", Model: "haiku", Effort: "low", Session: "uuid-1",
		Mode: "acceptEdits", Prompt: "Do the thing\nplease", Transcript: tr,
		HookEnv: []string{"FOUNDRY_ITEM=F-12"}, Env: []string{"TMPDIR=/x"},
	})
	evs, terms := drain(r.Events()), drain(r.Terminal())
	res, err := r.Wait()
	if err != nil {
		t.Fatal(err)
	}
	events, term := within(t, evs, "events"), within(t, terms, "terminal")

	var types []EventType
	for _, e := range events {
		types = append(types, e.Type)
	}
	want := []EventType{EvInit, EvText, EvToolUse, EvToolResult, EvResult}
	if !reflect.DeepEqual(types, want) {
		t.Errorf("event types = %v, want %v", types, want)
	}
	if res.Subtype != "success" || res.Session != "sess-1" || res.Turns != 2 || res.ExitCode != 0 ||
		res.USD != 0.05 || res.CacheRead != 300 || res.Model != "claude-haiku-5-5" || string(res.Output) != `{"ok":true}` {
		t.Errorf("result = %+v", res)
	}
	var all strings.Builder
	for _, b := range term {
		all.Write(b)
	}
	if p := plain([]byte(all.String())); !strings.Contains(p, "◆ claude-haiku-5-5 · effort low") || !strings.Contains(p, "⟡ Edit a.txt") || !strings.Contains(p, "✓ done") {
		t.Errorf("terminal:\n%s", p)
	}

	// transcript = every stdout line, verbatim, in order
	data, err := os.ReadFile(tr)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	if len(lines) != len(events) {
		t.Fatalf("transcript has %d lines for %d events", len(lines), len(events))
	}
	for i, e := range events {
		if lines[i] != string(e.Raw) {
			t.Errorf("transcript line %d differs from the event's raw line", i)
		}
	}

	// the prompt went in as one stream-json user line
	pb, _ := os.ReadFile(promptFile)
	var um struct {
		Type    string `json:"type"`
		Message struct {
			Role    string `json:"role"`
			Content string `json:"content"`
		} `json:"message"`
	}
	if err := json.Unmarshal(pb, &um); err != nil || um.Type != "user" || um.Message.Role != "user" || um.Message.Content != "Do the thing\nplease" {
		t.Errorf("prompt line %q: %v", pb, err)
	}

	d := readDump(t, dump)
	if !reflect.DeepEqual(d.Args, buildArgs(Spec{Kind: KindBuild, ItemID: "F-12", Model: "haiku", Effort: "low", Session: "uuid-1", Mode: "acceptEdits"})) {
		t.Errorf("args = %v", d.Args)
	}
	for _, k := range []string{"CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_PID", "ANTHROPIC_API_KEY"} {
		if v, ok := d.Env[k]; ok {
			t.Errorf("%s reached the CLI (%q)", k, v)
		}
	}
	if d.Env["KEEP_ME"] != "yes" || d.Env["FOUNDRY_ITEM"] != "F-12" || d.Env["TMPDIR"] != "/x" {
		t.Errorf("env additions/inheritance wrong: %v", d.Env["KEEP_ME"])
	}
	if !strings.EqualFold(filepath.Clean(d.Cwd), filepath.Clean(filepath.Dir(dump))) {
		t.Errorf("cwd = %q", d.Cwd)
	}
}

func TestRunInjectsAPIKey(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "old")
	r, dump := startFake(t, "ok", Spec{Kind: KindVerify, Prompt: "p", APIKey: "sk-test"})
	go func() {
		for range r.Events() {
		}
	}()
	go func() {
		for range r.Terminal() {
		}
	}()
	if _, err := r.Wait(); err != nil {
		t.Fatal(err)
	}
	if got := readDump(t, dump).Env["ANTHROPIC_API_KEY"]; got != "sk-test" {
		t.Errorf("key = %q", got)
	}
}

func TestRunCancelInterrupts(t *testing.T) {
	r, _ := startFake(t, "interrupt", Spec{Kind: KindBuild, Prompt: "p"})
	evs := drain(r.Events())
	drain(r.Terminal())
	r.Cancel()
	r.Cancel() // idempotent
	res, err := r.Wait()
	if err != nil {
		t.Fatalf("an interrupted run still returns its result: %v", err)
	}
	if res.Subtype != "error_during_execution" || res.Terminal != "aborted_streaming" || !res.IsError || res.ExitCode != 1 {
		t.Errorf("result = %+v", res)
	}
	events := within(t, evs, "events")
	if n := count(events, EvOther); n != 1 { // the control_response
		t.Errorf("other events = %d", n)
	}
}

func TestRunCancelKillsAfterGrace(t *testing.T) {
	old := killGrace
	killGrace = 300 * time.Millisecond
	defer func() { killGrace = old }()
	r, _ := startFake(t, "hang", Spec{Kind: KindBuild, Prompt: "p"})
	drain(r.Events())
	drain(r.Terminal())
	start := time.Now()
	r.Cancel()
	res, err := r.Wait()
	if !errors.Is(err, ErrNoResult) {
		t.Errorf("err = %v, want ErrNoResult", err)
	}
	if time.Since(start) > 20*time.Second {
		t.Error("kill took too long")
	}
	_ = res
}

func TestRunContextCancel(t *testing.T) {
	t.Setenv("FAKE_CLAUDE", "hang")
	ctx, cancel := context.WithCancel(context.Background())
	r, err := NewClaudeCode(os.Args[0]).Start(ctx, Spec{Kind: KindBuild, Dir: t.TempDir(), Prompt: "p"})
	if err != nil {
		t.Fatal(err)
	}
	drain(r.Events())
	drain(r.Terminal())
	cancel()
	_, err = r.Wait()
	if !errors.Is(err, context.Canceled) || !errors.Is(err, ErrNoResult) {
		t.Errorf("err = %v", err)
	}
}

func TestRunNoResult(t *testing.T) {
	r, _ := startFake(t, "noresult", Spec{Kind: KindBuild, Prompt: "p"})
	evs := drain(r.Events())
	drain(r.Terminal())
	res, err := r.Wait()
	if !errors.Is(err, ErrNoResult) || !strings.Contains(err.Error(), "not signed in") {
		t.Errorf("err = %v", err)
	}
	if res.ExitCode != 3 || res.Session != "sess-1" {
		t.Errorf("result = %+v", res)
	}
	if n := count(within(t, evs, "events"), EvStderr); n != 1 {
		t.Errorf("stderr events = %d", n)
	}
}

func TestRunOversizedLine(t *testing.T) {
	r, _ := startFake(t, "bigline", Spec{Kind: KindBuild, Prompt: "p"})
	evs := drain(r.Events())
	drain(r.Terminal())
	res, err := r.Wait()
	if err != nil || res.Subtype != "success" {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	events := within(t, evs, "events")
	if count(events, EvOther) != 1 || count(events, EvResult) != 1 {
		t.Errorf("events = %d (other %d)", len(events), count(events, EvOther))
	}
}

func TestRunSlowConsumerNeverBlocks(t *testing.T) {
	r, _ := startFake(t, "many", Spec{Kind: KindBuild, Prompt: "p"})
	// nobody reads yet: the run must still finish
	done := make(chan struct{})
	go func() { _, _ = r.Wait(); close(done) }()
	within(t, done, "Wait without a reader")
	n := 0
	for e := range r.Events() {
		if e.Type == EvText {
			if want := fmt.Sprintf("msg %d", n); e.Text != want {
				t.Fatalf("event %d text %q, want %q (order lost)", n, e.Text, want)
			}
			n++
		}
	}
	if n != 5000 {
		t.Errorf("got %d texts", n)
	}
	for range r.Terminal() {
	}
}

func TestStartErrors(t *testing.T) {
	_, err := NewClaudeCode(filepath.Join(t.TempDir(), "nope")).Start(context.Background(), Spec{Dir: t.TempDir(), Prompt: "p"})
	if !errors.Is(err, ErrNotFound) {
		t.Errorf("missing exe: %v", err)
	}
	if _, err := NewClaudeCode(os.Args[0]).Start(context.Background(), Spec{Prompt: "p"}); err == nil {
		t.Error("no project folder should fail")
	}
}

func TestCommandLineLimit(t *testing.T) {
	big := Spec{Kind: KindBuild, SystemAppend: strings.Repeat("x", 40000)}
	if n := commandLineLen("claude", buildArgs(big)); n <= maxCommandLine {
		t.Errorf("len %d should exceed the limit", n)
	}
}

// ---- argv ------------------------------------------------------------------

func TestBuildArgsGolden(t *testing.T) {
	hookExe := filepath.Join(t.TempDir(), "Program Files", "Toolbox", "toolbox.exe")
	quoted, _ := json.Marshal(`"` + filepath.ToSlash(hookExe) + `" foundry-hook`)
	s := Spec{
		Kind: KindBuild, ItemID: "F-12", Model: "sonnet", Effort: "high", Fallback: "haiku", Session: "u-1",
		Mode: "bypassPermissions", Allow: []string{"Bash(npm test:*)"}, Deny: []string{"Bash(curl:*)"},
		SystemAppend: "sys", Schema: json.RawMessage(`{"type":"object"}`), MaxBudgetUSD: 2.5, MaxTurns: 200,
		HookCommand: []string{hookExe, "foundry-hook"}, HookTimeout: 10,
	}
	got := buildArgs(s)
	hook := `{"hooks":{"PreToolUse":[{"hooks":[{"command":` + string(quoted) + `,"timeout":10,"type":"command"}],"matcher":"Edit|Write|MultiEdit|NotebookEdit|Bash"}]}}`
	want := []string{"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
		"--model", "sonnet", "--effort", "high", "--fallback-model", "haiku", "--session-id", "u-1",
		"--permission-mode", "bypassPermissions", "--permission-prompts", "none",
		"--allowedTools", "Bash(npm test:*)", "--disallowedTools"}
	want = append(want, denyList(s)...)
	want = append(want, "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", "project,local",
		"--exclude-dynamic-system-prompt-sections", "--append-system-prompt", "sys", "--json-schema", `{"type":"object"}`,
		"--max-budget-usd", "2.5", "--max-turns", "200", "--settings", hook, "--name", "F-12 build")
	if !reflect.DeepEqual(got, want) {
		t.Errorf("args differ:\n got %q\nwant %q", got, want)
	}
	// the hook command is a single string inside the JSON
	var doc struct {
		Hooks struct {
			Pre []struct {
				Matcher string `json:"matcher"`
				Hooks   []struct {
					Type    string `json:"type"`
					Command string `json:"command"`
					Timeout int    `json:"timeout"`
				} `json:"hooks"`
			} `json:"PreToolUse"`
		} `json:"hooks"`
	}
	if err := json.Unmarshal([]byte(hook), &doc); err != nil || len(doc.Hooks.Pre) != 1 {
		t.Fatal(err)
	}
	if got := hookSettings(s); got != hook {
		t.Errorf("hookSettings = %s", got)
	}
}

func TestBuildArgsPerKind(t *testing.T) {
	kinds := []Kind{KindSpec, KindQuickSpec, KindBuild, KindFix, KindRework, KindEscalate, KindVerify, KindCritic, KindRetro, KindScout, KindTriage}
	for _, k := range kinds {
		s := Spec{Kind: k, ItemID: "F-1", Model: "haiku", Session: "s", Mode: "default", Prompt: "p"}
		if k.ReadOnly() {
			s.Tools = []string{"Read", "Grep", "Glob"}
		}
		a := buildArgs(s)
		joined := strings.Join(a, "\x00")
		for _, need := range []string{"-p", "--permission-prompts\x00none", "--disallowedTools", "Bash(git commit:*)", "Bash(git push:*)",
			"--strict-mcp-config", "--disable-slash-commands", "--setting-sources\x00project,local", "--exclude-dynamic-system-prompt-sections", "--name\x00F-1 " + string(k)} {
			if !strings.Contains(joined, need) {
				t.Errorf("%s: argv lacks %q", k, need)
			}
		}
		if strings.Contains(joined, "--permission-mode") {
			t.Errorf("%s: default mode must not pass --permission-mode", k)
		}
		hasTools := strings.Contains(joined, "--tools\x00Read,Grep,Glob")
		if hasTools != k.ReadOnly() {
			t.Errorf("%s: --tools present = %v", k, hasTools)
		}
		for _, x := range a {
			if strings.Contains(x, "--dangerously") || x == "sh" || x == "-c" {
				t.Errorf("%s: unexpected arg %q", k, x)
			}
		}
	}
}

func TestBuildArgsVariants(t *testing.T) {
	idx := func(a []string, s string) int {
		for i, x := range a {
			if x == s {
				return i
			}
		}
		return -1
	}
	// resume + fork ignores the session ID; no hook, no limits
	a := buildArgs(Spec{Kind: KindFix, Resume: "old", Fork: true, Session: "ignored", Mode: "acceptEdits"})
	if i := idx(a, "--resume"); i < 0 || a[i+1] != "old" || idx(a, "--fork-session") < 0 || idx(a, "--session-id") >= 0 {
		t.Errorf("resume args: %q", a)
	}
	if idx(a, "--settings") >= 0 || idx(a, "--max-budget-usd") >= 0 || idx(a, "--max-turns") >= 0 || idx(a, "--json-schema") >= 0 {
		t.Errorf("unset options leaked: %q", a)
	}
	if a[len(a)-1] != "fix" {
		t.Errorf("name without an item = %q", a[len(a)-1])
	}
	// an empty, non-nil tool list is passed as ""
	a = buildArgs(Spec{Kind: KindTriage, Tools: []string{}})
	if i := idx(a, "--tools"); i < 0 || a[i+1] != "" {
		t.Errorf("empty tools: %q", a)
	}
	// resume without fork
	a = buildArgs(Spec{Kind: KindBuild, Resume: "r"})
	if idx(a, "--fork-session") >= 0 {
		t.Error("fork without Fork")
	}
	// Deny extras are appended once, with the baseline kept
	d := denyList(Spec{Deny: []string{"Bash(git commit:*)", "Edit"}})
	if len(d) != len(baselineDeny)+1 || d[len(d)-1] != "Edit" {
		t.Errorf("deny list = %q", d)
	}
}

func TestHookCommandQuoting(t *testing.T) {
	got := hookSettings(Spec{HookCommand: []string{"/usr/local/bin/toolbox", "foundry-hook"}})
	if !strings.Contains(got, `"command":"/usr/local/bin/toolbox foundry-hook"`) || strings.Contains(got, "timeout") {
		t.Errorf("hook = %s", got)
	}
	if hookSettings(Spec{}) != "" {
		t.Error("no hook command means no settings")
	}
	if quoteArg(`a"b`) != `"a\"b"` || quoteArg("") != `""` || quoteArg("plain") != "plain" {
		t.Error("quoteArg")
	}
}

func TestBuildEnv(t *testing.T) {
	parent := []string{"PATH=/bin", "CLAUDECODE=1", "claude_code_x=1", "CLAUDE_CODE_ENTRYPOINT=cli", "CLAUDE_PID=7", "CLAUDE_EFFORT=max",
		"ANTHROPIC_API_KEY=old", "Anthropic_Api_Key=old2", "CLAUDE_CODE_GIT_BASH_PATH=C:\\bash.exe", "=C:=C:\\work", "HOME=/h", "CLAUDEX=1"}
	got := buildEnv(parent, Spec{HookEnv: []string{"FOUNDRY_ITEM=F-1"}, Env: []string{"TMP=/t"}})
	want := []string{"PATH=/bin", "CLAUDE_CODE_GIT_BASH_PATH=C:\\bash.exe", "=C:=C:\\work", "HOME=/h", "CLAUDEX=1", "FOUNDRY_ITEM=F-1", "TMP=/t"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("env = %q", got)
	}
	got = buildEnv(parent, Spec{APIKey: "sk-1", Env: []string{"A=b"}})
	if got[len(got)-2] != "ANTHROPIC_API_KEY=sk-1" || got[len(got)-1] != "A=b" {
		t.Errorf("env with key = %q", got)
	}
	n := 0
	for _, kv := range got {
		if strings.HasPrefix(strings.ToUpper(kv), "ANTHROPIC_API_KEY=") {
			n++
		}
	}
	if n != 1 {
		t.Errorf("%d API key entries", n)
	}
}

func TestInteractiveArgs(t *testing.T) {
	t.Setenv("CLAUDECODE", "1")
	t.Setenv("CLAUDE_CODE_FOO", "x")
	run := NewClaudeCode("/abs/claude")
	if _, _, err := run.InteractiveArgs(Spec{}); err == nil {
		t.Error("needs a session")
	}
	argv, env, err := run.InteractiveArgs(Spec{Resume: "sess", Model: "opus", Mode: "acceptEdits", Deny: []string{"Edit"},
		HookCommand: []string{"/abs/toolbox", "foundry-hook"}, HookEnv: []string{"FOUNDRY_ITEM=F-1"}, APIKey: "sk-k"})
	if err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(argv, "\x00")
	for _, need := range []string{"/abs/claude\x00--resume\x00sess", "--model\x00opus", "--permission-mode\x00acceptEdits", "--disallowedTools", "Bash(git commit:*)",
		"--strict-mcp-config", "--setting-sources\x00project,local", "--settings\x00{"} {
		if !strings.Contains(joined, need) {
			t.Errorf("argv lacks %q: %q", need, argv)
		}
	}
	if argv[0] != "/abs/claude" || strings.Contains(joined, "\x00-p\x00") || strings.Contains(joined, "--output-format") {
		t.Errorf("interactive argv: %q", argv)
	}
	has := func(kv string) bool {
		for _, e := range env {
			if e == kv {
				return true
			}
		}
		return false
	}
	for _, kv := range []string{"FOUNDRY_ITEM=F-1", "ANTHROPIC_API_KEY=sk-k", "CLAUDECODE=", "CLAUDE_CODE_FOO="} {
		if !has(kv) {
			t.Errorf("env lacks %q: %q", kv, env)
		}
	}
	_, env, _ = run.InteractiveArgs(Spec{Resume: "sess"})
	if !has2(env, "ANTHROPIC_API_KEY=") {
		t.Errorf("plan billing blanks the key: %q", env)
	}
}

func has2(env []string, kv string) bool {
	for _, e := range env {
		if e == kv {
			return true
		}
	}
	return false
}

// ---- find ------------------------------------------------------------------

func TestFind(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "claude.exe")
	if err := os.WriteFile(exe, []byte("x"), 0o755); err != nil {
		t.Fatal(err)
	}
	notFound := func(string) (string, error) { return "", errors.New("not found") }
	if p, err := Find(exe, notFound); err != nil || p != exe {
		t.Errorf("configured: %q %v", p, err)
	}
	if _, err := Find(filepath.Join(dir, "missing"), notFound); !errors.Is(err, ErrNotFound) {
		t.Errorf("configured but missing: %v", err)
	}
	var asked []string
	look := func(n string) (string, error) {
		asked = append(asked, n)
		if n == "claude.exe" {
			return exe, nil
		}
		return "", errors.New("no")
	}
	if p, err := Find("", look); err != nil || p != exe || !reflect.DeepEqual(asked, []string{"claude", "claude.exe"}) {
		t.Errorf("lookup: %q %v asked %v", p, err, asked)
	}
	// nothing on PATH and nothing in the usual folders
	t.Setenv("USERPROFILE", dir)
	t.Setenv("APPDATA", dir)
	t.Setenv("HOME", dir)
	if p, err := Find("", notFound); err == nil && !strings.HasPrefix(p, "/opt") && !strings.HasPrefix(p, "/usr") {
		t.Errorf("unexpected hit %q", p)
	} else if err != nil && !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v", err)
	}
	// the install folders
	local := filepath.Join(dir, ".local", "bin")
	if err := os.MkdirAll(local, 0o755); err != nil {
		t.Fatal(err)
	}
	name := "claude"
	if strings.Contains(strings.ToLower(os.Getenv("OS")), "windows") {
		name = "claude.exe"
	}
	if err := os.WriteFile(filepath.Join(local, name), []byte("x"), 0o755); err != nil {
		t.Fatal(err)
	}
	if p, err := Find("", notFound); err != nil || filepath.Base(p) != name {
		t.Errorf("install folder: %q %v", p, err)
	}
}
