package prompt

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/core/foundry"
	"toolbox/core/foundry/playbook"
)

var update = flag.Bool("update", false, "rewrite golden files")

var allKinds = []foundry.RunKind{
	"spec", "quick-spec", "build", "fix", "rework", "escalate",
	"verify", "critic", "retro", "scout", "triage",
}

// stubPlaybook keeps goldens independent of the real playbook wording.
func stubPlaybook() map[string]string {
	m := map[string]string{"principles.md": "# Principles\n\nPRINCIPLES BODY"}
	for _, n := range playbook.Names[1:] {
		m[n] = "# " + strings.TrimSuffix(n, ".md") + "\n\nPLAYBOOK BODY " + n
	}
	return m
}

func fixture(kind foundry.RunKind, resumed bool) foundry.PromptInput {
	spec := &foundry.Spec{
		Version: 2, By: "opus", Title: "Add dark mode", Summary: "A theme switch in Settings.",
		Markdown: "## Goal\n\nLet the user pick a dark theme.\n\n## Files\n\n- `src/theme.ts`",
		Acceptance: []foundry.Criterion{
			{ID: "A1", Text: "Choosing Dark sets data-theme=dark on the root.", Automated: true},
			{ID: "A2", Text: "The choice survives a reload.", Automated: false},
		},
		ManualTests: []foundry.ManualTest{
			{ID: "M1", Title: "Switch theme", Steps: []string{"Open Settings", "Pick Dark"}, Expected: "The window turns dark.", Result: "untested"},
		},
		Files: []string{"src/theme.ts", "src/theme.test.ts"},
		Size:  "s",
	}
	return foundry.PromptInput{
		Kind: kind,
		Item: foundry.Item{
			ID: "F-12", ProjectID: "p1", Title: "Add dark mode", Request: "Please add a dark mode to the app.",
			Stage: foundry.StageBuilding, Spec: spec, SpecVersion: 2, Round: 1, FixLoops: 2,
			Summary: "Added the theme store and the switch.",
			Touched: []string{"src/theme.ts", "src/theme.test.ts"},
		},
		Project:  foundry.Project{ID: "p1", Name: "demo"},
		Brief:    "# demo\n\nStack: node. Tests: npm test.",
		Playbook: stubPlaybook(),
		Active: []foundry.ActiveItem{
			{ID: "F-14", Title: "Rework the sidebar", Stage: foundry.StageBuilding, Files: []string{"src/sidebar.ts", "src/app.ts"}},
		},
		Busy:    map[string]string{"src/app.ts": "F-14", "src/sidebar.ts": "F-14"},
		Tickets: []foundry.Ticket{{ID: "T1", Test: "TestTheme", File: "src/theme.ts", Cause: "wrong attribute", Fix: "set data-theme", Owner: "mine"}},
		Notes: []foundry.ReviewNote{
			{Anchor: "A2", Quote: "The choice survives a reload.", Text: "Say where it is stored."},
			{Anchor: "Q1", Quote: "", Text: "Yes, use localStorage."},
			{Anchor: "", Text: "Keep it small."},
		},
		Broken: []foundry.ManualTest{
			{ID: "M1", Title: "Switch theme", Steps: []string{"Open Settings", "Pick Dark"}, Expected: "The window turns dark.", Note: "Only the sidebar changed.", Shots: []string{"C:/shots/1.png"}},
		},
		General:  "Also the title bar.",
		Diff:     "diff --git a/src/theme.ts b/src/theme.ts\n+const dark = true",
		TestOut:  "--- FAIL: TestTheme\n    theme_test.go:10: got light",
		TestCmd:  []string{"npm", "test", "--", "-t", "dark mode"},
		ExitCode: 1,
		Dirty:    []string{"src/theme.ts"},
		Ledger:   "7 items; median $1.20; 2 send-backs.",
		Lessons:  []foundry.Lesson{{Scope: "project", Text: "Run npm run gen after editing api/*.ts."}},
		Resumed:  resumed,
	}
}

func render(p foundry.Prompt) string {
	return p.System + "\n=====USER=====\n" + p.User + "\n=====SCHEMA=====\n" + string(p.Schema) + "\n"
}

