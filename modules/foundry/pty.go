package foundry

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/foundry"
	"toolbox/core/proc"
	"toolbox/core/pty"
)

const (
	maxTerminals   = 8
	ptyFlushEvery  = 16 * time.Millisecond
	ptyMaxChunk    = 32 << 10
	ptyDefaultCols = 80
	ptyDefaultRows = 24
)

// LaunchFunc is proc.Launch (injected so tests never open a window).
type LaunchFunc func(ctx context.Context, s proc.LaunchSpec) (proc.Launched, error)

// TermOption configures a TerminalManager.
type TermOption func(*TerminalManager)

// WithTmpDir sets the workspace tmp folder where "Open in system terminal"
// writes its short-lived launcher script (needed when env must reach the
// program, and always on the Mac).
func WithTmpDir(dir string) TermOption { return func(t *TerminalManager) { t.tmpDir = dir } }

// TerminalManager implements Terminals on core/pty. Terminal contents and
// environment values are never logged (they can hold an API key).
type TerminalManager struct {
	em     core.Emitter
	launch LaunchFunc
	tmpDir string

	// Seams for tests.
	open       func(ctx context.Context, s pty.Spec) (pty.PTY, error)
	goos       string
	lookPath   func(string) (string, error)
	getenv     func(string) string
	macOpenApp func(script string) error

	mu   sync.Mutex
	ptys map[string]*termPty
}

type termPty struct {
	p      pty.PTY
	cancel context.CancelFunc
}

// NewTerminals builds the terminal manager.
func NewTerminals(em core.Emitter, launch LaunchFunc, opts ...TermOption) *TerminalManager {
	if em == nil {
		em = core.NopEmitter{}
	}
	t := &TerminalManager{
		em: em, launch: launch,
		open: pty.Open, goos: runtime.GOOS, lookPath: exec.LookPath, getenv: os.Getenv,
		ptys: map[string]*termPty{},
	}
	t.macOpenApp = func(script string) error {
		// A fixed absolute program with separate arguments, never a shell.
		// proc.Launch only opens applications, not documents, so a .command
		// file goes through macOS `open` directly (it returns at once).
		return exec.Command("/usr/bin/open", "-a", "Terminal", script).Run()
	}
	for _, o := range opts {
		o(t)
	}
	return t
}

var _ Terminals = (*TerminalManager)(nil)

func newPtyID() string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

// Open starts argv in a new pseudo-terminal and streams its output as
// foundry:pty events.
func (t *TerminalManager) Open(argv, env []string, dir string, cols, rows int) (string, error) {
	if len(argv) == 0 || argv[0] == "" {
		return "", core.ValidationError("There's no program to open", nil)
	}
	if cols <= 0 {
		cols = ptyDefaultCols
	}
	if rows <= 0 {
		rows = ptyDefaultRows
	}
	t.mu.Lock()
	if len(t.ptys) >= maxTerminals {
		t.mu.Unlock()
		return "", core.ValidationError("Too many terminals are open. Close one first", nil)
	}
	// Reserve the slot so concurrent opens can't exceed the cap.
	id := newPtyID()
	t.ptys[id] = &termPty{}
	t.mu.Unlock()

	ctx, cancel := context.WithCancel(context.Background())
	p, err := t.open(ctx, pty.Spec{Argv: argv, Dir: dir, Env: env, Cols: cols, Rows: rows})
	if err != nil {
		cancel()
		t.forget(id)
		if errors.Is(err, pty.ErrUnsupported) {
			return "", core.ValidationError("Terminals aren't available on this system", nil)
		}
		return "", fmt.Errorf("opening terminal: %w", err)
	}
	t.mu.Lock()
	t.ptys[id] = &termPty{p: p, cancel: cancel}
	t.mu.Unlock()
	go t.pump(id, p, cancel)
	return id, nil
}

func (t *TerminalManager) forget(id string) {
	t.mu.Lock()
	delete(t.ptys, id)
	t.mu.Unlock()
}

func (t *TerminalManager) get(id string) (*termPty, error) {
	t.mu.Lock()
	tp := t.ptys[id]
	t.mu.Unlock()
	if tp == nil || tp.p == nil {
		return nil, core.ValidationError("That terminal isn't open any more", nil)
	}
	return tp, nil
}

