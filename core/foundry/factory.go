package foundry

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"path/filepath"
	"time"

	"toolbox/core"
	"toolbox/core/foundry/agent"
)

// Factory is the engine's API (implemented by *Engine, F1). FoundryService
// (modules/foundry) is a thin pass-through over it. Every method is safe for
// concurrent use and never blocks on a run.
type Factory interface {
	Status() Status
	Settings() Settings
	SaveSettings(s Settings) (Settings, error)
	SetAPIKey(key string) (Settings, error) // "" removes the stored key

	// Repos and projects.
	SetReposFolder(ctx context.Context, path string) error
	Rescan(ctx context.Context, projectID string) error // "" = all
	Projects(ctx context.Context) ([]Project, error)
	SaveProject(ctx context.Context, p Project) (Project, error)   // editing armed fields disarms
	Arm(ctx context.Context, id, approval string) (Project, error) // approval must equal ApprovalHash(p)
	Disarm(ctx context.Context, id string) (Project, error)
	InitGit(ctx context.Context, id string) (Project, error)

	// Items.
	Items(ctx context.Context, f ItemFilter) ([]Item, error)
	Item(ctx context.Context, id string) (Item, error)
	AddItems(ctx context.Context, in []NewItem) ([]Item, error)
	SetPriority(ctx context.Context, id string, priority float64) error
	SetQuick(ctx context.Context, id string, quick bool) error
	ApproveSpec(ctx context.Context, id string, version int) error
	SendBackSpec(ctx context.Context, id string, notes []ReviewNote) error
	SaveSpecEdit(ctx context.Context, id string, markdown string, acceptance []Criterion, tests []ManualTest) (Item, error)
	SpecVersions(ctx context.Context, id string) ([]Spec, error)
	MarkCheck(ctx context.Context, id, checkID, result, note string) (Item, error)
	AttachShot(ctx context.Context, id, checkID string, png []byte) (Item, error)
	ApproveCheck(ctx context.Context, id string) error
	SendBackCheck(ctx context.Context, id, note string) error
	Deploy(ctx context.Context, ids []string, anyway bool) error
	MarkDone(ctx context.Context, id string) error
	Pause(ctx context.Context, id string) error
	Resume(ctx context.Context, id string) error
	PauseFactory(paused bool) error
	Abandon(ctx context.Context, id string, o AbandonOptions) error
	Retry(ctx context.Context, id string) error
	Changes(ctx context.Context, id string) (Change, error)

	// Runs and terminals.
	Runs(ctx context.Context, itemID string) ([]RunRecord, error)
	Transcript(runID string, offset, limit int) (TranscriptPage, error)
	TermBacklog(runID string, from int64) (TermBacklog, error)
	CancelRun(runID string) error
	// WheelCommand pauses the item and returns the interactive command for
	// Take the wheel (argv, env, dir); HandBack resumes it.
	WheelCommand(ctx context.Context, id string) (argv, env []string, dir string, err error)
	HandBack(ctx context.Context, id string) error

	// Ledger, playbook, lessons, scout.
	Ledger(ctx context.Context, q LedgerQuery) (Ledger, error)
	Playbook() ([]PlaybookFile, string, error) // files + version hash
	SavePlaybookFile(name, content string) (string, error)
	ResetPlaybookFile(name string) (string, error)
	PlaybookVersions() ([]PlaybookVersion, error)
	Lessons(ctx context.Context) ([]Lesson, error)
	DecideLesson(ctx context.Context, id, status, text string) error
	StartScout(ctx context.Context) (string, error) // run ID
	Proposals(ctx context.Context) ([]Proposal, error)
	DecideProposal(ctx context.Context, id, status string) error
}

