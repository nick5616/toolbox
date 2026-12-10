package agent

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// TestRealClaudeSmoke runs the real CLI once (Haiku, a read-only spec-like run
// with a tiny schema, a $0.20 cap). It costs real tokens, so it only runs with
// TOOLBOX_FOUNDRY_REAL=1.
func TestRealClaudeSmoke(t *testing.T) {
	if os.Getenv("TOOLBOX_FOUNDRY_REAL") != "1" {
		t.Skip("set TOOLBOX_FOUNDRY_REAL=1 to run the real Claude Code CLI")
	}
	exe, err := Find(os.Getenv("TOOLBOX_FOUNDRY_CLAUDE"), exec.LookPath)
	if err != nil {
		t.Skipf("claude not found: %v", err)
	}
	repo := t.TempDir()
	git := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	git("init", "-q")
	if err := os.WriteFile(filepath.Join(repo, "calc.py"), []byte("def add(a, b):\n    return a + b\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git("-c", "user.name=t", "-c", "user.email=t@example.com", "add", ".")
	git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "init")

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	tr := filepath.Join(t.TempDir(), "transcript.jsonl")
	r, err := NewClaudeCode(exe).Start(ctx, Spec{
		Kind: KindSpec, ItemID: "F-1", RunID: "smoke", Dir: repo, Model: "haiku", Session: "5f0d1c64-8d6e-4a9e-9d1f-0f1a2b3c4d5e",
		Mode: "default", Tools: readOnlyTools, Deny: baselineDeny,
		Prompt:       "Read calc.py and report its title and the files it names.",
		SystemAppend: "Answer only through the structured output.",
		Schema:       json.RawMessage(`{"type":"object","properties":{"title":{"type":"string"},"files":{"type":"array","items":{"type":"string"}}},"required":["title","files"],"additionalProperties":false}`),
		MaxBudgetUSD: 0.2, MaxTurns: 8, Transcript: tr,
	})
	if err != nil {
		t.Fatal(err)
	}
	evs, terms := drain(r.Events()), drain(r.Terminal())
	res, err := r.Wait()
	if err != nil {
		t.Fatalf("wait: %v", err)
	}
	events, term := <-evs, <-terms
	if res.Subtype != "success" || len(res.Output) == 0 || res.USD <= 0 || res.USD > 0.2 {
		t.Errorf("result = %+v", res)
	}
	var init *Event
	for i := range events {
		t.Logf("event %d: %s %s", i, events[i].Type, events[i].Tool)
		if events[i].Type == EvInit && init == nil {
			init = &events[i]
		}
	}
	if init == nil || init.APIKeySource == "" || len(term) == 0 {
		t.Errorf("events=%d init=%v terminal chunks=%d", len(events), init != nil, len(term))
	} else {
		t.Logf("model %s, key source %s, $%.4f, %d turns", init.Model, init.APIKeySource, res.USD, res.Turns)
	}
	if st, err := os.Stat(tr); err != nil || st.Size() == 0 {
		t.Errorf("transcript: %v", err)
	}
}

// readOnlyTools mirrors foundry.ReadOnlyTools (package agent cannot import foundry).
var readOnlyTools = []string{"Read", "Grep", "Glob"}