// pump reads the terminal, batching output (16 ms, <= 32 KiB per event), and
// reports the exit.
func (t *TerminalManager) pump(id string, p pty.PTY, cancel context.CancelFunc) {
	data := make(chan []byte, 16)
	go func() {
		defer close(data)
		buf := make([]byte, 8192)
		for {
			n, err := p.Read(buf)
			if n > 0 {
				c := make([]byte, n)
				copy(c, buf[:n])
				data <- c
			}
			if err != nil {
				return
			}
		}
	}()

	var pending []byte
	flush := func() {
		for len(pending) > 0 {
			n := len(pending)
			if n > ptyMaxChunk {
				n = ptyMaxChunk
			}
			t.em.Emit(foundry.EventPty, foundry.PtyChunk{PtyID: id, Data: base64.StdEncoding.EncodeToString(pending[:n])})
			pending = pending[n:]
		}
		pending = nil
	}
	tick := time.NewTicker(ptyFlushEvery)
	defer tick.Stop()
loop:
	for {
		select {
		case c, ok := <-data:
			if !ok {
				break loop
			}
			pending = append(pending, c...)
			if len(pending) >= ptyMaxChunk {
				flush()
			}
		case <-tick.C:
			flush()
		}
	}
	flush()

	code, _ := p.Wait()
	t.forget(id)
	_ = p.Close()
	cancel()
	t.em.Emit(foundry.EventPty, foundry.PtyChunk{PtyID: id, Exited: true, Code: code})
}

// Write sends keystrokes to a terminal.
func (t *TerminalManager) Write(id string, data []byte) error {
	tp, err := t.get(id)
	if err != nil {
		return err
	}
	_, err = tp.p.Write(data)
	return err
}

// Resize changes a terminal's size.
func (t *TerminalManager) Resize(id string, cols, rows int) error {
	tp, err := t.get(id)
	if err != nil {
		return err
	}
	return tp.p.Resize(cols, rows)
}

// Close kills a terminal's program tree. The pump then reports the exit.
func (t *TerminalManager) Close(id string) error {
	tp, err := t.get(id)
	if err != nil {
		return err
	}
	tp.cancel()
	return tp.p.Close()
}

// CloseAll closes every terminal (shutdown).
func (t *TerminalManager) CloseAll() {
	t.mu.Lock()
	all := make([]*termPty, 0, len(t.ptys))
	for _, tp := range t.ptys {
		all = append(all, tp)
	}
	t.mu.Unlock()
	for _, tp := range all {
		if tp.p != nil {
			tp.cancel()
			_ = tp.p.Close()
		}
	}
}

// Shell is the user's shell: PowerShell (pwsh when installed) or $SHELL -l.
func (t *TerminalManager) Shell() []string {
	if t.goos == "windows" {
		if p, err := t.lookPath("pwsh.exe"); err == nil && filepath.IsAbs(p) {
			return []string{p, "-NoLogo"}
		}
		root := t.getenv("SystemRoot")
		if root == "" {
			root = `C:\Windows`
		}
		return []string{filepath.Join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), "-NoLogo"}
	}
	sh := t.getenv("SHELL")
	if !strings.HasPrefix(sh, "/") {
		sh = "/bin/zsh"
	}
	return []string{sh, "-l"}
}

var envName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// OpenSystem opens argv in the OS terminal app: Windows Terminal (or a cmd
// console) or Terminal.app. The program runs in dir with env added.
func (t *TerminalManager) OpenSystem(argv, env []string, dir string) error {
	if len(argv) == 0 || !filepath.IsAbs(argv[0]) {
		return core.ValidationError("There's no program to open", nil)
	}
	for _, kv := range env {
		i := strings.IndexByte(kv, '=')
		if i <= 0 || !envName.MatchString(kv[:i]) {
			return core.ValidationError("A terminal setting has a bad name", nil)
		}
	}
	if t.goos == "windows" {
		return t.openSystemWindows(argv, env, dir)
	}
	return t.openSystemMac(argv, env, dir)
}

// unsafeForCmd reports whether cmd.exe would treat part of s specially even
// inside a normal argument.
func unsafeForCmd(s string) bool { return strings.ContainsAny(s, "&|<>^%!\"\r\n") }