func TestGolden(t *testing.T) {
	b := New()
	for _, k := range allKinds {
		for _, resumed := range []bool{false, true} {
			name := string(k) + "-new"
			if resumed {
				name = string(k) + "-resumed"
			}
			t.Run(name, func(t *testing.T) {
				p, err := b.Build(fixture(k, resumed))
				if err != nil {
					t.Fatal(err)
				}
				got := render(p)
				path := filepath.Join("testdata", name+".golden")
				if *update {
					if err := os.MkdirAll("testdata", 0o755); err != nil {
						t.Fatal(err)
					}
					if err := os.WriteFile(path, []byte(got), 0o644); err != nil {
						t.Fatal(err)
					}
					return
				}
				want, err := os.ReadFile(path)
				if err != nil {
					t.Fatalf("%v (run with -update)", err)
				}
				if string(bytes.ReplaceAll(want, []byte("\r\n"), []byte("\n"))) != got {
					t.Errorf("%s differs from golden (run with -update to accept):\n%s", name, got)
				}
			})
		}
	}
}

func TestDeterministic(t *testing.T) {
	b := New()
	for _, k := range allKinds {
		in := fixture(k, false)
		a, err := b.Build(in)
		if err != nil {
			t.Fatal(err)
		}
		for i := 0; i < 20; i++ {
			c, _ := b.Build(in)
			if render(a) != render(c) {
				t.Fatalf("%s: output changed between builds", k)
			}
		}
	}
}

func TestSystemStableAcrossItems(t *testing.T) {
	b := New()
	for _, k := range allKinds {
		one := fixture(k, false)
		two := fixture(k, true)
		two.Item = foundry.Item{ID: "F-99", Title: "Totally different secret title", Request: "Different request text", Stage: foundry.StageFixing, Spec: &foundry.Spec{Version: 1, Markdown: "other"}}
		two.Active = nil
		two.Busy = nil
		two.Tickets = nil
		two.Notes = nil
		two.Diff = "other diff"
		p1, _ := b.Build(one)
		p2, _ := b.Build(two)
		if p1.System != p2.System {
			t.Errorf("%s: System differs between items", k)
		}
		for _, leak := range []string{"F-12", "F-14", "Add dark mode", "dark mode to the app", "TestTheme", "F-99"} {
			if strings.Contains(p1.System, leak) {
				t.Errorf("%s: System leaks %q", k, leak)
			}
		}
	}
}

func TestSystemOrderAndFallback(t *testing.T) {
	in := fixture("build", false)
	p, _ := New().Build(in)
	i1 := strings.Index(p.System, "PRINCIPLES BODY")
	i2 := strings.Index(p.System, "PLAYBOOK BODY build.md")
	i3 := strings.Index(p.System, "Stack: node")
	if !(i1 >= 0 && i1 < i2 && i2 < i3) {
		t.Fatalf("order wrong: %d %d %d", i1, i2, i3)
	}
	// Missing playbook entries fall back to the defaults.
	in.Playbook = nil
	in.Brief = ""
	p, err := New().Build(in)
	if err != nil {
		t.Fatal(err)
	}
	d := playbook.Defaults()
	if !strings.Contains(p.System, strings.TrimSpace(d["build.md"])) || !strings.Contains(p.System, strings.TrimSpace(d["principles.md"])) {
		t.Error("defaults not used")
	}
	if strings.Contains(p.System, "Project brief") {
		t.Error("empty brief should be omitted")
	}
	// An override replaces only its own file.
	in.Playbook = map[string]string{"build.md": "# build\n\nMY OWN"}
	p, _ = New().Build(in)
	if !strings.Contains(p.System, "MY OWN") || !strings.Contains(p.System, strings.TrimSpace(d["principles.md"])) {
		t.Error("override not merged")
	}
}

func TestSchemasAndPlaybookFiles(t *testing.T) {
	b := New()
	d := playbook.Defaults()
	for _, k := range allKinds {
		in := fixture(k, false)
		in.Playbook = nil
		p, err := b.Build(in)
		if err != nil {
			t.Fatalf("%s: %v", k, err)
		}
		if len(p.Schema) == 0 || !json.Valid(p.Schema) {
			t.Errorf("%s: schema missing or invalid", k)
		}
		if string(p.Schema) != string(foundry.Schema(k)) {
			t.Errorf("%s: wrong schema", k)
		}
		if _, ok := d[playbook.FileFor(string(k))]; !ok {
			t.Errorf("%s: no playbook file", k)
		}
		if !strings.HasSuffix(p.User, finish+"\n") {
			t.Errorf("%s: user message does not end with the finish line", k)
		}
	}
}

func TestSizeBounds(t *testing.T) {
	b := New()
	for _, k := range allKinds {
		in := fixture(k, false)
		in.Playbook = nil
		in.Brief = ""
		p, err := b.Build(in)
		if err != nil {
			t.Fatal(err)
		}
		limit := 8000 // bytes: principles (~600 words) + kind (~500 words)
		switch k {
		case "triage", "verify", "retro", "quick-spec":
			limit = 5600 // Haiku-class runs: principles plus a short file
		}
		if len(p.System) > limit {
			t.Errorf("%s: System is %d bytes, limit %d", k, len(p.System), limit)
		}
		if len(p.User) > 6000 {
			t.Errorf("%s: User is %d bytes for a small fixture", k, len(p.User))
		}
	}
}

