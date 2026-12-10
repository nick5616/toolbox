package claimfs

import (
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Hook environment names (the same strings as core/foundry/hook.go).
const (
	envItem       = "FOUNDRY_ITEM"
	envProject    = "FOUNDRY_PROJECT"
	envProjectDir = "FOUNDRY_PROJECT_DIR"
	envClaims     = "FOUNDRY_CLAIMS"
	// envQuietWaitMs overrides how long an edit holds under quiet (tests).
	envQuietWaitMs = "FOUNDRY_HOOK_QUIET_WAIT_MS"
)

// Hold timing: poll every 500 ms for up to 10 minutes (the hook's own
// timeout in Claude Code's settings is 660 s).
var (
	quietPoll = 500 * time.Millisecond
	quietMax  = 10 * time.Minute
)

// hookInput is the part of Claude Code's PreToolUse JSON the hook reads.
type hookInput struct {
	ToolName  string `json:"tool_name"`
	Cwd       string `json:"cwd"`
	ToolInput struct {
		FilePath     string `json:"file_path"`
		NotebookPath string `json:"notebook_path"`
		Command      string `json:"command"`
	} `json:"tool_input"`
}

// Exit codes of the hook (Claude Code: 0 allow, 2 block with stderr shown to the model).
const (
	ExitAllow = 0
	ExitDeny  = 2
)

// RunHook is the PreToolUse hook (SPEC §6.4). It never touches the DB or
// Wails, and fails open: a problem of its own (unreadable input, a claims
// folder it can't write) allows the call, since only exit code 2 blocks.
func RunHook(stdin io.Reader, stderr io.Writer, getenv func(string) string) int {
	item, project := getenv(envItem), getenv(envProject)
	projectDir, claimsDir := getenv(envProjectDir), getenv(envClaims)
	if item == "" || project == "" || projectDir == "" || claimsDir == "" {
		return ExitAllow
	}
	var in hookInput
	if err := json.NewDecoder(io.LimitReader(stdin, 32<<20)).Decode(&in); err != nil {
		return ExitAllow
	}
	st := New(claimsDir)
	wait := quietMax
	if v, err := strconv.Atoi(getenv(envQuietWaitMs)); err == nil && v >= 0 {
		wait = time.Duration(v) * time.Millisecond
	}

	switch in.ToolName {
	case "Edit", "Write", "MultiEdit", "NotebookEdit":
		path := in.ToolInput.FilePath
		if path == "" {
			path = in.ToolInput.NotebookPath
		}
		if path == "" {
			return ExitAllow
		}
		rel, ok := Rel(projectDir, path, in.Cwd)
		if !ok {
			fmt.Fprintf(stderr, "%s is outside the project (%s). Only files inside the project can be changed.\n", path, projectDir)
			return ExitDeny
		}
		if !holdWhileQuiet(st, project, wait) {
			fmt.Fprintln(stderr, "Tests are running; try again in a moment.")
			return ExitDeny
		}
		holder, err := st.TryClaim(project, item, rel)
		if err != nil {
			fmt.Fprintf(stderr, "foundry hook: %v\n", err)
			return ExitAllow
		}
		if holder != "" {
			_ = st.AppendDenial(project, Denial{Item: item, Path: rel, Holder: holder})
			fmt.Fprintf(stderr, "%s is being changed by %s. Work on other files first; try this one again later.\n", rel, holder)
			return ExitDeny
		}
		return ExitAllow
	case "Bash":
		if WriteLike(in.ToolInput.Command) && !holdWhileQuiet(st, project, wait) {
			fmt.Fprintln(stderr, "Tests are running; try again in a moment.")
			return ExitDeny
		}
		return ExitAllow
	}
	return ExitAllow
}

// holdWhileQuiet waits while the project is quiet; false = still quiet after
// max.
func holdWhileQuiet(st *Store, project string, max time.Duration) bool {
	if !st.Quiet(project) {
		return true
	}
	deadline := time.Now().Add(max)
	for st.Quiet(project) {
		if !time.Now().Before(deadline) {
			return false
		}
		time.Sleep(min(quietPoll, time.Until(deadline)))
	}
	return true
}

// Write-like Bash commands are held under quiet (reads never are). The
// heuristic is deliberately small: known formatters, in-place sed, tee, and
// output redirection to a file other than the null device.
var (
	formatterRe = regexp.MustCompile(`(?i)(\bprettier\b[^|;&]*(--write|\s-w\b)|\bgofmt\b[^|;&]*\s-w\b|\bgo\s+fmt\b|\bgoimports\b[^|;&]*\s-w\b|\bnpm\s+run\s+(format|fmt)\b|\b(pnpm|yarn|bun)\s+(run\s+)?(format|fmt)\b|\bsed\b[^|;&]*\s-[A-Za-z]*i|\beslint\b[^|;&]*--fix|\bbiome\s+(format|check)\b[^|;&]*--(write|fix)|\bruff\s+format\b|\bblack\s|\bcargo\s+fmt\b|\bdotnet\s+format\b|\bclang-format\b[^|;&]*\s-i\b|\btee\b)`)
	redirectRe  = regexp.MustCompile(`(?:^|[^>&\d<=-])\d?>{1,2}\s*("[^"]*"|'[^']*'|[^\s&|;<>()]+)`)
)

// WriteLike reports whether a shell command looks like it changes files.
func WriteLike(cmd string) bool {
	if formatterRe.MatchString(cmd) {
		return true
	}
	for _, m := range redirectRe.FindAllStringSubmatch(cmd, -1) {
		target := strings.Trim(m[1], `"'`)
		switch strings.ToLower(target) {
		case "/dev/null", "nul", "nul:", "$null", "/dev/stderr", "/dev/stdout", "":
			continue
		}
		return true
	}
	return false
}
