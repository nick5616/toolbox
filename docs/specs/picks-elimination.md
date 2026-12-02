# Picks: Elimination (2026-12-01)

Asked for on 2026-12-01, in two messages:
1. "a mode to have elimination rounds like american idol style and on hover i can look zoomed in on each photo in the set. but i want to eliminate like more initially and at the end i can choose to let n many through"
2. "do it top n picks overall for every set and then switch between sets as cohorts where i mass eliminate half of them each round, then merge the sets into bigger rounds where i eliminate gradually less and less until it's the number of designated picks"

Builds on Phase 23's Picks (`frontend/src/tools/picks/`, `modules/picks/`). It is a new stage mode next to Loupe, Grid, Compare, Narrow and Rank. It never touches the ranking.

## How we read the request

- **The goal is the session's picks (n = `Doc.Target`) across the whole shoot.** Every setup (a "set") takes part. Rejected pictures are left out by default.
- **Stage 1: sets as cohorts.**
  - Each setup is a cohort. A visit to a cohort is one **set round**, which keeps **half** of what that set has left: you mass-eliminate half.
  - Ranking moves from set to set (**round-robin**, or you choose the set). A set stops being halved when it is down to its **share**: what it brings to the merge, proportional to its size. The total of all shares is about `MERGE_FACTOR × n` (4n).
- **Stage 2: merging.**
  - The survivors of the sets meet in **merge rounds**. Each round **merges neighbouring sets into bigger cohorts**: round 1 cohorts are pairs of sets, round 2 groups of 4, then 8, and so on until there is one.
  - Each round **eliminates less than the one before**: round j keeps j/(j+1) (½, then ⅔, then ¾…).
  - When the next round would get close to n, it is the **final**.
- **The final shows every survivor at once.** **"Let [n] through"** (it defaults to the target; you can change it) and **"Let these n through"** finish. The winners become **picked**. Everyone else in the elimination becomes **"not this one"**, rejected pictures stay rejected, and Ctrl+Z takes it back.
- **American Idol feel.** Big numbers on **break cards** at each stage change and between merge rounds ("Sets done: 1,284 → 80. Now they meet: round 1 keeps half"). A one-line note shows after each set round ("Window light: 42 → 21").
- **Hover zoom.** Hovering a card shows a large **peek** of that picture, zoomed in where the pointer is. It sits on the half of the stage away from the card. The wheel changes the zoom, Shift shows the whole picture, and Z turns it off and on.
- **Big cohorts** are judged a **heat** at a time: balanced chunks of up to `heatSize` cards (12, 24, 36 or 48; 24 by default), in shooting order. Each heat has its share of the round's quota ("Keep about 12 of 24"). The quota is a guide, never a lock.

## 1. Document (foundation, on main before the builders start)

`modules/picks/document.go`: `Doc.Elim *Elimination` (`json:"elim,omitempty"`, nil = never started). Only the latest elimination is kept. It is a log of judged heats; the UI derives everything else by replaying it (as the ranking does), so Undo is "drop the last entry".

```go
type Elimination struct {
	Version  int        `json:"version"`  // ElimVersion = 1
	Groups   [][]int    `json:"groups"`   // the cohorts at start (item indexes, shooting order): one per setup, then "ungrouped"
	Setups   []int      `json:"setups"`   // Doc.Setups index of each group (-1 = ungrouped)
	Target   int        `json:"target"`   // how many go through at the end, 1..total
	HeatSize int        `json:"heatSize"` // most cards a heat shows, MinHeat..MaxHeat
	Entries  []ElimEntry `json:"entries"` // judged heats and jumps, oldest first
	Started  int64      `json:"started"`
	Done     int64      `json:"done"`     // when the final was judged (0 = still going)
}

type ElimKind string
const (
	ElimHeatKind  ElimKind = "heat"    // a judged heat
	ElimToMerge   ElimKind = "toMerge" // "Skip to merging": every set counts as down to its share
	ElimToFinal   ElimKind = "toFinal" // "Go to the final": the next round is the final
)

type ElimEntry struct {
	Kind  ElimKind `json:"kind"`
	Cards []int    `json:"cards"` // heat: the pictures shown
	Out   []int    `json:"out"`   // heat: the ones that went out (⊂ Cards)
	At    int64    `json:"at"`
}
```

