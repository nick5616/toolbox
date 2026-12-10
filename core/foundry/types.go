// Package foundry is Foundry's engine (Phase 26, SPEC.md): a headless software
// factory that runs Claude Code agents over the user's repos. Items flow
// through stages (spec → review → build → verify → check → deploy → done);
// the engine schedules runs, keeps file claims on the shared branch, commits
// checkpoints and keeps the ledger. It never imports Wails or modules.
//
// The types in this file are frozen after Wave 0: packages F1–F9 meet here.
package foundry

import (
	"toolbox/core"
	"toolbox/core/foundry/agent"
)

// Stage is where an item is in its lifecycle (SPEC §3.1).
type Stage string

const (
	StageQueued     Stage = "queued"
	StageSpeccing   Stage = "speccing"
	StageSpecReview Stage = "spec-review" // gate
	StageBuilding   Stage = "building"
	StageVerifying  Stage = "verifying"
	StageFixing     Stage = "fixing"
	StageYourCheck  Stage = "your-check" // gate
	StageReworking  Stage = "reworking"
	StageReady      Stage = "ready" // gate (deploy)
	StageDeploying  Stage = "deploying"
	StageDone       Stage = "done"
	StagePaused     Stage = "paused"
	StageAbandoned  Stage = "abandoned"
	StageStuck      Stage = "stuck"
)

// AllStages lists every stage in lifecycle order (the Conduit's order).
var AllStages = []Stage{
	StageQueued, StageSpeccing, StageSpecReview, StageBuilding, StageVerifying, StageFixing,
	StageYourCheck, StageReworking, StageReady, StageDeploying, StageDone, StagePaused, StageAbandoned, StageStuck,
}

// IsGate is true for stages that wait for the person.
func (s Stage) IsGate() bool {
	return s == StageSpecReview || s == StageYourCheck || s == StageReady
}

// NeedsYou is true for stages counted in "Needs you" (gates and stuck).
func (s Stage) NeedsYou() bool { return s.IsGate() || s == StageStuck }

// Terminal is true for stages an item never leaves on its own.
func (s Stage) Terminal() bool { return s == StageDone || s == StageAbandoned }

// RunKind aliases the agent package's kinds.
type RunKind = agent.Kind

// Permission modes a project may run its build-side agents in (SPEC §0.2).
const (
	ModeBypass      = "bypassPermissions"
	ModeAcceptEdits = "acceptEdits"
	ModeAuto        = "auto"
)

// Size is the spec's estimate.
const (
	SizeXS = "xs"
	SizeS  = "s"
	SizeM  = "m"
	SizeL  = "l"
	SizeXL = "xl"
)

// Check results (ManualTest.Result).
const (
	CheckUntested = "untested"
	CheckWorks    = "works"
	CheckBroken   = "broken"
	CheckSkipped  = "skipped"
)

// Billing sources (SPEC §5.10).
const (
	BillingPlan = "plan"
	BillingAPI  = "api"
)

