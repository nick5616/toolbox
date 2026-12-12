# Toolbox — Phase 26 Spec: Foundry (a software factory for your repos)

Status: **Built** (2026-12-10; approved the same day). Q1–Q7 settled at approval (§18): the name stays, the permission mode is per project and defaults to bypass, checkpoint commits, specs committed in the repo, real smoke runs allowed, embedded terminal plus system terminal, and billing is your Max plan first, then your API key (§5.10). Phase 25 (Glam) is archived in `docs/specs/phase-25.md`. Every earlier rule still holds unless §0 changes it. That includes:
- every tool standing on its own, and every sidebar tool being a pipeline step;
- the file contract (`ResultRow`, Reveal/Open/Save a copy);
- accessibility, 960 × 600, light/dark;
- the performance rules and workspace isolation;
- every subprocess through `core/proc`, every slow thing cancellable.

**What you asked for:** "an ultra-efficient software factory that produces better output, faster, easier, and cheaper using strong ai principles and the latest research continuously evolving. make it a tool. and make it headless but then you can show the terminal within the tool too." Your repos folder is read in full, there's a queue of features, all parallel work happens on one branch, each item belongs to a project and moves through a lifecycle (Opus spec → you review → Sonnet builds → Haiku runs the tests → you check the manual test cases → send back or approve → deploy → done), specs show in a custom markdown renderer, and it should feel like "a compiler for your AI-based coding" in a design language of "glowy pretty colors like an ancient alien machine beyond our understanding".

**The answer in one paragraph:** **Foundry** (module `foundry`) is a headless factory that lives in Toolbox's Go backend and keeps working with the window closed. You point it at your repos folder once; it scans every repo (no AI, no tokens) into **projects** with their stack, test and build commands. You drop feature requests into a **queue**. Each **item** flows through **stages** that Foundry schedules like a compiler schedules passes: Opus writes a **spec** (with acceptance criteria and manual test cases), you review it in a spec-aware markdown view and approve or send it back with notes pinned to paragraphs, Sonnet **builds** it with tests, Haiku **verifies** (runs the tests and triages failures into small fix tickets for Sonnet), you **check** the manual test cases (works / doesn't / note) and send back or approve, then Foundry **deploys** with the project's own command and marks it **done**. Every agent is Claude Code running headless (`claude -p … --output-format stream-json`) through `core/proc`. Every run's live terminal shows inside the tool, and you can "take the wheel" of any run in a real terminal pane. Parallel items share **one working tree on one branch**; a small Foundry hook keeps two agents from editing the same file at once and holds edits while tests run. Everything is measured (cost, tokens, cache hits, time, first-pass success, send-backs, collisions) in the **Ledger**, and the **Playbook** (the prompts and principles each stage runs on) is versioned, learns lessons from your send-backs, and can be updated from new research by a **Scout** run you approve. It looks like an ancient alien machine: obsidian, glyph rings, and light that pulses through conduits as work flows ("**Obelisk**", §8).

---

## 0. Rule amendments (need your OK)