func (t *TerminalManager) openSystemWindows(argv, env []string, dir string) error {
	if t.launch == nil {
		return core.ValidationError("Terminals aren't available", nil)
	}
	wt, wtErr := t.lookPath("wt.exe")
	useWT := wtErr == nil && filepath.IsAbs(wt)

	run := argv
	needScript := len(env) > 0
	if !useWT {
		for _, a := range argv {
			if unsafeForCmd(a) {
				needScript = true
			}
		}
		if unsafeForCmd(dir) {
			return core.ValidationError("That folder's name can't be opened in a console window", nil)
		}
	}
	if needScript {
		script, err := t.writeScript(".ps1", psScript(argv, env, dir))
		if err != nil {
			return err
		}
		root := t.getenv("SystemRoot")
		if root == "" {
			root = `C:\Windows`
		}
		ps := filepath.Join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
		if p, err := t.lookPath("pwsh.exe"); err == nil && filepath.IsAbs(p) {
			ps = p
		}
		run = []string{ps, "-NoLogo", "-NoExit", "-ExecutionPolicy", "Bypass", "-File", script}
		if !useWT && unsafeForCmd(script) {
			_ = os.Remove(script)
			return core.ValidationError("The workspace folder's name can't be opened in a console window", nil)
		}
	}

	var spec proc.LaunchSpec
	if useWT {
		args := []string{}
		if dir != "" {
			args = append(args, "-d", dir)
		}
		spec = proc.LaunchSpec{Path: wt, Args: append(args, run...), Dir: dir}
	} else {
		cmd := filepath.Join(rootOr(t.getenv("SystemRoot")), "System32", "cmd.exe")
		args := []string{"/c", "start", ""}
		if dir != "" {
			args = append(args, "/D", dir)
		}
		spec = proc.LaunchSpec{Path: cmd, Args: append(args, run...), Dir: dir}
	}
	if _, err := t.launch(context.Background(), spec); err != nil {
		return fmt.Errorf("opening the terminal: %w", err)
	}
	return nil
}

func rootOr(r string) string {
	if r == "" {
		return `C:\Windows`
	}
	return r
}

func (t *TerminalManager) openSystemMac(argv, env []string, dir string) error {
	script, err := t.writeScript(".command", shScript(argv, env, dir))
	if err != nil {
		return err
	}
	if err := os.Chmod(script, 0o700); err != nil {
		_ = os.Remove(script)
		return fmt.Errorf("preparing the terminal: %w", err)
	}
	if err := t.macOpenApp(script); err != nil {
		_ = os.Remove(script)
		return fmt.Errorf("opening Terminal: %w", err)
	}
	return nil
}

// writeScript writes a one-shot launcher into the workspace tmp folder
// (0600; the script deletes itself when it starts).
func (t *TerminalManager) writeScript(ext, body string) (string, error) {
	if t.tmpDir == "" {
		return "", core.ValidationError("Terminals aren't set up yet", nil)
	}
	dir := filepath.Join(t.tmpDir, "foundry-term")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("preparing the terminal: %w", err)
	}
	path := filepath.Join(dir, "open-"+newPtyID()+ext)
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		return "", fmt.Errorf("preparing the terminal: %w", err)
	}
	return path, nil
}

// shQuote single-quotes s for sh.
func shQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }

// psQuote single-quotes s for PowerShell.
func psQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }

func shScript(argv, env []string, dir string) string {
	var b strings.Builder
	b.WriteString("#!/bin/sh\nrm -f -- \"$0\"\n")
	if dir != "" {
		b.WriteString("cd " + shQuote(dir) + " || exit 1\n")
	}
	for _, kv := range env {
		i := strings.IndexByte(kv, '=')
		b.WriteString("export " + kv[:i] + "=" + shQuote(kv[i+1:]) + "\n")
	}
	b.WriteString("exec")
	for _, a := range argv {
		b.WriteString(" " + shQuote(a))
	}
	b.WriteString("\n")
	return b.String()
}

func psScript(argv, env []string, dir string) string {
	var b strings.Builder
	b.WriteString("\ufeff") // BOM: Windows PowerShell 5.1 reads UTF-8 only with it
	b.WriteString("Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue\n")
	for _, kv := range env {
		i := strings.IndexByte(kv, '=')
		b.WriteString("[Environment]::SetEnvironmentVariable(" + psQuote(kv[:i]) + ", " + psQuote(kv[i+1:]) + ")\n")
	}
	if dir != "" {
		b.WriteString("Set-Location -LiteralPath " + psQuote(dir) + "\n")
	}
	b.WriteString("&")
	for _, a := range argv {
		b.WriteString(" " + psQuote(a))
	}
	b.WriteString("\n")
	return b.String()
}
