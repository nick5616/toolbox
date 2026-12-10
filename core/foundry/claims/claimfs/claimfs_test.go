package claimfs

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestClaimOneWinnerUnderConcurrency(t *testing.T) {
	st := New(t.TempDir())
	const n = 40
	var wins atomic.Int32
	holders := make([]string, n)
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			item := fmt.Sprintf("F-%d", i)
			busy, err := st.Claim("p1", item, []string{"src/app.ts"})
			if err != nil {
				t.Error(err)
				return
			}
			if len(busy) == 0 {
				wins.Add(1)
			} else {
				holders[i] = busy["src/app.ts"]
			}
		}()
	}
	wg.Wait()
	if wins.Load() != 1 {
		t.Fatalf("winners = %d, want exactly 1", wins.Load())
	}
	h, _ := st.Holders("p1")
	winner := h["src/app.ts"]
	if winner == "" {
		t.Fatal("no holder recorded")
	}
	for i, hd := range holders {
		if hd != "" && hd != winner {
			t.Fatalf("loser %d saw holder %q, winner is %q", i, hd, winner)
		}
	}
}

func TestClaimSemantics(t *testing.T) {
	st := New(t.TempDir())
	busy, err := st.Claim("p", "F-1", []string{"a.go", "./dir//b.go"})
	if err != nil || len(busy) != 0 {
		t.Fatal(busy, err)
	}
	// The same item again: fine.
	if busy, _ := st.Claim("p", "F-1", []string{"a.go"}); len(busy) != 0 {
		t.Fatalf("own claim reported busy: %v", busy)
	}
	busy, _ = st.Claim("p", "F-2", []string{"a.go", "dir/b.go", "c.go"})
	if want := map[string]string{"a.go": "F-1", "dir/b.go": "F-1"}; !reflect.DeepEqual(busy, want) {
		t.Fatalf("busy = %v, want %v", busy, want)
	}
	// Another project is independent.
	if busy, _ := st.Claim("other", "F-2", []string{"a.go"}); len(busy) != 0 {
		t.Fatalf("projects share claims: %v", busy)
	}
	h, _ := st.Holders("p")
	if want := map[string]string{"a.go": "F-1", "dir/b.go": "F-1", "c.go": "F-2"}; !reflect.DeepEqual(h, want) {
		t.Fatalf("holders = %v", h)
	}
	if err := st.ReleaseItem("p", "F-1"); err != nil {
		t.Fatal(err)
	}
	h, _ = st.Holders("p")
	if want := map[string]string{"c.go": "F-2"}; !reflect.DeepEqual(h, want) {
		t.Fatalf("holders after release = %v", h)
	}
	if busy, _ := st.Claim("p", "F-2", []string{"a.go"}); len(busy) != 0 {
		t.Fatal("released file not free")
	}
	for _, bad := range []string{"../x", "/abs", "C:/x", "", "a/../.."} {
		if _, err := st.Claim("p", "F-1", []string{bad}); err == nil {
			t.Errorf("path %q accepted", bad)
		}
	}
	if err := New(t.TempDir()).ReleaseItem("nothing", "F-1"); err != nil {
		t.Fatal(err)
	}
}

func TestClaimCaseInsensitiveOnWindowsAndMac(t *testing.T) {
	st := New(t.TempDir())
	st.Claim("p", "F-1", []string{"Src/App.ts"})
	busy, _ := st.Claim("p", "F-2", []string{"src/app.ts"})
	folds := runtime.GOOS == "windows" || runtime.GOOS == "darwin"
	if folds != (len(busy) == 1) {
		t.Fatalf("busy = %v on %s", busy, runtime.GOOS)
	}
}

func TestQuietAndDenials(t *testing.T) {
	st := New(t.TempDir())
	if st.Quiet("p") {
		t.Fatal("quiet by default")
	}
	if err := st.SetQuiet("p", "verify F-1"); err != nil {
		t.Fatal(err)
	}
	if !st.Quiet("p") {
		t.Fatal("not quiet")
	}
	if err := st.ClearQuiet("p"); err != nil || st.Quiet("p") {
		t.Fatal("still quiet", err)
	}
	if err := st.ClearQuiet("p"); err != nil {
		t.Fatal("clearing twice failed:", err)
	}
	// A quiet file left behind by a crash expires.
	st.SetQuiet("p", "x")
	old := time.Now().Add(-QuietStale - time.Minute)
	os.Chtimes(filepath.Join(st.Dir, "p", ".quiet"), old, old)
	if st.Quiet("p") {
		t.Fatal("stale quiet still holds")
	}

	if ds, err := st.Denials("p"); err != nil || len(ds) != 0 {
		t.Fatal(ds, err)
	}
	st.AppendDenial("p", Denial{Item: "F-2", Path: "a.go", Holder: "F-1"})
	st.AppendDenial("p", Denial{Item: "F-3", Path: "b.go", Holder: "F-1", At: 5})
	ds, err := st.Denials("p")
	if err != nil || len(ds) != 2 || ds[0].Item != "F-2" || ds[0].At == 0 || ds[1].At != 5 {
		t.Fatal(ds, err)
	}
	if ds, _ := st.Denials("p"); len(ds) != 0 {
		t.Fatalf("denials not cleared: %v", ds)
	}
}

