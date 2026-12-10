//go:build windows

package pty

import (
	"bytes"
	"context"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func cmdExe() string {
	return filepath.Join(os.Getenv("SystemRoot"), "System32", "cmd.exe")
}

// collector reads a PTY into a buffer until EOF.
type collector struct {
	mu   sync.Mutex
	buf  bytes.Buffer
	done chan struct{}
}

func collect(p PTY) *collector {
	c := &collector{done: make(chan struct{})}
	go func() {
		defer close(c.done)
		b := make([]byte, 4096)
		for {
			n, err := p.Read(b)
			if n > 0 {
				c.mu.Lock()
				c.buf.Write(b[:n])
				c.mu.Unlock()
			}
			if err != nil {
				return
			}
		}
	}()
	return c
}

func (c *collector) String() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.buf.String()
}

func (c *collector) waitFor(t *testing.T, want string) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		if strings.Contains(c.String(), want) {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("never saw %q in output %q", want, c.String())
}

func TestEchoAndExitCode(t *testing.T) {
	p, err := Open(context.Background(), Spec{Argv: []string{cmdExe(), "/c", "echo hello"}, Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	c := collect(p)
	code, err := p.Wait()
	if err != nil || code != 0 {
		t.Fatalf("Wait = %d, %v", code, err)
	}
	select {
	case <-c.done:
	case <-time.After(10 * time.Second):
		t.Fatal("Read never reached EOF after exit")
	}
	if !strings.Contains(c.String(), "hello") {
		t.Fatalf("output %q", c.String())
	}
}

func TestExitCodeNonZero(t *testing.T) {
	p, err := Open(context.Background(), Spec{Argv: []string{cmdExe(), "/c", "exit 7"}})
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	go io.Copy(io.Discard, p)
	if code, _ := p.Wait(); code != 7 {
		t.Fatalf("code = %d", code)
	}
}

func TestInteractiveResizeCloseTwice(t *testing.T) {
	p, err := Open(context.Background(), Spec{Argv: []string{cmdExe()}, Dir: t.TempDir(), Env: []string{"FOUNDRY_PTY_TEST=ok"}})
	if err != nil {
		t.Fatal(err)
	}
	c := collect(p)
	if err := p.Resize(100, 30); err != nil {
		t.Fatalf("Resize: %v", err)
	}
	if _, err := p.Write([]byte("echo pong %FOUNDRY_PTY_TEST%\r\n")); err != nil {
		t.Fatal(err)
	}
	c.waitFor(t, "pong ok")

	if err := p.Close(); err != nil {
		t.Fatal(err)
	}
	if err := p.Close(); err != nil {
		t.Fatalf("second Close: %v", err)
	}
	waited := make(chan struct{})
	go func() { p.Wait(); close(waited) }()
	select {
	case <-waited:
	case <-time.After(10 * time.Second):
		t.Fatal("Wait didn't return after Close")
	}
	select {
	case <-c.done:
	case <-time.After(10 * time.Second):
		t.Fatal("blocked Read didn't end after Close")
	}
}

func TestContextCancelKills(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	p, err := Open(ctx, Spec{Argv: []string{cmdExe()}})
	if err != nil {
		t.Fatal(err)
	}
	go io.Copy(io.Discard, p)
	cancel()
	done := make(chan struct{})
	go func() { p.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("cancel didn't stop the program")
	}
}

func pidAlive(pid uint32) bool {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE, false, pid)
	if err != nil {
		return false
	}
	defer windows.CloseHandle(h)
	ev, _ := windows.WaitForSingleObject(h, 0)
	return ev == uint32(windows.WAIT_TIMEOUT)
}

func TestCloseKillsTree(t *testing.T) {
	// cmd -> powershell sleeps; find the grandchild via its own pid output.
	ps := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	p, err := Open(context.Background(), Spec{Argv: []string{cmdExe(), "/c", ps, "-NoProfile", "-Command",
		"$p = Start-Process -PassThru -WindowStyle Hidden ping.exe -ArgumentList '-n','60','127.0.0.1'; Write-Output ('CHILD=' + $p.Id); Start-Sleep 60"}})
	if err != nil {
		t.Fatal(err)
	}
	c := collect(p)
	c.waitFor(t, "CHILD=")
	m := regexp.MustCompile(`CHILD=(\d+)`).FindStringSubmatch(c.String())
	n, _ := strconv.Atoi(m[1])
	pid := uint32(n)
	if !pidAlive(pid) {
		t.Fatal("grandchild not running before Close")
	}
	p.Close()
	deadline := time.Now().Add(10 * time.Second)
	for pidAlive(pid) && time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
	}
	if pidAlive(pid) {
		t.Fatal("grandchild survived Close")
	}
}

func TestEnvBlock(t *testing.T) {
	b, err := envBlockUTF16([]string{"A=1", "Path=x", "PATH=y", "=C:=C:\\"})
	if err != nil {
		t.Fatal(err)
	}
	var parts []string
	start := 0
	for i, u := range b {
		if u == 0 {
			if i > start {
				parts = append(parts, windows.UTF16ToString(b[start:i]))
			}
			start = i + 1
		}
	}
	if strings.Join(parts, "|") != "A=1|PATH=y|=C:=C:\\" {
		t.Fatalf("parts = %q", parts)
	}
}

func TestEmptyArgv(t *testing.T) {
	if _, err := Open(context.Background(), Spec{}); err == nil {
		t.Fatal("expected an error")
	}
}
