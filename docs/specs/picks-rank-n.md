# Picks: rank n at a time, per setup, and make it obvious (2026-12-01)

Asked for on 2026-12-01: "augment the ranking to include ranking of n many, and do it per set, and have this obvious how to do."

Builds on Phase 23's ranking (`frontend/src/tools/picks/rank.ts`, commits 7284509, 7b8c7db, 62087b1). Read the header comment of `rank.ts` first.

## How we read the request

- **"Ranking of n many".** A round may show any number of pictures, from 2 up to `MAX_POOL` (now **24**, was 6), not only 2–5. Besides fixed sizes, there is a **Whole setup** choice: it uses the largest pool, so a setup of 24 or fewer, with nothing ranked yet, is put in order by **one drag-sort of all its pictures**.
- **"Per set".** A set is a **setup**. Ranking already goes setup by setup. Now the user can choose **which setup to rank next** from a list of every setup with its progress, and can start ranking a given setup from the Story timeline. The setups-first order is kept: the merge across setups starts only when every setup is done.
- **"Obvious how to do".** Before any drag, the round says what to do, what the cards mean and how to finish. The pool choice and the setup choice are labelled in plain words. See §3.

## 1. Engine and document (WP-A)

**Files owned:**
- `frontend/src/tools/picks/rank.ts`
- `frontend/src/tools/picks/rank.test.ts`
- `frontend/src/tools/picks/store.ts`
- `frontend/src/tools/picks/store.test.ts`
- `modules/picks/document.go`, `modules/picks/*_test.go` (only tests about ranking or document validation)

### 1.1 Pool up to 24
- `MAX_POOL = 24` in `rank.ts`, and `MaxPool = 24` in `modules/picks/document.go`.
- `poolOf`, `startRanking` and `setRankPool` clamp to 2..24 as before.
- **Round tokens.** A round's answer is `<` + one character per card + `>`. Each character is the card's base-36 index (`0-9`, then `a-n` for 10..23).
  - Old tokens (digits only, ≤ 6 cards) are a subset of this format, so old documents replay unchanged.
  - Go `answersOK` accepts 2..MaxPool distinct characters, each with a value below the token's length.
  - `roundToken` and the token parser in `rank.ts` must agree, with tests on both sides.
- **No change for pools 2..6.**
  - Replaying any existing answers string with pools 2..6 must give exactly the same run as today: every existing golden test in `rank.test.ts` stays green, untouched.
  - New behaviour only applies to rounds with more than 6 cards. Because of that, `RANK_VERSION` stays 2.
- **Rounds of more than 6 cards:**
  - **Room goes to new pictures first.** A round still shows the picture being placed and ranked anchors spread over where it can go. Every remaining place is filled with the next pictures of the same list still to place, so a large pool places many pictures per round.
  - **One round can settle a whole setup.** When the unranked pictures of a setup plus the anchors they need fit in the pool, that one round settles the setup's whole order.
    - **Test:** a setup of 10 with nothing ranked and pool 24 is ranked in exactly one round, and the order given is the setup's order.
  - **The merge across setups** uses the same rounds.
  - **Replay stays deterministic** when the pool changed between rounds: the token's length says how many cards the round showed. Add a property test: random answers at random pools 2..24, then replay, give the same run.
- **Estimates.** Update `estimateQuestions` and `questionsLeft` for big pools so they don't promise fewer rounds than one per pool-sized chunk.

### 1.2 Choose the setup to rank (`rankSetup`)
- **Token.** Answers gain a switch token `@<g>;`, where `g` is a decimal setup index. Replay moves the setups stage to setup `g`. The search of the current setup is dropped; its already-placed pictures stay placed, and it continues later from where it was.
  - Only valid in the setups stage, for a setup that isn't done and isn't the current one. Otherwise the store does nothing.
  - Go `answersOK` accepts `@` + 1..4 digits + `;`. Validate that `g < len(Groups)` when Groups is known.
- **What happens when a setup finishes:** the run goes on to the next unfinished setup after it, wrapping around. When all setups are done, the merge starts as today.
- **Undo** (`rankUndo` → `dropLastAnswer`) removes a switch token like any answer.
- `setupProgress(run, r)` is exact: `ranked` is how many of the setup's pictures are placed in its ranking; `done` is true when the setup is finished (with `exact`, when its top is settled and the rest have been placed below it); `current` marks the setup being ranked.
- **Store.**
  - `rankSetup(g)` appends the token, saves through `edit`, and calls `showRank`.
  - `rankSetups` is refreshed by `showRank`.
  - If the user calls `rankSetup(g)` with no ranking yet, a ranking starts as `startRank()` would, then switches to `g`.
