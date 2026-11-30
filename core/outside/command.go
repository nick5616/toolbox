package outside

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/proc"
)

// Job is what a runner reports to; *core.JobContext satisfies it.
type Job interface {
	Progress(pct float64, msg string)
	Log(stream core.LogStream, line string)
	SetTitle(title string)
	OutputFrom(path string, inputs ...string) (core.Output, error)
	SetResult(v any) error
}

var _ Job = (*core.JobContext)(nil)

// tailLines keeps the last lines a tool printed, for error hints.
type tailLines struct {
	mu    sync.Mutex
	lines []string
}

const hintLines = 20

func (t *tailLines) add(l string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.lines = append(t.lines, l)
	if len(t.lines) > hintLines {
		t.lines = t.lines[len(t.lines)-hintLines:]
	}
}

func (t *tailLines) text() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.Join(t.lines, "\n")
}

// cutLine marks a line the line reader cut at MaxLine.
func cutLine(line string) (string, bool) {
	if len(line) >= MaxLine {
		return line[:MaxLine] + " … (line cut)", true
	}
	return line, false
}

// launchSpec resolves the program, working folder and environment of a run.
func launchSpec(m Manifest, v Vars, argv []string) (prog string, args []string, cwd string, env []string, err error) {
	if len(argv) == 0 {
		return "", nil, "", nil, core.ValidationError("This tool has no command to run", nil)
	}
	if err := checkProgram(argv[0]); err != nil {
		return "", nil, "", nil, err
	}
	cwd = v.TempDir
	if m.Cwd != "" {
		if cwd, err = ExpandWord(m.Cwd, v); err != nil {
			return "", nil, "", nil, err
		}
	}
	keys := make([]string, 0, len(m.Env))
	for k := range m.Env {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		val, err := ExpandWord(m.Env[k], v)
		if err != nil {
			return "", nil, "", nil, err
		}
		env = append(env, k+"="+val)
	}
	return argv[0], argv[1:], cwd, env, nil
}

type fileState struct {
	size int64
	mod  time.Time
}

func snapshot(dir string) map[string]fileState {
	out := map[string]fileState{}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return out
	}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if info, err := e.Info(); err == nil && info.Mode().IsRegular() {
			out[e.Name()] = fileState{info.Size(), info.ModTime()}
		}
	}
	return out
}

// roleFor is the first produces entry whose extensions contain path's.
func roleFor(m Manifest, path string) string {
	ext := strings.ToLower(filepath.Ext(path))
	for _, p := range m.Produces {
		for _, e := range p.Exts {
			e = strings.ToLower(e)
			if e == ext || "."+e == ext {
				return p.Role
			}
		}
	}
	return ""
}

func shorten(s string, n int) string {
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) > n {
		return string(r[:n-1]) + "…"
	}
	return s
}

// progressReader turns output lines into progress per ProgressRule.
func progressReader(rule *ProgressRule) func(line string) (float64, bool) {
	if rule == nil {
		return func(string) (float64, bool) { return 0, false }
	}
	re, err := regexp.Compile(rule.Regex)
	if err != nil {
		return func(string) (float64, bool) { return 0, false }
	}
	scale := rule.Scale
	if scale <= 0 {
		scale = 100
	}
	return func(line string) (float64, bool) {
		m := re.FindStringSubmatch(line)
		if m == nil {
			return 0, false
		}
		var pct float64
		switch len(m) {
		case 2:
			f, err := strconv.ParseFloat(m[1], 64)
			if err != nil {
				return 0, false
			}
			pct = f / scale
		case 3:
			done, err1 := strconv.ParseFloat(m[1], 64)
			total, err2 := strconv.ParseFloat(m[2], 64)
			if err1 != nil || err2 != nil || total <= 0 {
				return 0, false
			}
			pct = done / total
		default:
			return 0, false
		}
		return min(1, max(0, pct)), true
	}
}

// RunCommand runs a command-kind tool once (one job): Expand(m.Run) with
// v, cwd and env from the manifest, stdout/stderr logged, progress read
// with m.Progress, files new in v.OutputDir matching m.Outputs.Glob
// registered (lineage: every input), exit codes in m.OK mean success. It
// sets a Result with a one-line summary. Cancelling ctx tree-kills it.
func RunCommand(ctx context.Context, m Manifest, v Vars, job Job) error {
	argv, err := Expand(m.Run, v)
	if err != nil {
		return err
	}
	prog, args, cwd, env, err := launchSpec(m, v, argv)
	if err != nil {
		return err
	}
	before := snapshot(v.OutputDir)
	tail := &tailLines{}
	parse := progressReader(m.Progress)
	onLine := func(stream core.LogStream) func(string) {
		return func(line string) {
			line, _ = cutLine(line)
			tail.add(line)
			job.Log(stream, line)
			if pct, ok := parse(line); ok {
				job.Progress(pct, shorten(line, 120))
			}
		}
	}
	res, runErr := proc.Run(ctx, proc.Spec{Path: prog, Args: args, Dir: cwd, Env: env,
		OnStdout: onLine(core.StreamStdout), OnStderr: onLine(core.StreamStderr)})
	if ctx.Err() != nil {
		return fmt.Errorf("%s was stopped: %w", m.Name, ctx.Err())
	}
	if res.ExitCode < 0 {
		if runErr == nil {
			runErr = errors.New("no exit code")
		}
		return core.Errorf(core.CodeToolFailed, "%s couldn't run", m.Name).WithCause(runErr).WithHint(tail.text())
	}
	ok := false
	for _, c := range m.OK {
		if c == res.ExitCode {
			ok = true
		}
	}
	if !ok {
		return core.Errorf(core.CodeToolFailed, "%s exited with code %d", m.Name, res.ExitCode).WithHint(tail.text())
	}

	glob := "*"
	if m.Outputs != nil && m.Outputs.Glob != "" {
		glob = m.Outputs.Glob
	}
	after := snapshot(v.OutputDir)
	var names []string
	for name, st := range after {
		if old, seen := before[name]; seen && old == st {
			continue
		}
		if match, _ := filepath.Match(glob, name); match {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	result := Result{Vars: map[string]string{}, Outputs: []ResultOutput{}}
	for _, name := range names {
		path := filepath.Join(v.OutputDir, name)
		if _, err := job.OutputFrom(path, v.Inputs...); err != nil {
			return fmt.Errorf("register %s: %w", name, err)
		}
		result.Outputs = append(result.Outputs, ResultOutput{Path: path, Role: roleFor(m, path)})
	}
	result.Summary = fmt.Sprintf("%d files", len(names))
	if len(names) == 1 {
		result.Summary = "1 file"
	}
	return job.SetResult(result)
}
