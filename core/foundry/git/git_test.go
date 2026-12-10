package git

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"

	"toolbox/core/foundry"
	"toolbox/core/foundry/fixture"
	"toolbox/core/proc"
)

var ctx = context.Background()

func repo(t *testing.T, kind string) string {
	t.Helper()
	dir, err := fixture.Make(filepath.Join(t.TempDir(), "r"), kind)
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

// sh runs git in dir for test set-up and inspection (stdout lines).
func sh(t *testing.T, dir string, args ...string) []string {
	t.Helper()
	out, err := NewClient("").ok(ctx, dir, args...)
	if err != nil {
		t.Fatalf("git %v: %v", args, err)
	}
	return out
}

func write(t *testing.T, dir, rel, content string) {
	t.Helper()
	p := filepath.Join(dir, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func sorted(s []string) []string {
	out := append([]string{}, s...)
	sort.Strings(out)
	return out
}

func TestHeadBranchAndUnborn(t *testing.T) {
	g := New("")
	dir := repo(t, fixture.KindGo)
	sha, branch, err := g.Head(ctx, dir)
	if err != nil || len(sha) != 40 || branch != "main" {
		t.Fatalf("Head = %q %q %v", sha, branch, err)
	}
	empty := t.TempDir()
	if err := g.Init(ctx, empty); err != nil {
		t.Fatal(err)
	}
	sha, branch, err = g.Head(ctx, empty)
	if err != nil || sha != "" || branch == "" {
		t.Fatalf("unborn Head = %q %q %v", sha, branch, err)
	}
	if _, _, err := g.Head(ctx, t.TempDir()); err == nil {
		t.Fatal("Head of a plain folder should fail")
	}
}

func TestCommitOnlyTouchedFiles(t *testing.T) {
	g := New("")
	dir := repo(t, fixture.KindGo)
	// The person's own work: an edited tracked file and a new file.
	write(t, dir, "main_test.go", "package main\n\n// mine\n")
	write(t, dir, "notes.txt", "mine\n")
	// The item's work: edit, new file (in a new folder), a deletion, an ignored file.
	write(t, dir, "main.go", "package main\n\nfunc main() {}\n")
	write(t, dir, "pkg/new.go", "package pkg\n")
	if err := os.Remove(filepath.Join(dir, "CHANGELOG.md")); err != nil {
		t.Fatal(err)
	}
	write(t, dir, fixture.MarkerFile, "x")
	touched := []string{"main.go", "pkg/new.go", "CHANGELOG.md", fixture.MarkerFile, "never-existed.txt"}
	sha, err := g.Commit(ctx, dir, touched, []string{"Add pkg (F-1)", "Summary line", "", "Foundry-Item: F-1"})
	if err != nil {
		t.Fatal(err)
	}
	files := sorted(sh(t, dir, "show", "--format=", "--name-only", sha))
	if want := []string{"CHANGELOG.md", "main.go", "pkg/new.go"}; !reflect.DeepEqual(files, want) {
		t.Fatalf("commit files = %v, want %v", files, want)
	}
	st, err := g.Status(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"main_test.go", "notes.txt"}; !reflect.DeepEqual(sorted(st), want) {
		t.Fatalf("status after commit = %v, want %v", st, want)
	}
	// The person's file was not staged either.
	if staged := sh(t, dir, "diff", "--cached", "--name-only"); len(staged) != 0 {
		t.Fatalf("staged after commit: %v", staged)
	}
	msg := strings.Join(sh(t, dir, "log", "-1", "--format=%B"), "\n")
	for _, want := range []string{"Add pkg (F-1)", "Summary line", "Foundry-Item: F-1"} {
		if !strings.Contains(msg, want) {
			t.Fatalf("message %q lacks %q", msg, want)
		}
	}
	// Nothing changed in these files any more.
	if _, err := g.Commit(ctx, dir, touched, []string{"again"}); !errors.Is(err, ErrNothingToCommit) {
		t.Fatalf("second commit err = %v, want ErrNothingToCommit", err)
	}
}

func TestCommitRefusesBadPaths(t *testing.T) {
	g := New("")
	dir := repo(t, fixture.KindGo)
	for _, p := range []string{"../x", ".git/config", filepath.Join(dir, "main.go"), "a/../../b"} {
		if _, err := g.Commit(ctx, dir, []string{p}, []string{"x"}); err == nil || errors.Is(err, ErrNothingToCommit) {
			t.Errorf("path %q accepted (err %v)", p, err)
		}
	}
}

func TestCommitHonoursRepoHooks(t *testing.T) {
	g := New("")
	dir := repo(t, fixture.KindGo)
	hook := "#!/bin/sh\necho hook says no: lint failed >&2\nexit 1\n"
	if err := os.WriteFile(filepath.Join(dir, ".git", "hooks", "pre-commit"), []byte(hook), 0o755); err != nil {
		t.Fatal(err)
	}
	write(t, dir, "main.go", "package main\n\nfunc main() {}\n")
	head, _, _ := g.Head(ctx, dir)
	_, err := g.Commit(ctx, dir, []string{"main.go"}, []string{"x"})
	if err == nil || !strings.Contains(err.Error(), "hook says no: lint failed") {
		t.Fatalf("err = %v, want the hook's output", err)
	}
	if h2, _, _ := g.Head(ctx, dir); h2 != head {
		t.Fatal("HEAD moved despite the hook failing")
	}
	if staged := sh(t, dir, "diff", "--cached", "--name-only"); len(staged) != 0 {
		t.Fatalf("files left staged after a failed commit: %v", staged)
	}
}

func TestCommitsInParallelOnOneRepo(t *testing.T) {
	g := New("")
	dir := repo(t, fixture.KindGo)
	var wg sync.WaitGroup
	errs := make([]error, 6)
	for i := range errs {
		write(t, dir, "f"+string(rune('a'+i))+".txt", "x\n")
	}
	for i := range errs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = g.Commit(ctx, dir, []string{"f" + string(rune('a'+i)) + ".txt"}, []string{"c"})
		}()
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Errorf("commit %d: %v", i, err)
		}
	}
	if st, _ := g.Status(ctx, dir); len(st) != 0 {
		t.Fatalf("left over: %v", st)
	}
}