// Item is one feature request in one project (SPEC §3.2).
type Item struct {
	ID           string         `json:"id"` // "F-12"
	ProjectID    string         `json:"projectId"`
	Title        string         `json:"title"`
	Request      string         `json:"request"`  // markdown, as written
	Priority     float64        `json:"priority"` // lower runs first
	Stage        Stage          `json:"stage"`
	PausedFrom   Stage          `json:"pausedFrom"` // set while paused/stuck: the stage to go back to
	Waiting      string         `json:"waiting"`    // why a running stage isn't progressing ("F-14 holds src/app.ts", "plan resting"), "" = not waiting
	Quick        bool           `json:"quick"`
	Spec         *Spec          `json:"spec"`        // latest version; nil before the first spec
	SpecVersion  int            `json:"specVersion"` // 0 = none yet
	Checks       []ManualTest   `json:"checks"`      // the your-check cards
	Round        int            `json:"round"`       // rework rounds so far (0 = first build)
	FixLoops     int            `json:"fixLoops"`    // fix loops in the current round
	Escalated    bool           `json:"escalated"`   // the current round already had its Opus fix
	BuildSession string         `json:"buildSession"`
	SpecSession  string         `json:"specSession"`
	Branch       string         `json:"branch"`  // recorded when building starts
	Commits      []string       `json:"commits"` // full SHAs, oldest first
	Touched      []string       `json:"touched"` // repo-relative, forward slashes
	Summary      string         `json:"summary"` // the latest build's summary
	Critic       []Finding      `json:"critic"`  // the critic's notes for your check
	Cost         Cost           `json:"cost"`
	Playbook     string         `json:"playbook"` // playbook version at speccing
	Problem      *core.AppError `json:"problem"`  // when stuck
	DeployedHead string         `json:"deployedHead"`
	CreatedAt    int64          `json:"createdAt"`
	UpdatedAt    int64          `json:"updatedAt"`
	DoneAt       int64          `json:"doneAt"`
}

// Cost adds up runs. USD is the CLI's reported cost; PlanUSD is the part
// that ran on the subscription (notional), APIUSD the part billed to the key.
type Cost struct {
	USD        float64 `json:"usd"`
	PlanUSD    float64 `json:"planUsd"`
	APIUSD     float64 `json:"apiUsd"`
	InTokens   int64   `json:"inTokens"`
	OutTokens  int64   `json:"outTokens"`
	CacheRead  int64   `json:"cacheRead"`
	CacheWrite int64   `json:"cacheWrite"`
	WallMs     int64   `json:"wallMs"`
	Runs       int     `json:"runs"`
}

// Add returns c + o.
func (c Cost) Add(o Cost) Cost {
	return Cost{
		USD: c.USD + o.USD, PlanUSD: c.PlanUSD + o.PlanUSD, APIUSD: c.APIUSD + o.APIUSD,
		InTokens: c.InTokens + o.InTokens, OutTokens: c.OutTokens + o.OutTokens,
		CacheRead: c.CacheRead + o.CacheRead, CacheWrite: c.CacheWrite + o.CacheWrite,
		WallMs: c.WallMs + o.WallMs, Runs: c.Runs + o.Runs,
	}
}

// Spec is one version of an item's spec (SPEC §3.3). Opus returns the fields
// below Version as structured output (schema/spec.json).
type Spec struct {
	Version     int          `json:"version"`
	By          string       `json:"by"` // "opus", "sonnet" (quick) or "you" (edited in review)
	Title       string       `json:"title"`
	Summary     string       `json:"summary"`
	Markdown    string       `json:"markdown"`
	Acceptance  []Criterion  `json:"acceptance"`
	ManualTests []ManualTest `json:"manualTests"`
	Files       []string     `json:"files"` // repo-relative, forward slashes
	Size        string       `json:"size"`
	Questions   []string     `json:"questions"`
	Notes       []ReviewNote `json:"notes"` // notes given on this version when it was sent back
	CreatedAt   int64        `json:"createdAt"`
}

// Criterion is one acceptance criterion.
type Criterion struct {
	ID        string `json:"id"` // "A1"
	Text      string `json:"text"`
	Automated bool   `json:"automated"` // a test proves it
}

// ManualTest is one manual test case / your-check card.
type ManualTest struct {
	ID       string   `json:"id"` // "M1"
	Title    string   `json:"title"`
	Steps    []string `json:"steps"`
	Expected string   `json:"expected"`
	Result   string   `json:"result"` // untested | works | broken | skipped
	Note     string   `json:"note"`
	Shots    []string `json:"shots"` // absolute paths of pasted images
	Round    int      `json:"round"` // round the result was given in
}

// ReviewNote is a note pinned to a spec block (or the whole spec).
type ReviewNote struct {
	Anchor string `json:"anchor"` // renderer block id, "A3", "M2", "Q1" (an answer to question 1) or ""
	Quote  string `json:"quote"`  // ≤ 200 chars of the block
	Text   string `json:"text"`
}

