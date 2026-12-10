package scan

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"toolbox/core/foundry/fixture"
)

var ctx = context.Background()

func fix(t *testing.T, kind string) string {
	t.Helper()
	dir, err := fixture.Make(filepath.Join(t.TempDir(), fixture.FolderName(kind)), kind)
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestScanFixtures(t *testing.T) {
	cases := []struct {
		kind      string
		isGit     bool
		stack     []string
		test      []string
		build     []string
		lint      []string
		dev       []string
		dirty     int
		busy      string
		wantFiles int
	}{
		{kind: fixture.KindGo, isGit: true, stack: []string{"go"}, test: []string{"go", "test", "./..."}, build: []string{"go", "build", "./..."}, lint: []string{"go", "vet", "./..."}, wantFiles: 9},
		{kind: fixture.KindNode, isGit: true, stack: []string{"node", "npm"}, test: []string{"npm", "test"}, dev: []string{"npm", "run", "dev"}, wantFiles: 10},
		{kind: fixture.KindPython, isGit: true, stack: []string{"python"}, test: []string{"python", "-m", "unittest"}, wantFiles: 9},
		{kind: fixture.KindHTML, isGit: true, stack: []string{"html"}, wantFiles: 9},
		{kind: fixture.KindNotGit, isGit: false, stack: []string{"html"}},
		{kind: fixture.KindFailing, isGit: true, stack: []string{"go"}, test: []string{"go", "test", "./..."}, build: []string{"go", "build", "./..."}, lint: []string{"go", "vet", "./..."}, wantFiles: 9},
		{kind: fixture.KindDirty, isGit: true, stack: []string{"go"}, test: []string{"go", "test", "./..."}, build: []string{"go", "build", "./..."}, lint: []string{"go", "vet", "./..."}, dirty: 2, wantFiles: 9},
		{kind: fixture.KindMerging, isGit: true, stack: []string{"go"}, test: []string{"go", "test", "./..."}, build: []string{"go", "build", "./..."}, lint: []string{"go", "vet", "./..."}, dirty: 1, busy: "merge", wantFiles: 10},
	}
	for _, c := range cases {
		t.Run(c.kind, func(t *testing.T) {
			dir := fix(t, c.kind)
			sc, err := New().Scan(ctx, dir)
			if err != nil {
				t.Fatal(err)
			}
			if sc.IsGit != c.isGit || !reflect.DeepEqual(sc.Stack, c.stack) {
				t.Fatalf("isGit %v stack %v", sc.IsGit, sc.Stack)
			}
			for name, pair := range map[string][2][]string{"test": {sc.TestCmd, c.test}, "build": {sc.BuildCmd, c.build}, "lint": {sc.LintCmd, c.lint}, "dev": {sc.DevCmd, c.dev}} {
				if len(pair[1]) == 0 && len(pair[0]) == 0 {
					continue
				}
				if !reflect.DeepEqual(pair[0], pair[1]) {
					t.Errorf("%s cmd = %v, want %v", name, pair[0], pair[1])
				}
			}
			if c.isGit {
				if sc.Branch == "" || len(sc.Head) != 40 || sc.Dirty != c.dirty || sc.Busy != c.busy || sc.LastCommit == 0 || sc.Fingerprint == "" || sc.Bytes == 0 {
					t.Fatalf("git facts: %+v", sc)
				}
				if c.kind != fixture.KindMerging && sc.Files < c.wantFiles-2 {
					t.Errorf("files = %d", sc.Files)
				}
				if len(sc.Remotes) != 0 {
					t.Errorf("remotes = %v", sc.Remotes)
				}
			} else if sc.Branch != "" || sc.Head != "" || sc.Fingerprint != "" {
				t.Fatalf("non-git has git facts: %+v", sc)
			}
			if sc.ScannedAt == 0 {
				t.Error("ScannedAt unset")
			}
			// Docs: README always, CLAUDE.md for the git fixtures, with digests.
			var names []string
			for _, d := range sc.Docs {
				names = append(names, d.Path)
				if d.Digest == "" || d.Bytes == 0 {
					t.Errorf("doc %+v lacks size or digest", d)
				}
			}
			wantDocs := []string{"CLAUDE.md", "README.md"}
			if c.kind == fixture.KindNotGit {
				wantDocs = []string{"README.md"}
			}
			if !reflect.DeepEqual(names, wantDocs) {
				t.Errorf("docs = %v, want %v", names, wantDocs)
			}
		})
	}
}

func TestScanFingerprintTracksHeadAndDirt(t *testing.T) {
	dir := fix(t, fixture.KindGo)
	s := New()
	a, _ := s.Scan(ctx, dir)
	b, _ := s.Scan(ctx, dir)
	if a.Fingerprint != b.Fingerprint {
		t.Fatal("fingerprint not stable")
	}
	os.WriteFile(filepath.Join(dir, "x.txt"), []byte("x"), 0o644)
	c, _ := s.Scan(ctx, dir)
	if c.Fingerprint == a.Fingerprint || c.Head != a.Head || c.Dirty != 1 || !reflect.DeepEqual(c.DirtyFiles, []string{"x.txt"}) {
		t.Fatalf("after dirt: %+v", c)
	}
}

func TestScanNeverWritesInsideTheRepo(t *testing.T) {
	dir := fix(t, fixture.KindDirty)
	before := snapshot(t, dir)
	for i := 0; i < 2; i++ {
		if _, err := New().Scan(ctx, dir); err != nil {
			t.Fatal(err)
		}
	}
	after := snapshot(t, dir)
	if !reflect.DeepEqual(before, after) {
		t.Fatalf("the scan changed the repo:\nbefore %v\nafter  %v", before, after)
	}
}

func snapshot(t *testing.T, dir string) map[string]string {
	t.Helper()
	out := map[string]string{}
	filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			return nil // folder times change when housekeeping runs in the fixture
		}
		info, _ := d.Info()
		rel, _ := filepath.Rel(dir, p)
		out[rel] = info.ModTime().String() + "/" + string(rune(info.Size()))
		return nil
	})
	return out
}

