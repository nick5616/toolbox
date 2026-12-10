// Package agent runs coding agents for Foundry (SPEC §6.1). The Claude Code
// backend (claudecode.go) drives the `claude` CLI headless with stream-json
// in and out; the fake backend (fake.go) replays scripts for tests and
// sandbox QA. Frozen interface after Wave 0.
package agent

import (
	"context"
	"encoding/json"
	"errors"
)

// Kind is what a run is for.
type Kind string

const (
	KindSpec      Kind = "spec"
	KindQuickSpec Kind = "quick-spec"
	KindBuild     Kind = "build"
	KindFix       Kind = "fix"
	KindRework    Kind = "rework"
	KindEscalate  Kind = "escalate" // an Opus fix after maxFixLoops
	KindVerify    Kind = "verify"
	KindCritic    Kind = "critic"
	KindRetro     Kind = "retro"
	KindScout     Kind = "scout"
	KindTriage    Kind = "triage" // sizes a new item (xs → quick)

	// Deterministic runs recorded alongside agent runs (no model).
	KindTests  Kind = "tests"  // the pre-verify test command
	KindDeploy Kind = "deploy" // the project's deploy command
)

// ReadOnly is true for kinds that must never edit files.
func (k Kind) ReadOnly() bool {
	switch k {
	case KindSpec, KindQuickSpec, KindVerify, KindCritic, KindRetro, KindScout, KindTriage:
		return true
	}
	return false
}

// Spec describes one run.
type Spec struct {
	Kind   Kind
	ItemID string // "" for scout
	RunID  string // Foundry's run ID (names the --name and the transcript)
	Dir    string // project folder (cwd)

	Model  string // alias or full ID
	Effort string // low | medium | high | xhigh | max ("" = CLI default)
	// Fallback is passed as --fallback-model when set.
	Fallback string

	Session string // a new session's ID (a UUID); ignored when Resume is set
	Resume  string // a session to resume ("" = new)
	Fork    bool   // with Resume: --fork-session

	SystemAppend string          // playbook stage prompt + brief (--append-system-prompt)
	Prompt       string          // the first user message (written to stdin as stream-json)
	Schema       json.RawMessage // --json-schema; nil = none

	Mode  string   // permission mode: bypassPermissions | acceptEdits | auto | default
	Tools []string // --tools (built-in tools to offer); nil = the CLI's default set
	Allow []string // --allowedTools
	Deny  []string // --disallowedTools

	// HookCommand is the PreToolUse hook command line (absolute exe + "foundry-hook");
	// "" = no hook. HookTimeout is in seconds.
	HookCommand []string
	HookTimeout int
	HookEnv     []string // FOUNDRY_ITEM=…, FOUNDRY_SUPPORT=…, FOUNDRY_PROJECT_DIR=…

	MaxBudgetUSD float64 // --max-budget-usd; 0 = none
	MaxTurns     int     // --max-turns; 0 = none

	// APIKey, when set, is put in ANTHROPIC_API_KEY (billing: api). When
	// empty, ANTHROPIC_API_KEY is removed from the environment (billing:
	// plan, the CLI's own login). Never logged.
	APIKey string
	// Env is extra environment (TMP/TEMP/TMPDIR …), appended after the
	// parent environment minus CLAUDECODE/CLAUDE_CODE_* and ANTHROPIC_API_KEY.
	Env []string

	// Transcript is where every raw stdout line is appended (JSONL).
	Transcript string
	// Interactive is for Take the wheel: not used by Start (see InteractiveArgs).
}

// Runner starts runs.
type Runner interface {
	// Start returns once the process is up (or failed to start).
	Start(ctx context.Context, s Spec) (Run, error)
	// InteractiveArgs is the argv (absolute program first) of an interactive
	// session on s.Resume with the same tools, deny list and hook, for a PTY or
	// a system terminal, plus the environment to add.
	InteractiveArgs(s Spec) (argv []string, env []string, err error)
}

// Run is a started run.
type Run interface {
	// Events delivers parsed events in order; closed after the last one.
	Events() <-chan Event
	// Terminal delivers the run rendered as ANSI text (SPEC §9.3); closed at the end.
	Terminal() <-chan []byte
	// Cancel interrupts (stream-json control request), then tree-kills after 5 s.
	Cancel()
	// Wait blocks until the process ended and every event was delivered.
	Wait() (Result, error)
}

// EventType classifies events.
type EventType string

const (
	EvInit       EventType = "init"        // session, model, tools, apiKeySource
	EvText       EventType = "text"        // assistant text
	EvThinking   EventType = "thinking"    // a thinking block happened (no content kept)
	EvToolUse    EventType = "tool_use"    // a tool call
	EvToolResult EventType = "tool_result" // its result (IsError for denials/hook errors)
	EvRateLimit  EventType = "rate_limit"  // rate_limit_event
	EvResult     EventType = "result"      // the final result (also returned by Wait)
	EvStderr     EventType = "stderr"      // a stderr line
	EvOther      EventType = "other"       // anything else (raw kept)
)

// Event is one parsed stream event.
type Event struct {
	Type EventType
	Raw  json.RawMessage // the original line

	// EvInit
	Session      string
	Model        string
	APIKeySource string // "none" = the CLI's login (plan); "ANTHROPIC_API_KEY" = the key
	Version      string
	Mode         string

	// EvText
	Text string

	// EvToolUse / EvToolResult
	ToolID     string
	Tool       string          // "Edit", "Bash", …
	Input      json.RawMessage // tool input
	FilePath   string          // tool_input.file_path / notebook_path, when present
	Command    string          // Bash command, when present
	Output     string          // tool result text (first 64 KiB)
	IsError    bool
	HookDenied bool // the result is a PreToolUse hook error

	// EvRateLimit
	Limit RateLimit

	// EvResult
	Result *Result
}

// RateLimit is a rate_limit_event's info (SPEC §5.10).
type RateLimit struct {
	Status        string // "allowed", "allowed_warning", "rejected", …
	ResetsAt      int64  // unix seconds; 0 = unknown
	Type          string // "five_hour", "seven_day", …
	OverageStatus string
	UsingOverage  bool
}

// Rejected is true when the plan's limit stops runs.
func (r RateLimit) Rejected() bool { return r.Status == "rejected" }

// Result is the final result of a run.
type Result struct {
	Session    string
	Subtype    string // "success", "error_max_budget_usd", "error_max_turns", "error_during_execution", …
	IsError    bool
	Text       string          // result text
	Output     json.RawMessage // structured_output (nil = none)
	USD        float64
	InTokens   int64
	OutTokens  int64
	CacheRead  int64
	CacheWrite int64
	Turns      int
	WallMs     int64
	Errors     []string
	Denials    int    // permission_denials count
	Terminal   string // terminal_reason ("budget_exhausted", "aborted_streaming", …)
	Model      string // the model that did most of the work (modelUsage)
	ExitCode   int
	LimitHit   bool // the run ended on the plan's usage limit (SPEC §5.10)
	ResetsAt   int64
}

// Errors.
var (
	// ErrNoResult: the process ended without a result event.
	ErrNoResult = errors.New("claude code ended without a result")
	// ErrNotFound: the CLI isn't installed / not found.
	ErrNotFound = errors.New("claude code not found")
)