// Finding is a critic note.
type Finding struct {
	Must bool   `json:"must"`
	File string `json:"file"`
	Text string `json:"text"`
}

// Project is a repo Foundry knows (SPEC §4.2).
type Project struct {
	ID         string      `json:"id"`
	Name       string      `json:"name"`
	Path       string      `json:"path"`
	Armed      bool        `json:"armed"`
	Missing    bool        `json:"missing"` // the folder is gone
	Scan       Scan        `json:"scan"`
	Mode       string      `json:"mode"` // ModeBypass (default) | ModeAcceptEdits | ModeAuto
	TestCmd    []string    `json:"testCmd"`
	BuildCmd   []string    `json:"buildCmd"`
	LintCmd    []string    `json:"lintCmd"`
	DevCmd     []string    `json:"devCmd"` // "Run it" in your check
	DeployCmd  []string    `json:"deployCmd"`
	AllowBash  []string    `json:"allowBash"`
	Approval   string      `json:"approval"` // ApprovalHash at arming; "" = not approved
	Models     StageModels `json:"models"`   // per-project overrides ("" = global)
	Parallel   int         `json:"parallel"` // build-side runs at once (default 2)
	SpecInRepo bool        `json:"specInRepo"`
	Hidden     bool        `json:"hidden"`
	UpdatedAt  int64       `json:"updatedAt"`
}

// Scan is what the deterministic scan found (SPEC §4.1).
type Scan struct {
	IsGit       bool     `json:"isGit"`
	Branch      string   `json:"branch"`
	Head        string   `json:"head"`
	Dirty       int      `json:"dirty"`      // changed/untracked file count
	DirtyFiles  []string `json:"dirtyFiles"` // first 200, repo-relative
	Busy        string   `json:"busy"`       // "merge", "rebase", "cherry-pick", "bisect" or ""
	Remotes     []string `json:"remotes"`    // names only
	LastCommit  int64    `json:"lastCommit"` // unix ms
	Stack       []string `json:"stack"`      // "go", "node", "npm", "pnpm", "python", "uv", "rust", "dotnet", "unity", "java", "ruby", "html"
	TestCmd     []string `json:"testCmd"`    // suggestions
	BuildCmd    []string `json:"buildCmd"`
	LintCmd     []string `json:"lintCmd"`
	DevCmd      []string `json:"devCmd"`
	Docs        []Doc    `json:"docs"`
	Files       int      `json:"files"` // tracked files
	Bytes       int64    `json:"bytes"`
	TopFolders  []string `json:"topFolders"`
	Truncated   bool     `json:"truncated"` // > 50 000 tracked files: map cut to top folders
	ScannedAt   int64    `json:"scannedAt"`
	Fingerprint string   `json:"fingerprint"` // cache key: head + dirty hash
}

// Doc is a documentation file the scan found.
type Doc struct {
	Path   string `json:"path"` // repo-relative
	Bytes  int64  `json:"bytes"`
	Digest string `json:"digest"` // sha256 hex
}

// StageModels holds model aliases/IDs and efforts per run kind ("" = default).
type StageModels struct {
	Models  map[string]string  `json:"models"`  // RunKind → model
	Efforts map[string]string  `json:"efforts"` // RunKind → effort
	Caps    map[string]float64 `json:"caps"`    // RunKind → --max-budget-usd
}