func TestScanFolderInsideAnotherRepoIsNotARepo(t *testing.T) {
	dir := fix(t, fixture.KindGo)
	sub := filepath.Join(dir, "inner")
	os.MkdirAll(sub, 0o755)
	os.WriteFile(filepath.Join(sub, "go.mod"), []byte("module x\n"), 0o644)
	sc, err := New().Scan(ctx, sub)
	if err != nil || sc.IsGit || !reflect.DeepEqual(sc.Stack, []string{"go"}) {
		t.Fatalf("%+v %v", sc, err)
	}
}

func TestScanErrors(t *testing.T) {
	if _, err := New().Scan(ctx, filepath.Join(t.TempDir(), "nope")); err == nil {
		t.Fatal("missing folder scanned")
	}
	f := filepath.Join(t.TempDir(), "file")
	os.WriteFile(f, nil, 0o644)
	if _, err := New().Scan(ctx, f); err == nil {
		t.Fatal("a file was scanned")
	}
}

func TestList(t *testing.T) {
	root := t.TempDir()
	for _, d := range []string{"beta", "Alpha", ".hidden", "gamma"} {
		os.MkdirAll(filepath.Join(root, d), 0o755)
	}
	os.WriteFile(filepath.Join(root, "file.txt"), nil, 0o644)
	os.WriteFile(filepath.Join(root, "archive.zip"), nil, 0o644)
	got, err := New().List(ctx, root)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{filepath.Join(root, "Alpha"), filepath.Join(root, "beta"), filepath.Join(root, "gamma")}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("List = %v, want %v", got, want)
	}
	if _, err := New().List(ctx, filepath.Join(root, "nope")); err == nil {
		t.Fatal("missing root listed")
	}
}