**0.1 Foundry is a bespoke tool.** Under the "Bespoke tools" rule (Paint+, Flipbook, Glam so far), Foundry gets its own design language, "**Obelisk**" (§8.1):
- tokens under `[data-design="foundry"]` in `tools/foundry/ui/tokens.css`;
- components in `tools/foundry/ui/**`;
- its own layout and motion, and a **Studio mode** (hides the shell's sidebar and top bar).

It keeps what the rule says it keeps: accessibility, 960 × 600, light/dark, colours from (its own) tokens, the kit's file contract and the global affordances.

**0.2 Toolbox runs AI coding agents in your repos** (new App rule, next to "Toolbox runs programs the user registers").
- **Where:** only inside the **repos folder you choose** in Foundry's setup, and only in a project you have **armed** (a click per project; §4.2). Reading (the scan) covers every repo in the folder; writing happens only in armed projects.
- **What runs:** the Claude Code CLI you installed (`claude`, found on PATH or set in Foundry's settings), always with an absolute path, always through `core/proc` (hidden, tree-killed on cancel), with cwd = the project folder. Never a shell string.
- **What an agent may do** (§6.3): the project's **permission mode**, shown on the project card and in every run header, chosen when you arm it: **Bypass** (default, `bypassPermissions`: any command), **Accept edits** (`acceptEdits` + the project's **allow list** of Bash commands; everything else denied without asking, `--permission-prompts none`) or **Auto** (`auto`). Spec runs always use `plan` (read-only). The mode, allow list and commands are approved per project like an outside tool's command (an approval hash; any change asks again). In every mode agents **never** run `git commit/push/reset/checkout/switch/stash/rebase/merge/clean/worktree` (a deny list the CLI enforces even in bypass, plus the hook): Foundry does all git writes itself, because the tree is shared.
- **What Foundry does to your repos:** commits on the branch that's checked out (never creates, switches or deletes branches, never pushes, never rewrites history), and only the files its items changed (§7). Reverting an abandoned item is a new `git revert` commit, on your click.
- **Deploy** runs the project's deploy command, which **you write** as an argv and approve (approval hash, like outside tools). It runs only when you click Deploy on an approved item (or in a pipeline you made). Foundry has no built-in deploy targets.
- **Network:** the agents talk to Anthropic through the CLI's own login (subscription or API key; Foundry never reads or stores credentials). The Scout (§10.4) may search the web, only when you start it or turn its schedule on. Foundry opens **no listener**.

**0.3 Outside the workspace on purpose.** Workspace isolation (Phase 21 §A6b) covers Toolbox's own data, and it still does: Foundry's database rows, transcripts, specs, playbook and caches live in the workspace (`<support>/foundry/`). Your repos and Claude Code's own home (`~/.claude`, its session files) are the tools' homes, as with outside tools (Phase 24 §0.2); Foundry reads them and writes repos only as §0.2 says.

**0.4 One small helper process mode.** The Toolbox binary gets a second entry point, `toolbox foundry-hook`, that Claude Code calls as a `PreToolUse` hook (§6.4). It reads one JSON object on stdin, checks or takes a file claim in `<support>/foundry/claims/`, and exits. It never opens a window, takes the workspace lock, touches the DB, or starts Wails. `main.go` checks for it before anything else.

**0.5 Development safety** (added to "Safety rules" in CLAUDE.md):
- **Never run a real agent against the user's repos while developing.** Tests and sandbox QA use the **fake agent** (`TOOLBOX_FOUNDRY_FAKE_AGENT=1`, honoured only in a sandboxed run; it replays scripted stream-json and makes scripted edits) and fixture repos generated under `.dev/foundry/repos/`.
- The **one real smoke run** (if you allow it, Q5) uses a throwaway repo under `.dev/foundry/smoke/`, Haiku only, `--max-budget-usd 1`.
- Never run a real deploy command while developing.

**Not amended:** no listener; no telemetry; inputs (your request text files) are never modified; Foundry never touches a repo outside the folder you chose.

---

## 1. Goals and non-goals

**Goals**
1. **One place to run AI coding** for every repo you have: a queue of features across projects, each going spec → review → build → verify → your check → deploy → done, with you deciding only at the three gates (spec, check, deploy).
2. **Cheaper and faster than doing it by hand in a terminal**, by construction (§5 "the optimiser"): deterministic work never costs tokens, the right model for each pass, prompt-cache-friendly contexts, session reuse on fixes, specs computed ahead while you review, budgets that stop runaway loops.
3. **Better output:** spec-first with acceptance criteria and manual test cases, tests written with the feature, a fix loop driven by triaged failures, your send-back notes pinned to exact spec paragraphs or test cases, and lessons that carry into the next item.
4. **Headless:** the factory runs in Go, keeps going with the window closed (tray), and resumes after a restart. The UI is a window onto it.
5. **See every agent:** a live terminal per run inside the tool, the full transcript afterwards, and "Take the wheel" to drive any run's Claude Code session yourself in a real terminal pane.
6. **Parallel on one branch** (the experiment you asked for), made workable by file claims and a quiet lock, and **measured** so you can judge it (collisions, waits, cross-item test failures in the Ledger).
7. **Continuously evolving:** a versioned Playbook; lessons proposed from every send-back and accepted by you; a Scout that reads recent research and Claude Code changes and proposes Playbook edits with sources; the Ledger compares Playbook versions on real numbers.
8. **A spec view that fits specs:** our own markdown renderer with acceptance criteria as chips, file pills, manual test cards, and comment pins on any block.
9. **An alien machine** that is still a calm, accessible Toolbox tool (§8).

**Non-goals (v1)**
- **Branches, worktrees, pull requests, pushes.** One branch, as you asked (§7). A deploy command may push if you write it so; Foundry itself never does.
- **Other agent runtimes or models** (OpenAI, local models, the Agent SDK in-process). The runner is an interface (§6.1), so another runtime could be added later.
- **Items spanning several repos.** One item → one project. Split cross-repo features into items.
- **Cloud sessions** (`--cloud`, remote control) and background Claude sessions (`--bg`). Foundry owns its processes.
- **Auto-approving your gates.** Every item stops at spec review and your check; deploy is a click (a pipeline can automate deploy, §11).
- **Building or running the apps in your repos for you** beyond their test/build/deploy commands. Manual checks are yours.
- **A Foundry CLI** (`toolbox foundry add …`). Proposed for later (§14).

---

## 2. Concepts and words

- **Repos folder.** The folder you point Foundry at (e.g. `C:\Users\nickb\repos`). Every direct child folder is a **repo**; `.zip` files and non-folders are ignored; nested repos aren't searched.
- **Project.** A repo Foundry knows: its scan (stack, commands, docs), your settings for it, and whether it's **armed** (may be written to).
- **Item** (`F-<n>`, numbered per workspace). One feature request in one project, with its spec, runs, commits, checks and cost.
- **Stage.** Where an item is in its lifecycle (§3). **Gate:** a stage that waits for you (spec review, your check, deploy).
- **Run.** One Claude Code process for one stage of one item (spec, build, verify, fix, rework, retro, critic, scout). It has a model, effort, a session ID, a transcript, usage and cost.
- **Brief.** The deterministic context pack Foundry builds per project (repo map, commands, docs digests, lessons), stable for a given HEAD so the prompt cache reuses it (§5.2).
- **Playbook.** The versioned prompts and principles each kind of run follows (§10).
- **Claim.** A lock on one file path held by one active item while it edits (§6.4).
- **Quiet.** A per-project lock that holds agents' edits while tests or a deploy run on a still tree (§6.4).
- **Ledger.** The measurements (§10.3).

---

## 3. The lifecycle

### 3.1 Stages (frozen after Wave 0)

```
queued ─▶ speccing ─▶ spec-review ─┬─▶ building ─▶ verifying ─┬─▶ your-check ─┬─▶ ready ─▶ deploying ─▶ done
             ▲     (Opus)  (you)   │   (Sonnet)    (Haiku)    │      (you)    │  (you)                     
             └──── send back ──────┘       ▲   fixing ◀───────┘ fail          │
                                           │  (Sonnet, resumes the build)     │
                                           └────────── reworking ◀────────────┘ send back
                                                       (Sonnet, resumes)
any stage ─▶ paused | abandoned          a run error ─▶ stuck (needs you)
```

| Stage | Who | What happens | Leaves when |
|---|---|---|---|
| `queued` | — | waits for a spec slot (§5.4) | a slot frees |
| `speccing` | Opus (`--permission-mode plan`, read-only tools) | reads the brief and the code it needs, writes the spec as structured output (§3.3) | spec valid → `spec-review`; invalid twice → `stuck` |
| `spec-review` | **you** | read, edit, pin notes; Approve or Send back | Approve → `building`; Send back → `speccing` (new version, same Opus session resumed) |
| `building` | Sonnet (`acceptEdits`, allow list) | implements the spec **and its tests**, reports touched files, test command and any manual-test changes as structured output | done → `verifying` |
| `verifying` | Haiku (read + test commands only) | under the project's **quiet**, runs the tests, triages failures into fix tickets (structured) | all pass → checkpoint commit → (optional critic) → `your-check`; failures → `fixing` |
| `fixing` | Sonnet (resumes the build session) | fixes the tickets only | → `verifying`; after `maxFixLoops` (3) failures the next fix is escalated to Opus once; still failing → `stuck` |
| `your-check` | **you** | manual test cards: Works / Doesn't / Skip + note; also see diff and commits | Approve → `ready`; Send back → `reworking` |
| `reworking` | Sonnet (resumes the build session) | fixes what you marked, with your notes | → `verifying` |
| `ready` | **you** | approved, waiting for Deploy (or Done when the project has no deploy command) | Deploy → `deploying`; Mark done → `done` |
| `deploying` | Foundry (your command) | waits for the project to settle (§7.4), runs the deploy argv | exit 0 → `done`; else `stuck` with the log |
| `done` | — | retro run (Haiku) proposes lessons; toast | — |
| `paused` | you | stops scheduling; a running run is cancelled and resumes later from its session | Resume → back to the stage it left |
| `abandoned` | you | cancels runs, releases claims; optional **Revert its commits** | — |
| `stuck` | — | something needs you (error text + hint + the run's terminal); counts in Needs you | Retry / Edit spec / Take the wheel / Abandon |

Gates and `stuck` items count in **Needs you** (the top-bar pill, sidebar dot, tray label "Foundry: 2 need you").

### 3.2 Item (Go, `core/foundry/types.go`, frozen after Wave 0)

```go
type Stage string // queued, speccing, spec-review, building, verifying, fixing,
                  // your-check, reworking, ready, deploying, done, paused, abandoned, stuck

type Item struct {
    ID          string    `json:"id"`          // "F-12"
    ProjectID   string    `json:"projectId"`
    Title       string    `json:"title"`       // first line of the request; Opus may refine
    Request     string    `json:"request"`     // markdown, as you wrote it
    Priority    float64   `json:"priority"`    // queue order (fractional, drag to reorder)
    Stage       Stage     `json:"stage"`
    PausedFrom  Stage     `json:"pausedFrom,omitempty"`
    Quick       bool      `json:"quick"`       // Sonnet writes a short spec (§5.6)
    Spec        *Spec     `json:"spec"`        // latest version; older ones on disk
    SpecVersion int       `json:"specVersion"`
    Checks      []ManualTest `json:"checks"`   // your-check cards (from the spec, updated by the build)
    Round       int       `json:"round"`       // rework rounds so far
    FixLoops    int       `json:"fixLoops"`    // in the current round
    BuildSession string   `json:"buildSession"`// Claude Code session reused by fix/rework
    SpecSession  string   `json:"specSession"`
    Commits     []string  `json:"commits"`     // full SHAs, oldest first
    Touched     []string  `json:"touched"`     // repo-relative paths this item changed
    Cost        Cost      `json:"cost"`
    Playbook    string    `json:"playbook"`    // playbook version hash at speccing
    Problem     *core.AppError `json:"problem,omitempty"` // when stuck
    CreatedAt, UpdatedAt, DoneAt int64
}

type Cost struct {
    USD        float64 `json:"usd"`        // as reported by the CLI (notional on a subscription)
    InTokens   int64   `json:"inTokens"`
    OutTokens  int64   `json:"outTokens"`
    CacheRead  int64   `json:"cacheRead"`
    CacheWrite int64   `json:"cacheWrite"`
    WallMs     int64   `json:"wallMs"`
}
```

### 3.3 Spec (structured output; `--json-schema` from `core/foundry/schema/spec.json`)

```go
type Spec struct {
    Version     int          `json:"version"`
    Title       string       `json:"title"`
    Summary     string       `json:"summary"`     // ≤ 3 sentences
    Markdown    string       `json:"markdown"`    // the full spec: Goal, Non-goals, Design, Files, Tests, Risks
    Acceptance  []Criterion  `json:"acceptance"`  // id "A1".., text, automated bool (a test proves it)
    ManualTests []ManualTest `json:"manualTests"` // id "M1".., title, steps[], expected
    Files       []string     `json:"files"`       // expected to change (claims are pre-taken from this, §6.4)
    Size        string       `json:"size"`        // xs | s | m | l | xl
    Questions   []string     `json:"questions"`   // things Opus couldn't decide; shown at the top of the review
    Notes       []ReviewNote `json:"notes"`       // your pinned notes on the version you sent back
}

type ManualTest struct {
    ID, Title  string
    Steps      []string
    Expected   string
    Result     string `json:"result"` // untested | works | broken | skipped
    Note       string `json:"note"`
    Round      int    `json:"round"`  // round the result was given in
}

type ReviewNote struct {
    Anchor string `json:"anchor"` // block id from the renderer (§9.2), "A3", "M2" or "" (whole spec)
    Quote  string `json:"quote"`  // ≤ 200 chars of the block, so the note survives re-rendering
    Text   string `json:"text"`
}
```

Specs are stored as `<support>/foundry/items/<F-n>/spec.v<k>.json` (+ `.md`), so older versions can be diffed. You may edit the markdown and the cards directly in review; your edits become the next version (`by: "you"`).

---

## 4. Repos and projects

### 4.1 Scan (`core/foundry/scan`, pure Go, no AI, no tokens)

For each direct child folder of the repos folder:
- **git:** is it a repo (`git rev-parse`), current branch, HEAD, dirty file count, remotes' names (never URLs in the UI beyond the host), last commit time. A folder that isn't a repo is listed as "not a git repo" with **Initialise git** (on click, `git init` + nothing else).
- **stack** from manifests: `go.mod`, `package.json` (+ lockfile → npm/pnpm/yarn/bun), `pyproject.toml`/`requirements.txt` (uv/pip), `Cargo.toml`, `*.csproj`/`*.sln`, `Assets/` + `ProjectSettings/` (Unity), `pom.xml`/`build.gradle`, `Gemfile`, plain HTML.
- **commands** (suggested, you can edit): test (`go test ./...`, `npm test` / the `test` script, `uv run pytest`, `cargo test`, `dotnet test`…), build, lint/typecheck, dev. From scripts and Taskfile/Makefile targets named `test|check|lint|build|typecheck`.
- **docs:** `CLAUDE.md`, `AGENTS.md`, `README*`, `SPEC.md`, `docs/` index — sizes and digests, not copies.
- **size:** tracked file count and bytes (from `git ls-files`), largest folders; ignored and binary files are skipped.

Scans are cached per `(path, HEAD, dirty hash)` in `<support>/foundry/scan/<project>.json`; a rescan is cheap and runs on open, on item start, and on "Rescan". Bounded fan-out (`core/par`, 6). A scan never writes inside a repo.

### 4.2 Project (frozen after Wave 0)

```go
type Project struct {
    ID        string   `json:"id"`        // slug of the folder name, unique
    Name      string   `json:"name"`
    Path      string   `json:"path"`      // absolute; shown through displayPath
    Armed     bool     `json:"armed"`     // may Foundry write here
    Scan      Scan     `json:"scan"`
    TestCmd   []string `json:"testCmd"`   // argv
    BuildCmd  []string `json:"buildCmd"`
    LintCmd   []string `json:"lintCmd"`
    DeployCmd []string `json:"deployCmd"` // empty = no deploy, items end with Mark done
    Mode      string   `json:"mode"`      // bypassPermissions (default) | acceptEdits | auto
    AllowBash []string `json:"allowBash"` // Claude Code permission rules, e.g. "Bash(npm test:*)"; used in acceptEdits
    Approval  string   `json:"approval"`  // hash of Mode + DeployCmd + AllowBash + TestCmd/BuildCmd/LintCmd; "" = not approved
    Models    StageModels `json:"models"` // overrides of the global defaults (§5.3)
    Parallel  int      `json:"parallel"`  // max concurrent build-side runs here (default 2)
    SpecInRepo bool    `json:"specInRepo"`// commit the approved spec as docs/foundry/F-n-<slug>.md (default on, Q4)
    Hidden    bool     `json:"hidden"`
}
```

**Arming a project** shows, in one sheet: the folder, the branch items will commit to, the **permission mode** (three cards: Bypass, Accept edits, Auto, each with one line on what it allows), the allow list (used by Accept edits) (one rule per line, editable), the test/build/lint/deploy commands as argv chips, and "Agents run as you and can change any file in this folder. Foundry commits what they change to `<branch>`." Arm records `Approval`; editing any of those fields disarms until approved again (the same rule as outside tools).

**Default allow list** (from the scan): the test, build and lint commands; `git status`, `git diff`, `git log`, `git show`, `git ls-files`, `git blame`; the package manager's read-only commands (`npm ls`, `go list`, `go vet`, `uv run pytest`, `cargo check`…). **Always denied** whatever the list says (`--disallowedTools`): `Bash(git commit:*)`, `Bash(git push:*)`, `Bash(git reset:*)`, `Bash(git checkout:*)`, `Bash(git switch:*)`, `Bash(git stash:*)`, `Bash(git rebase:*)`, `Bash(git merge:*)`, `Bash(git clean:*)`, `Bash(git worktree:*)`, `Bash(rm -rf:*)`, `Bash(curl:*)`, `Bash(wget:*)`, `WebFetch`, `WebSearch` (Scout excepted).

---

## 5. The optimiser (why it's cheaper, faster and better than a terminal)

This is the "compiler" part: each item is a program, the stages are passes, and Foundry does the scheduling, caching and cost control you'd otherwise do by hand. Each rule here is testable and shows up in the Ledger.

### 5.1 Deterministic first
Anything that doesn't need judgement never costs tokens: scanning, the brief, running test commands for the pre-check (§5.7), git, diffs, file claims, cost accounting, deploy. Agents get facts handed to them instead of rediscovering them.

### 5.2 The brief (context engineering)
Per project and HEAD, Foundry writes `<support>/foundry/briefs/<project>/<head>.md` (≤ 6 000 tokens, measured with a 4-chars-per-token estimate):
1. project card: stack, commands, branch, conventions found in `CLAUDE.md`/`AGENTS.md` (their first 2 000 tokens, verbatim);
2. **repo map**: the tracked tree folded to the folders that matter (≤ 400 lines), with top-level symbol names for Go/TS/JS/Python/C#/Rust files under 200 KB (regex-based, not a parser), ranked by recent churn;
3. accepted **lessons** for this project and global ones (§10.2);
4. the **active items** in this project and their claimed files ("someone else is working on these").

The brief goes in `--append-system-prompt` **after** the Playbook's stable stage prompt, and the CLI runs with `--exclude-dynamic-system-prompt-sections`, so every run in the same project at the same HEAD shares a cached prefix. Item 4 (active items) changes often, so it's put in the first user message, not the system prompt.

### 5.3 The right model for each pass (defaults; per project and per item overridable)

| Run | Model | Effort | Budget cap (`--max-budget-usd`) |
|---|---|---|---|
| spec | `opus` (claude-opus-5-5) | high | 3 |
| spec, quick items | `sonnet` | medium | 1 |
| build | `sonnet` (claude-sonnet-5-5) | medium (high for size l/xl) | 6 |
| fix / rework | `sonnet`, resumed session | medium | 3 |
| fix escalation (after 3 failed loops) | `opus`, forked from the build session (`--resume … --fork-session`) | high | 4 |
| verify | `haiku` (claude-haiku-5-5) | low | 0.5 |
| critic (optional, §5.8) | `sonnet` | medium | 1 |
| retro | `haiku` | low | 0.2 |
| scout | `opus` | high | 3 |

Aliases (`opus`, `sonnet`, `haiku`) are passed so the CLI uses the latest of each family; Settings shows the full IDs it resolved (from the stream's `init` event). `--fallback-model` is set to the next family down for build and verify. All caps are settings; the **per-item cap** (default $15) and **daily cap** (default $40) stop scheduling with a Needs-you "budget reached" that you can raise.

### 5.4 Scheduling
- One event loop in Go (`core/foundry.Engine`), like the pipeline Runner: never blocks in callbacks.
- Slots: `maxAgents` (default 4) concurrent runs overall; `project.Parallel` (default 2) build-side runs (build/fix/rework) per project; spec runs don't count against the project limit; verify runs are serialized per project (they take the quiet).
- **Spec-ahead:** specs for queued items run while you review others, up to `specAhead` (default 3) unreviewed specs per project, so approving one starts its build at once and the next spec is already waiting.
- Priority order, then age. Items blocked on a claim (§6.4) yield their slot.
- Runs that would exceed the daily cap don't start.

### 5.5 Reuse instead of re-reading
Fix and rework runs `--resume` the build session (its context and cache are already warm); spec send-backs resume the spec session. A resumed run gets only the delta: fix tickets, your notes, the diff since its last turn. Sessions that grow past 70 % of the context window are compacted by the CLI (`--autocompact auto`).

### 5.6 Quick items
An item marked **Quick** (or sized `xs` by a one-line Haiku triage when added, which you can override) gets its spec from Sonnet at medium effort with a short template (Goal, Change, Tests, 1–3 manual tests). It still stops at spec review.

### 5.7 Verify cheaply
Before the Haiku run, Foundry runs the project's test command itself (`core/proc`, under the quiet, timeout 15 min). If it exits 0 and the build reported its tests, verify passes **without a model call**; Haiku is only started when something failed, and gets the command, the exit code and the failing output only (tests' names plus ±40 lines around each failure, ≤ 8 000 tokens), plus the list of files other active items have dirty. Haiku's structured result:

```json
{"passed": false,
 "tickets": [{"id":"T1","test":"TestParseDate","file":"core/date.go","cause":"…","fix":"…","owner":"mine|other:F-14|flaky"}],
 "rerun": ["go test ./core/ -run TestParseDate"]}
```

Tickets owned by another item (it's mid-edit on the files that broke) are not sent to Sonnet: the item waits for that item's next checkpoint, then re-verifies (counted as a **collision** in the Ledger). `flaky` tickets re-run once.

### 5.8 Critic (optional, off by default; on by default for size `l`/`xl`)
After verify passes, Sonnet reads the item's diff against the spec's acceptance criteria and returns `{ok, findings[]}`. Findings marked `must` go back through one fix loop; the rest show as notes in your check.

### 5.9 Stops that save money
- The same failing test after 2 fix loops with no change in its output → escalate (§5.3), not a third identical loop.
- A run with no file edit and no tool use for 20 turns → cancelled as stalled → `stuck`.
- `--max-turns` per run kind (spec 60, build 200, fix 80, verify 30).
- Cancelled or failed runs keep their session for Take the wheel / Retry.

### 5.10 Billing: your Max plan first, then your API key (Q7)
- Runs use the CLI's own login (your Claude Max subscription): Foundry starts them with `ANTHROPIC_API_KEY` **removed** from the environment.
- When a run ends because the plan's usage limit is reached (the CLI's error/rate-limit event; spike S1 pins its shape and the reset time if given), Foundry marks the plan **resting until <reset>** (or 1 h if unknown, re-probed with the next run after that), resumes the interrupted run and starts every new run with your **API key** in `ANTHROPIC_API_KEY`. When the reset passes, new runs go back to the plan.
- The key comes from **Settings → Billing**: "Use ANTHROPIC_API_KEY from my environment" or a pasted key stored in `<support>/foundry/secrets/api-key` (0600; never in the DB, settings JSON, logs, transcripts or events; the UI shows only its last 4 characters; Remove deletes it). No key → runs wait with Needs you "Your plan is resting until 15:00. Add an API key to keep going."
- Every run records `billing: plan | api` (from the stream's `init` event, `apiKeySource`). **Budget caps count API spend only** (real money): per item $15, per day $40. Plan runs show their notional cost separately ("on plan") in the Ledger.
- The header shows the current source: "Max plan" (pearl) or "API · $3.20 today" (sunstone).

---

## 6. Agents

### 6.1 Runner (`core/foundry/agent`)

```go
type Runner interface {
    Start(ctx context.Context, r RunSpec) (Run, error) // returns once the process is up
}
type RunSpec struct {
    Kind         RunKind      // spec, build, fix, rework, verify, critic, retro, scout, triage
    ItemID       string
    Dir          string       // project folder (cwd)
    Model, Effort string
    Resume       string       // session to resume ("" = new, with a fresh --session-id)
    Fork         bool
    SystemAppend string       // playbook stage prompt + brief
    Prompt       string       // first user message (stdin, stream-json input)
    Schema       []byte       // --json-schema (structured result)
    Allow, Deny  []string
    PermissionMode string     // plan | acceptEdits
    MaxBudgetUSD float64
    MaxTurns     int
}
type Run interface {
    Events() <-chan Event     // parsed stream-json: Init, Text, Thinking(summary only), ToolUse, ToolResult, Result, Error
    Terminal() <-chan []byte  // the same stream rendered as ANSI for the terminal pane (§9.3)
    Cancel()                  // interrupt via stdin control, then tree-kill after 5 s
    Wait() (Result, error)    // Result: session ID, usage, USD, structured output, is_error, turns
}
```

**Claude Code backend** (`agent/claudecode.go`) runs:

```
<claude> -p --output-format stream-json --input-format stream-json --verbose
  --model <m> --effort <e> --session-id <uuid> | --resume <id> [--fork-session]
  --permission-mode <mode> --permission-prompts none
  --allowedTools <…> --disallowedTools <…>
  --append-system-prompt <…> --exclude-dynamic-system-prompt-sections
  --json-schema <…> --max-budget-usd <n> --max-turns <n>
  --settings <json: the Foundry PreToolUse hook>
  --name "F-12 build"
```

with cwd = the project, `TMP/TEMP/TMPDIR` = the workspace tmp, and the environment otherwise inherited (so the CLI finds its own login). The prompt is written to stdin as one stream-json user message, which also lets Cancel send an interrupt. Unknown stream event types are logged and skipped (the CLI evolves). **Spike S1** pins: the exact stream-json shapes for this CLI version (`system/init`, `assistant`, `user` tool results, `result` with `total_cost_usd`, `usage`, `structured_output`), that `--json-schema` + `--resume` work together, how an interrupt is sent on stream-json stdin, and whether `--effort`/`--fallback-model` behave in `-p`. Anything that differs is recorded in DECISIONS and adapted here.

**Fake backend** (`agent/fake.go`): reads a script (`core/foundry/agent/testdata/*.jsonl`: events, delays, file edits to apply, a structured result) and plays it. Used by every test and by sandbox QA (`TOOLBOX_FOUNDRY_FAKE_AGENT=1`, sandbox only; scripts chosen by item title keywords so QA can drive every path: pass, fail-then-fix, stuck, collision).

**Claude Code detection** (`core/deps` Spec `claude-code`, `AllowSystem` only, never managed): found on PATH (`claude`, `claude.exe`, `claude.cmd`) or at the path set in settings; version from `claude --version` (checked when Foundry opens, never at boot). Minimum version: the one spike S1 tested with. Git likewise (`git`). Missing → Foundry's DepsGate with the install hint and a link-free instruction ("Install Claude Code, then sign in once in a terminal: `claude`").

### 6.2 Prompts
Every run gets: the Playbook's stage prompt (§10.1) + the brief (§5.2) in the system prompt; the item, its spec (as markdown, plus the criteria and cards as JSON) and the stage's task in the first message. Prompts are built by pure functions in `core/foundry/prompt` with golden tests.

### 6.3 Permissions per run kind

| Kind | Mode | Tools |
|---|---|---|
| spec, critic, retro, scout | `plan` | Read, Grep, Glob, LS, read-only git; scout adds WebSearch, WebFetch |
| build, fix, rework | the project's mode | everything the mode allows (Accept edits: file tools + the allow list) |
| verify | the project's mode | Read, Grep, Bash; Edit/Write/MultiEdit/NotebookEdit denied |

Subagents (`Task`/`Agent`) are allowed in build runs and inherit the same limits. MCP servers are not loaded (`--strict-mcp-config` with an empty config).

### 6.4 One branch, many hands: claims and quiet

The hook (§0.4) is registered for `Edit|Write|MultiEdit|NotebookEdit` and for `Bash` (to catch write-like commands on the allow list, e.g. formatters). Claude Code passes `session_id`, `tool_name` and `tool_input`; the environment carries `FOUNDRY_ITEM`, `FOUNDRY_SUPPORT` and `FOUNDRY_PROJECT_DIR`.

- **Claims:** `<support>/foundry/claims/<project>/<sha1(path)>.json` = `{item, path, since}`, created with `O_EXCL`. A file claimed by the same item → allow. Claimed by another active item → **deny** (exit 2) with: "`src/app.ts` is being changed by F-14 (Add dark mode). Work on other files first; try this one again later." Unclaimed → claim, allow. Paths outside the project → deny.
- **Pre-claims:** when a build starts, Foundry claims the spec's `Files` that are free; files held by others are listed in the build prompt as "busy".
- **Release:** at each checkpoint commit (§7.2), on abandon, and on a run's crash (the engine releases claims whose item has no live run after 30 s).
- **Waiting:** if a build is denied the same file 3 times, the engine pauses it at its next turn (`waiting` on `F-14`, shown in the item) and resumes the session when the claim is released, with "`src/app.ts` is free now."
- **Deadlock:** two items waiting on each other → the newer one yields: its claims on the contested files are released and it resumes after the older one's checkpoint. Logged as a collision.
- **Quiet:** while a verify or deploy runs, `<support>/foundry/claims/<project>/.quiet` exists; the hook **holds** (polls every 500 ms, up to 10 min; hook timeout 660 s) any edit in that project, so tests run on a still tree. Reads are never held.
- The hook binary path is `os.Executable()`; it finishes in < 50 ms when nothing waits (a test measures it).

---

## 7. Git on one branch

### 7.1 Rules
- Foundry works on whatever branch is checked out when the item **starts building**; it records it. If the branch changed when it's time to commit, the item goes `stuck` ("You switched `wizard-wars` to `experiment`; commit F-12 there, or switch back?").
- A repo in the middle of a merge, rebase, cherry-pick or bisect → no new build-side runs there until it's finished (checked each scheduling tick with `git rev-parse --git-path`).
- Foundry never stages files it didn't record as touched; your own uncommitted changes stay yours. If one of your dirty files is in a spec's `Files`, the review shows "You have uncommitted changes in `x.ts`" (and the build prompt says so).
- All git commands for one repo go through one mutex in the engine (git's index lock).

### 7.2 Checkpoint commits
When an item's verify passes, Foundry commits **only that item's touched files** (from the stream's tool uses plus `git status` changes inside claimed paths, including new and deleted files):

```
git add -A -- <touched…>
git commit -m "<title> (F-12)" -m "<spec summary>" -m "Foundry-Item: F-12" -m "Foundry-Round: 1" -- <touched…>
```

(`--no-verify` is never used: the repo's own hooks run, and a hook failure makes the item `stuck` with its output.) Then its claims are released. Rework rounds make more commits; the item lists them all. With `SpecInRepo` on, the approved spec is included as `docs/foundry/F-12-<slug>.md` in the first commit.

### 7.3 Abandon and revert
Abandon cancels runs, releases claims and asks: **Keep its commits** / **Revert its commits** (`git revert --no-edit <commits newest first>`, one commit "Revert F-12"; a conflict aborts the revert and shows the files). Uncommitted edits of an abandoned item are listed with **Discard these changes** (`git restore --source=HEAD --staged --worktree -- <files>`, only files the item touched and nobody else claims) or **Keep them**.

### 7.4 Deploy
- Needs: item `ready`, project `DeployCmd` approved.
- **Settle:** no new build-side runs start in the project; running ones finish their current run to a checkpoint (or you click **Deploy anyway**, which lists the other items' uncommitted files). Then the quiet is taken and the argv runs through `core/proc` with cwd = the project (timeout 30 min, Cancel), its output in the item's terminal.
- Several `ready` items in a project can be deployed together (**Deploy all ready**): one deploy, all go `done`.
- Success records the HEAD it deployed.

---

## 8. The look: "Obelisk"

### 8.1 Design language (`tools/foundry/ui/`)
**Feeling:** an artefact older than us that still works. Dark stone, inlaid lines of living light, glyphs that mean something precise, slow breathing motion. Calm when idle; work makes it glow.

- **Materials:** `--fd-void` (near-black blue, the page), `--fd-stone` and `--fd-stone-2` (raised obsidian panels with a 1 px inner highlight, never a border inside a border), `--fd-etch` (hairlines, 8 % white).
- **Lights** (each stage family has one; used for glows, conduits and glyphs, never for body text): `--fd-ichor` cyan (spec), `--fd-aether` violet (build), `--fd-verdigris` green (verify / passing), `--fd-sunstone` gold (needs you), `--fd-ember` coral (stuck / broken), `--fd-pearl` (done, a quiet white-blue). Each has `-glow` (the same hue at 35 % for `box-shadow`/`drop-shadow`) and `-ink` (a darker shade that passes 4.5:1 as text on stone).
- **Light theme ("Alabaster"):** pale bone stone, the lights become engraved, saturated inks with a soft inner glow; contrast rules the same.
- **Type:** the app's UI font for text; the app's mono for IDs, paths, glyph labels and the terminal. No new font files.
- **Glyphs** (`ui/glyphs.tsx`, our own SVG paths): one per stage (a ring with marks; the number of marks is the stage's order), per run kind, and for gates. Each has an `aria-label`; glyphs are never the only label.
- **Motion:** idle ≤ 1 breath per 4 s; running stages send pulses along conduits (CSS only, transform/opacity); a gate opening blooms once. All motion stops under `prefers-reduced-motion` (glows stay).
- **Texture:** a faint procedural noise and concentric "rune ring" background drawn once to a canvas by our code (no images), dimmed under content.

### 8.2 Layout (1180 × 720; Studio mode on by default, toggle in the header)

```
┌ header: ⌬ Foundry · Needs you (2) · $3.41 today · ▮▮▮▯ 3/4 agents · [Inscribe +] [Ledger] [Playbook] [⚙] [Studio] ┐
├ Reliquary (projects, 220) ┬ Conduit (stage strip: 13 glyph nodes joined by a light line, counts)          ┤
│ ◉ toolbox        2 ●      ├────────────────────────────────────────────────────────────┬───────────────────┤
│ ◉ wizard-wars    1        │ Queue (item cells, ≈ 44 px)                                │ Chamber (item)    │
│ ○ tierlistify  (unarmed)  │ ◈ F-14 Add dark mode     wizard-wars  building ▮▮▯ $0.82   │ tabs: Spec ·      │
│ …                         │ ◇ F-12 Export to CSV     toolbox     your check ✦          │ Terminal · Checks │
│ [Rescan]                  │ …                                                          │ · Changes · Runs  │
└───────────────────────────┴────────────────────────────────────────────────────────────┴───────────────────┘
```

- **Reliquary:** projects (armed ones lit), item counts, "needs you" dot; Rescan; the repos folder name at the top (Change…). Filter by clicking a project; a "not a git repo" project shows dimmed.
- **Conduit:** a horizontal strip of stage nodes; each shows its count; light flows along the line toward stages with running items; clicking a node filters the queue. At 960 px it collapses to the 5 families (Spec, Build, Verify, You, Done) with counts.
- **Queue:** Needs you first (gold edge), then running, then queued by priority (drag to reorder; keyboard Alt+↑/↓). Each cell: stage glyph, ID, title, project, stage text, a run's live activity ("editing `src/app.ts`", "running tests"), cost, and a progress hint for loops ("fix 2/3"). Done items fold into "Done today (5)".
- **Chamber** (the selected item; at ≤ 1100 px it overlays from the right; Esc closes):
  - **Spec** — the spec view (§9.2) with Approve / Send back on the gate.
  - **Terminal** — the live terminal of the current run, a run picker, Take the wheel (§9.3).
  - **Checks** — the manual test cards (§9.4).
  - **Changes** — the item's commits and uncommitted touched files; a unified diff per file (our own diff view, virtualised); Open in editor (`proc.Launch` of the file with its default app).
  - **Runs** — every run: kind, model, effort, time, tokens (cache read share), cost, result; open transcript.
- **Inscribe** (Mod+N, and an always-visible field at the bottom of the queue at ≥ 720 px tall): project picker (last used), a multi-line request, Quick toggle. Pasting a markdown list or several paragraphs offers "Add 4 items". Drop `.md`/`.txt` files onto the queue → one item each (the file's text; the file isn't changed).

### 8.3 States
- **First run:** an empty obelisk with one line, "Point me at your repos", and **Choose repos folder…** (native folder pick + "from Library" is not offered, it's outside the library). Then the scan animates projects into the Reliquary.
- **Deps missing:** DepsGate (Claude Code / Git).
- **No armed project:** the Inscribe field explains "Arm a project to start" and arms it inline.
- **Budget reached / paused factory:** a sunstone banner with Raise / Resume.
- **Empty queue:** "Nothing in the forge. Inscribe a feature." (tagline only here).
- **Window closed:** the factory keeps running; the tray shows "Foundry: 3 running · 1 needs you".

### 8.4 Keyboard
`Mod+N` inscribe, `J/K` next/previous item, `Enter` open chamber, `1–5` chamber tabs, `A` approve (on a gate, with a confirm on deploy), `S` send back (focuses the note box), `P` pause/resume item, `T` take the wheel, `.` pause the whole factory, `?` the shortcuts overlay. All buttons have tooltips; nothing is colour-only.

---

## 9. The spec view, the terminal and checks

### 9.1 Our own markdown (`frontend/src/foundry/md/`, no dependency)
A small CommonMark subset parser to an AST (pure TS, tested against a vector file `core/testdata/foundry-md.json`), then React nodes — **never `innerHTML`**:
- headings, paragraphs, emphasis/strong/code/strike, links (shown with their target on hover; clicking opens in the system browser through `proc.Launch` only after a confirm), ordered/unordered/task lists, block quotes, tables (with alignment), fenced code, thematic breaks;
- **code blocks** with a small tokeniser for go, ts/tsx/js, py, json, sh, css, md, diff (keywords, strings, comments, numbers), copy button;
- **callouts** `> [!NOTE] / [!RISK] / [!DECISION] / [!QUESTION]` rendered as glowing tablets;
- **file pills:** inline code that matches a path in the project's tracked files becomes a pill (claimed-by-whom on hover; Open in editor);
- **spec blocks:** the spec's acceptance criteria render as chips (`A1` … with an "automated" mark), manual tests as cards, `Questions` at the top as sunstone tablets with an answer box (answers become review notes);
- **anchors:** every block gets a stable id (`h2:design/p:3`, a path of heading slugs and indices) used for pinned notes.

### 9.2 Reviewing a spec
- Hover any block → a pin; click → note box. Pinned notes show in the margin (narrow: below the block) and in a "Notes (3)" summary.
- **Edit** switches the markdown to a text editor (plain `<textarea>` with mono font; preview side by side at ≥ 1100 px).
- **Approve** (spec gate) → `building`. **Send back** (needs at least one note or answer) → `speccing` with the notes.
- **Versions:** a v1/v2/v3 picker and "What changed" (a block-level diff: added/removed/changed blocks highlighted).
- Size, files, est. cost (from the Ledger's median for that size and project) shown in a one-line header.
- **Save a copy…** (the markdown), **Copy**, **Reveal** (the spec file in the support dir).

### 9.3 Terminal
- **Live view:** xterm.js (`@xterm/xterm` + `@xterm/addon-fit`, MIT; the one new npm dependency, loaded lazily by Foundry only). It shows the run rendered as a terminal: a header line (model, effort, session), assistant text, tool calls as one dim line each (`⟡ Edit src/app.ts (+12 −3)`, `⟡ Bash npm test`), tool results folded to their first 3 lines (expandable in the transcript view), hook denials in ember, the result line with tokens and cost. Bytes reach the webview as `foundry:term` events (`{runId, seq, data}` base64, batched per 50 ms, ≤ 64 KiB per event); a late viewer asks for `FoundryService.TermBacklog(runId, fromSeq)` (the last 2 MiB per run kept in memory; the full transcript is on disk).
- **Transcript view:** the run's `transcript.jsonl` as a structured list (search, jump to tool calls, copy).
- **Take the wheel:** pauses the item (its run is cancelled cleanly) and opens an **interactive** Claude Code session on that run's session (`claude --resume <id>` with the same tools and hook) in a real terminal inside the pane, through a pseudo-terminal (`core/pty`: ConPTY on Windows via `golang.org/x/sys/windows`, `github.com/creack/pty` on macOS). Keys go to `FoundryService.PtyWrite`, resizes to `PtyResize`, output over `foundry:pty` events; nothing listens. **Hand back** ends the interactive session and resumes the item from that session's state (Foundry re-reads touched files from git status). **Open in system terminal** is the alternative (`proc.Launch` of Windows Terminal / Terminal.app with the same command line).
- A plain project **shell** (PowerShell / zsh in the project folder) is also available from the chamber's terminal menu, for your own commands.

### 9.4 Checks (your check gate)
- One card per manual test: title, numbered steps, expected; buttons **Works** (verdigris), **Doesn't** (ember; opens a note), **Skip**; a note field; paste an image into the note (saved to `<support>/foundry/items/<F-n>/shots/`, shown to the agent by path).
- Above the cards: what was built (the build's summary), the acceptance chips with which tests prove them, the critic's notes, a **Run it** button for the project's dev command (`proc.Launch` in a system terminal; never inside Foundry's PTY by default so it outlives the review).
- **Approve** needs every card marked (Skip counts). **Send back** needs at least one Doesn't or a general note; the rework prompt gets the broken cards, notes, shots and the build's own summary.
- Cards from earlier rounds keep their results; cards a rework touched are reset to untested.

---

## 10. Playbook, lessons, Ledger, Scout

### 10.1 Playbook (`modules/foundry/playbook/`, embedded; overrides in `<support>/foundry/playbook/`)
Markdown files, one per run kind (`spec.md`, `build.md`, `fix.md`, `rework.md`, `verify.md`, `critic.md`, `retro.md`, `scout.md`, `triage.md`) plus `principles.md` (shared). The version is a hash of the effective files. The default principles (written in W8, each with a one-line why):
- spec-first, acceptance criteria that a test can prove, manual tests for what tests can't;
- read before writing; follow the repo's conventions and its `CLAUDE.md`;
- the smallest change that meets the spec; no drive-by refactors;
- tests first or with the change; never weaken or delete a test to make it pass;
- report uncertainty instead of guessing; ask in `Questions` at spec time;
- other items work in this tree at the same time: touch only what the spec needs; if a file is busy, do other parts first;
- never commit, push, switch branches or stash; Foundry does git;
- keep output short: summaries in the structured result, not prose.

**Playbook view:** the files with the renderer, Edit (override), Reset to default, and the version history with each version's Ledger numbers.

### 10.2 Lessons
After `done`, after each send-back and after each `stuck`, a retro run (Haiku) reads the item's notes, tickets and outcome and proposes ≤ 3 lessons: `{scope: project|global, text, evidence}`. They wait in **Playbook → Lessons** (a sunstone count); you Accept, Edit or Dismiss. Accepted lessons go into the brief (§5.2) — the project's or all projects' — capped at 30 per scope (oldest folded into a "Older lessons" summary by Haiku on your click). Lessons are data in `<support>/foundry/lessons.json`.

### 10.3 Ledger
- Per item, project, model, run kind, playbook version and day: USD, tokens, **cache-read share**, wall time, runs, fix loops, send-backs (spec and check), first-pass rate (no fix loop and no rework), collisions, claim waits, time waiting for you.
- Headline tiles: today's spend, this week's features done, median cost and time per feature by size, first-pass rate, cache share. A small chart of cost/feature per week (per the `dataviz` rules: tokens only, accessible).
- **Version compare:** pick two playbook versions → the same tiles side by side with item counts (and "too few items" under 5).
- Export CSV (Save a copy…).

### 10.4 Scout (the "latest research" loop)
- **Scout** (button in Playbook; optional schedule weekly/monthly, off by default) starts an Opus run with WebSearch/WebFetch that reads the current playbook and the Ledger summary and looks for: new Claude Code CLI features and flags, new model releases, and recent research or engineering write-ups on agentic coding (spec-driven development, context engineering, test-driven agents, verification, cost control).
- It returns proposals: `{title, change (a diff to a playbook file or a setting), why, sources[{title,url}], expected effect}`. They show as cards with sources (links confirm before opening). Accept applies the diff as a new playbook version; nothing changes without you.
- A proposal to change a setting the app doesn't have (e.g. a new CLI flag) is shown as "needs a Toolbox update" with the note, and can be copied.

---

## 11. Pipeline step and template

- **Step "Queue features"** (`foundry` job module, Chainable): accepts `.md`/`.txt` files and text; options `project` (choice), `split` (`file` | `list` — one item per file, or one per top-level list item/paragraph), `quick` (toggle), `waitUntil` (`queued` | `ready` | `done`). Produces the input files unchanged (role `requests`) and variables `{items}` (IDs, comma-separated), `{titles}`. With `waitUntil` ≠ `queued` the step returns `core.ErrWaitingForYou("F-12, F-13 are waiting for your review")` while any item waits on a gate, `ErrWaiting` while they're running, and finishes when all reach the stage. Never auto-approves.
- **Step "Deploy ready items"** (`foundry-deploy`, hidden companion via `core.StepProvider`): option `project`; deploys every `ready` item there (§7.4); produces the deploy log as a `.txt` output.
- **Template 33 "Feature inbox":** watch a folder of `.md` requests → Queue features (wait until ready) → Deploy ready items. Ships with the folder and project empty and the watch off.
- StepUIs in `pipelines/steps/foundry.tsx`; parameter labels in `paramDefs.ts`.

---

## 12. Go side

### 12.1 Packages
- `core/foundry/` — types (§3.2, §4.2), `Engine` (event loop, scheduler, stage machine, budgets), `Store` interface, claims, prompts (`prompt/`), schemas (`schema/*.json`, embedded), scan (`scan/`), brief (`brief/`), git ops (`git/`: status, touched-file attribution, commit, revert, restore — argv only, through `core/proc`), ledger maths. No Wails, no modules.
- `core/foundry/agent/` — `Runner`, Claude Code backend, stream-json parser (tolerant), ANSI renderer, fake backend.
- `core/pty/` — `Open(ctx, argv, dir, env, cols, rows) (PTY, error)`; Windows ConPTY, macOS creack/pty; tree-killed on close.
- `core/store/foundry.go` + migration `0014_foundry.sql`: tables `foundry_projects`, `foundry_items`, `foundry_runs` (id, item, kind, model, effort, session, status, started/ended, usage and cost columns, result JSON, transcript path), `foundry_ledger_day` (rollups), `foundry_seq` (item numbers). Specs, transcripts, shots, briefs, claims, lessons and playbook overrides are files under `<support>/foundry/`.
- `modules/foundry/` — module (`ModuleID = "foundry"`, category `ai`, icon `hexagon`, `Interactive`), options, pipeline step, `FoundryService`, playbook files (embed), wiring in `wiring_foundry.go`. Module jobs exist only for the pipeline steps and deploy; agent runs are the engine's own (they aren't Toolbox jobs: they're long, resumable, and have their own tray). The job tray shows one synthetic line "Foundry · 3 running" that opens the tool.
- `main.go` — `foundry-hook` entry point first thing (§0.4); engine start in deferred chores (never before the window); stop on quit (running runs are cancelled cleanly and resume at next start).

### 12.2 Service (`FoundryService`, typed for the bindings)
`Settings/SetSettings`, `ChooseReposFolder`, `Rescan`, `Projects`, `SaveProject`, `ArmProject(id, approvalHash)`, `InitGit(id)`, `Items(filter)`, `Item(id)`, `AddItems([]NewItem)`, `SetPriority`, `SetQuick`, `ApproveSpec(id, version)`, `SendBackSpec(id, notes)`, `SaveSpecEdit(id, markdown, cards)`, `MarkCheck(id, checkId, result, note)`, `AttachShot(id, checkId, pngBase64)`, `ApproveCheck`, `SendBackCheck(id, note)`, `Deploy(ids, anyway bool)`, `MarkDone`, `Pause/Resume(id)`, `PauseFactory/ResumeFactory`, `Abandon(id, revert, discard)`, `Retry(id)`, `Runs(itemId)`, `Transcript(runId, offset, limit)`, `TermBacklog(runId, fromSeq)`, `Diff(itemId, path)`, `TakeWheel(itemId) (ptyId)`, `HandBack(itemId)`, `OpenShell(projectId) (ptyId)`, `PtyWrite/PtyResize/PtyClose`, `OpenInSystemTerminal(itemId)`, `Ledger(range, groupBy)`, `Playbook`, `SavePlaybookFile`, `ResetPlaybookFile`, `Lessons`, `DecideLesson`, `StartScout`, `ScoutProposals`, `DecideProposal`, `ExportSpec(id, version, dest)`.

Events: `foundry:items` (changed item IDs, batched 100 ms), `foundry:run` (run status/activity), `foundry:term`, `foundry:pty`, `foundry:needs` (count), `foundry:budget`.

### 12.3 Settings (key `foundry`)
`reposFolder`, `claudePath`, `maxAgents` 4, `specAhead` 3, `dailyUSD` 40, `itemUSD` 15, `models`/`efforts`/`caps` per run kind (§5.3), `critic` (`off|large|always`, default `large`), `maxFixLoops` 3, `escalate` true, `scout` (`off|weekly|monthly`), `studio` true.

---

## 13. Frontend

- `frontend/src/foundry/` — no React in `md/` (parser, tokeniser, anchors, block diff) and `ansi/`; `state.ts` (zustand store fed by events; selectors stable), `api` re-exports through `@/lib/api`.
- `frontend/src/tools/foundry/` — `FoundryView.tsx` (default export), `ui/` (tokens.css, glyphs, Conduit, Reliquary, Queue, Chamber, SpecView, Terminal (xterm wrapper, lazy), ChecksView, ChangesView, RunsView, Ledger, Playbook, Inscribe, ArmSheet, Settings).
- Workspace: `defineWorkspace` with parts `foundry.queue`, `foundry.chamber`, `foundry.terminal` (pop-out a live terminal to its own window; the replica reads the backlog and subscribes to `foundry:term`).
- Palette commands: Inscribe feature, Open Needs you, Pause factory, Rescan repos, Open Ledger, Run Scout.
- Icons: `hexagon` and any new lucide names registered in `components/Icon.tsx`.
- Standing on its own (the five points): results are commits and specs — the Changes tab names the repo, branch and commit, with Reveal (the project folder), Open (file in its default app), Save a copy (spec, diff as `.patch`, transcript); past items in "Done" with search; completion toast with "Open item" when an item reaches a gate or `done` (even while Foundry is on screen, for items not in the chamber).

---

## 14. Later (not in this phase)
- A Foundry CLI (`toolbox foundry add|list|approve`) for scripts and other terminals.
- Isolation modes per project (worktree per item) if one-branch collisions turn out costly — the Ledger will tell.
- Other runtimes (Agent SDK in-process, local models for triage).
- Cross-repo items; PR mode for repos with a remote; preview deploys per item.
- Visual checks (screenshots of a running app attached to cards automatically).

---

## 15. Errors and edge cases
- **CLI not signed in / rate limited / overloaded:** the result's error is mapped to `stuck` with the CLI's message and a hint ("Run `claude` once in a terminal to sign in"); rate limits back off (1, 5, 15 min) before `stuck`; the factory pauses new runs while rate-limited.
- **CLI output changed shape:** unknown events are skipped; a run with no `result` event → `stuck` ("Claude Code ended without a result; see the terminal").
- **Structured output invalid** (schema mismatch): one retry in the same session ("Your result didn't match the schema: …"), then `stuck`.
- **Repo deleted/moved:** project shows "missing"; its items pause.
- **Huge repos** (> 50 000 tracked files): the repo map is cut to top folders; the scan says so.
- **Binary or generated files touched** (e.g. lockfiles): committed like any touched file; `node_modules`, build output and ignored files never are (git ignores them).
- **Item touched a file you were editing** (dirty before the build): its commit includes your edits to that file too → the build prompt and the check say so in advance; to avoid it, the scheduler won't start a build whose spec `Files` include your dirty files unless you click "Build anyway".
- **Toolbox quits mid-run:** runs are cancelled (interrupt, then tree-kill), claims stay (owned by the item) and the run resumes from its session at the next start (`--resume`, "You were interrupted; continue.").
- **Two Toolbox workspaces pointing at the same repos folder:** claims are per workspace; the second workspace's arming warns "Another workspace has Foundry items in this repo" (a marker file in `<support>` listing armed paths is checked across `workspaces.json`).
- **Deploy command fails:** `stuck` with the log; Retry or Mark done.
- **Hook not reachable** (binary moved by an update): the hook command is the absolute path at run start; a missing hook makes the CLI fail the tool call → `stuck` with "Restart Toolbox".

---

## 16. Tests and acceptance

### 16.1 Automated
- **Go** (`go test ./core/foundry/... ./core/pty/... ./modules/foundry/...`):
  - stage machine: every transition in §3.1 table-tested, including pause/resume from each stage, send-backs, escalation, stuck/retry, abandon with revert/discard;
  - scheduler: slots, per-project limits, spec-ahead, priority, budget stops, verify serialization;
  - claims: the hook binary (re-exec helper) allows/denies/claims/holds under quiet, < 50 ms, path escape denied, stale claims released, deadlock yield;
  - stream-json parser against recorded fixtures from spike S1 (and fuzzed for robustness); cost/usage accounting;
  - command lines: the Claude Code argv per run kind (no shell, absolute paths, disallowed list always present, `--permission-prompts none`);
  - git (against temp repos created in `t.TempDir()`): touched-file attribution, commit only touched files with the user's own dirty file left alone, revert, restore, branch-changed and merge-in-progress detection, repo hooks honoured;
  - scan: fixtures for each stack; brief size cap; determinism (same HEAD → same bytes);
  - approval hash changes disarm; deploy only when approved and ready;
  - end-to-end with the fake runner: two items in one fixture repo in parallel, one collision, one fix loop, one send-back, both done with correct commits;
  - pipeline step: `waitUntil` waits, variables, `TestEveryToolIsAPipelineStep`;
  - workspace isolation and architecture tests pass (no home dirs, `core` without Wails).
- **Vitest:** md parser vectors (`foundry-md.json`), anchors stable across edits, block diff, tokeniser; ANSI renderer; Queue ordering and Needs-you selectors; ChecksView gating (approve needs all marked); SpecView notes pin/unpin; tokens-only CSS check; architecture test (`src/foundry/` never imports `src/tools/`); xterm loaded lazily (not in startup chunks).
- **Not tested with a real model** except spike S1 and the final smoke run (Q5, approved).

### 16.2 Spike S1 (Wave 0, architect)
On this machine's CLI: record stream-json fixtures for a spec-like run (plan mode, `--json-schema`), an edit run with an allow list and a denied command, a PreToolUse hook deny and a hold, a resume with `--fork-session`, an interrupt over stream-json stdin, and `--max-budget-usd` stopping a run. Also: the `init` event's `apiKeySource` with and without `ANTHROPIC_API_KEY`, and whether `--disallowedTools` is enforced under `bypassPermissions`. All in a throwaway repo under `.dev/foundry/spike/`, Haiku only, total ≤ $1 (Q5 approved).

### 16.3 Acceptance (sandbox app with the fake agent, 1180 × 720 and 960 × 600, light and dark)
1. First run: choose `.dev/foundry/repos/`; five fixture repos appear with stacks and commands; arming one shows the exact allow list and branch.
2. Inscribe 3 items in one project and 1 in another; specs appear ahead (spec-ahead 3); the conduit shows flow.
3. Review a spec: pin two notes, send back; v2 arrives with "What changed"; approve.
4. Two builds in one repo at once; a collision is denied in the terminal (ember line), the item waits, then resumes; Ledger counts it.
5. A verify fails → Haiku tickets → fix → passes → checkpoint commit with only that item's files (checked with `git show --stat`); your own dirty file isn't in it.
6. Your check: mark one card Doesn't with a note and a pasted image → rework → cards reset → approve.
7. Deploy (fixture command writes a marker file in the fixture repo): settles, runs, done; toast with Open item.
8. Take the wheel opens an interactive PTY (fake agent in interactive mode echoes keys); Hand back resumes.
9. Close the window: runs continue (tray label updates); reopen: the state is current. Quit mid-run and restart: the run resumes.
10. Abandon with revert: one revert commit; claims gone.
11. Ledger tiles, version compare and CSV export; Playbook edit makes a new version; a lesson accepted appears in the next brief.
12. Every screen at 960 × 600 without page scroll; keyboard-only path through a whole item; reduced motion stops pulses.

---

## 17. Work packages

Wave 0 (architect, sequential, on main): archive Phase 25 (done in this draft), spike S1, `core/foundry/types.go` + schemas + `Store` interface + migration 0014, the `foundry-hook` entry point stub in `main.go`, `core/deps` specs (`claude-code`, `git`), module + service skeleton with every method signature, bindings, `tools/foundry/ui/tokens.css` skeleton and glyph list, fixture repos generator (`go run ./core/foundry/fixture/gen <dir>`), DECISIONS, CLAUDE.md section.

| # | Package | Owns | Depends on |
|---|---|---|---|
| F1 | Engine: stage machine, scheduler, budgets, ledger rollups, store impl | `core/foundry/engine*.go`, `ledger.go`, `core/store/foundry.go` | W0 |
| F2 | Agent runner: Claude Code backend, stream parser, ANSI renderer, fake backend + scripts | `core/foundry/agent/**` | W0 |
| F3 | Repos: scan, brief, git ops, claims + hook logic, deploy runner | `core/foundry/{scan,brief,git,claims}/**`, `hook.go` | W0 |
| F4 | PTY + terminal plumbing (service methods, events, system-terminal launch) | `core/pty/**`, `modules/foundry/pty.go` | W0 |
| F5 | Obelisk UI shell: tokens, glyphs, Reliquary, Conduit, Queue, Inscribe, Arm sheet, settings, states | `tools/foundry/ui/{tokens.css,glyphs,Reliquary,Conduit,Queue,Inscribe,Arm*,Settings*}*`, `FoundryView.tsx`, `src/foundry/state.ts` | W0 |
| F6 | Markdown renderer + SpecView (notes, edit, versions, questions) | `src/foundry/md/**`, `tools/foundry/ui/Spec*` | W0 |
| F7 | Terminal UI (xterm wrapper, backlog, transcript, PTY), Changes and Runs tabs | `tools/foundry/ui/{Terminal,Transcript,Changes,Runs,Diff}*`, `src/foundry/ansi/**` | F4 interfaces (W0) |
| F8 | Checks gate, Ledger, Playbook, Lessons, Scout UI; pipeline steps + StepUI + template | `tools/foundry/ui/{Checks,Ledger,Playbook,Lessons,Scout}*`, `modules/foundry/pipeline.go`, `pipelines/steps/foundry.tsx` | W0 |
| F9 | Prompts and Playbook content, schemas' golden tests, retro/scout/triage/critic run logic | `core/foundry/prompt/**`, `modules/foundry/playbook/**` | F2 types (W0) |

F1–F9 all start after Wave 0 (they meet only at the frozen types and service signatures). Integration (architect): wiring, bindings regen, the fake-agent end-to-end in the sandbox app, the acceptance pass, Obelisk polish, DECISIONS.

---

## 18. Questions (settled at approval, 2026-12-10)
1. **Name:** Foundry, look "Obelisk".
2. **Permissions:** per-project mode, surfaced on the card, the arm sheet and every run header; default **Bypass**; Accept edits and Auto offered. Git writes stay denied in every mode.
3. **Commits:** checkpoint commits each time tests pass; revert on abandon.
4. **Specs in the repo:** on by default (`docs/foundry/F-n-<slug>.md`), per-project toggle.
5. **Real smoke runs:** yes (Haiku, `.dev/`, ≤ $1).
6. **Terminal:** embedded PTY plus "Open in system terminal".
7. **Billing:** the Max plan first, then the API key (§5.10); caps apply to API spend.
