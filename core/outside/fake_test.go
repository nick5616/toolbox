package outside

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"toolbox/core"
)

// The test binary doubles as the fake tool: with OUTSIDE_FAKE_MODE set it
// acts out one behaviour and exits (the re-exec helper pattern).
func TestMain(m *testing.M) {
	if mode := os.Getenv("OUTSIDE_FAKE_MODE"); mode != "" {
		fakeTool(mode)
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func readRequest() (line string, req map[string]any) {
	sc := bufio.NewScanner(os.Stdin)
	sc.Buffer(make([]byte, 1<<20), 8<<20)
	if sc.Scan() {
		line = sc.Text()
		_ = json.Unmarshal([]byte(line), &req)
	}
	return line, req
}

func emit(v any) {
	b, _ := json.Marshal(v)
	fmt.Println(string(b))
}

func waitForCancel() {
	sc := bufio.NewScanner(os.Stdin)
	for sc.Scan() {
		if strings.Contains(sc.Text(), "$cancel") {
			return
		}
	}
}

func fakeTool(mode string) {
	args := os.Args[1:]
	switch mode {
	case "progress1":
		fmt.Println("step 25%")
		fmt.Println("noise")
		fmt.Println("step 50%")
		fmt.Println("step 250%")
	case "progress2":
		fmt.Println("file 1/4")
		fmt.Println("file 3/4")
		fmt.Println("file 0/0")
	case "write":
		out := args[0]
		_ = os.WriteFile(filepath.Join(out, "a.txt"), []byte("a"), 0o644)
		_ = os.WriteFile(filepath.Join(out, "b.png"), []byte("b"), 0o644)
		_ = os.WriteFile(filepath.Join(out, "c.log"), []byte("c"), 0o644)
		_ = os.WriteFile(filepath.Join(out, "old.txt"), []byte("changed"), 0o644)
		fmt.Println("done")
	case "exit3":
		fmt.Fprintln(os.Stderr, "boom line")
		os.Exit(3)
	case "sleep":
		fmt.Println("started")
		time.Sleep(30 * time.Second)
	case "env":
		wd, _ := os.Getwd()
		fmt.Println("FOO=" + os.Getenv("FOO"))
		fmt.Println("WD=" + wd)
	case "version":
		fmt.Fprintln(os.Stderr, "thing 2.4.1")
	case "p_echo":
		line, _ := readRequest()
		emit(map[string]any{"event": "result", "data": map[string]any{"summary": line}})
	case "p_full":
		_, req := readRequest()
		params := req["params"].(map[string]any)
		out := params["outputDir"].(string)
		temp := params["tempDir"].(string)
		good := filepath.Join(out, "good.txt")
		_ = os.WriteFile(good, []byte("x"), 0o644)
		bad := filepath.Join(temp, "bad.txt")
		_ = os.WriteFile(bad, []byte("x"), 0o644)
		emit(map[string]any{"event": "progress", "pct": 0.5, "msg": "half"})
		emit(map[string]any{"event": "progress", "pct": -1, "msg": "working"})
		emit(map[string]any{"event": "log", "level": "info", "line": "hello"})
		emit(map[string]any{"event": "log", "level": "warning", "line": "careful"})
		emit(map[string]any{"event": "log", "level": "error", "msg": "ouch"})
		emit(map[string]any{"event": "title", "text": "My title"})
		fmt.Println("plain text line")
		fmt.Println(`{"no":"event"}`)
		emit(map[string]any{"event": "output", "path": good, "role": "main"})
		emit(map[string]any{"event": "output", "path": bad, "role": "x"})
		emit(map[string]any{"event": "output", "path": filepath.Join(out, "missing.txt")})
		fmt.Fprintln(os.Stderr, "to stderr")
		cols := []map[string]any{}
		for i := 0; i < MaxTableColumns+2; i++ {
			t := ""
			if i == 0 {
				t = "file"
			}
			cols = append(cols, map[string]any{"id": fmt.Sprintf("c%d", i), "label": "C", "type": t})
		}
		rows := []map[string]any{{"c0": good, "c1": 1}, {"c0": bad, "c1": 2}}
		for i := 0; i < MaxTableRows+3; i++ {
			rows = append(rows, map[string]any{"c1": i})
		}
		emit(map[string]any{"event": "result", "data": map[string]any{
			"summary": "all done", "vars": nil, "outputs": []map[string]any{{"path": "evil"}},
			"table": map[string]any{"columns": cols, "rows": rows}}})
	case "p_error_validation", "p_error_missing", "p_error_other":
		readRequest()
		code := map[string]string{"p_error_validation": "validation", "p_error_missing": "missing", "p_error_other": "boom"}[mode]
		emit(map[string]any{"event": "error", "code": code, "message": "it broke", "hint": "fix it"})
	case "p_noresult":
		readRequest()
		fmt.Println("line one")
		fmt.Fprintln(os.Stderr, "line two")
	case "p_result_exit1":
		readRequest()
		emit(map[string]any{"event": "result", "data": map[string]any{"summary": "ok"}})
		os.Exit(1)
	case "p_result_linger":
		readRequest()
		emit(map[string]any{"event": "result", "data": map[string]any{"summary": "done but lingering"}})
		time.Sleep(30 * time.Second)
	case "p_ignore_cancel":
		readRequest()
		fmt.Println("ready")
		waitForCancel()
		fmt.Println("ignoring cancel")
		time.Sleep(30 * time.Second)
	case "p_graceful":
		readRequest()
		fmt.Println("ready")
		waitForCancel()
		fmt.Println("cancelled cleanly")
	case "p_bigline":
		readRequest()
		fmt.Println("{" + strings.Repeat("a", MaxLine+10))
	case "p_bigtext":
		readRequest()
		fmt.Println(strings.Repeat("a", MaxLine+10))
		emit(map[string]any{"event": "result", "data": map[string]any{"summary": "fine"}})
	}
}

// fakeJob records what a runner reported.
type fakeJob struct {
	mu       sync.Mutex
	progress []float64
	msgs     []string
	logs     []string
	title    string
	outputs  []string
	from     [][]string
	result   any
}

func (f *fakeJob) Progress(pct float64, msg string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.progress = append(f.progress, pct)
	f.msgs = append(f.msgs, msg)
}

func (f *fakeJob) Log(stream core.LogStream, line string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.logs = append(f.logs, string(stream)+": "+line)
}

func (f *fakeJob) SetTitle(t string) { f.mu.Lock(); f.title = t; f.mu.Unlock() }

func (f *fakeJob) OutputFrom(path string, inputs ...string) (core.Output, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.outputs = append(f.outputs, path)
	f.from = append(f.from, inputs)
	return core.Output{Path: path, Name: filepath.Base(path)}, nil
}

func (f *fakeJob) SetResult(v any) error { f.mu.Lock(); f.result = v; f.mu.Unlock(); return nil }

func (f *fakeJob) hasLog(sub string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, l := range f.logs {
		if strings.Contains(l, sub) {
			return true
		}
	}
	return false
}

func exe(t *testing.T) string {
	t.Helper()
	p, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	return p
}

// fakeManifest is a manifest whose tool is this test binary in `mode`.
func fakeManifest(t *testing.T, kind, mode string, run ...string) Manifest {
	t.Helper()
	m := Manifest{V: 1, ID: "fake", Name: "Fake", Kind: kind,
		Run: append([]string{exe(t)}, run...), Env: map[string]string{"OUTSIDE_FAKE_MODE": mode}}
	m.Normalize()
	return m
}

func fakeVars(t *testing.T) Vars {
	t.Helper()
	root := t.TempDir()
	v := Vars{TempDir: filepath.Join(root, "tmp"), OutputDir: filepath.Join(root, "out"), DataDir: filepath.Join(root, "data")}
	for _, d := range []string{v.TempDir, v.OutputDir, v.DataDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return v
}
