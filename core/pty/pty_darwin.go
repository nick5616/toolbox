//go:build darwin

package pty

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"sync"
	"syscall"

	cpty "github.com/creack/pty"
)

type darwinPTY struct {
	f    *os.File
	cmd  *exec.Cmd
	once sync.Once

	waitOnce sync.Once
	code     int
	waitErr  error
}

func open(ctx context.Context, s Spec) (PTY, error) {
	if len(s.Argv) == 0 {
		return nil, errors.New("no program to run")
	}
	cols, rows := dims(s)
	cmd := exec.Command(s.Argv[0], s.Argv[1:]...)
	cmd.Dir = s.Dir
	cmd.Env = append(os.Environ(), s.Env...)
	// StartWithSize sets Setsid+Setctty itself; the child leads its own group.
	f, err := cpty.StartWithSize(cmd, &cpty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
	if err != nil {
		return nil, fmt.Errorf("starting terminal program: %w", err)
	}
	p := &darwinPTY{f: f, cmd: cmd}
	go func() {
		<-ctx.Done()
		_ = p.Close()
	}()
	return p, nil
}

func (p *darwinPTY) Read(b []byte) (int, error)  { return p.f.Read(b) }
func (p *darwinPTY) Write(b []byte) (int, error) { return p.f.Write(b) }
func (p *darwinPTY) Pid() int                    { return p.cmd.Process.Pid }

func (p *darwinPTY) Resize(cols, rows int) error {
	return cpty.Setsize(p.f, &cpty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
}

func (p *darwinPTY) killTree() {
	// The child is a session and group leader, so -pid is its whole group.
	_ = syscall.Kill(-p.cmd.Process.Pid, syscall.SIGKILL)
	_ = p.cmd.Process.Kill()
}

func (p *darwinPTY) Wait() (int, error) {
	p.waitOnce.Do(func() {
		err := p.cmd.Wait()
		var ee *exec.ExitError
		switch {
		case err == nil:
		case errors.As(err, &ee):
			p.code = ee.ExitCode()
		default:
			p.waitErr = err
		}
	})
	return p.code, p.waitErr
}

func (p *darwinPTY) Close() error {
	p.once.Do(func() {
		p.killTree()
		_ = p.f.Close()
		go func() { _, _ = p.Wait() }()
	})
	return nil
}