`ElimVersion = 1`, `MinHeat = 6`, `MaxHeat = 48`. `Elimination.check(n, setups)` rejects, each with a plain message:
- a version other than 1;
- empty, duplicate or out-of-range group items;
- `len(Setups) != len(Groups)`, or a setup index outside -1..len(Doc.Setups)-1;
- `Target` outside 1..total, or `HeatSize` out of range;
- an unknown kind;
- a heat with no cards, duplicate cards, or a card that isn't in a group or already went out in an earlier entry;
- `Out` ⊄ `Cards`, or a heat that leaves nobody alive at all;
- a jump with cards;
- `Done > 0` when the last entry isn't a heat;
- `len(Entries) > MaxElimEntries` (20,000).

Go never checks the schedule (the UI owns it). `Normalize` fills nil slices. The order of the winners in exports is unchanged.

The bindings export `Elimination`, `ElimEntry` and `ElimKind`. `lib/api.ts` re-exports them as `PicksElimination`, `PicksElimEntry` and `PicksElimKind`. `logic.ts` `Doc` carries `elim: Elim | null`, normalised by `normalizeElim`.

## 2. Engine (`frontend/src/tools/picks/elim.ts`, WP-A)

Pure: no React, no services, no clock except `now` arguments. The **interface is frozen** and is on main as stubs that throw. WP-A fills in the bodies; WP-B codes against them.

```ts
export const ELIM_VERSION = 1;
export const MIN_HEAT = 6, MAX_HEAT = 48, DEFAULT_HEAT = 24;
export const HEAT_SIZES = [12, 24, 36, 48] as const;
/** Shares add up to about this many times the target, so the merge has room. */
export const MERGE_FACTOR = 4;

export type Elim = /* PicksElimination with arrays never null */;
export function normalizeElim(e: PicksElimination | null | undefined): Elim | null;

export interface ElimOptions { target: number; heatSize: number; leaveOutRejected: boolean }
/** The cohorts: every setup's items in shooting order (empty ones dropped), then the ungrouped ones; rejected left out when asked. */
export function elimGroups(doc: Doc, leaveOutRejected: boolean): { groups: number[][]; setups: number[] };
export function startElim(doc: Doc, o: ElimOptions, now: number): Elim;   // clamps target and heatSize
/** Start-screen estimate from group sizes: [total, after the sets, after each merge round…, target], e.g. [1284, 80, 40, 27, 20]. */
export function planFor(sizes: readonly number[], target: number): number[];

export type ElimStage = "sets" | "merge" | "final" | "done";
export interface GroupState {
  g: number;            // group index
  setup: number;        // Doc.Setups index or -1
  size: number;         // at start
  alive: number;        // now
  share: number;        // what it brings to the merge
  round: number;        // the set round under way (1-based; rounds done + 1)
  midRound: boolean;    // some heats of its current round are judged
  settled: boolean;     // down to its share (or skipped to merging)
}
export interface ElimState {
  stage: ElimStage;
  alive: number[];       // everyone still in, pool order (groups concatenated)
  groups: GroupState[];
  mergeRound: number;    // 1-based merge round under way (0 in the sets stage)
  cohorts: number[][];   // merge stage: this round's cohorts as group indexes
  lastGroup: number;     // the group of the last judged sets-stage heat (-1)
  journey: number[];     // [total, after the sets (once done), after each merge round…, now]
}
export function elimState(e: Elim): ElimState;

export interface Heat {
  stage: "sets" | "merge" | "final";
  round: number;          // set round of the group, or the merge round (final: the merge round it replaces)
  cohort: number;         // sets: group index; merge/final: index into ElimState.cohorts (final: 0)
  index: number;          // 1-based heat within the cohort's round
  count: number;          // heats in the cohort's round
  items: number[];        // the cards, pool order
  quota: number;          // keep about this many of them (final: the target)
  roundSize: number;      // the cohort's (sets) or the whole round's (merge) pictures at its start
  roundKeep: number;      // …and how many it keeps in total
}
/** The heat to judge now (null when done). `prefer` (a group in the sets stage, a cohort in a merge round) is used when it has heats left. */
export function nextHeat(e: Elim, prefer?: number): Heat | null;
/** "" when `kept` can be submitted for `heat`: kept ⊂ items; a final keeps ≥ 1; a heat can't leave its cohort's round with nobody. */
export function judgeProblem(e: Elim, heat: Heat, kept: readonly number[]): string;
/** Appends the heat (cards = heat.items, out = the rest). After the final, Done = now. Returns e unchanged on a problem. */
export function judgeHeat(e: Elim, heat: Heat, kept: readonly number[], now: number): Elim;
/** Drops the last entry (a heat or a jump) and clears Done. */
export function undoEntry(e: Elim): Elim;
export function canSkipToMerge(e: Elim): boolean;     // in the sets stage and no group mid-round
export function skipToMerge(e: Elim, now: number): Elim;
export function canGoToFinal(e: Elim): boolean;       // merge stage at a round's start, not already the final
export function goToFinal(e: Elim, now: number): Elim;
export function setTarget(e: Elim, n: number): Elim;  // 1..alive
export function setHeatSize(e: Elim, n: number): Elim;// from the next heat on
/** The winners (everyone alive once done, else []). */
export function winners(e: Elim): number[];
/** winners → picked; the rest of the groups → "not this one" unless rejected; nothing else changes. */
export function applyResult(doc: Doc, e: Elim): { doc: Doc; changed: number[] };
```