// RunRecord is one Claude Code process (or a deterministic step such as the
// pre-verify test command or a deploy) for one item.
type RunRecord struct {
	ID         string         `json:"id"`
	ItemID     string         `json:"itemId"` // "" for scout runs
	ProjectID  string         `json:"projectId"`
	Kind       RunKind        `json:"kind"`
	Model      string         `json:"model"` // as resolved by the CLI ("claude-sonnet-5-5"); the alias until init
	Effort     string         `json:"effort"`
	Mode       string         `json:"mode"` // permission mode
	Session    string         `json:"session"`
	Billing    string         `json:"billing"` // plan | api | "" (not an agent)
	Status     string         `json:"status"`  // running | ok | failed | cancelled | interrupted
	Activity   string         `json:"activity"`
	Cost       Cost           `json:"cost"`
	Turns      int            `json:"turns"`
	ExitCode   int            `json:"exitCode"`
	Error      string         `json:"error"`
	Result     string         `json:"result"`     // structured output JSON ("" = none)
	Transcript string         `json:"transcript"` // absolute path of transcript.jsonl
	StartedAt  int64          `json:"startedAt"`
	EndedAt    int64          `json:"endedAt"`
	Playbook   string         `json:"playbook"`
	Problem    *core.AppError `json:"problem"`
}

// Run statuses.
const (
	RunRunning     = "running"
	RunOK          = "ok"
	RunFailed      = "failed"
	RunCancelled   = "cancelled"
	RunInterrupted = "interrupted" // Toolbox quit; resumes at the next start
)

// Settings are Foundry's settings (settings key "foundry", SPEC §12.3).
type Settings struct {
	ReposFolder  string      `json:"reposFolder"`
	ClaudePath   string      `json:"claudePath"` // "" = find on PATH
	MaxAgents    int         `json:"maxAgents"`
	SpecAhead    int         `json:"specAhead"`
	DailyUSD     float64     `json:"dailyUsd"` // API spend only
	ItemUSD      float64     `json:"itemUsd"`  // API spend only
	Defaults     StageModels `json:"defaults"`
	Critic       string      `json:"critic"` // off | large | always
	MaxFixLoops  int         `json:"maxFixLoops"`
	Escalate     bool        `json:"escalate"`
	Scout        string      `json:"scout"` // off | weekly | monthly
	Studio       bool        `json:"studio"`
	APIKeySource string      `json:"apiKeySource"` // "" (none) | "env" | "stored"
	APIKeyHint   string      `json:"apiKeyHint"`   // last 4 characters of the stored key (never the key)
	Paused       bool        `json:"paused"`       // the whole factory
}

// DefaultSettings are the SPEC §5.3/§12.3 defaults.
func DefaultSettings() Settings {
	return Settings{
		MaxAgents: 4, SpecAhead: 3, DailyUSD: 40, ItemUSD: 15,
		Defaults: StageModels{
			Models: map[string]string{
				string(agent.KindSpec): "opus", string(agent.KindQuickSpec): "sonnet", string(agent.KindBuild): "sonnet",
				string(agent.KindFix): "sonnet", string(agent.KindRework): "sonnet", string(agent.KindEscalate): "opus",
				string(agent.KindVerify): "haiku", string(agent.KindCritic): "sonnet", string(agent.KindRetro): "haiku",
				string(agent.KindScout): "opus", string(agent.KindTriage): "haiku",
			},
			Efforts: map[string]string{
				string(agent.KindSpec): "high", string(agent.KindQuickSpec): "medium", string(agent.KindBuild): "medium",
				string(agent.KindFix): "medium", string(agent.KindRework): "medium", string(agent.KindEscalate): "high",
				string(agent.KindVerify): "low", string(agent.KindCritic): "medium", string(agent.KindRetro): "low",
				string(agent.KindScout): "high", string(agent.KindTriage): "low",
			},
			Caps: map[string]float64{
				string(agent.KindSpec): 3, string(agent.KindQuickSpec): 1, string(agent.KindBuild): 6,
				string(agent.KindFix): 3, string(agent.KindRework): 3, string(agent.KindEscalate): 4,
				string(agent.KindVerify): 0.5, string(agent.KindCritic): 1, string(agent.KindRetro): 0.2,
				string(agent.KindScout): 3, string(agent.KindTriage): 0.1,
			},
		},
		Critic: "large", MaxFixLoops: 3, Escalate: true, Scout: "off", Studio: true,
	}
}

