// Package cmdrun implements foundry.CommandRunner: a project's test, build
// and deploy commands as argv through core/proc (never a shell string).
package cmdrun

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"

	"toolbox/core/foundry"
	"toolbox/core/proc"
)

type runner struct{}

// New returns the command runner.
func New() foundry.CommandRunner { return runner{} }

// Resolve turns argv[0] into an absolute program path: an absolute path is
// used as is, a bare name is looked up on PATH. Anything else (./x, a/b) is
// refused, so a command never depends on the working directory.
func Resolve(argv []string) (string, error) {
	if len(argv) == 0 || strings.TrimSpace(argv[0]) == "" {
		return "", errors.New("the command is empty")
	}
	prog := argv[0]
	if filepath.IsAbs(prog) {
		return prog, nil
	}
	if strings.ContainsAny(prog, `/\`) {
		return "", fmt.Errorf("%q is neither an absolute path nor a program name", prog)
	}
	p, err := exec.LookPath(prog)
	if err != nil {
		return "", fmt.Errorf("%s was not found: %w", prog, err)
	}
	if abs, aerr := filepath.Abs(p); aerr == nil {
		p = abs
	}
	return p, nil
}

// Run runs argv in dir with env appended to the process environment. A
// non-zero exit is not an error: it returns (code, nil). The error is for
// commands that could not start and for cancellation (the whole process tree
// is killed; the error wraps ctx.Err()).
func (runner) Run(ctx context.Context, dir string, argv []string, env []string, onLine func(string)) (int, error) {
	prog, err := Resolve(argv)
	if err != nil {
		return -1, err
	}
	var mu sync.Mutex
	emit := func(l string) {
		if onLine == nil {
			return
		}
		mu.Lock()
		defer mu.Unlock()
		onLine(l)
	}
	res, err := proc.Run(ctx, proc.Spec{Path: prog, Args: argv[1:], Dir: dir, Env: env, OnStdout: emit, OnStderr: emit})
	if err == nil {
		return res.ExitCode, nil
	}
	var ee *exec.ExitError
	if ctx.Err() == nil && errors.As(err, &ee) {
		return res.ExitCode, nil
	}
	return res.ExitCode, err
}
