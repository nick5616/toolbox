package foundry

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/foundry"
	"toolbox/core/proc"
	"toolbox/core/pty"
)

type ptyRec struct {
	mu     sync.Mutex
	chunks []foundry.PtyChunk
}

func (r *ptyRec) Emit(name string, data any) {
	if name != foundry.EventPty {
		return
	}
	r.mu.Lock()
	r.chunks = append(r.chunks, data.(foundry.PtyChunk))
	r.mu.Unlock()
}

func (r *ptyRec) snapshot() []foundry.PtyChunk {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]foundry.PtyChunk(nil), r.chunks...)
}

func (r *ptyRec) output(id string) (string, bool, int) {
	var sb strings.Builder
	exited, code := false, 0
	for _, c := range r.snapshot() {
		if c.PtyID != id {
			continue
		}
		if c.Data != "" {
			b, err := base64.StdEncoding.DecodeString(c.Data)
			if err != nil {
				panic(err)
			}
			sb.Write(b)
		}
		if c.Exited {
			exited, code = true, c.Code
		}
	}
	return sb.String(), exited, code
}

func waitUntil(t *testing.T, what string, f func() bool) {
	t.Helper()
	dl := time.Now().Add(5 * time.Second)
	for time.Now().Before(dl) {
		if f() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

// fakePTY is an in-memory terminal: Write echoes into Read.
type fakePTY struct {
	pr     *io.PipeReader
	pw     *io.PipeWriter
	mu     sync.Mutex
	got    []byte
	cols   int
	rows   int
	closed bool
	exit   chan struct{}
	code   int
}

func newFakePTY() *fakePTY {
	pr, pw := io.Pipe()
	return &fakePTY{pr: pr, pw: pw, exit: make(chan struct{})}
}
func (f *fakePTY) Read(b []byte) (int, error) { return f.pr.Read(b) }
func (f *fakePTY) Write(b []byte) (int, error) {
	f.mu.Lock()
	f.got = append(f.got, b...)
	f.mu.Unlock()
	return len(b), nil
}
func (f *fakePTY) Resize(c, r int) error {
	f.mu.Lock()
	f.cols, f.rows = c, r
	f.mu.Unlock()
	return nil
}
func (f *fakePTY) Wait() (int, error) { <-f.exit; return f.code, nil }
func (f *fakePTY) Pid() int           { return 1 }
func (f *fakePTY) Close() error {
	f.mu.Lock()
	if !f.closed {
		f.closed = true
		close(f.exit)
		f.pw.Close()
	}
	f.mu.Unlock()
	return nil
}
func (f *fakePTY) finish(code int) { f.code = code; f.Close() }

func testTerms(t *testing.T, rec *ptyRec, f func() *fakePTY) *TerminalManager {
	tm := NewTerminals(rec, nil, WithTmpDir(t.TempDir()))
	tm.open = func(ctx context.Context, s pty.Spec) (pty.PTY, error) { return f(), nil }
	return tm
}

func TestChunksBase64AndExit(t *testing.T) {
	rec := &ptyRec{}
	fp := newFakePTY()
	tm := testTerms(t, rec, func() *fakePTY { return fp })
	id, err := tm.Open([]string{"/x"}, nil, "", 100, 30)
	if err != nil || len(id) != 16 {
		t.Fatalf("id %q err %v", id, err)
	}
	fp.pw.Write([]byte("hello \x1b[31mred\x1b[0m \xe2\x9c\x93"))
	waitUntil(t, "output", func() bool { s, _, _ := rec.output(id); return strings.HasSuffix(s, "\xe2\x9c\x93") })
	if err := tm.Write(id, []byte("ls\r")); err != nil {
		t.Fatal(err)
	}
	if err := tm.Resize(id, 120, 40); err != nil {
		t.Fatal(err)
	}
	fp.mu.Lock()
	if string(fp.got) != "ls\r" || fp.cols != 120 || fp.rows != 40 {
		t.Fatalf("write/resize: %q %d %d", fp.got, fp.cols, fp.rows)
	}
	fp.mu.Unlock()
	fp.finish(3)
	waitUntil(t, "exit", func() bool { _, ex, _ := rec.output(id); return ex })
	s, _, code := rec.output(id)
	if code != 3 || s != "hello \x1b[31mred\x1b[0m \xe2\x9c\x93" {
		t.Fatalf("code %d output %q", code, s)
	}
	// Forgotten after the exit.
	if err := tm.Write(id, []byte("x")); err == nil {
		t.Fatal("write to an exited terminal should fail")
	}
}

func TestBigOutputSplitsAt32KiB(t *testing.T) {
	rec := &ptyRec{}
	fp := newFakePTY()
	tm := testTerms(t, rec, func() *fakePTY { return fp })
	id, _ := tm.Open([]string{"/x"}, nil, "", 0, 0)
	big := strings.Repeat("a", 100<<10)
	go fp.pw.Write([]byte(big))
	waitUntil(t, "big output", func() bool { s, _, _ := rec.output(id); return len(s) == len(big) })
	for _, c := range rec.snapshot() {
		b, _ := base64.StdEncoding.DecodeString(c.Data)
		if len(b) > 32<<10 {
			t.Fatalf("chunk of %d bytes", len(b))
		}
	}
	fp.finish(0)
}

func TestCapAndUnknownIDs(t *testing.T) {
	rec := &ptyRec{}
	var fakes []*fakePTY
	tm := testTerms(t, rec, func() *fakePTY { f := newFakePTY(); fakes = append(fakes, f); return f })
	var ids []string
	for i := 0; i < 8; i++ {
		id, err := tm.Open([]string{"/x"}, nil, "", 80, 24)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	if _, err := tm.Open([]string{"/x"}, nil, "", 80, 24); err == nil {
		t.Fatal("ninth terminal should be refused")
	}
	if err := tm.Close(ids[0]); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "slot freed", func() bool {
		id, err := tm.Open([]string{"/x"}, nil, "", 80, 24)
		if err == nil {
			ids = append(ids, id)
		}
		return err == nil
	})
	for _, f := range []func() error{
		func() error { return tm.Write("nope", []byte("x")) },
		func() error { return tm.Resize("nope", 1, 1) },
		func() error { return tm.Close("nope") },
	} {
		if err := f(); err == nil {
			t.Fatal("unknown ID should error")
		}
	}
	tm.CloseAll()
	for _, f := range fakes {
		f.mu.Lock()
		if !f.closed {
			t.Fatal("CloseAll left a terminal open")
		}
		f.mu.Unlock()
	}
}

func TestOpenErrors(t *testing.T) {
	rec := &ptyRec{}
	tm := NewTerminals(rec, nil)
	if _, err := tm.Open(nil, nil, "", 1, 1); err == nil {
		t.Fatal("empty argv")
	}
	tm.open = func(context.Context, pty.Spec) (pty.PTY, error) { return nil, pty.ErrUnsupported }
	_, err := tm.Open([]string{"/x"}, nil, "", 1, 1)
	var ae *core.AppError
	if !errors.As(err, &ae) {
		t.Fatalf("want AppError, got %v", err)
	}
	// The failed open must not hold a slot.
	if len(tm.ptys) != 0 {
		t.Fatal("slot leaked")
	}
}

func TestShell(t *testing.T) {
	tm := NewTerminals(nil, nil)
	tm.goos = "windows"
	tm.getenv = func(string) string { return `C:\Windows` }
	tm.lookPath = func(string) (string, error) { return "", errors.New("no") }
	got := tm.Shell()
	if len(got) != 2 || got[0] != filepath.Join(`C:\Windows`, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") || got[1] != "-NoLogo" {
		t.Fatalf("%v", got)
	}
	tm.lookPath = func(string) (string, error) { return filepath.Join(os.TempDir(), "pwsh.exe"), nil }
	if g := tm.Shell(); !strings.HasSuffix(g[0], "pwsh.exe") {
		t.Fatalf("%v", g)
	}
	tm.goos = "darwin"
	tm.getenv = func(string) string { return "/opt/homebrew/bin/fish" }
	if g := tm.Shell(); g[0] != "/opt/homebrew/bin/fish" || g[1] != "-l" {
		t.Fatalf("%v", g)
	}
	tm.getenv = func(string) string { return "zsh" }
	if g := tm.Shell(); g[0] != "/bin/zsh" {
		t.Fatalf("%v", g)
	}
}

func abs(name string) string {
	if runtime.GOOS == "windows" {
		return `C:\tools\` + name
	}
	return "/tools/" + name
}

func windowsTerms(t *testing.T, wt bool) (*TerminalManager, *[]proc.LaunchSpec) {
	var specs []proc.LaunchSpec
	tm := NewTerminals(nil, func(_ context.Context, s proc.LaunchSpec) (proc.Launched, error) {
		specs = append(specs, s)
		return proc.Launched{}, nil
	}, WithTmpDir(t.TempDir()))
	tm.goos = "windows"
	tm.getenv = func(string) string { return `C:\Windows` }
	tm.lookPath = func(n string) (string, error) {
		if n == "wt.exe" && wt {
			return `C:\Users\u\AppData\Local\Microsoft\WindowsApps\wt.exe`, nil
		}
		return "", errors.New("no")
	}
	return tm, &specs
}

func TestOpenSystemWindowsTerminal(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("path rules are Windows' (filepath.IsAbs)")
	}
	tm, specs := windowsTerms(t, true)
	if err := tm.OpenSystem([]string{`C:\x\claude.exe`, "--resume"}, nil, `C:\proj`); err != nil {
		t.Fatal(err)
	}
	s := (*specs)[0]
	want := []string{"-d", `C:\proj`, `C:\x\claude.exe`, "--resume"}
	if !strings.HasSuffix(s.Path, "wt.exe") || strings.Join(s.Args, "|") != strings.Join(want, "|") || s.Dir != `C:\proj` {
		t.Fatalf("%+v", s)
	}
}

func TestOpenSystemWindowsCmdFallback(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("path rules are Windows' (filepath.IsAbs)")
	}
	tm, specs := windowsTerms(t, false)
	if err := tm.OpenSystem([]string{`C:\x\claude.exe`, "a b"}, nil, `C:\proj`); err != nil {
		t.Fatal(err)
	}
	s := (*specs)[0]
	want := []string{"/c", "start", "", "/D", `C:\proj`, `C:\x\claude.exe`, "a b"}
	if !strings.HasSuffix(s.Path, `System32\cmd.exe`) || strings.Join(s.Args, "|") != strings.Join(want, "|") {
		t.Fatalf("%+v", s)
	}
}

func TestOpenSystemWindowsEnvGoesThroughScript(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("path rules are Windows' (filepath.IsAbs)")
	}
	tm, specs := windowsTerms(t, true)
	err := tm.OpenSystem([]string{`C:\x\claude.exe`, "it's"}, []string{"API_KEY=se'cret"}, `C:\proj`)
	if err != nil {
		t.Fatal(err)
	}
	s := (*specs)[0]
	joined := strings.Join(s.Args, " ")
	if strings.Contains(joined, "cret") || strings.Contains(joined, "API_KEY") {
		t.Fatalf("env value leaked into the command line: %v", s.Args)
	}
	script := s.Args[len(s.Args)-1]
	b, err := os.ReadFile(script)
	if err != nil {
		t.Fatal(err)
	}
	body := string(b)
	for _, want := range []string{
		"SetEnvironmentVariable('API_KEY', 'se''cret')",
		"Set-Location -LiteralPath 'C:\\proj'",
		"& 'C:\\x\\claude.exe' 'it''s'",
		"Remove-Item",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("script lacks %q:\n%s", want, body)
		}
	}
}

func TestOpenSystemWindowsCmdRefusesMetachars(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("path rules are Windows' (filepath.IsAbs)")
	}
	tm, specs := windowsTerms(t, false)
	// Unsafe argument -> routed through the script, not the command line.
	if err := tm.OpenSystem([]string{`C:\x\a.exe`, "a&calc"}, nil, `C:\proj`); err != nil {
		t.Fatal(err)
	}
	for _, a := range (*specs)[0].Args {
		if strings.Contains(a, "calc") {
			t.Fatalf("metacharacter argument reached cmd: %v", (*specs)[0].Args)
		}
	}
	// An unsafe folder can't be passed to cmd at all.
	if err := tm.OpenSystem([]string{`C:\x\a.exe`}, nil, `C:\a&b`); err == nil {
		t.Fatal("unsafe dir should be refused")
	}
}

func TestOpenSystemRejectsBadInput(t *testing.T) {
	tm, _ := windowsTerms(t, true)
	if err := tm.OpenSystem([]string{"claude"}, nil, ""); err == nil {
		t.Fatal("bare program names are refused")
	}
	if err := tm.OpenSystem([]string{abs("x")}, []string{"BAD NAME=1"}, ""); err == nil {
		t.Fatal("bad env name")
	}
}

func TestOpenSystemMacScript(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix absolute paths")
	}
	var opened string
	tm := NewTerminals(nil, nil, WithTmpDir(t.TempDir()))
	tm.goos = "darwin"
	tm.macOpenApp = func(s string) error { opened = s; return nil }
	if err := tm.OpenSystem([]string{"/usr/local/bin/claude", "it's here"}, []string{"K=a'b"}, "/Users/u/my proj"); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(opened)
	if err != nil {
		t.Fatal(err)
	}
	want := "#!/bin/sh\nrm -f -- \"$0\"\ncd '/Users/u/my proj' || exit 1\nexport K='a'\\''b'\nexec '/usr/local/bin/claude' 'it'\\''s here'\n"
	if string(b) != want {
		t.Fatalf("script:\n%s", b)
	}
	st, _ := os.Stat(opened)
	if st.Mode().Perm() != 0o700 {
		t.Fatalf("mode %v", st.Mode())
	}
}

func TestScriptsOnAnyOS(t *testing.T) {
	// Quoting helpers don't depend on the OS.
	if shQuote("a'b") != `'a'\''b'` || psQuote("a'b") != "'a''b'" {
		t.Fatal("quote")
	}
	if !strings.HasPrefix(psScript([]string{"x"}, nil, ""), "\ufeff") {
		t.Fatal("BOM")
	}
}

// A real terminal end to end (Windows only here; the Mac's own test is in core/pty).
func TestRealTerminalEcho(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip()
	}
	rec := &ptyRec{}
	tm := NewTerminals(rec, nil)
	cmd := filepath.Join(os.Getenv("SystemRoot"), "System32", "cmd.exe")
	id, err := tm.Open([]string{cmd, "/c", "echo hello"}, nil, "", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "exit", func() bool { _, ex, _ := rec.output(id); return ex })
	s, _, code := rec.output(id)
	if code != 0 || !strings.Contains(s, "hello") {
		t.Fatalf("code %d output %q", code, s)
	}
}