func TestUserContent(t *testing.T) {
	b := New()
	get := func(k foundry.RunKind, resumed bool, mut func(*foundry.PromptInput)) string {
		in := fixture(k, resumed)
		if mut != nil {
			mut(&in)
		}
		p, err := b.Build(in)
		if err != nil {
			t.Fatal(err)
		}
		return p.User
	}
	has := func(name, s string, want ...string) {
		t.Helper()
		for _, w := range want {
			if !strings.Contains(s, w) {
				t.Errorf("%s: missing %q in:\n%s", name, w, s)
			}
		}
	}
	lacks := func(name, s string, no ...string) {
		t.Helper()
		for _, w := range no {
			if strings.Contains(s, w) {
				t.Errorf("%s: should not contain %q", name, w)
			}
		}
	}

	spec := get("spec", false, nil)
	has("spec", spec, "F-12", "Please add a dark mode", "F-14", "Say where it is stored.", "answer to Q1")
	specR := get("spec", true, nil)
	has("spec resumed", specR, "version 3", "Say where it is stored.")
	lacks("spec resumed", specR, "Please add a dark mode", "F-14")

	build := get("build", false, nil)
	has("build", build, "Approved spec (v2)", `"id":"A1"`, `"automated":true`, `"id":"M1"`, "F-14 is changing these; leave them or do them last: src/app.ts, src/sidebar.ts", "uncommitted changes", "`npm test -- -t \"dark mode\"`", "rework round 1")
	lacks("build", build, `"result"`, "untested")

	fix := get("fix", true, nil)
	has("fix", fix, `"test":"TestTheme"`, "--- FAIL: TestTheme", "Fix these tickets only")
	lacks("fix", fix, "Approved spec", "Please add a dark mode")
	fixNew := get("fix", false, nil)
	has("fix new", fixNew, "Approved spec")

	esc := get("escalate", true, nil)
	has("escalate", esc, "Previous fix attempts did not work", "root cause")

	rw := get("rework", true, nil)
	has("rework", rw, "Only the sidebar changed.", "C:/shots/1.png", "Also the title bar.", "1. Open Settings")

	ver := get("verify", false, nil)
	has("verify", ver, "Exit code: 1", "other:<id>", "F-14 (building)", "Do not edit files")

	cr := get("critic", false, nil)
	has("critic", cr, "+const dark = true", "Choosing Dark sets")

	ret := get("retro", false, nil)
	has("retro", ret, "TestTheme", "Existing lessons", "npm run gen")

	sc := get("scout", false, nil)
	has("scout", sc, "build.md", "7 items", "Cite a source", "context engineering")
	lacks("scout", sc, "F-12")

	tr := get("triage", false, nil)
	has("triage", tr, "Please add a dark mode", "80 characters")

	// Problem text reaches the retro.
	pr := get("retro", false, func(in *foundry.PromptInput) {
		in.Item.Problem = &core.AppError{Message: "hook failed"}
	})
	has("retro problem", pr, "hook failed")
}

func TestErrors(t *testing.T) {
	b := New()
	if _, err := b.Build(foundry.PromptInput{Kind: "tests"}); err == nil {
		t.Error("tests kind should have no prompt")
	}
	in := fixture("build", false)
	in.Item.Spec = nil
	if _, err := b.Build(in); err == nil {
		t.Error("build without a spec should fail")
	}
}

func TestTrimming(t *testing.T) {
	in := fixture("verify", false)
	in.TestOut = strings.Repeat("x", 100000) + "THE END é"
	p, _ := New().Build(in)
	if len(p.User) > maxTestOut+4000 || !strings.Contains(p.User, "THE END") || !strings.Contains(p.User, "[... trimmed]") {
		t.Errorf("test output not tail-trimmed (len %d)", len(p.User))
	}
	in = fixture("critic", false)
	in.Diff = "START" + strings.Repeat("y", 200000)
	p, _ = New().Build(in)
	if len(p.User) > maxDiff+4000 || !strings.Contains(p.User, "START") {
		t.Errorf("diff not head-trimmed (len %d)", len(p.User))
	}
	// Output containing a code fence is wrapped in a longer one.
	in = fixture("verify", false)
	in.TestOut = "```\ninner\n```"
	p, _ = New().Build(in)
	if !strings.Contains(p.User, "````\n```\ninner\n```\n````") {
		t.Error("fence not widened")
	}
}