// Options builds an Engine (F1: New(Options) *Engine).
type Options struct {
	Store    Store
	Runner   agent.Runner
	Scanner  Scanner
	Briefer  Briefer
	Git      Git
	Claims   Claims
	Prompts  Prompts
	Commands CommandRunner
	Secrets  Secrets
	Emitter  core.Emitter
	Settings SettingsStore
	Paths    Paths
	// HookCommand is the PreToolUse hook argv prefix: [abs toolbox exe, "foundry-hook"].
	HookCommand []string
	// TmpDir is the workspace tmp dir (TMP/TEMP/TMPDIR for runs).
	TmpDir string
	Now    func() time.Time // nil = time.Now
	// ClaudePath resolves the CLI ("" = not found) and GitOK reports git;
	// called when Foundry opens and before runs, never at boot.
	ClaudePath func() string
	GitOK      func() bool
}

// SettingsStore reads and writes the "foundry" settings key.
type SettingsStore interface {
	Load() (Settings, error)
	Save(Settings) error
}

// Paths is Foundry's file layout under <support>/foundry/.
type Paths struct{ Root string }

func (p Paths) ItemDir(id string) string { return filepath.Join(p.Root, "items", id) }
func (p Paths) SpecFile(id string, v int) string {
	return filepath.Join(p.ItemDir(id), "spec.v"+itoa(v)+".json")
}
func (p Paths) ShotsDir(id string) string  { return filepath.Join(p.ItemDir(id), "shots") }
func (p Paths) RunDir(runID string) string { return filepath.Join(p.Root, "runs", runID) }
func (p Paths) TranscriptFile(runID string) string {
	return filepath.Join(p.RunDir(runID), "transcript.jsonl")
}
func (p Paths) TermFile(runID string) string { return filepath.Join(p.RunDir(runID), "terminal.ansi") }
func (p Paths) ClaimsDir() string            { return filepath.Join(p.Root, "claims") }
func (p Paths) BriefFile(project, head string) string {
	return filepath.Join(p.Root, "briefs", project, head+".md")
}
func (p Paths) ScanFile(project string) string { return filepath.Join(p.Root, "scan", project+".json") }
func (p Paths) PlaybookDir() string            { return filepath.Join(p.Root, "playbook") }
func (p Paths) PlaybookVersionsFile() string {
	return filepath.Join(p.Root, "playbook", "versions.json")
}
func (p Paths) LessonsFile() string   { return filepath.Join(p.Root, "lessons.json") }
func (p Paths) ProposalsFile() string { return filepath.Join(p.Root, "proposals.json") }
func (p Paths) APIKeyFile() string    { return filepath.Join(p.Root, "secrets", "api-key") }
func (p Paths) BillingFile() string   { return filepath.Join(p.Root, "billing.json") }

func itoa(n int) string {
	b, _ := json.Marshal(n)
	return string(b)
}

// ApprovalHash is the hash a project is armed with (SPEC §4.2): its path,
// mode, commands and allow list. Any change disarms.
func ApprovalHash(p Project) string {
	b, _ := json.Marshal(struct {
		Path, Mode                            string
		Test, Build, Lint, Dev, Deploy, Allow []string
	}{p.Path, p.Mode, p.TestCmd, p.BuildCmd, p.LintCmd, p.DevCmd, p.DeployCmd, p.AllowBash})
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// AlwaysDenied are the rules every agent run gets in --disallowedTools,
// whatever the mode (SPEC §4.2): Foundry owns git on the shared branch.
var AlwaysDenied = []string{
	"Bash(git commit:*)", "Bash(git push:*)", "Bash(git reset:*)", "Bash(git checkout:*)",
	"Bash(git switch:*)", "Bash(git stash:*)", "Bash(git rebase:*)", "Bash(git merge:*)",
	"Bash(git clean:*)", "Bash(git worktree:*)", "Bash(git restore:*)", "Bash(git branch:*)",
	"Bash(git tag:*)", "Bash(git cherry-pick:*)", "Bash(git revert:*)", "Bash(git am:*)",
	"Bash(rm -rf:*)",
}

// ReadOnlyTools is the --tools list for read-only runs (spec, critic, retro,
// triage); verify adds Bash; scout adds WebSearch and WebFetch (SPEC §6.3).
var ReadOnlyTools = []string{"Read", "Grep", "Glob"}

// EditTools are denied in verify runs.
var EditTools = []string{"Edit", "Write", "MultiEdit", "NotebookEdit"}