// TestDetectManifests covers stacks that have no fixture repo (no git needed).
func TestDetectManifests(t *testing.T) {
	cases := []struct {
		name  string
		files map[string]string
		stack []string
		test  string
		build string
		lint  string
		dev   string
	}{
		{"rust", map[string]string{"Cargo.toml": "[package]"}, []string{"rust"}, "cargo test", "cargo build", "cargo clippy", ""},
		{"dotnet", map[string]string{"App.csproj": "<Project/>"}, []string{"dotnet"}, "dotnet test", "dotnet build", "", ""},
		{"dotnet sln", map[string]string{"App.sln": ""}, []string{"dotnet"}, "dotnet test", "dotnet build", "", ""},
		{"unity", map[string]string{"Assets/x.cs": "", "ProjectSettings/p.asset": ""}, []string{"unity"}, "", "", "", ""},
		{"maven", map[string]string{"pom.xml": "<project/>"}, []string{"java"}, "mvn test", "mvn package", "", ""},
		{"gradle", map[string]string{"build.gradle": ""}, []string{"java"}, "gradle test", "gradle build", "", ""},
		{"ruby rspec", map[string]string{"Gemfile": "", "spec/a_spec.rb": ""}, []string{"ruby"}, "bundle exec rspec", "", "", ""},
		{"ruby rake", map[string]string{"Gemfile": ""}, []string{"ruby"}, "bundle exec rake test", "", "", ""},
		{"pnpm", map[string]string{"package.json": `{"scripts":{"test":"vitest","build":"vite build","lint":"eslint .","dev":"vite"}}`, "pnpm-lock.yaml": ""},
			[]string{"node", "pnpm"}, "pnpm test", "pnpm run build", "pnpm run lint", "pnpm run dev"},
		{"yarn typecheck", map[string]string{"package.json": `{"scripts":{"typecheck":"tsc","start":"node ."}}`, "yarn.lock": ""},
			[]string{"node", "yarn"}, "", "", "yarn run typecheck", "yarn start"},
		{"bun", map[string]string{"package.json": `{"scripts":{"test":"bun test"}}`, "bun.lockb": ""}, []string{"node", "bun"}, "bun run test", "", "", ""},
		{"npm default test script ignored", map[string]string{"package.json": `{"scripts":{"test":"echo \"Error: no test specified\" && exit 1"}}`},
			[]string{"node", "npm"}, "", "", "", ""},
		{"node broken json", map[string]string{"package.json": `{`}, []string{"node", "npm"}, "", "", "", ""},
		{"python uv pytest", map[string]string{"pyproject.toml": "[project]\ndependencies=['pytest']\n[tool.uv]\n"}, []string{"python", "uv"}, "uv run pytest", "", "", ""},
		{"python pytest", map[string]string{"requirements.txt": "pytest==8\n"}, []string{"python"}, "python -m pytest", "", "", ""},
		{"go and node", map[string]string{"go.mod": "module x", "package.json": `{"scripts":{"test":"x"}}`}, []string{"go", "node", "npm"}, "go test ./...", "go build ./...", "go vet ./...", ""},
		{"nothing", map[string]string{"notes.txt": "x"}, []string{}, "", "", "", ""},
		{"html with node is not html", map[string]string{"index.html": "", "package.json": "{}"}, []string{"node", "npm"}, "", "", "", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			dir := t.TempDir()
			for n, content := range c.files {
				p := filepath.Join(dir, filepath.FromSlash(n))
				os.MkdirAll(filepath.Dir(p), 0o755)
				if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			sc, err := New().Scan(ctx, dir)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(sc.Stack, c.stack) {
				t.Errorf("stack = %v, want %v", sc.Stack, c.stack)
			}
			for name, pair := range map[string][2]any{"test": {sc.TestCmd, c.test}, "build": {sc.BuildCmd, c.build}, "lint": {sc.LintCmd, c.lint}, "dev": {sc.DevCmd, c.dev}} {
				if got := strings.Join(pair[0].([]string), " "); got != pair[1].(string) {
					t.Errorf("%s = %q, want %q", name, got, pair[1])
				}
			}
		})
	}
}