// Lesson is a learned rule proposed by a retro run (SPEC §10.2).
type Lesson struct {
	ID        string `json:"id"`
	Scope     string `json:"scope"`     // "project" | "global"
	ProjectID string `json:"projectId"` // for project scope
	Text      string `json:"text"`
	Evidence  string `json:"evidence"`
	ItemID    string `json:"itemId"` // the item it came from
	Status    string `json:"status"` // proposed | accepted | dismissed
	CreatedAt int64  `json:"createdAt"`
}

// Proposal is a Scout suggestion (SPEC §10.4).
type Proposal struct {
	ID        string   `json:"id"`
	Title     string   `json:"title"`
	File      string   `json:"file"`   // playbook file it changes ("" = a setting or a Toolbox change)
	Change    string   `json:"change"` // the new file content (whole file) or a note
	Why       string   `json:"why"`
	Effect    string   `json:"effect"` // expected effect
	Sources   []Source `json:"sources"`
	Status    string   `json:"status"`   // proposed | accepted | dismissed
	NeedsApp  bool     `json:"needsApp"` // needs a Toolbox update
	RunID     string   `json:"runId"`
	CreatedAt int64    `json:"createdAt"`
}

// Source is a cited web page.
type Source struct {
	Title string `json:"title"`
	URL   string `json:"url"`
}

// PlaybookFile is one playbook file with its effective content.
type PlaybookFile struct {
	Name       string `json:"name"` // "spec.md"
	Content    string `json:"content"`
	Overridden bool   `json:"overridden"`
	Default    string `json:"default"`
}

// PlaybookVersion is one recorded playbook version.
type PlaybookVersion struct {
	Hash      string `json:"hash"`
	Note      string `json:"note"` // "default", "edited spec.md", "Scout: …"
	CreatedAt int64  `json:"createdAt"`
}

// NewItem is a request to add an item.
type NewItem struct {
	ProjectID string `json:"projectId"`
	Request   string `json:"request"`
	Quick     bool   `json:"quick"`
}

// ItemFilter selects items. Zero value = all not-done items plus done ones
// from the last 7 days.
type ItemFilter struct {
	ProjectID string  `json:"projectId"`
	Stages    []Stage `json:"stages"`
	Search    string  `json:"search"`
	DoneSince int64   `json:"doneSince"` // unix ms; 0 = 7 days back
	Limit     int     `json:"limit"`
}

// LedgerQuery asks the ledger for rows.
type LedgerQuery struct {
	From      int64  `json:"from"`    // unix ms, inclusive
	To        int64  `json:"to"`      // unix ms, exclusive; 0 = now
	GroupBy   string `json:"groupBy"` // day | project | model | kind | playbook | size | item
	ProjectID string `json:"projectId"`
}

// LedgerRow is one group's measurements (SPEC §10.3).
type LedgerRow struct {
	Key           string  `json:"key"`
	Label         string  `json:"label"`
	Cost          Cost    `json:"cost"`
	Items         int     `json:"items"` // items done in the group
	FirstPass     int     `json:"firstPass"`
	FixLoops      int     `json:"fixLoops"`
	SpecSendBack  int     `json:"specSendBack"`
	CheckSendBack int     `json:"checkSendBack"`
	Collisions    int     `json:"collisions"`
	ClaimWaitMs   int64   `json:"claimWaitMs"`
	YouWaitMs     int64   `json:"youWaitMs"`  // time items sat at your gates
	CacheShare    float64 `json:"cacheShare"` // cacheRead / (in + cacheRead + cacheWrite)
	MedianUSD     float64 `json:"medianUsd"`  // per done item
	MedianWallMs  int64   `json:"medianWallMs"`
}