func TestRevertAndConflict(t *testing.T) {
	g := New("")
	dir := repo(t, fixture.KindGo)
	orig, _ := os.ReadFile(filepath.Join(dir, "main.go"))
	write(t, dir, "main.go", string(orig)+"\n// one\n")
	a, err := g.Commit(ctx, dir, []string{"main.go"}, []string{"A"})
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "extra.txt", "extra\n")
	b, err := g.Commit(ctx, dir, []string{"extra.txt"}, []string{"B"})
	if err != nil {
		t.Fatal(err)
	}
	rev, err := g.Revert(ctx, dir, []string{b, a}, "Revert F-1")
	if err != nil {
		t.Fatal(err)
	}
	if got := sh(t, dir, "log", "-1", "--format=%s"); got[0] != "Revert F-1" {
		t.Fatalf("subject %v", got)
	}
	if n := len(sh(t, dir, "rev-list", "--count", rev+"^.."+rev)); n != 1 {
		t.Fatal("expected one revert commit")
	}
	now, _ := os.ReadFile(filepath.Join(dir, "main.go"))
	if string(now) != string(orig) {
		t.Fatalf("main.go = %q, want the original", now)
	}
	if _, err := os.Stat(filepath.Join(dir, "extra.txt")); err == nil {
		t.Fatal("extra.txt still there")
	}

	// A conflict: a later commit changes the same lines.
	write(t, dir, "main.go", strings.Replace(string(orig), "return a + b", "return b + a // item", 1))
	c, err := g.Commit(ctx, dir, []string{"main.go"}, []string{"C"})
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "main.go", strings.Replace(string(orig), "return a + b", "return a + b + 0 // later", 1))
	if _, err := g.Commit(ctx, dir, []string{"main.go"}, []string{"D"}); err != nil {
		t.Fatal(err)
	}
	head, _, _ := g.Head(ctx, dir)
	_, err = g.Revert(ctx, dir, []string{c}, "Revert C")
	var ce *foundry.ConflictError
	if !errors.As(err, &ce) || !reflect.DeepEqual(ce.Files, []string{"main.go"}) {
		t.Fatalf("err = %v, want a ConflictError for main.go", err)
	}
	if h2, _, _ := g.Head(ctx, dir); h2 != head {
		t.Fatal("HEAD moved")
	}
	if st, _ := g.Status(ctx, dir); len(st) != 0 {
		t.Fatalf("working tree not clean after abort: %v", st)
	}
	if busy, _ := g.Busy(ctx, dir); busy != "" {
		t.Fatalf("busy = %q after abort", busy)
	}
	if _, err := g.Revert(ctx, dir, []string{"nothex!"}, "x"); err == nil {
		t.Fatal("bad sha accepted")
	}
}