### Rules (all derived by replaying `Entries`)

**Shares.** `T` = Target and `N` = total in the groups. If `N ≤ MERGE_FACTOR × T`, every share is the group's size, so the sets stage is skipped. Otherwise:
- `share_g = clamp(round(MERGE_FACTOR × T × size_g / N), 1, size_g)`;
- if the shares add up to less than `T`, the largest groups get +1 each until they reach `T`.

**Sets stage.**
- A group's set round starts with its alive members `S` (n = |S|). It keeps `k = max(share_g, ceil(n / 2))`.
- A group with `n ≤ share_g` at a round's start is **settled**. `toMerge` settles every group that isn't mid-round. `canSkipToMerge` requires that no group is mid-round.
- **Heats** split `S` (pool order) into balanced chunks: with `seen` already judged, `r = n − seen`, `c = ceil(r / heatSize)`, `len = ceil(r / c)`.
- **Quota:** `round((seen + len) × k / n) − round(seen × k / n)`. These cumulative quotas add up to `k`.
- **The next group:**
  1. `prefer`, if it isn't settled;
  2. else `lastGroup`, if it's mid-round;
  3. else the first unsettled group after `lastGroup`, cyclically (round-robin).
- The stage ends when every group is settled.

**Merge stage.**
- Merge round `j` (1-based) groups the group indexes in chunks of `2^j` consecutive groups. Its cohorts are those chunks with alive members.
- With `n` alive at the round's start, the round keeps `K = max(T, ceil(n × j / (j + 1)))`.
- The round is the **final** when `n ≤ T`, when `ceil(n × j / (j + 1)) < T + max(2, ceil(T / 4))` (a round that would leave just a few over T is skipped), or after a `toFinal` jump. Example, T = 20: 80 → 40 → 27 → final 20.
- **Non-final rounds:** heats go cohort by cohort (balanced within a cohort, never across). The quota uses the same cumulative rounding over the whole round's sequence of survivors (cohorts in order), so the round keeps `K`.
  - The next cohort is `prefer` if it has heats left, else the first with heats left.
  - The round ends when every cohort's heats are judged.
