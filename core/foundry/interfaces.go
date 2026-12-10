package foundry

import (
	"context"
	"encoding/json"
)

// Store persists Foundry's rows (core/store/foundry.go, migration 0014).
// Specs, transcripts, shots, briefs, claims, lessons and playbook overrides
// are files under <support>/foundry/ (Paths), not rows.
type Store interface {
	NextItemNumber(ctx context.Context) (int, error)
	SaveItem(ctx context.Context, it Item) error
	Item(ctx context.Context, id string) (Item, bool, error)
	Items(ctx context.Context, f ItemFilter) ([]Item, error)
	DeleteItem(ctx context.Context, id string) error

	SaveProject(ctx context.Context, p Project) error
	Projects(ctx context.Context) ([]Project, error)

	SaveRun(ctx context.Context, r RunRecord) error
	Runs(ctx context.Context, itemID string) ([]RunRecord, error)
	RunsBetween(ctx context.Context, from, to int64) ([]RunRecord, error)
	OpenRuns(ctx context.Context) ([]RunRecord, error) // status running (for restart recovery)

	// Counters for the ledger (collisions, waits, send-backs), by item.
	AddCounter(ctx context.Context, itemID, name string, n int64, at int64) error
	Counters(ctx context.Context, from, to int64) ([]Counter, error)
}

// Counter is one ledger counter increment.
type Counter struct {
	ItemID string `json:"itemId"`
	Name   string `json:"name"` // collision | claimWaitMs | specSendBack | checkSendBack | youWaitMs | fixLoop
	N      int64  `json:"n"`
	At     int64  `json:"at"`
}

// Counter names.
const (
	CountCollision     = "collision"
	CountClaimWaitMs   = "claimWaitMs"
	CountSpecSendBack  = "specSendBack"
	CountCheckSendBack = "checkSendBack"
	CountYouWaitMs     = "youWaitMs"
	CountFixLoop       = "fixLoop"
)

// Scanner reads repos (core/foundry/scan, F3). Never writes inside a repo.
type Scanner interface {
	// List returns the direct child folders of root (absolute), sorted.
	List(ctx context.Context, root string) ([]string, error)
	// Scan scans one repo; cacheDir holds per-project scan caches.
	Scan(ctx context.Context, path string) (Scan, error)
}

// BriefInput is what a brief is made of.
type BriefInput struct {
	Project Project
	Lessons []Lesson // accepted, for this project and global
}

// Briefer builds a project's brief (core/foundry/brief, F3): ≤ 6 000 tokens,
// deterministic for the same (HEAD, lessons). Cached on disk by Foundry.
type Briefer interface {
	Brief(ctx context.Context, in BriefInput) (string, error)
}

// Git is every git operation Foundry does (core/foundry/git, F3). All argv,
// through core/proc, one at a time per repo (the implementation holds a
// per-repo mutex).
type Git interface {
	Head(ctx context.Context, dir string) (sha, branch string, err error)
	// Busy reports "merge", "rebase", "cherry-pick", "bisect" or "".
	Busy(ctx context.Context, dir string) (string, error)
	// Status lists changed paths (repo-relative, forward slashes), untracked included.
	Status(ctx context.Context, dir string) ([]string, error)
	// Commit stages and commits exactly paths (new and deleted included),
	// running the repo's hooks; returns the new SHA. Message paragraphs are
	// passed as separate -m.
	Commit(ctx context.Context, dir string, paths []string, message []string) (string, error)
	// Revert reverts shas (newest first) in one commit with message; on a
	// conflict it aborts and returns *ConflictError.
	Revert(ctx context.Context, dir string, shas []string, message string) (string, error)
	// Restore discards working-tree and index changes to paths (new files are deleted).
	Restore(ctx context.Context, dir string, paths []string) error
	// Diff returns per-file diffs: for shas (committed) and for paths (uncommitted).
	Diff(ctx context.Context, dir string, shas []string, paths []string) ([]FileDiff, error)
	Commits(ctx context.Context, dir string, shas []string) ([]CommitInfo, error)
	Init(ctx context.Context, dir string) error
}

// ConflictError is returned by Git.Revert.
type ConflictError struct{ Files []string }

func (e *ConflictError) Error() string { return "the revert conflicts with later changes" }

// Claims is the file-claim ledger shared with the hook process (core/foundry/claims, F3).
// Files live in <support>/foundry/claims/<project>/.
type Claims interface {
	// Claim takes paths for item where free; returns the ones held by others (path → item).
	Claim(project, item string, paths []string) (busy map[string]string, err error)
	ReleaseItem(project, item string) error
	// Holders lists every claim in project (path → item).
	Holders(project string) (map[string]string, error)
	SetQuiet(project, owner string) error
	ClearQuiet(project string) error
	// Denials returns and clears hook denials recorded since the last call
	// (the hook appends them to a log so the engine can count collisions and waits).
	Denials(project string) ([]Denial, error)
}

// Denial is one hook denial the engine reads back.
type Denial struct {
	Item   string `json:"item"`
	Path   string `json:"path"`
	Holder string `json:"holder"`
	At     int64  `json:"at"`
}

// PromptInput is everything a prompt can draw on (core/foundry/prompt, F9).
type PromptInput struct {
	Kind     RunKind
	Item     Item
	Project  Project
	Brief    string
	Playbook map[string]string // effective playbook files by name
	Active   []ActiveItem      // other items working in this project now
	Busy     map[string]string // claimed files (path → item) at build start
	Tickets  []Ticket          // fix
	Notes    []ReviewNote      // spec send-back
	Broken   []ManualTest      // rework: the cards marked broken (with notes/shots)
	General  string            // rework/spec: a general note
	Diff     string            // critic: the item's diff (trimmed)
	TestOut  string            // verify: failing output (trimmed)
	TestCmd  []string
	ExitCode int
	Dirty    []string // your own uncommitted files in the spec's Files
	Ledger   string   // scout: a short ledger summary
	Lessons  []Lesson // retro: existing lessons (to avoid duplicates)
	Resumed  bool     // the run resumes a session: send only the delta
}

// ActiveItem is another item working in the same project.
type ActiveItem struct {
	ID    string   `json:"id"`
	Title string   `json:"title"`
	Stage Stage    `json:"stage"`
	Files []string `json:"files"`
}

// Prompt is a built prompt.
type Prompt struct {
	System string          // appended to the CLI's system prompt
	User   string          // the first user message
	Schema json.RawMessage // structured output schema (nil = none)
}

// Prompts builds prompts (F9). Pure.
type Prompts interface {
	Build(in PromptInput) (Prompt, error)
}

// CommandRunner runs a project command (tests, deploy) through core/proc
// (F3). onLine gets stdout and stderr lines.
type CommandRunner interface {
	Run(ctx context.Context, dir string, argv []string, env []string, onLine func(line string)) (exitCode int, err error)
}

// Secrets holds the API key (SPEC §5.10). Never logged.
type Secrets interface {
	APIKey() (string, error) // "" = none
	SetAPIKey(key string) error
	Clear() error
}