func TestSafeProject(t *testing.T) {
	for in, want := range map[string]string{"abc-1": "abc-1", "../x": "_x", "a/b\\c": "a_b_c", "": "_", "..": "_"} {
		if got := SafeProject(in); got != want {
			t.Errorf("SafeProject(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestRel(t *testing.T) {
	root := t.TempDir()
	os.MkdirAll(filepath.Join(root, "src"), 0o755)
	outside := t.TempDir()
	cases := []struct {
		path, cwd string
		want      string
		ok        bool
	}{
		{filepath.Join(root, "src", "a.ts"), "", "src/a.ts", true},
		{filepath.Join(root, "new", "deep", "a.ts"), "", "new/deep/a.ts", true},
		{"src/a.ts", root, "src/a.ts", true},
		{"a.ts", filepath.Join(root, "src"), "src/a.ts", true},
		{filepath.Join(root, "src", "..", "..", "x"), "", "", false},
		{filepath.Join(outside, "a.ts"), "", "", false},
		{root, "", "", false},
		{filepath.Join(root+"-sibling", "a.ts"), "", "", false},
	}
	for _, c := range cases {
		got, ok := Rel(root, c.path, c.cwd)
		if got != c.want || ok != c.ok {
			t.Errorf("Rel(%q, cwd %q) = %q,%v want %q,%v", c.path, c.cwd, got, ok, c.want, c.ok)
		}
	}
	// A symlink inside the project that leads out is outside.
	link := filepath.Join(root, "link")
	if err := os.Symlink(outside, link); err == nil {
		if _, ok := Rel(root, filepath.Join(link, "a.ts"), ""); ok {
			t.Error("symlink escape allowed")
		}
	}
}

func TestWriteLike(t *testing.T) {
	yes := []string{
		"npx prettier --write src", "prettier -w .", "gofmt -w main.go", "go fmt ./...", "npm run format", "pnpm format",
		"sed -i 's/a/b/' f.txt", "sed -i.bak s/a/b/ f", "echo hi > out.txt", "cat a >> b.log", "eslint --fix .", "cargo fmt",
		"ruff format .", "black .", "echo x | tee out.txt", `echo "x" > "my file.txt"`, "2>err.txt go build",
	}
	no := []string{
		"go test ./...", "ls -la", "cat file.txt", "git status", "echo hi > /dev/null", "go build 2>&1", "go test 2>&1 | head",
		"echo x 2> /dev/null", "gofmt -l .", "prettier --check src", "grep -n '=>' f.ts", "ls > NUL", "node -e \"a=>b\"",
	}
	for _, c := range yes {
		if !WriteLike(c) {
			t.Errorf("%q should be write-like", c)
		}
	}
	for _, c := range no {
		if WriteLike(c) {
			t.Errorf("%q should not be write-like", c)
		}
	}
}

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func hookEnv(claims, project string) map[string]string {
	return map[string]string{envItem: "F-1", envProject: "p", envProjectDir: project, envClaims: claims}
}

func edit(path string) *strings.Reader {
	return strings.NewReader(fmt.Sprintf(`{"tool_name":"Edit","cwd":%q,"tool_input":{"file_path":%q}}`, filepath.Dir(path), path))
}

func TestHoldTimesOutAndReleases(t *testing.T) {
	oldPoll := quietPoll
	quietPoll = 10 * time.Millisecond
	defer func() { quietPoll = oldPoll }()
	claims, project := t.TempDir(), t.TempDir()
	st := New(claims)
	st.SetQuiet("p", "verify")
	var stderr strings.Builder
	e := hookEnv(claims, project)
	e[envQuietWaitMs] = "80"
	start := time.Now()
	code := RunHook(edit(filepath.Join(project, "a.go")), &stderr, env(e))
	if code != ExitDeny || !strings.Contains(stderr.String(), "Tests are running; try again in a moment.") || time.Since(start) < 70*time.Millisecond {
		t.Fatalf("code %d %q after %v", code, stderr.String(), time.Since(start))
	}
	if h, _ := st.Holders("p"); len(h) != 0 {
		t.Fatalf("a held edit must not claim: %v", h)
	}
	// Cleared while holding: it goes through and claims.
	e[envQuietWaitMs] = "5000"
	go func() { time.Sleep(60 * time.Millisecond); st.ClearQuiet("p") }()
	stderr.Reset()
	if code := RunHook(edit(filepath.Join(project, "a.go")), &stderr, env(e)); code != ExitAllow {
		t.Fatalf("code %d %q", code, stderr.String())
	}
	if h, _ := st.Holders("p"); h["a.go"] != "F-1" {
		t.Fatalf("holders = %v", h)
	}
}