- **The final** is one heat with every alive picture (even more than `MAX_HEAT`) and `quota = T`. Judging it sets `Done`.

**Tests (`elim.test.ts`):**
- `planFor` table: `[1284 over 30 groups] → [1284, ~80, 40, 27, 20]`; `N ≤ 4T` (no sets stage); one group; `T ≥ N`.
- **Shares:** they add up to about 4T, are ≥ 1 and ≤ size, and the top-up reaches T.
- **Sets stage:** halving, settling, round-robin order, `prefer`, a group mid-round is resumed.
- **Heats:** balanced, and `heatSize` changes mid-round; quotas add up to each round's keep.
- **Merge:** cohorts double each round; keeps ½ → ⅔ → ¾; the final at the right moment; `toFinal`; `toMerge`.
- `undoEntry` round-trips across every boundary, including Done.
- `judgeProblem` cases.
- `applyResult` leaves rejected pictures and pictures outside the groups untouched.
- **Property:** random keeps until done always end with ≥ 1 winner, never mark a picture out twice, and every entry passes the same checks as Go.

## 3. Store (`store.ts`, WP-A)

`Mode` gains `"elim"`. These fields and signatures are **frozen** (stubs on main):

```ts
elimHeat: Heat | null;      // the heat on screen (nextHeat(doc.elim, elimPrefer))
elimState: ElimState | null;
elimKept: number[];         // kept cards of elimHeat (item indexes)
elimFocus: number;          // focused card (index into elimHeat.items)
elimCols: number;           // grid columns, set by the UI (for ↑/↓)
elimPrefer: number;         // the chosen set/cohort (-1 = automatic)
elimNew: boolean;           // the start screen is showing
elimBreakSeen: string;      // the break card's key last dismissed
peek: boolean;              // hover peek on (Z; localStorage "picks.elimPeek", default on)
peekZoom: number;           // 1..8 (localStorage "picks.elimPeekZoom", default 3)

startElimMode: () => void;            // mode "elim": resume, or elimNew = true when there's none or it's done
newElim: (o: ElimOptions) => void;     // replaces doc.elim (edit)
elimToggle: (item: number) => void;
elimAll: (keep: boolean) => void;
elimMoveFocus: (d: number) => void;    // ±1 / ±elimCols, clamped
elimChoose: (cohort: number) => void;  // sets: a group; merge: a cohort (only between heats)
submitHeat: () => void;                // judgeHeat (edit); after the final also applyResult through the Ctrl+Z memory (remember)
elimUndo: () => void;                  // undoEntry (edit); a heat brings back its kept cards as elimKept
elimContinue: () => void;              // dismisses the break card
elimSkipToMerge: () => void;
elimToFinal: () => void;
setElimTarget: (n: number) => void;
setElimHeatSize: (n: number) => void;
stopElim: () => void;                  // mode "loupe" (cursor on the first winner when done); progress stays in the doc
togglePeek: () => void;
setPeekZoom: (z: number) => void;
```

- **Default kept cards for a heat:** all kept when `quota ≥ items / 2` (the sets stage always: it keeps half), else none. In the final, none.
- **Break card key** (shown when it differs from `elimBreakSeen` and nothing of the next round is judged yet):
  - `"merge:<j>"` at the start of merge round j;
  - `"final"` before the final;
  - `"done"` is the result screen, not a break.
- **Keys in mode `elim`:**
  - ←/→ move ±1 and ↑/↓ move ±`elimCols`;
  - **Space** toggles the focused card;
  - **Enter** submits, or continues past a break;
  - **I** keeps all and **O** cuts all;
  - **U** or Backspace undoes;
  - **M** skips to merging and **F** goes to the final (when allowed);
  - **Z** toggles the peek;
  - **Esc** stops.
