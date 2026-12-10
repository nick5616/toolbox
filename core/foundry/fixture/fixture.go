// Package fixture makes small throw-away repos for Foundry's tests and QA:
// one per stack, plus a repo with a failing test, a dirty one and one in the
// middle of a merge. Every git fixture has a working test command and a fake
// deploy script that writes a marker file. Nothing here touches the user's
// git configuration: identity is set in the fixture repo only.
package fixture

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"

	"toolbox/core/proc"
)

// Kinds a fixture can be.
const (
	KindGo      = "go"
	KindNode    = "node"
	KindPython  = "python"
	KindHTML    = "html"
	KindNotGit  = "notgit"  // a plain folder (HTML), no repo
	KindFailing = "failing" // a Go repo whose test fails
	KindDirty   = "dirty"   // a Go repo with an edited file and an untracked one
	KindMerging = "merging" // a Go repo in the middle of a conflicting merge
)

// Kinds lists every kind in a stable order.
func Kinds() []string {
	return []string{KindGo, KindNode, KindPython, KindHTML, KindNotGit, KindFailing, KindDirty, KindMerging}
}

// FolderName is the folder gen uses for a kind.
func FolderName(kind string) string {
	switch kind {
	case KindGo:
		return "go-app"
	case KindNode:
		return "node-app"
	case KindPython:
		return "python-app"
	case KindHTML:
		return "html-site"
	case KindNotGit:
		return "not-a-repo"
	case KindFailing:
		return "failing-tests"
	case KindDirty:
		return "dirty-repo"
	case KindMerging:
		return "mid-merge"
	}
	return kind
}

// TestCmd is the test command that works in a fixture of this kind ("" kinds
// without tests return nil).
func TestCmd(kind string) []string {
	switch kind {
	case KindGo, KindFailing, KindDirty, KindMerging:
		return []string{"go", "test", "./..."}
	case KindNode:
		return []string{"node", "--test"}
	case KindPython:
		return []string{"python", "-m", "unittest"}
	}
	return nil
}

// DeployCmd runs the fixture's fake deploy script (cwd = the repo); it writes
// deployed.marker.
func DeployCmd() []string {
	if runtime.GOOS == "windows" {
		return []string{"cmd", "/c", `.\deploy.cmd`}
	}
	return []string{"sh", "deploy.sh"}
}

// MarkerFile is what the deploy script writes.
const MarkerFile = "deployed.marker"

// Make creates the fixture repo of the given kind in dir (created if
// missing; must be empty) and returns its absolute path. Git fixtures have
// two commits on branch main.
func Make(dir, kind string) (string, error) {
	files, ok := kindFiles(kind)
	if !ok {
		return "", fmt.Errorf("unknown fixture kind %q", kind)
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	if ents, err := os.ReadDir(abs); err == nil && len(ents) > 0 {
		return "", fmt.Errorf("%s is not empty", abs)
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return "", err
	}
	if err := writeAll(abs, files); err != nil {
		return "", err
	}
	if kind == KindNotGit {
		return abs, nil
	}
	if err := runGit(abs, "init", "-q", "-b", "main"); err != nil {
		return "", err
	}
	// Identity and housekeeping settings go straight into the fixture repo's
	// own config file (no process per setting); the user's config is untouched.
	cfg := "[user]\n\tname = Foundry Fixture\n\temail = fixture@example.invalid\n[commit]\n\tgpgsign = false\n" +
		"[core]\n\tautocrlf = false\n\tsafecrlf = false\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n"
	f, err := os.OpenFile(filepath.Join(abs, ".git", "config"), os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return "", err
	}
	_, werr := f.WriteString(cfg)
	if err := errors.Join(werr, f.Close()); err != nil {
		return "", err
	}
	if err := runGit(abs, "add", "-A"); err != nil {
		return "", err
	}
	if err := runGit(abs, "commit", "-q", "-m", "Initial commit"); err != nil {
		return "", err
	}
	// A second commit so the history has some churn.
	if err := os.WriteFile(filepath.Join(abs, "CHANGELOG.md"), []byte("# Changelog\n\n- first version\n"), 0o644); err != nil {
		return "", err
	}
	if err := runGit(abs, "add", "-A"); err != nil {
		return "", err
	}
	if err := runGit(abs, "commit", "-q", "-m", "Add changelog"); err != nil {
		return "", err
	}
	switch kind {
	case KindDirty:
		if err := os.WriteFile(filepath.Join(abs, "main.go"), []byte(goMain+"\n// edited, not committed\n"), 0o644); err != nil {
			return "", err
		}
		if err := os.WriteFile(filepath.Join(abs, "notes.txt"), []byte("my own notes\n"), 0o644); err != nil {
			return "", err
		}
	case KindMerging:
		if err := makeConflict(abs); err != nil {
			return "", err
		}
	}
	return abs, nil
}

func makeConflict(abs string) error {
	w := func(s string) error { return os.WriteFile(filepath.Join(abs, "shared.txt"), []byte(s), 0o644) }
	steps := []func() error{
		func() error { return w("line one\n") },
		func() error { return runGit(abs, "add", "-A") },
		func() error { return runGit(abs, "commit", "-q", "-m", "Add shared.txt") },
		func() error { return runGit(abs, "checkout", "-q", "-b", "feature") },
		func() error { return w("line one, feature edit\n") },
		func() error { return runGit(abs, "commit", "-q", "-a", "-m", "Edit on feature") },
		func() error { return runGit(abs, "checkout", "-q", "main") },
		func() error { return w("line one, main edit\n") },
		func() error { return runGit(abs, "commit", "-q", "-a", "-m", "Edit on main") },
	}
	for _, s := range steps {
		if err := s(); err != nil {
			return err
		}
	}
	// The merge itself conflicts: exit code 1 is expected.
	code, out, err := gitRaw(abs, "merge", "--no-edit", "feature")
	if err != nil && code != 1 {
		return fmt.Errorf("git merge: %w\n%s", err, out)
	}
	return nil
}

func writeAll(root string, files map[string]string) error {
	names := make([]string, 0, len(files))
	for n := range files {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		p := filepath.Join(root, filepath.FromSlash(n))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			return err
		}
		mode := os.FileMode(0o644)
		if strings.HasSuffix(n, ".sh") {
			mode = 0o755
		}
		if err := os.WriteFile(p, []byte(files[n]), mode); err != nil {
			return err
		}
	}
	return nil
}

