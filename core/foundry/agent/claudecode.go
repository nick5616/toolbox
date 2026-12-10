package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"toolbox/core/proc"
)

// killGrace is how long an interrupted run gets before its tree is killed.
var killGrace = 5 * time.Second

// exitGrace is how long the CLI gets to exit after its result and a closed stdin.
var exitGrace = 10 * time.Second

// maxCommandLine is the most the argv may total on Windows (the limit is
// 32,767 characters); a longer one is refused instead of failing in the OS.
const maxCommandLine = 30000

// baselineDeny is always in --disallowedTools, whatever the caller passes:
// Foundry owns git on the shared branch (the caller's AlwaysDenied list has
// the same rules; duplicates are dropped).
var baselineDeny = []string{
	"Bash(git commit:*)", "Bash(git push:*)", "Bash(git reset:*)", "Bash(git checkout:*)",
	"Bash(git switch:*)", "Bash(git stash:*)", "Bash(git rebase:*)", "Bash(git merge:*)",
	"Bash(git clean:*)", "Bash(git worktree:*)", "Bash(git restore:*)", "Bash(git branch:*)",
	"Bash(git tag:*)", "Bash(git cherry-pick:*)", "Bash(git revert:*)", "Bash(git am:*)",
	"Bash(rm -rf:*)",
}

type claudeCode struct{ path string }

// NewClaudeCode returns the runner for the claude CLI at path (absolute).
func NewClaudeCode(path string) Runner { return &claudeCode{path: path} }

// ---- argv and environment ------------------------------------------------

func denyList(s Spec) []string {
	seen := map[string]bool{}
	var out []string
	for _, l := range [][]string{baselineDeny, s.Deny} {
		for _, d := range l {
			if d != "" && !seen[d] {
				seen[d] = true
				out = append(out, d)
			}
		}
	}
	return out
}

// quoteArg quotes one word of the hook's command line for the CLI's shell.
func quoteArg(a string) string {
	if a != "" && !strings.ContainsAny(a, " \t\"'&|<>()^;") {
		return a
	}
	return `"` + strings.ReplaceAll(a, `"`, `\"`) + `"`
}

// hookSettings is the --settings JSON carrying the PreToolUse hook ("" = no hook).
func hookSettings(s Spec) string {
	if len(s.HookCommand) == 0 {
		return ""
	}
	words := make([]string, len(s.HookCommand))
	for i, w := range s.HookCommand {
		if i == 0 {
			w = filepath.ToSlash(w) // forward slashes survive every shell the CLI may use
		}
		words[i] = quoteArg(w)
	}
	hook := map[string]any{"type": "command", "command": strings.Join(words, " ")}
	if s.HookTimeout > 0 {
		hook["timeout"] = s.HookTimeout
	}
	doc := map[string]any{"hooks": map[string]any{"PreToolUse": []any{map[string]any{
		"matcher": "Edit|Write|MultiEdit|NotebookEdit|Bash",
		"hooks":   []any{hook},
	}}}}
	b, _ := json.Marshal(doc)
	return string(b)
}

func permissionMode(m string) string {
	if m == "default" {
		return ""
	}
	return m
}

// buildArgs is the argv after the program (never a shell string), with the
// system prompt inline.
func buildArgs(s Spec) []string { return buildArgsFile(s, "") }

// buildArgsFile is buildArgs with the system prompt in a file
// (--append-system-prompt-file, checked against the real CLI 2.1.341): a
// brief plus the playbook can pass Windows' 32k command-line limit.
func buildArgsFile(s Spec, systemFile string) []string {
	a := []string{"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"}
	if s.Model != "" {
		a = append(a, "--model", s.Model)
	}
	if s.Effort != "" {
		a = append(a, "--effort", s.Effort)
	}
	if s.Fallback != "" {
		a = append(a, "--fallback-model", s.Fallback)
	}
	switch {
	case s.Resume != "":
		a = append(a, "--resume", s.Resume)
		if s.Fork {
			a = append(a, "--fork-session")
		}
	case s.Session != "":
		a = append(a, "--session-id", s.Session)
	}
	if m := permissionMode(s.Mode); m != "" {
		a = append(a, "--permission-mode", m)
	}
	a = append(a, "--permission-prompts", "none")
	if s.Tools != nil {
		a = append(a, "--tools", strings.Join(s.Tools, ","))
	}
	if len(s.Allow) > 0 {
		a = append(a, "--allowedTools")
		a = append(a, s.Allow...)
	}
	a = append(a, "--disallowedTools")
	a = append(a, denyList(s)...)
	a = append(a, "--strict-mcp-config", "--disable-slash-commands",
		"--setting-sources", "project,local", "--exclude-dynamic-system-prompt-sections")
	switch {
	case systemFile != "":
		a = append(a, "--append-system-prompt-file", systemFile)
	case s.SystemAppend != "":
		a = append(a, "--append-system-prompt", s.SystemAppend)
	}
	if len(s.Schema) > 0 {
		a = append(a, "--json-schema", string(s.Schema))
	}
	if s.MaxBudgetUSD > 0 {
		a = append(a, "--max-budget-usd", strconv.FormatFloat(s.MaxBudgetUSD, 'f', -1, 64))
	}
	if s.MaxTurns > 0 {
		a = append(a, "--max-turns", strconv.Itoa(s.MaxTurns))
	}
	if h := hookSettings(s); h != "" {
		a = append(a, "--settings", h)
	}
	a = append(a, "--name", strings.TrimSpace(s.ItemID+" "+string(s.Kind)))
	return a
}