func TestRestore(t *testing.T) {
	g := New("")
	dir := repo(t, fixture.KindGo)
	orig, _ := os.ReadFile(filepath.Join(dir, "main.go"))
	write(t, dir, "main.go", "changed\n")
	write(t, dir, "fresh.txt", "new\n")
	write(t, dir, "staged.txt", "new staged\n")
	sh(t, dir, "add", "staged.txt")
	write(t, dir, "main_test.go", "mine, not restored\n")
	os.Remove(filepath.Join(dir, "CHANGELOG.md"))
	if err := g.Restore(ctx, dir, []string{"main.go", "fresh.txt", "staged.txt", "CHANGELOG.md"}); err != nil {
		t.Fatal(err)
	}
	now, _ := os.ReadFile(filepath.Join(dir, "main.go"))
	if string(now) != string(orig) {
		t.Fatalf("main.go not restored: %q", now)
	}
	for _, f := range []string{"fresh.txt", "staged.txt"} {
		if _, err := os.Stat(filepath.Join(dir, f)); err == nil {
			t.Errorf("%s still exists", f)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "CHANGELOG.md")); err != nil {
		t.Error("deleted tracked file not restored")
	}
	st, _ := g.Status(ctx, dir)
	if !reflect.DeepEqual(st, []string{"main_test.go"}) {
		t.Fatalf("status = %v, want only the person's file", st)
	}
	if err := g.Restore(ctx, dir, []string{"../escape"}); err == nil {
		t.Fatal("escaping path accepted")
	}
}

func TestDiff(t *testing.T) {
	g := New("")
	dir := repo(t, fixture.KindGo)
	main, _ := os.ReadFile(filepath.Join(dir, "main.go"))
	write(t, dir, "main.go", strings.Replace(string(main), "func main()", "// Run it.\nfunc main()", 1))
	write(t, dir, "added.txt", "one\n\nthree\n")
	if err := os.WriteFile(filepath.Join(dir, "blob.bin"), []byte{0, 1, 2, 3, 0, 0}, 0o644); err != nil {
		t.Fatal(err)
	}
	os.Remove(filepath.Join(dir, "CHANGELOG.md"))
	sha1, err := g.Commit(ctx, dir, []string{"main.go", "added.txt", "blob.bin", "CHANGELOG.md"}, []string{"one"})
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, "added.txt", "one\n\nthree\nfour\n")
	sha2, err := g.Commit(ctx, dir, []string{"added.txt"}, []string{"two"})
	if err != nil {
		t.Fatal(err)
	}
	// Uncommitted: an edit with blank context lines, and an untracked file.
	write(t, dir, "added.txt", "one\n\nthree\nfour\nfive\n")
	write(t, dir, "untracked.txt", "u1\nu2\n")

	diffs, err := g.Diff(ctx, dir, []string{sha1, sha2}, []string{"added.txt", "untracked.txt"})
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range diffs {
		t.Logf("%q %s %v", d.Path, d.Status, d.Committed)
	}
	by := map[string][]foundry.FileDiff{}
	for _, d := range diffs {
		by[d.Path] = append(by[d.Path], d)
	}
	if d := by["main.go"]; len(d) != 1 || d[0].Status != "modified" || !d[0].Committed || !strings.Contains(d[0].Patch, "+// Run it.") {
		t.Fatalf("main.go diff = %+v", d)
	}
	if d := by["CHANGELOG.md"]; len(d) != 1 || d[0].Status != "deleted" {
		t.Fatalf("CHANGELOG diff = %+v", d)
	}
	if d := by["blob.bin"]; len(d) != 1 || !d[0].Binary || d[0].Patch != "" || d[0].Status != "added" {
		t.Fatalf("blob.bin diff = %+v", d)
	}
	ad := by["added.txt"]
	if len(ad) != 2 || !ad[0].Committed || ad[1].Committed {
		t.Fatalf("added.txt diffs = %+v", ad)
	}
	if ad[0].Status != "added" || strings.Count(ad[0].Patch, "diff --git") != 2 || !strings.Contains(ad[0].Patch, "+four") {
		t.Fatalf("committed added.txt patch: %q", ad[0].Patch)
	}
	// The blank context line must survive (proc drops empty lines).
	if !strings.Contains(ad[1].Patch, "\n \n") && !strings.Contains(ad[1].Patch, "\n ") {
		t.Fatalf("blank context line lost: %q", ad[1].Patch)
	}
	if !strings.Contains(ad[1].Patch, "+five") || strings.Contains(ad[1].Patch, "\x01") {
		t.Fatalf("uncommitted patch: %q", ad[1].Patch)
	}
	un := by["untracked.txt"]
	if len(un) != 1 || un[0].Status != "added" || un[0].Committed || !strings.Contains(un[0].Patch, "@@ -0,0 +1,2 @@\n+u1\n+u2") {
		t.Fatalf("untracked diff = %+v", un)
	}
}

