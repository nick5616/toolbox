package brief

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core/foundry"
	"toolbox/core/foundry/fixture"
	"toolbox/core/foundry/git"
	"toolbox/core/foundry/scan"
)

var ctx = context.Background()

func project(t *testing.T, dir string) foundry.Project {
	t.Helper()
	sc, err := scan.New().Scan(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	return foundry.Project{ID: "p1", Name: "demo", Path: dir, Scan: sc}
}

func fix(t *testing.T, kind string) string {
	t.Helper()
	dir, err := fixture.Make(filepath.Join(t.TempDir(), "r"), kind)
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestBriefContentAndDeterminism(t *testing.T) {
	dir := fix(t, fixture.KindGo)
	p := project(t, dir)
	p.TestCmd = []string{"go", "test", "./..."}
	lessons := []foundry.Lesson{
		{ID: "L2", Scope: "global", Text: "Prefer small diffs.", Status: "accepted"},
		{ID: "L1", Scope: "project", Text: "Run  gofmt\nbefore committing.", Status: "accepted"},
		{ID: "L3", Scope: "project", Text: "Proposed, not yet trusted.", Status: "proposed"},
		{ID: "L4", Scope: "project", Text: "Dismissed.", Status: "dismissed"},
	}
	b := New()
	one, err := b.Brief(ctx, foundry.BriefInput{Project: p, Lessons: lessons})
	if err != nil {
		t.Fatal(err)
	}
	two, err := b.Brief(ctx, foundry.BriefInput{Project: p, Lessons: []foundry.Lesson{lessons[3], lessons[2], lessons[1], lessons[0]}})
	if err != nil {
		t.Fatal(err)
	}
	if one != two {
		t.Fatalf("not deterministic:\n%s\n---\n%s", one, two)
	}
	for _, want := range []string{
		"# Project: demo", "- Stack: go", "- Branch: main", "test `go test ./...`", "build `go build ./...`",
		"## Rules from CLAUDE.md", "Keep changes small.", "## Repo map", "main.go — Add", "main_test.go — TestAdd",
		"## Lessons learned", "- Run gofmt before committing.\n- Prefer small diffs.",
	} {
		if !strings.Contains(one, want) {
			t.Errorf("brief lacks %q:\n%s", want, one)
		}
	}
	for _, bad := range []string{"Proposed, not yet", "Dismissed."} {
		if strings.Contains(one, bad) {
			t.Errorf("brief contains %q", bad)
		}
	}
	if !strings.HasSuffix(one, "\n") || strings.HasSuffix(one, "\n\n") {
		t.Errorf("brief should end in exactly one newline")
	}
	// Different lessons, different bytes.
	three, _ := b.Brief(ctx, foundry.BriefInput{Project: p})
	if three == one || strings.Contains(three, "Lessons learned") {
		t.Error("lessons not reflected")
	}
}

func TestBriefChangesWithHeadAndSurvivesNonGit(t *testing.T) {
	dir := fix(t, fixture.KindGo)
	before, err := New().Brief(ctx, foundry.BriefInput{Project: project(t, dir)})
	if err != nil {
		t.Fatal(err)
	}
	os.WriteFile(filepath.Join(dir, "extra.go"), []byte("package main\n\nfunc Extra() {}\n"), 0o644)
	if _, err := git.NewClient("").Commit(ctx, dir, []string{"extra.go"}, []string{"extra"}); err != nil {
		t.Fatal(err)
	}
	after, _ := New().Brief(ctx, foundry.BriefInput{Project: project(t, dir)})
	if before == after || !strings.Contains(after, "extra.go — Extra") {
		t.Fatalf("map did not follow the repo:\n%s", after)
	}
	plain := fix(t, fixture.KindNotGit)
	out, err := New().Brief(ctx, foundry.BriefInput{Project: project(t, plain)})
	if err != nil || !strings.Contains(out, "Not a git repository") || !strings.Contains(out, "no map") {
		t.Fatalf("non-git: %v\n%s", err, out)
	}
	if _, err := New().Brief(ctx, foundry.BriefInput{}); err == nil {
		t.Fatal("a project without a path should fail")
	}
}

func TestBriefSizeCap(t *testing.T) {
	dir := fix(t, fixture.KindGo)
	// A big rules file, many folders and files with long names, many lessons.
	os.WriteFile(filepath.Join(dir, "CLAUDE.md"), []byte(strings.Repeat("A rule that goes on and on and on.\n", 1500)), 0o644)
	os.WriteFile(filepath.Join(dir, "AGENTS.md"), []byte(strings.Repeat("Agents file line.\n", 1500)), 0o644)
	var batch []string
	flush := func() {
		if len(batch) == 0 {
			return
		}
		if _, err := git.NewClient("").Commit(ctx, dir, batch, []string{"batch"}); err != nil {
			t.Fatal(err)
		}
		batch = nil
	}
	long := strings.Repeat("very-long-name-", 4)
	for d := 0; d < 90; d++ {
		for f := 0; f < 8; f++ {
			rel := fmt.Sprintf("area%02d/%sdir/%s%d.go", d, long, long, f)
			p := filepath.Join(dir, filepath.FromSlash(rel))
			os.MkdirAll(filepath.Dir(p), 0o755)
			os.WriteFile(p, []byte(fmt.Sprintf("package a\n\nfunc %sFunc%d() {}\n\ntype %sType%d struct{}\n", "Alpha", f, "Beta", f)), 0o644)
			batch = append(batch, rel)
			if len(batch) == 200 {
				flush()
			}
		}
	}
	batch = append(batch, "CLAUDE.md", "AGENTS.md")
	flush()
	var lessons []foundry.Lesson
	for i := 0; i < 80; i++ {
		lessons = append(lessons, foundry.Lesson{ID: fmt.Sprintf("L%03d", i), Scope: "project", Status: "accepted", Text: strings.Repeat("lesson text ", 60)})
	}
	out, err := New().Brief(ctx, foundry.BriefInput{Project: project(t, dir), Lessons: lessons})
	if err != nil {
		t.Fatal(err)
	}
	if len(out) > MaxTokens*charsPerToken {
		t.Fatalf("brief is %d bytes (> %d)", len(out), MaxTokens*charsPerToken)
	}
	mapPart := out[strings.Index(out, "## Repo map"):]
	if i := strings.Index(mapPart, "## Lessons"); i >= 0 {
		mapPart = mapPart[:i]
	}
	if n := strings.Count(mapPart, "\n"); n > MaxMapLines+5 {
		t.Fatalf("map has %d lines", n)
	}
	if !strings.Contains(out, "[… the rest is in the file]") {
		t.Fatal("long rules file not marked as cut")
	}
	// Rules: at most 2 000 tokens (8 000 bytes) of text in all.
	rules := out[strings.Index(out, "## Rules from"):strings.Index(out, "## Repo map")]
	if len(rules) > RulesTokens*charsPerToken+400 {
		t.Fatalf("rules section is %d bytes", len(rules))
	}
	again, _ := New().Brief(ctx, foundry.BriefInput{Project: project(t, dir), Lessons: lessons})
	if again != out {
		t.Fatal("not deterministic on a big repo")
	}
}

func TestRepoMapExpandsByChurn(t *testing.T) {
	tracked := []string{"a/one.txt", "a/two.txt", "b/one.txt", "b/two.txt", "c/x.txt", "root.txt"}
	churn := map[string]int{"b/one.txt": 9, "b/two.txt": 4, "a/one.txt": 1}
	// root: 1 file + 3 folders = 4 lines; budget 6 lets one folder (2 lines) open.
	m := repoMap(t.TempDir(), tracked, churn, 6, true)
	if !strings.Contains(m, "- b/\n  - one.txt\n  - two.txt\n") || !strings.Contains(m, "- a/ (2 files)") || !strings.Contains(m, "- c/ (1 files)") {
		t.Fatalf("map:\n%s", m)
	}
	// With room for everything, all open.
	m = repoMap(t.TempDir(), tracked, churn, 100, true)
	if strings.Contains(m, "files)") {
		t.Fatalf("expected a full map:\n%s", m)
	}
	// Many files in one folder: shows 40 and a count.
	var many []string
	for i := 0; i < 100; i++ {
		many = append(many, fmt.Sprintf("d/f%03d.txt", i))
	}
	m = repoMap(t.TempDir(), many, nil, 100, true)
	if !strings.Contains(m, "- … +60 more files") {
		t.Fatalf("map:\n%s", m)
	}
}

func TestSymbols(t *testing.T) {
	dir := t.TempDir()
	files := map[string]string{
		"a.go":  "package a\n\nfunc Run() {}\nfunc (s *Server) Start() {}\ntype Config struct{}\nvar Default = 1\nconst Max = 2\nfunc init() {}\n\t\tfunc indented() {}\n",
		"b.ts":  "export function load() {}\nexport default class Store {}\nexport const x = 1\ninterface Props {}\ntype Id = string\nconst local = 1\n  const nested = 2\n",
		"c.py":  "def top():\n    def inner(): pass\nclass Thing:\n    def method(self): pass\nasync def go(): pass\n",
		"d.cs":  "namespace X {\n    public sealed class Widget {}\n    internal interface IThing {}\n}\n",
		"e.rs":  "pub fn start() {}\nstruct Hidden;\npub(crate) enum Mode {}\nimpl Foo {}\n    fn nested() {}\n",
		"f.js":  "function a() {}\nasync function b() {}\n",
		"g.txt": "func Nope() {}\n",
	}
	want := map[string]string{
		"a.go":  "Run, Server.Start, Config, Default, Max",
		"b.ts":  "load, Store, x, Props, Id, local",
		"c.py":  "top, Thing, go",
		"d.cs":  "Widget, IThing",
		"e.rs":  "start, Hidden, Mode",
		"f.js":  "a, b",
		"g.txt": "",
	}
	for n, c := range files {
		os.WriteFile(filepath.Join(dir, n), []byte(c), 0o644)
		if got := strings.Join(symbolsOf(dir, n), ", "); got != want[n] {
			t.Errorf("%s: %q, want %q", n, got, want[n])
		}
	}
	big := strings.Repeat("// x\n", 50000) + "func Late() {}\n"
	os.WriteFile(filepath.Join(dir, "big.go"), []byte(big), 0o644)
	if s := symbolsOf(dir, "big.go"); len(s) != 0 {
		t.Errorf("a file over 200 KB was read: %v", s)
	}
}