var (
	gitOnce sync.Once
	gitPath string
	gitErr  error
)

func gitRaw(dir string, args ...string) (int, string, error) {
	gitOnce.Do(func() { gitPath, gitErr = exec.LookPath("git") })
	if gitErr != nil {
		return -1, "", gitErr
	}
	var buf bytes.Buffer
	var mu sync.Mutex
	add := func(l string) { mu.Lock(); buf.WriteString(l + "\n"); mu.Unlock() }
	res, err := proc.Run(context.Background(), proc.Spec{
		Path: gitPath, Args: append([]string{"-c", "core.autocrlf=false"}, args...), Dir: dir,
		Env:      []string{"GIT_TERMINAL_PROMPT=0", "GIT_EDITOR=true", "GIT_CONFIG_NOSYSTEM=1"},
		OnStdout: add, OnStderr: add,
	})
	return res.ExitCode, buf.String(), err
}

func runGit(dir string, args ...string) error {
	_, out, err := gitRaw(dir, args...)
	if err != nil {
		return fmt.Errorf("git %s: %w\n%s", strings.Join(args, " "), err, out)
	}
	return nil
}

const goMain = `package main

import "fmt"

// Add returns a+b.
func Add(a, b int) int { return a + b }

func main() { fmt.Println(Add(1, 2)) }
`

const goTest = `package main

import "testing"

func TestAdd(t *testing.T) {
	if got := Add(1, 2); got != 3 {
		t.Fatalf("Add(1, 2) = %d, want 3", got)
	}
}
`

const goTestFailing = `package main

import "testing"

func TestAdd(t *testing.T) {
	if got := Add(1, 2); got != 4 {
		t.Fatalf("Add(1, 2) = %d, want 4", got)
	}
}
`

func common(name string) map[string]string {
	return map[string]string{
		"README.md":  "# " + name + "\n\nA fixture repo for Foundry's tests.\n",
		"CLAUDE.md":  "# " + name + "\n\nKeep changes small. Run the tests before you finish.\n",
		".gitignore": MarkerFile + "\n",
		"deploy.sh":  "#!/bin/sh\necho deployed > " + MarkerFile + "\n",
		"deploy.cmd": "@echo deployed> " + MarkerFile + "\r\n",
	}
}

func kindFiles(kind string) (map[string]string, bool) {
	var f map[string]string
	switch kind {
	case KindGo, KindDirty, KindMerging, KindFailing:
		f = common("Go fixture")
		f["go.mod"] = "module example.com/fixturego\n\ngo 1.21\n"
		f["main.go"] = goMain
		f["main_test.go"] = goTest
		if kind == KindFailing {
			f["main_test.go"] = goTestFailing
		}
	case KindNode:
		f = common("Node fixture")
		f["package.json"] = `{
  "name": "fixture-node",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "test": "node --test",
    "dev": "node index.js"
  }
}
`
		f["package-lock.json"] = `{
  "name": "fixture-node",
  "version": "1.0.0",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": { "name": "fixture-node", "version": "1.0.0" }
  }
}
`
		f["index.js"] = "function add(a, b) {\n  return a + b;\n}\n\nmodule.exports = { add };\n"
		f["index.test.js"] = "const test = require('node:test');\nconst assert = require('node:assert');\nconst { add } = require('./index.js');\n\ntest('add', () => {\n  assert.strictEqual(add(1, 2), 3);\n});\n"
	case KindPython:
		f = common("Python fixture")
		f["pyproject.toml"] = "[project]\nname = \"fixture-python\"\nversion = \"1.0.0\"\n"
		f["app.py"] = "def add(a, b):\n    return a + b\n\n\nclass Calculator:\n    def total(self, items):\n        return sum(items)\n"
		f["test_app.py"] = "import unittest\n\nfrom app import add\n\n\nclass AddTest(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(1, 2), 3)\n\n\nif __name__ == \"__main__\":\n    unittest.main()\n"
	case KindHTML:
		f = common("HTML fixture")
		f["index.html"] = "<!doctype html>\n<html>\n<head><title>Fixture</title><link rel=\"stylesheet\" href=\"style.css\"></head>\n<body><h1>Hello</h1></body>\n</html>\n"
		f["style.css"] = "body { font-family: sans-serif; }\n"
	case KindNotGit:
		f = map[string]string{
			"index.html": "<!doctype html>\n<html><body><p>Not a repo.</p></body></html>\n",
			"README.md":  "# Not a repo\n",
		}
	default:
		return nil, false
	}
	return f, true
}