func TestCommitsInfo(t *testing.T) {
	g := New("")
	dir := repo(t, fixture.KindGo)
	write(t, dir, "a.txt", "x\n")
	write(t, dir, "b dir/ü.txt", "y\n")
	sha, err := g.Commit(ctx, dir, []string{"a.txt", "b dir/ü.txt"}, []string{"Subject here"})
	if err != nil {
		t.Fatal(err)
	}
	infos, err := g.Commits(ctx, dir, []string{sha})
	if err != nil || len(infos) != 1 {
		t.Fatal(infos, err)
	}
	ci := infos[0]
	if ci.SHA != sha || ci.Subject != "Subject here" || ci.When < 1_700_000_000_000 || !reflect.DeepEqual(sorted(ci.Files), []string{"a.txt", "b dir/ü.txt"}) {
		t.Fatalf("info = %+v", ci)
	}
}

func TestBusyMerge(t *testing.T) {
	g := New("")
	dir := repo(t, fixture.KindMerging)
	busy, err := g.Busy(ctx, dir)
	if err != nil || busy != "merge" {
		t.Fatalf("busy = %q %v", busy, err)
	}
	st, _ := g.Status(ctx, dir)
	if !reflect.DeepEqual(st, []string{"shared.txt"}) {
		t.Fatalf("status = %v", st)
	}
	clean := repo(t, fixture.KindGo)
	if busy, _ := g.Busy(ctx, clean); busy != "" {
		t.Fatalf("clean repo busy = %q", busy)
	}
}

func TestFacts(t *testing.T) {
	c := NewClient("")
	dir := repo(t, fixture.KindDirty)
	f, err := c.Facts(ctx, dir, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !f.IsGit || f.Branch != "main" || len(f.Head) != 40 || f.Dirty != 2 || f.Busy != "" || f.LastCommit == 0 || f.TrackedAll < 5 || f.StatusHash == "" {
		t.Fatalf("facts = %+v", f)
	}
	sub := filepath.Join(dir, "inner")
	os.MkdirAll(sub, 0o755)
	if f, err := c.Facts(ctx, sub, 0); err != nil || f.IsGit {
		t.Fatalf("a folder inside a repo is not a repo: %+v %v", f, err)
	}
	if f, err := c.Facts(ctx, t.TempDir(), 0); err != nil || f.IsGit {
		t.Fatalf("plain folder: %+v %v", f, err)
	}
	churn, err := c.Churn(ctx, dir, 50)
	if err != nil || churn["CHANGELOG.md"] != 1 || churn["main.go"] != 1 {
		t.Fatalf("churn = %v %v", churn, err)
	}
}

func TestUnquote(t *testing.T) {
	for in, want := range map[string]string{
		`plain`:       "plain",
		`"a\tb"`:      "a\tb",
		`"q\"uote"`:   `q"uote`,
		`"back\\sl"`:  `back\sl`,
		`"\303\274x"`: "üx",
	} {
		if got := unquote(in); got != want {
			t.Errorf("unquote(%s) = %q, want %q", in, got, want)
		}
	}
}

func TestParseStatusRename(t *testing.T) {
	got := parseStatus([]string{"R  old name.txt -> new.txt", " M a.go", "?? b.go", "D  gone.go"})
	if len(got) != 4 || got[0].Path != "new.txt" || got[0].Orig != "old name.txt" || got[1].Path != "a.go" || !got[2].untracked() {
		t.Fatalf("%+v", got)
	}
}

func TestMissingGitBinary(t *testing.T) {
	g := New(filepath.Join(t.TempDir(), "no-such-git"))
	if _, _, err := g.Head(ctx, t.TempDir()); err == nil {
		t.Fatal("expected an error")
	}
	_ = proc.StderrTailLines
}
