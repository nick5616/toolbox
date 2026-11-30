package outside

import (
	"context"
	"fmt"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"toolbox/core/proc"
)

// CheckTimeout bounds a runs/version check.
const CheckTimeout = 10 * time.Second

// RunChecks evaluates the manifest's checks in order with the tool's vars
// (exists: os.Stat; runs: exit 0 within CheckTimeout; version: output
// matches Match), one result per check. Subprocesses go through core/proc.
func RunChecks(ctx context.Context, m Manifest, v Vars) []CheckResult {
	out := make([]CheckResult, 0, len(m.Checks))
	for _, c := range m.Checks {
		if checkOne(ctx, c, v) {
			out = append(out, CheckResult{OK: true})
		} else {
			out = append(out, CheckResult{Message: c.Message, Hint: c.Hint})
		}
	}
	return out
}

func checkOne(ctx context.Context, c Check, v Vars) bool {
	if ctx.Err() != nil {
		return false
	}
	switch {
	case c.Exists != "":
		p, err := ExpandWord(c.Exists, v)
		if err != nil {
			return false
		}
		_, err = os.Stat(p)
		return err == nil
	case len(c.Runs) > 0:
		_, code, err := runCapture(ctx, c.Runs, v)
		return err == nil && code == 0
	case len(c.Version) > 0:
		re, err := regexp.Compile(c.Match)
		if err != nil {
			return false
		}
		text, _, err := runCapture(ctx, c.Version, v)
		return err == nil && re.MatchString(text)
	}
	return false
}

// runCapture runs a command template with a CheckTimeout and returns its
// joined output and exit code. err is non-nil when it couldn't run or timed out.
func runCapture(ctx context.Context, tpl []string, v Vars) (string, int, error) {
	argv, err := Expand(tpl, v)
	if err != nil {
		return "", -1, err
	}
	if len(argv) == 0 {
		return "", -1, fmt.Errorf("empty command")
	}
	if err := checkProgram(argv[0]); err != nil {
		return "", -1, err
	}
	ctx, cancel := context.WithTimeout(ctx, CheckTimeout)
	defer cancel()
	var mu sync.Mutex
	var lines []string
	add := func(l string) { mu.Lock(); lines = append(lines, l); mu.Unlock() }
	res, err := proc.Run(ctx, proc.Spec{Path: argv[0], Args: argv[1:], OnStdout: add, OnStderr: add})
	mu.Lock()
	text := strings.Join(lines, "\n")
	mu.Unlock()
	if ctx.Err() != nil {
		return text, -1, ctx.Err()
	}
	if err != nil && res.ExitCode < 0 {
		return text, -1, err
	}
	return text, res.ExitCode, nil
}

// FirstProblem returns the first failing check.
func FirstProblem(rs []CheckResult) (CheckResult, bool) {
	for _, r := range rs {
		if !r.OK {
			return r, true
		}
	}
	return CheckResult{}, false
}
