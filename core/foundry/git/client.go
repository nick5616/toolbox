// Package git implements foundry.Git: every git operation Foundry does, as
// argv through core/proc, one at a time per repo (SPEC §7). It also offers
// Client.Facts for the scanner.
package git

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"toolbox/core/foundry"
	"toolbox/core/proc"
)

// Client runs git. The zero value is not usable; use NewClient.
type Client struct{ path string }

// NewClient returns a Client that runs the git binary at gitPath ("" = find
// "git" on PATH when first used).
func NewClient(gitPath string) *Client { return &Client{path: gitPath} }

// New returns the foundry.Git implementation.
func New(gitPath string) foundry.Git { return NewClient(gitPath) }

// Find returns the git binary on PATH.
func Find() (string, error) { return exec.LookPath("git") }

func (c *Client) bin() (string, error) {
	if c.path != "" {
		return c.path, nil
	}
	p, err := Find()
	if err != nil {
		return "", fmt.Errorf("git was not found: %w", err)
	}
	return p, nil
}

// repoLocks holds one mutex per cleaned absolute repo path (git's index lock).
var repoLocks sync.Map

func lockKey(dir string) string {
	abs, err := filepath.Abs(dir)
	if err != nil {
		abs = dir
	}
	abs = filepath.Clean(abs)
	if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
		abs = strings.ToLower(abs)
	}
	return abs
}

func lockRepo(dir string) func() {
	v, _ := repoLocks.LoadOrStore(lockKey(dir), &sync.Mutex{})
	mu := v.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

// CmdError is a git command that exited non-zero. Its message ends with the
// command's output (a failing repo hook shows up here).
type CmdError struct {
	Args   []string
	Code   int
	Output []string // stdout and stderr lines in arrival order
}

func (e *CmdError) Error() string {
	sub := "command"
	for _, a := range e.Args {
		if !strings.HasPrefix(a, "-") && !strings.Contains(a, "=") {
			sub = a
			break
		}
	}
	out := e.Output
	if len(out) > 20 {
		out = out[len(out)-20:]
	}
	msg := fmt.Sprintf("git %s failed (exit %d)", sub, e.Code)
	if len(out) > 0 {
		msg += ": " + strings.Join(out, "\n")
	}
	return msg
}

type result struct {
	out  []string // stdout lines
	all  []string // stdout and stderr lines
	code int
}

// baseEnv is appended to the process environment for every git call.
// Literal pathspecs make "[id].tsx" and "*" mean themselves; optional locks
// off keeps read-only calls from touching the index.
var baseEnv = []string{
	"GIT_TERMINAL_PROMPT=0",
	"GIT_OPTIONAL_LOCKS=0",
	"GIT_LITERAL_PATHSPECS=1",
	"GIT_EDITOR=true",
}

// git runs git with args in dir. A non-zero exit returns the result and a
// *CmdError; callers that expect some exit codes inspect res.code first.
func (c *Client) git(ctx context.Context, dir string, args ...string) (result, error) {
	return c.gitEnv(ctx, dir, nil, args...)
}

func (c *Client) gitEnv(ctx context.Context, dir string, env []string, args ...string) (result, error) {
	bin, err := c.bin()
	if err != nil {
		return result{code: -1}, err
	}
	var mu sync.Mutex
	var res result
	full := append([]string{"-c", "core.quotepath=off"}, args...)
	r, err := proc.Run(ctx, proc.Spec{
		Path: bin, Args: full, Dir: dir, Env: append(append([]string{}, baseEnv...), env...),
		OnStdout: func(l string) {
			mu.Lock()
			res.out = append(res.out, l)
			res.all = append(res.all, l)
			mu.Unlock()
		},
		OnStderr: func(l string) {
			mu.Lock()
			res.all = append(res.all, l)
			mu.Unlock()
		},
	})
	res.code = r.ExitCode
	if err == nil {
		return res, nil
	}
	var ee *exec.ExitError
	if ctx.Err() == nil && errors.As(err, &ee) {
		return res, &CmdError{Args: args, Code: res.code, Output: res.all}
	}
	return res, fmt.Errorf("git %s: %w", firstArg(args), err)
}

func firstArg(args []string) string {
	if len(args) > 0 {
		return args[0]
	}
	return ""
}

// ok runs git and returns stdout lines; any failure is an error.
func (c *Client) ok(ctx context.Context, dir string, args ...string) ([]string, error) {
	res, err := c.git(ctx, dir, args...)
	return res.out, err
}

// cleanRel validates and normalises a repo-relative path from a caller.
func cleanRel(p string) (string, error) {
	q := filepath.ToSlash(strings.TrimSpace(p))
	for strings.HasPrefix(q, "./") {
		q = q[2:]
	}
	if q == "" || q == "." {
		return "", fmt.Errorf("empty path")
	}
	if strings.HasPrefix(q, "/") || filepath.IsAbs(p) || (len(q) > 1 && q[1] == ':') {
		return "", fmt.Errorf("path %q is not relative to the repo", p)
	}
	for _, seg := range strings.Split(q, "/") {
		if seg == ".." || strings.EqualFold(seg, ".git") {
			return "", fmt.Errorf("path %q is outside the work tree", p)
		}
	}
	return strings.TrimSuffix(q, "/"), nil
}

func cleanRels(paths []string) ([]string, error) {
	seen := map[string]bool{}
	out := make([]string, 0, len(paths))
	for _, p := range paths {
		q, err := cleanRel(p)
		if err != nil {
			return nil, err
		}
		if !seen[q] {
			seen[q] = true
			out = append(out, q)
		}
	}
	return out, nil
}

// withPaths appends "--" and paths to args.
func withPaths(args []string, paths []string) []string {
	out := append(append([]string{}, args...), "--")
	return append(out, paths...)
}
