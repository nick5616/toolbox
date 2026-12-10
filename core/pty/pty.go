// Package pty runs a program in a pseudo-terminal (Phase 26, SPEC §9.3):
// ConPTY on Windows, creack/pty on macOS. Used for Foundry's Take the wheel
// and project shells. The process tree is killed on Close.
package pty

import (
	"context"
	"errors"
	"io"
)

// Spec describes the program.
type Spec struct {
	Argv       []string // absolute program first
	Dir        string
	Env        []string // appended to the parent environment
	Cols, Rows int
}

// PTY is a running program in a pseudo-terminal. Read returns its output
// (io.EOF after exit); Write sends keys.
type PTY interface {
	io.ReadWriter
	Resize(cols, rows int) error
	// Wait blocks until the program exits and returns its exit code.
	Wait() (int, error)
	// Close kills the process tree (if still running) and frees the terminal.
	Close() error
	Pid() int
}

// ErrUnsupported is returned where no pseudo-terminal is available.
var ErrUnsupported = errors.New("terminals aren't available on this system")

// Open starts s in a new pseudo-terminal. ctx cancels the program.
func Open(ctx context.Context, s Spec) (PTY, error) { return open(ctx, s) }