- **Outside the mode,** **E** calls `startElimMode`.

**Bridge.** The elim fields are already in `PicksBridgeValues` and `pickPicksValues` (foundation). WP-A adds the user actions to `BRIDGED_ACTIONS`, so a popped-out stage can judge heats: `startElimMode`, `elimToggle`, `elimAll`, `elimMoveFocus`, `elimChoose`, `submitHeat`, `elimUndo`, `elimContinue`, `elimSkipToMerge`, `elimToFinal`, `setElimTarget`, `setElimHeatSize`, `stopElim`, `togglePeek` and `setPeekZoom`. Replicas never call `newElim`, because the start screen's Start runs in the host only (`ws.isReplica()` hides it).

**Files owned by WP-A:** `elim.ts`, the new `elim.test.ts`, `store.ts`, `store.test.ts` and `modules/picks/document.go`, plus a new `modules/picks/elim_test.go` (Go table tests of `Elimination.check`).

**Store tests:**
- the default kept cards;
- a heat submits and the next heat comes;
- `elimChoose`;
- the final applies the result, and Ctrl+Z restores the states;
- undo brings back the kept cards;
- the keys work;
- E opens the mode;
- the peek preference persists.

## 4. UI (WP-B)

**Files owned:**
- new `tools/picks/Elimination.tsx`, `tools/picks/Peek.tsx` and `tools/picks/Elimination.test.tsx`;
- `StageSwitch.tsx`: mode `elim` → `<Elimination />`;
- `Bar.tsx`: an **Eliminate** button (icon `list-filter`, key E, pressed in the mode, in the overflow labels; the pick controls are disabled and the filmstrip hidden in the mode, as in `rank`);
- `Picks.module.css`;
- `ZoomPane.tsx`: only to **export** `useLoupeImage`, unchanged.

WP-B uses only the frozen interface and `fitCards` from `ThisOrThis.tsx` (import only).

### 4.1 Start screen (`elimNew`)
A compact form centred in the stage:
- **Picks at the end:** a number field, defaulting to the session's target (`doc.target`).
- **Leave out rejected pictures:** a checkbox, on by default.
- **Cards per heat:** segments **12 · 24 · 36 · 48**, default 24.
- **The plan,** from `planFor` over `elimGroups(...)` sizes, as two lines:
  - "30 sets, each halved until it's down to its share: 1,284 → about 80"
  - "Then the sets merge into bigger rounds, cutting less each time: 80 → 40 → 27 → 20"
- **Start** (primary, Enter) and **Cancel**.
- When an elimination is going, the form notes "Starting again drops the elimination in progress."

### 4.2 A heat
- **Header (one line, never wraps; overflow like `ThisOrThis`):**
  - **Where:**
    - sets stage: a **set chooser** button "Set: Window light · round 2 ▾";
    - merge: "Merge round 2 · cohort 3 of 8" plus the chooser listing cohorts;
    - "Final".
    - The chooser menu lists every set (or cohort) with alive/size, a small bar toward its share and a settled tick. Settled ones are disabled, and choosing is only possible between heats.
  - "Heat 2 of 3" when a round has more than one heat;
  - "Keep about 12 of 24" and "12 kept", the kept count coloured when within ±25% of the quota;
  - **All in** (I) and **All out** (O) as ghost buttons;
  - **Undo** (U) and **Stop** (Esc);
  - the More menu: **Skip to merging** (M), **Go to the final** (F) and **Cards per heat**;
  - the primary **"Keep these 12 →"**, `aria-disabled` with a tooltip when `judgeProblem` is set.