// Ledger is a ledger answer.
type Ledger struct {
	Rows   []LedgerRow `json:"rows"`
	Totals LedgerRow   `json:"totals"`
}

// Status is the factory at a glance (header, tray, pill).
type Status struct {
	Running         int     `json:"running"`
	MaxAgents       int     `json:"maxAgents"`
	NeedsYou        int     `json:"needsYou"`
	Queued          int     `json:"queued"`
	TodayUSD        float64 `json:"todayUsd"`       // all
	TodayAPIUSD     float64 `json:"todayApiUsd"`    // real money
	Billing         string  `json:"billing"`        // plan | api: what new runs use now
	PlanRestsUntil  int64   `json:"planRestsUntil"` // unix ms; 0 = not resting
	Paused          bool    `json:"paused"`
	BudgetHit       string  `json:"budgetHit"` // "" | "day" | "item:F-12"
	Ready           bool    `json:"ready"`     // claude + git found and a repos folder chosen
	Problem         string  `json:"problem"`   // why not ready
	ProposedLessons int     `json:"proposedLessons"`
}

// Event names (registered in api/events.go).
const (
	EventItems    = "foundry:items"    // ItemsChanged (batched 100 ms)
	EventRun      = "foundry:run"      // RunRecord (status/activity changes, throttled 4/s per run)
	EventTerm     = "foundry:term"     // TermChunk
	EventPty      = "foundry:pty"      // PtyChunk
	EventStatus   = "foundry:status"   // Status
	EventProjects = "foundry:projects" // ProjectsChanged
)

// ItemsChanged lists changed item IDs; the UI re-reads them.
type ItemsChanged struct {
	IDs     []string `json:"ids"`
	Removed []string `json:"removed"`
}

// ProjectsChanged lists changed project IDs ("*" = all, after a scan).
type ProjectsChanged struct {
	IDs []string `json:"ids"`
}

// TermChunk is a slice of a run's rendered terminal (ANSI bytes, base64).
type TermChunk struct {
	RunID string `json:"runId"`
	Seq   int64  `json:"seq"`  // byte offset of Data in the run's terminal stream
	Data  string `json:"data"` // base64
}

// PtyChunk is output of an interactive terminal (base64), or its end.
type PtyChunk struct {
	PtyID  string `json:"ptyId"`
	Data   string `json:"data"`
	Exited bool   `json:"exited"`
	Code   int    `json:"code"`
}

// TermBacklog answers a late viewer.
type TermBacklog struct {
	RunID string `json:"runId"`
	From  int64  `json:"from"` // offset of Data (may be > asked when trimmed)
	Data  string `json:"data"` // base64
	Live  bool   `json:"live"`
}

// TranscriptPage is part of a run's transcript.jsonl.
type TranscriptPage struct {
	Lines []string `json:"lines"` // raw JSON lines
	Next  int      `json:"next"`  // offset of the next line; -1 = end
}

// FileDiff is a unified diff of one touched file.
type FileDiff struct {
	Path      string `json:"path"`
	Status    string `json:"status"` // added | modified | deleted | renamed
	Patch     string `json:"patch"`  // unified diff text ("" for binary)
	Binary    bool   `json:"binary"`
	Committed bool   `json:"committed"` // in the item's commits (else uncommitted)
}

// Change is the item's changes (Changes tab).
type Change struct {
	Commits []CommitInfo `json:"commits"`
	Files   []FileDiff   `json:"files"`
	Branch  string       `json:"branch"`
	Repo    string       `json:"repo"` // project path
}

// CommitInfo is one commit.
type CommitInfo struct {
	SHA     string   `json:"sha"`
	Subject string   `json:"subject"`
	When    int64    `json:"when"`
	Files   []string `json:"files"`
}

// AbandonOptions say what to do with an abandoned item's work.
type AbandonOptions struct {
	Revert  bool `json:"revert"`  // revert its commits
	Discard bool `json:"discard"` // discard its uncommitted touched files
}