func commandLineLen(path string, args []string) int {
	n := len(path) + 2
	for _, a := range args {
		n += len(a) + 3
	}
	return n
}

// scrubbed reports whether an inherited variable must not reach a run: the
// CLI's own session markers (so a run is a fresh top-level session) and the
// API key (re-added only when the spec has one). CLAUDE_CODE_GIT_BASH_PATH is
// kept: on Windows the CLI cannot find its shell without it.
func scrubbed(name string) bool {
	u := strings.ToUpper(name)
	switch u {
	case "CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT", "ANTHROPIC_API_KEY":
		return true
	case "CLAUDE_CODE_GIT_BASH_PATH":
		return false
	}
	return strings.HasPrefix(u, "CLAUDE_CODE_")
}

func envName(kv string) string {
	if i := strings.IndexByte(kv[min(1, len(kv)):], '='); i >= 0 {
		return kv[:i+min(1, len(kv))]
	}
	return kv
}

// buildEnv is the child's whole environment.
func buildEnv(parent []string, s Spec) []string {
	out := make([]string, 0, len(parent)+len(s.HookEnv)+len(s.Env)+1)
	for _, kv := range parent {
		if scrubbed(envName(kv)) {
			continue
		}
		out = append(out, kv)
	}
	if s.APIKey != "" {
		out = append(out, "ANTHROPIC_API_KEY="+s.APIKey)
	}
	out = append(out, s.HookEnv...)
	return append(out, s.Env...)
}

// writeSystemFile writes the system prompt next to the transcript (the run's
// own folder in the workspace) and returns its path; "" keeps it inline (no
// transcript folder, or a short prompt).
func writeSystemFile(s Spec) (string, error) {
	if s.SystemAppend == "" || s.Transcript == "" || len(s.SystemAppend) < 2048 {
		return "", nil
	}
	dir := filepath.Dir(s.Transcript)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("writing the system prompt: %w", err)
	}
	p := filepath.Join(dir, "system.md")
	if err := os.WriteFile(p, []byte(s.SystemAppend), 0o644); err != nil {
		return "", fmt.Errorf("writing the system prompt: %w", err)
	}
	return p, nil
}

// ---- interactive -----------------------------------------------------------

func (c *claudeCode) InteractiveArgs(s Spec) ([]string, []string, error) {
	if s.Resume == "" {
		return nil, nil, errors.New("an interactive session needs a session to resume")
	}
	argv := []string{c.path, "--resume", s.Resume}
	if s.Model != "" {
		argv = append(argv, "--model", s.Model)
	}
	if m := permissionMode(s.Mode); m != "" {
		argv = append(argv, "--permission-mode", m)
	}
	if s.Tools != nil {
		argv = append(argv, "--tools", strings.Join(s.Tools, ","))
	}
	if len(s.Allow) > 0 {
		argv = append(argv, "--allowedTools")
		argv = append(argv, s.Allow...)
	}
	argv = append(argv, "--disallowedTools")
	argv = append(argv, denyList(s)...)
	if h := hookSettings(s); h != "" {
		argv = append(argv, "--settings", h)
	}
	argv = append(argv, "--strict-mcp-config", "--setting-sources", "project,local")

	// Additions only: a PTY starts from the parent's environment, so what must
	// not be inherited is blanked (an empty value counts as unset for the CLI).
	var env []string
	for _, kv := range os.Environ() {
		if n := envName(kv); scrubbed(n) && !strings.EqualFold(n, "ANTHROPIC_API_KEY") {
			env = append(env, n+"=")
		}
	}
	env = append(env, "ANTHROPIC_API_KEY="+s.APIKey)
	env = append(env, s.HookEnv...)
	env = append(env, s.Env...)
	return argv, env, nil
}

// ---- the real run ----------------------------------------------------------

type claudeRun struct {
	*runCore
	ctx context.Context

	stmu        sync.Mutex // stdin and the process handle
	p           *proc.Process
	stdinClosed bool
	interrupts  int
	cancelOnce  sync.Once
	killOnce    sync.Once
	cancelled   bool
}