func TestTaskAndMakeTargets(t *testing.T) {
	tf := "version: '3'\n\ntasks:\n  test:\n    cmds: [echo]\n  lint: # comment\n    cmds: [echo]\n  typecheck:\n  build:\n  other:\n"
	got := targetsFromText(t, tf, taskNameRe, "tasks:")
	for _, n := range []string{"test", "lint", "typecheck", "build"} {
		if !got[n] {
			t.Errorf("task %s not found in %v", n, got)
		}
	}
	if got["other"] || got["version"] {
		t.Errorf("unwanted targets: %v", got)
	}
	mk := "VAR := x\n.PHONY: test\ntest:\n\tgo test\ncheck: test\nbuild:\n\tgo build\nfoo: bar\n"
	got = targetsFromText(t, mk, makeNameRe, "")
	if !got["test"] || !got["check"] || !got["build"] || got["foo"] || got["VAR"] {
		t.Errorf("make targets = %v", got)
	}
}

func targetsFromText(t *testing.T, text string, re interface{}, after string) map[string]bool {
	t.Helper()
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "f"), []byte(text), 0o644)
	switch r := re.(type) {
	default:
		_ = r
	}
	if after != "" {
		return targets(dir, "f", taskNameRe, after)
	}
	return targets(dir, "f", makeNameRe, after)
}

func TestDocsDigest(t *testing.T) {
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "docs"), 0o755)
	body := "# Rules\n"
	os.WriteFile(filepath.Join(dir, "AGENTS.md"), []byte(body), 0o644)
	os.WriteFile(filepath.Join(dir, "readme.rst"), []byte("x"), 0o644)
	os.WriteFile(filepath.Join(dir, "SPEC.md"), []byte("s"), 0o644)
	os.WriteFile(filepath.Join(dir, "docs", "README.md"), []byte("d"), 0o644)
	os.WriteFile(filepath.Join(dir, "docs", "other.md"), []byte("o"), 0o644)
	sc, err := New().Scan(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	var paths []string
	for _, d := range sc.Docs {
		paths = append(paths, d.Path)
	}
	if want := []string{"AGENTS.md", "readme.rst", "SPEC.md", "docs/README.md"}; !reflect.DeepEqual(paths, want) {
		t.Fatalf("docs = %v, want %v", paths, want)
	}
	sum := sha256.Sum256([]byte(body))
	if sc.Docs[0].Digest != hex.EncodeToString(sum[:]) || sc.Docs[0].Bytes != int64(len(body)) {
		t.Fatalf("digest/size wrong: %+v", sc.Docs[0])
	}
}

func TestMonorepoNestedStack(t *testing.T) {
	// Wails-style: Go at the root, the frontend one folder down (tracked).
	dir := fix(t, fixture.KindGo)
	os.MkdirAll(filepath.Join(dir, "frontend"), 0o755)
	os.WriteFile(filepath.Join(dir, "frontend", "package.json"), []byte(`{"scripts":{"test":"vitest"}}`), 0o644)
	os.WriteFile(filepath.Join(dir, "frontend", "pnpm-lock.yaml"), nil, 0o644)
	cmd := New().(*scanner)
	if _, err := cmd.git.Commit(ctx, dir, []string{"frontend/package.json", "frontend/pnpm-lock.yaml"}, []string{"frontend"}); err != nil {
		t.Fatal(err)
	}
	sc, err := New().Scan(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"go", "node", "pnpm"}; !reflect.DeepEqual(sc.Stack, want) {
		t.Fatalf("stack = %v, want %v", sc.Stack, want)
	}
	if strings.Join(sc.TestCmd, " ") != "go test ./..." {
		t.Fatalf("test = %v", sc.TestCmd)
	}
	if len(sc.TopFolders) == 0 || sc.TopFolders[0] != "frontend" {
		t.Fatalf("top folders = %v", sc.TopFolders)
	}
}