- **Interface frozen** (already on main as a stub): the `SetupProgress` type, `setupProgress`, store `rankSetups` and `rankSetup`.

## 2. Go
- `MaxPool = 24`.
- `answersOK` accepts the new tokens (§1.1, §1.2).
- `Ranking.Pool` validation is 0 or 2..MaxPool.
- `Ranking.Chains` and `Doc.PickedInOrder` are unchanged, since they read `inGroup` and `ranked`.
- Table tests for good and bad tokens.

## 3. UI (WP-B)

**Files owned:**
- `frontend/src/tools/picks/ThisOrThis.tsx`
- `frontend/src/tools/picks/Picks.module.css`
- `frontend/src/tools/picks/Story.tsx`
- `frontend/src/tools/picks/panels.tsx` (Ranking panel)
- `frontend/src/tools/picks/PicksView.test.tsx`
- a new `frontend/src/tools/picks/ThisOrThis.test.tsx`

WP-B uses only the frozen interface: `MAX_POOL`, `SetupProgress`, `setupProgress`, `rankSetups`, `rankSetup`, `setRankPool`, `rankPool`, `Question.round`, and the existing round actions. It never edits `rank.ts` or `store.ts`.

### 3.1 How many at a time
`PoolPicker` becomes **"Pictures at a time"**: segments **2 · 3 · 5 · 8 · 12 · Whole setup**, plus **Other…**, a number field from 2 to `MAX_POOL`.
- **Whole setup** sets the pool to `MAX_POOL`. Its tip: "Put a whole setup in order in one go (up to 24 at a time)".
- A custom value that isn't a segment shows as a selected "n" chip.
- Each segment's tip says what a round looks like ("8 at a time: drag 8 pictures into order").
- The start screen's estimate line keeps updating with the choice.

### 3.2 A round that scales to n cards
- **Layout:** cards wrap in a grid in reading order, best first (top-left is #1). Card size comes from the room available (`useElementSize`), so up to 24 cards fit without the stage scrolling at 960 × 600 and 1180 × 720.
- **Drag** works across rows, with a visible insertion marker. Keyboard behaviour stays as today (select, nudge up/down), plus Home/End to move a card first or last.
- **Each card shows:**
  - its place number (1, 2, 3…), large;
  - a grip icon on cards you can move;
  - a lock and "#n in setup" on ranked anchors, which stay put.
  - The picture being placed and the other new ones are clearly told apart from the anchors (border plus label "New").
- **A double-click** opens the picture in the loupe overlay, as today if it exists. Otherwise there's no change.

### 3.3 Make it obvious
- **An instruction line** sits above every round and stays visible: "Drag the pictures into order, best first. Locked ones are already ranked and stay put. Press **Enter** or **These are in order** when done." For a pair ("This or this?") it keeps today's line.
- **The first time a ranking is opened in a session,** a dismissible coach card explains the three steps with three small icons: choose how many at a time; drag into order; the setup's ranking is built from your rounds, then setups meet each other. The dismissal is remembered with `localStorage` key `picks.rankCoach.v1`.
- **The submit button** says how many it settles: "These 8 are in order".
- **The progress line** says the setup and how far it is: "Setup 'Window light' · 6 of 14 placed · about 2 rounds left".

### 3.4 Per setup
- **Setup chooser.** In the ranking header, "Ranking: <setup name> ▾" opens a menu of every setup with a small progress bar, "6 / 14" and a done tick. Picking an unfinished one calls `rankSetup(g)`. Done setups are shown but disabled, with a tip saying they're done. During the merge stage the menu says "Setups are done; now they meet each other" and is disabled.
- **Story timeline.** Each setup header gets a **Rank this setup** action (an icon button with a tooltip) that opens the ranking on that setup (`rankSetup(g)`; `startRank` happens first if needed). It also shows a "ranked" tick when that setup is done.
- **The Ranking panel** groups its list by setup with each setup's progress.

### 3.5 Tests
- **Pool picker:** sets 8, Whole setup (24) and a custom 7.
- **A 12-card round:** renders 12 cards, drag reorders them, and submit sends the order.
- **Instruction line and coach:** the line is present; the coach shows once, and dismissing it persists.
- **Setup chooser:** lists setups and calls `rankSetup`.
- **Story:** "Rank this setup" calls `rankSetup`.
- **Layout:** no stage scroll at 960 × 600, checked with the existing layout test approach if there is one; otherwise assert that the card size shrinks with the count.

## Acceptance (both)
- `cd frontend && npm run check` is green.
- `go build ./... && go vet ./... && go test ./modules/picks/...` is green.
- `gofmt -l .` prints nothing.
- Existing Picks tests are unchanged and green (except where a WP-B test deliberately updates the pool picker's labels).
