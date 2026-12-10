package cmdrun

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"
)

// TestMain lets the test binary act as the fake program.
func TestMain(m *testing.M) {
	switch os.Getenv("CMDRUN_HELPER") {
	case "lines":
		fmt.Println("out one")
		fmt.Fprintln(os.Stderr, "err one")
		fmt.Println("out two")
		wd, _ := os.Getwd()
		fmt.Println("cwd=" + filepath.Base(wd))
		fmt.Println("extra=" + os.Getenv("CMDRUN_EXTRA"))
		fmt.Println("args=" + strings.Join(os.Args[1:], "|"))
		var code int
		fmt.Sscan(os.Getenv("CMDRUN_EXIT"), &code)
		os.Exit(code)
	case "hang":
		fmt.Println("started")
		time.Sleep(time.Minute)
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func helper(mode string, extra ...string) []string {
	return append([]string{"CMDRUN_HELPER=" + mode}, extra...)
}

func TestRunLinesExitCodeEnvAndCwd(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "workdir")
	os.MkdirAll(dir, 0o755)
	for _, code := range []int{0, 3} {
		var lines []string
		got, err := New().Run(context.Background(), dir, []string{os.Args[0], "a b", "c"},
			helper("lines", "CMDRUN_EXTRA=yes", fmt.Sprintf("CMDRUN_EXIT=%d", code)),
			func(l string) { lines = append(lines, l) })
		if err != nil || got != code {
			t.Fatalf("exit %d: got %d, %v", code, got, err)
		}
		sort.Strings(lines)
		want := []string{"args=a b|c", "cwd=workdir", "err one", "extra=yes", "out one", "out two"}
		if strings.Join(lines, ",") != strings.Join(want, ",") {
			t.Fatalf("lines = %q", lines)
		}
	}
}

func TestRunCancelKillsTheProcess(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	started := make(chan struct{}, 1)
	done := make(chan error, 1)
	go func() {
		_, err := New().Run(ctx, t.TempDir(), []string{os.Args[0]}, helper("hang"), func(l string) {
			if l == "started" {
				select {
				case started <- struct{}{}:
				default:
				}
			}
		})
		done <- err
	}()
	select {
	case <-started:
	case <-time.After(20 * time.Second):
		t.Fatal("the program never started")
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("err = %v, want context.Canceled", err)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("cancel did not stop the program")
	}
}

func TestResolve(t *testing.T) {
	if _, err := Resolve(nil); err == nil {
		t.Error("empty argv accepted")
	}
	for _, bad := range []string{"./run.sh", "bin/tool", `..\x.exe`, "definitely-not-a-program-xyz"} {
		if _, err := Resolve([]string{bad}); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
	if p, err := Resolve([]string{os.Args[0]}); err != nil || p != os.Args[0] {
		t.Errorf("absolute path: %q %v", p, err)
	}
	if _, err := New().Run(context.Background(), t.TempDir(), []string{"definitely-not-a-program-xyz"}, nil, nil); err == nil {
		t.Error("missing program should fail to start")
	}
}