func (c *claudeCode) Start(ctx context.Context, s Spec) (Run, error) {
	if s.Dir == "" {
		return nil, errors.New("starting claude: no project folder")
	}
	systemFile, err := writeSystemFile(s)
	if err != nil {
		return nil, err
	}
	args := buildArgsFile(s, systemFile)
	if runtime.GOOS == "windows" && commandLineLen(c.path, args) > maxCommandLine {
		return nil, fmt.Errorf("starting claude: the command line is too long for Windows (%d characters); shorten the brief or the schema", commandLineLen(c.path, args))
	}
	core, err := newRunCore(s)
	if err != nil {
		return nil, err
	}
	r := &claudeRun{runCore: core, ctx: ctx}
	core.onResult = r.afterResult

	p, err := proc.Start(ctx, proc.Spec{
		Path: c.path, Args: args, Dir: s.Dir,
		Env: buildEnv(os.Environ(), s), ReplaceEnv: true,
		OnStdout: core.feed, OnStderr: core.stderrLine,
	})
	if err != nil {
		core.finish(Result{ExitCode: -1}, err)
		if errors.Is(err, fs.ErrNotExist) || errors.Is(err, exec.ErrNotFound) {
			return nil, fmt.Errorf("%w: %v", ErrNotFound, err)
		}
		return nil, fmt.Errorf("starting claude: %w", err)
	}
	r.stmu.Lock()
	r.p = p
	r.stmu.Unlock()

	prompt, _ := json.Marshal(map[string]any{
		"type":    "user",
		"message": map[string]any{"role": "user", "content": s.Prompt},
	})
	if err := r.writeStdin(prompt); err != nil {
		_ = p.Kill()
		_, _ = p.Wait()
		core.finish(Result{ExitCode: -1}, err)
		return nil, fmt.Errorf("sending the prompt: %w", err)
	}
	go r.supervise()
	return r, nil
}

func (r *claudeRun) writeStdin(line []byte) error {
	r.stmu.Lock()
	defer r.stmu.Unlock()
	if r.stdinClosed || r.p == nil {
		return io.ErrClosedPipe
	}
	_, err := r.p.Stdin().Write(append(line, '\n'))
	return err
}

// afterResult runs when the result event arrives: the CLI exits once stdin
// closes, so close it, and make sure it really does leave.
func (r *claudeRun) afterResult() {
	r.closeStdin()
	time.AfterFunc(exitGrace, r.kill)
}

func (r *claudeRun) closeStdin() {
	r.stmu.Lock()
	defer r.stmu.Unlock()
	if r.stdinClosed || r.p == nil {
		return
	}
	r.stdinClosed = true
	_ = r.p.CloseStdin()
}

func (r *claudeRun) kill() {
	r.killOnce.Do(func() {
		select {
		case <-r.done:
			return
		default:
		}
		r.stmu.Lock()
		p := r.p
		r.stmu.Unlock()
		if p != nil {
			_ = p.Kill()
		}
	})
}

// Cancel asks the CLI to stop (a stream-json interrupt) and kills the process
// tree if it is still alive after killGrace.
func (r *claudeRun) Cancel() {
	r.cancelOnce.Do(func() {
		r.stmu.Lock()
		r.cancelled = true
		r.interrupts++
		id := r.interrupts
		r.stmu.Unlock()
		line, _ := json.Marshal(map[string]any{
			"type": "control_request", "request_id": "int-" + strconv.Itoa(id),
			"request": map[string]any{"subtype": "interrupt"},
		})
		_ = r.writeStdin(line) // already closed = the run is finishing anyway
		time.AfterFunc(killGrace, r.kill)
	})
}

// supervise waits for the process, then settles the result.
func (r *claudeRun) supervise() {
	pres, perr := r.p.Wait()
	res, session := r.snapshot()
	r.stmu.Lock()
	cancelled := r.cancelled
	r.stmu.Unlock()
	ctxErr := r.ctx.Err()

	if res != nil {
		res.ExitCode = pres.ExitCode
		var err error
		if ctxErr != nil {
			err = fmt.Errorf("claude run cancelled: %w", ctxErr)
		}
		r.finish(*res, err)
		return
	}
	detail := ""
	if n := len(pres.StderrTail); n > 0 {
		detail = ": " + pres.StderrTail[n-1]
	}
	err := fmt.Errorf("%w (exit %d)%s", ErrNoResult, pres.ExitCode, detail)
	switch {
	case ctxErr != nil:
		err = fmt.Errorf("claude run cancelled: %w: %w", ctxErr, err)
	case cancelled:
		err = fmt.Errorf("cancelled: %w", err)
	case perr != nil && pres.ExitCode < 0:
		err = fmt.Errorf("%w; %v", err, perr)
	}
	r.finish(Result{Session: session, ExitCode: pres.ExitCode}, err)
}