- **Instruction line** (one line, always visible): "Click the ones that go on; the rest are out. Hover to look closer — the wheel zooms, Shift shows it all." In the final: "Choose who goes through."
- **Progress strip** (thin, under the header): the journey so far ("1,284 → 612 left · 30 sets · 11 settled"). After a set round ends, the one-line note "Window light: 42 → 21" shows for 3 s.
- **Grid:** `fitCards(w, h, items.length)` fills the stage without scroll, except a final above `MAX_HEAT`. The UI sets `elimCols`.
- **Each card:**
  - the thumbnail (`loadThumb`, 512);
  - **in:** an accent ring and a check badge;
  - **out:** dimmed to 35% with an "Out" badge;
  - the camera name as a small caption;
  - a visible focus ring.
- **Mouse:** click toggles. Double-click opens the loupe on the picture and stops the mode (progress kept).
- **Accessibility:** cards are `role="checkbox"` with `aria-checked` and the label "<name>, in/out". The grid is `role="group"` labelled with the heat.

### 4.3 The peek (`Peek.tsx`)
- **When it shows:** while the pointer is over a card and `peek` is on. With the keyboard, it follows the focused card until the pointer moves.
- **Placement:** it covers the half of the stage opposite the card's centre, horizontally, inset `--space-2`, at full height. It uses `pointer-events: none` and a raised surface with a shadow (tokens).
- **Image:** `useLoupeImage(path)` (quick thumb, then the whole picture), scaled by `peekZoom` and centred on the pointer's position within the card's image (object-fit contain mapping). With `zoomFace` on, it is centred on `faceView(item)`. **Shift** held shows the whole picture.
- **Wheel over a card:** ×1.25 per notch, 1..8. A final that overflows scrolls with the wheel, and Ctrl+wheel zooms.
- **Caption:** the name, "3×" and in/out.
- **When the stage half is narrower than 300 px:** a 2× lens inside the card instead.

### 4.4 Break cards
Centred, with big numbers. **Continue** (Enter) is the primary button.
- **`merge:1`:** "Sets done · 1,284 → 80". Below it: "Now they meet: pairs of sets, about half go on".
- **`merge:j`:** "Merge round j−1 done · 80 → 40". Below it: "Next: groups of 2^j sets, about ⅔ go on". Secondary: **Go to the final** (F).
- **`final`:** "The final · 27 left". Below it: "Choose the n who go through".

### 4.5 Final and result
- **The final:** the header has a **"Let [n] through"** stepper (`setElimTarget`) instead of the quota, and the primary button is **"Let these 20 through"** (the kept count). When the kept count ≠ n, a hint shows "you chose 20"; the button still works with ≥ 1.
- **Result (done):**
  - "20 through", with their thumbnails in a wrapping row (click → loupe);
  - the journey "1,284 → 80 → 40 → 27 → 20";
  - "Picked 20 · 1,264 are now 'not this one' · Ctrl+Z takes it back";
  - **Back to the loupe** (primary), **Reopen the final** (U) and **Start another**.

### 4.6 Tests (`Elimination.test.tsx`)
- **Start screen:** the plan lines follow the target and the checkbox; Start calls `newElim`.
- **A heat:** it renders N checkbox cards; click toggles; the button counts; a disabled submit gives its reason.
- **The set chooser** lists sets and calls `elimChoose`.
- **Breaks:** Continue and Go to the final work.
- **The final:** the stepper calls `setElimTarget`, and the result lists the winners.
- **The peek:** hover shows it on the opposite half; the wheel changes `peekZoom`; Z hides it.
- **The Bar's** Eliminate button opens the mode.
- **Layout:** 24 cards fit at 960 × 600 (assert the `fitCards` size, as `ThisOrThis.test.tsx` does).

## Acceptance (both)
- `cd frontend && npm run check` is green.
- `go build ./... && go vet ./... && go test ./modules/picks/...` is green.
- `gofmt -l .` prints nothing.
- Existing Picks tests are green and unchanged (except Bar labels if listed).
- No edits to `rank.ts`, `ThisOrThis.tsx`, the bindings or other tools.

## Non-goals
- Feeding elimination results into the ranking or the export order.
- More than one elimination per session (starting again replaces it).
- An Elimination pipeline step (the Picks step is unchanged).
