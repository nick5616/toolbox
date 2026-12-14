# Toolbox — Phase 27 Spec: Picks Rounds (20 from 1,300, in broad strokes)

Status: **Built** (2026-12-12; approved the same day, Q1–Q5 as proposed; see DECISIONS "Phase 27 build and QA" for what changed). Phase 26 (Foundry) is archived in `docs/specs/phase-26.md`. Every earlier rule still holds unless §0 changes it. That includes:
- every tool standing on its own, and every sidebar tool being a pipeline step;
- the file contract (`ResultRow`, Reveal/Open/Save a copy);
- accessibility, 960 × 600, light/dark;
- the performance rules and workspace isolation;
- "Private material": your own shoot never goes into the repo, a fixture, a test or a screenshot.

**What you asked for:** "redesign photo picker yet again. as it stands, i have 20 photos to pick from 1300. i need to be able to make quick decisions and broad strokes. i want to see maximal photos for my screen. like maximize photo size AND photos shown concurrently. I think we should do multiple phases. Also at the end analyze and report on which sets i liked the most. Phase 1 is just scroll and click the left half if you like it and right half if you dislike it. liking it is the only way it moves on to the next round. Phase 2 is looking at each of the remaining photos from each set, like one set at a time, decide which ones are moving on. Then Phase 3 is all the liked photos, and I have to narrow it down to 20. Like the first phase, only i get likes capped at 20. In phase 1, cap likes at 400."

**The answer in one paragraph:** Picks gets **Rounds**, a three-round funnel that becomes how a new session starts. Your "phases" are called *rounds* here, so they don't get mixed up with the project's phases. Every round is a **wall**: your photos edge to edge with Toolbox's sidebar and top bar hidden. The rows are justified, so nothing is cropped, the gaps are 2 px, and one key or Ctrl+wheel trades size for count. **Round 1, Sweep:** scroll through everything. Click the left half of a photo to like it and the right half to dislike it, up to 400 likes. Only likes go on. **Round 2, Sets:** one set at a time, the set's likes fill the screen as large as they fit, and you cut the ones that don't go on. **Round 3, Final:** every photo still in, on one wall, with likes capped at 20. Finish makes those 20 your picks. Then the **Report** ranks your sets by how much you liked them, with numbers, a timeline of the shoot and a few plain-language findings. You can save it or copy it. Nothing is ever deleted or moved: the rounds are marks in the session, like everything else Picks does.

---

## 0. Rule amendments (need your OK)

**0.1 Picks may use Studio mode on its Rounds screens.** Studio mode hides the shell's sidebar and top bar. Today only bespoke tools have it (Paint+, Flipbook, Glam, Foundry). Picks keeps the shared design language. It only borrows Studio mode while a Rounds screen is open, so the wall gets the whole window. Leaving Rounds (Esc, or the strip's ✕) brings the shell back. The job tray, toasts and palette stay available as they do in other Studio tools.

That is the only amendment.

---

## 1. Goals and non-goals

**Goals**
1. **Fast, broad decisions.** One click per photo in Round 1, no dialogs, feedback within a frame, and Undo for anything.
2. **Maximal photos on screen.** A justified wall that uses every pixel of the window. You choose the trade between photo size and count (rows per screen), and it starts at a sensible size for your screen.
3. **A funnel with hard caps.** Round 1 keeps at most 400. Round 2 thins each set. Round 3 keeps at most the session's target (20).
4. **A report** on which sets you liked most, built from what you actually did.
5. **Nothing is lost.** You can go back to any round and change your mind, the funnel flows forward again, and the photos are never touched.

**Non-goals**
- Removing the other Picks modes (loupe, grid, compare, narrow, This or this?, elimination, Lineup). They stay reachable as they are. Whether to retire some of them is §12 Q3.
- Any new analysis model. Sets are the setups Picks already computes.
- Video.

---

## 2. The flow

```
New session ──► Round 1  Sweep   all N photos     left = like, right = dislike     likes ≤ 400 (Cap1)
                   │  only liked photos go on
                   ▼
                Round 2  Sets    one set at a time, its Round 1 likes             cut what doesn't go on
                   │  liked and not cut go on
                   ▼
                Round 3  Final   all survivors on one wall                       likes ≤ Target (20, Cap3)
                   │  Finish: the Round 3 likes become the session's picks
                   ▼
                Report   sets ranked by how much you liked them                    save .md + .csv / copy
```

- **A new session opens in Round 1.** Creating a session (Start screen, drop, hand-off, "Ask me" pipeline step) goes straight to Rounds once the session exists. Analysis keeps running in the background as it does today. Round 1 doesn't need it.
- **An existing session** with Rounds in progress (`Doc.Funnel != nil && Finished == 0`) opens in Rounds at its current round. Other sessions open as they do today.
- **From any other mode:** **W** (for "wall"), or the **Rounds** button in the bar, which sits next to This or this? and Elimination. It starts or resumes Rounds.
- **Round tabs:** the strip (§4.2) shows `1 Sweep · 2 Sets · 3 Final · Report`. Every round you've reached is clickable. Going back never loses anything downstream (§3.3).

---

## 3. Data model

### 3.1 `Doc.Funnel` (Go, `modules/picks/document.go`; frozen in W0)

```go
// Funnel is the three-round funnel ("Rounds") (SPEC Phase 27). It's a log of votes;
// both sides derive the state by replaying it (Go: rounds.go, TS:
// tools/picks/rounds.ts) with the same rules and shared vectors, so Undo
// drops the last event.
type Funnel struct {
	Version  int           `json:"version"`  // FunnelVersion = 1
	Started  int64         `json:"started"`  // Unix ms
	Cap1     int           `json:"cap1"`     // Round 1 like cap, default 400, 1..MaxItems
	Cap3     int           `json:"cap3"`     // Round 3 like cap, = Doc.Target when Rounds started (changes with Target)
	Round    int           `json:"round"`    // the round on screen: 1, 2, 3; 4 = Report
	Reached  int           `json:"reached"`  // the furthest round opened (1..4)
	Seen1    int           `json:"seen1"`    // furthest wall position scrolled to in Round 1 (index into the wall order), -1 = none
	Visited2 []int         `json:"visited2"` // set keys (§3.4) opened in Round 2; cleared by Regroup
	Events   []FunnelEvent `json:"events"`   // oldest first
	Finished int64         `json:"finished"` // when Finish was pressed (Unix ms; 0 = not yet)
}

// FunnelEvent is one vote. Short keys: a 1,300-photo session logs a few thousand.
type FunnelEvent struct {
	R int   `json:"r"` // round 1..3
	I int   `json:"i"` // item index
	V int   `json:"v"` // 1 like / keep, -1 dislike / cut, 0 clear
	T int64 `json:"t"` // ms since Started (for the report's timings)
}
const FunnelVersion = 1
const DefaultCap1 = 400
```

`Doc` gains `Funnel *Funnel \`json:"funnel,omitempty"\`` (`Doc.Rounds` is already the narrow history, so the type is named Funnel; the feature is still "Rounds"). The UI owns it. `PicksService.Save` keeps the UI's copy, the same as `Elim` and `Order`.

### 3.2 Replay (the one definition; Go and TS must agree on the vectors)

State, per item: `v1`, `v2`, `v3` ∈ {−1, 0, 1}, all 0 at start. Events are applied in order:

1. **Out of range** (`I` not an item, `R` not 1..3, `V` not −1/0/1): skipped. Go's `Normalize` also removes such events.
2. **Round 1:** `v = 1` is applied only if the item isn't already liked and the number of items with `v1 = 1` is < `Cap1`. Otherwise the event is ignored (the UI never sends it). `v = −1` and `v = 0` always apply.
3. **Round 2:** applied only if the item is **liked in Round 1 at that moment**. Otherwise ignored.
4. **Round 3:** `v = 1` is applied only if the item **survives** at that moment (below) and fewer than `Cap3` surviving items have `v3 = 1`. `−1` and `0` apply to survivors only.

Derived:
- **liked1** = `v1 = 1`.
- **survives** (goes to Round 3) = liked1 ∧ `v2 ≠ −1`. Round 2 starts with everything in: you cut, not keep (§12 Q1).
- **picked3** = survives ∧ `v3 = 1`. This is evaluated on the final state, so un-liking a photo in Round 1 later drops it from Round 3 without deleting the Round 3 event. Liking it again brings it back.
- **Counts** shown everywhere use the derived values, never raw events.

**Undo** pops the last event (Ctrl+Z). **Redo** (Ctrl+Shift+Z) re-pushes from an in-memory stack that a new vote clears. Redo isn't saved.

**Shared vectors:** `core/testdata/picks-rounds.json`, written by Go (`go test ./modules/picks -run TestWriteRoundsVectors -update`): about 30 cases of `{items, cap1, cap3, events}` → `{liked1, survives, picked3, counts}`, including cap overflow, votes on ineligible items, un-like after Round 3, and clears. Vitest reads the same file.

### 3.3 Going back

- Changing Round 1 after Round 2 or 3: new likes join their set in Round 2 as "in". Un-liked photos leave Round 2 and Round 3 (their later events stay in the log and come back if re-liked).
- Changing Round 2 after Round 3: a cut photo leaves Round 3. An un-cut one returns, with its old Round 3 vote if it had one.
- If going back pushes Round 3 likes over Cap3 (re-liked photos coming back), the replay rule keeps the earliest Cap3 by event order. The strip shows "20 / 20" and the photos that didn't fit read "liked before, over the cap".
- After **Finish**, any change sets `Finished = 0` and the strip says "Changed since you finished. Finish again to update your picks."

### 3.4 Sets

- A **set** is a setup from the analysis (`Doc.Setups`, `Item.Setup`). Its **key** is the setup's `ID`. Pictures with `Setup = −1` form the set "Not grouped" (key −1).
- **Before the analysis has grouped anything** (`Doc.Analyzed == 0`): Round 2 shows "Grouping your photos… (it takes about a minute for 1,300)" with the analysis job's progress, and "Use plain chunks" as an escape. That falls back to **chunks** of 30 photos in shooting order, named "Photos 1–30", with keys `-1000 - n`. If the analysis failed, chunks are used without asking. The report labels chunks as such.
- Set order everywhere is shooting order (the set's first item index).
- **Regroup** (existing) clears `Visited2`. Votes are per item, so they survive regrouping.

### 3.5 Picture sizes

The wall needs every photo's aspect before it loads any pixels. `Item.W/H` are filled by the analysis. When Rounds starts and any item has `W == 0`, the UI calls the new `PicksService.FillSizes(id)`. It reads headers with `imaging.Size` (EXIF orientation applied, `par.CPUHalf()`), saves, and returns the doc. Until it returns, unknown photos lay out as 3:2 landscape. A photo whose real aspect differs re-flows only its own row, and only if it's below the viewport (no jump on screen).

---

## 4. Screens

### 4.1 The wall (shared by every round)

- **Layout: justified rows.** Photos keep their aspect. A row is filled until its natural width at the target row height `h` exceeds the wall width, then scaled to exactly the width (with a ≤ 1 px rounding error absorbed by the last photo). Gap 2 px, no padding at the edges. The **last row** stays at `h`, left-aligned. A single photo wider than the wall at `h` is a row by itself, scaled to fit.
- **Size = rows per screen `k`** (1..8). `h = (viewportH − (k − 1)·gap) / k`. Changing `k` keeps the photo under the screen's centre in place.
  - **Default** `k = clamp(round(viewportH / 240), 2, 6)`: 3 at 720 px, 3 at 600, 5 at 1200, 6 at 1440.
  - **Fit** (Rounds 2 and 3): the smallest `k` ≤ 8 at which every photo shown fits on one screen, so they're as big as possible. If none fits, the default `k` with scrolling.
  - Changing size: `−` / `=` keys, Ctrl+wheel, or the strip's − / + buttons. It's remembered per session per round (module state). Choosing a size in Rounds 2 and 3 turns Fit off until you press **Fit** again.
- **Virtualised:** only rows within the viewport ± 1.5 screens are in the DOM. At 1,300 photos the DOM holds ≤ 200 tiles at any size.
- **Pixels:** `lib/thumbs.ts` (`loadThumb`, the shared queue and LRU) at a **tier**: the smallest of 384, 640, 960, 1280, 1600 that is ≥ the tile's long side × devicePixelRatio. All tiles of a wall use one tier, so the cache is shared and scrolling back is instant. Changing size changes the tier only when it changes. Until then the old tier shows, upscaled.
- **Warm-up:** when a round opens, the UI calls `PicksService.WarmThumbs(id, tier, order)`. A Go goroutine builds the disk-cached thumbnails in wall order (`par.CPUHalf()`, cancelled by the next call or by closing the session), so the screens ahead are ready before you get there. On screen, the visible tiles come first through the normal queue, and the next 2 screens are prefetched at low priority.
- **Tiles** have no captions. The camera name (`DSC09967`) is in the tooltip and in the strip while you hover.
- **The halves:**
  - While the pointer is over a tile, its half shows a faint wash (left: `--ok` at 18 % with a heart; right: `--danger` at 18 % with an ✕), so it's always obvious what a click will do.
  - **Click left** = like. **Click right** = dislike. Clicking the half that's already on clears it.
  - A **liked** tile gets a 3 px `--ok` inner border and a small heart in the top-left corner.
  - A **disliked** tile dims to 35 % with an ✕ in the top-right corner. It stays in place, so the layout never jumps.
  - In Round 2 the words are **keep** (left) and **cut** (right), and a cut tile dims the same way.
- **Peek:** **hold Space** (or hold the middle mouse button) over a tile to see it at full window size, fit to the screen, with the same halves still clickable. Release to return. **Shift+Space** toggles peek on, so you can step with ← / → inside it.
- **Keyboard:**
  - Arrows move a focus ring (roving tabindex; the wall scrolls to keep it in view). **A** like/keep, **D** dislike/cut, **S** clear, all on the hovered tile, else the focused one.
  - **PageDown / PageUp** scroll one screen minus one row.
  - **Ctrl+Z / Ctrl+Shift+Z** undo and redo. **Esc** leaves peek, then leaves Rounds.
  - **Enter:** next set in Round 2, otherwise the strip's main button.
  - Every tile has an `aria-label` ("DSC09967, liked") and `aria-pressed`. The halves are two buttons inside the tile for assistive tech.
- **Set markers:** in Rounds 1 and 3 the wall is continuous in shooting order, with no breaks, so no space is wasted. The first photo of each set has a 3 px accent bar on its left edge, and the strip names the set at the top of the screen ("Setup 7"). There are no gaps between sets.

### 4.2 The strip

One 32 px line above the wall: the only chrome in Rounds.

`[1 Sweep] [2 Sets] [3 Final] [Report]   ·   Setup 7 · DSC09967   ·   ♥ 132 / 400   ·   seen 640 of 1,284   ·   [−] [+] [Fit]   [↶]   [Next round →]   [✕]`

- **Counters per round:**
  - Round 1: `♥ liked / Cap1` and `seen n of N`.
  - Round 2: `Set 7 of 31 · ♥ 12 here · 9 going on · 143 going on in all`.
  - Round 3: `♥ picked / Cap3 · 143 in the final`.
- The like counter turns `--warn` at 90 % of the cap and `--danger` at the cap.
- **At the cap:** a left click on an un-liked tile flashes the counter, shakes the tile once (reduced-motion: no shake) and shows a toast: "400 liked: that's the cap. Unlike one to like this." Nothing else happens.
- **Cap1** can be changed in the strip's "…" menu (a stepper, from the current like count up to N). Cap3 follows the session's Target, which you can change there too.
- The strip collapses its counters at 960 px wide (`toolbar-compact`, "More…" overflow). It never wraps.

### 4.3 Round 1: Sweep

- Every photo, shooting order. You start at the top, or where you left off (`Seen1`, scrolled so that photo is in the top row).
- `Seen1` advances as rows reach the bottom of the screen (saved, debounced).
- **Next round →** works any time you have ≥ 1 like. If `Seen1` < the last photo, it asks first: "You've looked at 640 of 1,284. Go to round 2 anyway? (Unseen photos don't go on.)"

### 4.4 Round 2: Sets

- One set at a time, in shooting order, **skipping sets with no Round 1 likes** (they appear dimmed in the set list).
- The wall shows the set's liked photos with **Fit**, so a set of up to about 20 likes fills the screen with big photos.
- The set's other photos (not liked in Round 1) are **not shown**: you asked to see "the remaining photos from each set". A "Show the rest of this set (18)" link opens them read-only in a peek strip to remind you of context, and liking one there isn't possible (that's Round 1's job, one click away).
- Everything starts **in** (§12 Q1). Cut with the right half or D. Keep (undo a cut) with the left half or A.
- **Navigation:** Enter or "Next set →", Shift+Enter or "← Previous set". The set list (strip: "Set 7 of 31 ▾") lists every set with liked and going-on counts and a ✓ for visited, and jumps.
- **Next round →** any time. If some sets with likes are unvisited: "3 sets you haven't looked at go on with all their likes (24 photos). Go to the final?"

### 4.5 Round 3: Final

- Every survivor on one wall, shooting order, with **Fit** (about 140 photos at 1180×720 fit at k = 6–8; more scroll).
- Like/dislike as in Round 1, with the cap at Cap3 (20).
- **Finish** (the strip's main button; enabled at ≥ 1 like): confirms if fewer than Cap3 are liked ("14 picks, not 20. Finish anyway?"). Then it calls `PicksService.FinishRounds(id)`:
  - the picked3 items become `StatePicked`;
  - items that were `StatePicked` before and aren't picked3 become `StateNone` (the dialog says how many: "Replaces your 6 earlier picks");
  - `Doc.Order`: the picks move to the top in the order you liked them in Round 3, and the rest keep their relative order;
  - it sets `Finished` and opens the Report.

  Exports (picks.txt, sheet, copies) and the pipeline's "Ask me" step then work exactly as today.

### 4.6 Report

Reachable from the strip at any time. Before Finish it reports on what's there so far, and says so in the headline.

- **Headline:** "You picked 20 from 1,284 in 3 rounds: 388 liked in round 1, 143 went on to the final. 1 h 12 min of deciding."
- **Timeline of the shoot:** one bar per set in shooting order. Bar height = Round 1 like rate. A dot on top shows that set's final picks, sized by count. Hover gives the numbers. Bars use `--accent`; picks dots use `--ok`; all colours come from tokens and both themes work.
- **Sets table, liked most first:**
  - Columns: Set · photos (`DSC09931–DSC09977`) · liked (rate) · went on · picks · a strip of up to 6 thumbnails (picks first, then went on, then liked).
  - The sort can switch to like rate, picks or shooting order.
  - Click a row to see that set's photos on a read-only wall with their marks.
- **"Liked most" score:** `picks × 9 + went-on × 3 + liked`. Ties break on like rate, then shooting order. The table says so in a tooltip.
- **Findings,** plain sentences, each only when its condition holds, at most 6, in this order:
  1. Favourite set: "Setup 12 is your favourite: 6 of your 20 picks, and you liked 31 of its 44."
  2. Concentration: "14 of your 20 picks come from 3 sets (12, 4 and 19)." Only if the top 3 sets hold ≥ 50 % of picks.
  3. Loved but left out: sets with like rate ≥ 2 × the overall rate and 0 picks (≤ 2 named).
  4. Skipped: "9 sets got no likes at all (Setup 2, 3, 27…)" (≤ 3 named).
  5. Shoot arc: Round 1 like rate in the first third of the shoot's photos vs the last third, when one is ≥ 1.5 × the other ("You liked the end of the shoot most: 41 % vs 18 %").
  6. Pace: "Round 1 took 2.1 s a photo (median); the final took 9 s."
- **Timings** come from event `T`: the active time sums gaps between consecutive events, with gaps > 2 min counted as 2 min.
- **Actions:**
  - **Save report** runs the export job (`ExportOptions.Report`) and writes `<library>/Picks/<folder>/Report <YYYY-MM-DD>.md` and `.csv` (one row per set with every number). The result appears with the kit's `ResultRow` (Reveal, Open, Save a copy, Send to).
  - **Copy** puts the same Markdown on the clipboard.
  - **Export picks…** opens the existing export.
- **Go computes it all** (§5). The UI renders `FunnelReport` and never recomputes numbers, so the screen, the Markdown and the CSV can't disagree.

---

## 5. Go (`modules/picks`)

- `rounds.go`:
  - `type FunnelState struct { Liked1, Survives, Picked3 []bool; Count1, Count2, Count3 int }`;
  - `func ReplayFunnel(d *Doc) FunnelState` (§3.2);
  - `func (f *Funnel) normalize(n int)` (drop bad events, clamp caps, `Round`/`Reached` into range, `Visited2` deduped). It's called from `Normalize`.
- `report.go`:
  ```go
  type FunnelReport struct {
  	Total, Liked1, Survived, Picked, Target, Cap1 int
  	Finished bool
  	ActiveMs, Round1MedianMs, Round3MedianMs int64
  	Sets     []SetReport // shooting order
  	Ranked   []int       // indexes into Sets, liked most first
  	Findings []string
  	Chunks   bool        // sets are plain chunks, not setups
  }
  type SetReport struct {
  	Key         int
  	Name        string
  	First, Last string  // camera names of the set's first and last photo
  	Size, Liked, Survived, Picked int
  	LikeRate    float64 // Liked / Size
  	Score       float64
  	Thumbs      []int   // ≤ 6 item indexes (picks, then survived, then liked)
  }
  func BuildReport(d *Doc) FunnelReport
  func (r FunnelReport) Markdown(sessionName string) string
  func (r FunnelReport) CSV() []byte
  ```
- `service.go` adds:
  - `FillSizes(id) (Doc, error)`;
  - `WarmThumbs(id string, maxDim int, order []int) error` (returns at once; one warm-up per session at a time; the newest replaces the older);
  - `FinishRounds(id) (Doc, error)` (§4.5, using the saved doc; refuses with a `ValidationError` if Funnel is nil or there are 0 picks);
  - `RoundsReport(id) (FunnelReport, error)`;
  - `ReportMarkdown(id) (string, error)`.
- `ExportOptions` gains `Report bool` (the report files). `Validate` accepts it as the only thing chosen.
- `Regroup` clears `Funnel.Visited2`.
- **Tests:** replay table tests and the vectors writer; normalize repairs; report numbers on a hand-made doc (sets, chunks, ungrouped); findings conditions one by one (present and absent); Markdown golden; CSV columns; FinishRounds state/order changes; FillSizes on generated JPEGs in `t.TempDir()` (with an EXIF-rotated one); WarmThumbs cancellation.

---

## 6. Frontend

Each package's files:

- `tools/picks/rounds.ts`: `replayRounds(doc)` (§3.2, vectors test), `vote(doc, r, i, v, nowMs)`, `undoVote`, `setsOf(doc)` (§3.4, with chunks), `roundItems(doc, round, setKey?)`, `defaultRows(viewportH)` and `fitRows(...)`.
- `tools/picks/wall/layout.ts`: `justify(aspects: number[], width: number, rowH: number, gap: number): Row[]` (`Row = {top, height, items: {index, left, width}[]}`), `visibleRange(rows, scrollTop, viewportH, overscan)`, `tierFor(longSide, dpr)`, `anchorAfterResize(...)`. Pure and table-tested: exact widths, aspect kept within 0.5 px, the last row, a lone wide photo, and 1,300 items laid out in < 5 ms.
- `tools/picks/wall/Wall.tsx` (+ `Wall.module.css`): the virtualised wall with halves, peek, keyboard focus and set markers. It takes `items`, `marks`, `onVote`, `size` and `mode: "like" | "keep"`.
- `tools/picks/rounds/RoundsScreen.tsx`, `Strip.tsx`, `SetList.tsx`, `Peek.tsx` (reuse or extend `../Peek.tsx` if it fits), `Report.tsx` (+ `Report.module.css`, the timeline as inline SVG).
- `store.ts`:
  - `Mode` gains `"rounds"`;
  - actions `startRounds()`, `roundsVote(r, i, v)`, `roundsUndo/Redo`, `setRound(n)`, `setRoundsCap1(n)`, `finishRounds()`;
  - key map for mode `rounds` (§4.1), which takes precedence over the global keys while it's on, and the global **W**;
  - saving is debounced (the existing session save) and flushed on leave and on pop-out (`useBeforePopOut`).
- `StageSwitch.tsx` renders `RoundsScreen` for mode `rounds`. `Bar.tsx` gets the Rounds button. `Start.tsx`/`actions.ts` open Rounds after creating a session.
- **Studio mode:** `RoundsScreen` calls `useUI().setStudio(true)` on mount and restores the previous value on unmount.
- Bindings: the architect regenerates them after W0. `lib/api.ts` re-exports `Funnel`, `FunnelEvent`, `FunnelReport` and `SetReport`.

---

## 7. Errors and edge cases

- **Save fails** (disk full): the existing session-save error toast. Votes stay in memory and the next save retries. Leaving Rounds with unsaved votes flushes first and warns if that fails.
- **Missing photo files:** the tile shows a hatched placeholder ("File not found") and can't be voted on. The report counts it in its set's size.
- **Pop-out:** the wall works in a pop-out window (replica rules: replicas don't save; votes are forwarded to the host over the store bridge).
- **Target changed mid-Rounds:** Cap3 = the new Target. If more are liked than the new cap, the earliest by event order stay (§3.3).
- **Sessions over 1,300:** the limits are `MaxItems` (as today). The layout and virtualisation are sized for 5,000.

---

## 8. Performance budgets (Windows dev box, 1,300-photo synthetic session)

| What | Budget |
|---|---|
| Vote click → tile updated | ≤ 16 ms (one frame) |
| Scroll | 60 fps, no long tasks > 50 ms while scrolling |
| Thumbnails on screen after a jump (cold disk cache) | ≤ 1.5 s at tier 640; after warm-up ≤ 150 ms |
| Warm-up of 1,300 at tier 640 | ≤ 90 s, in the background, UI unaffected |
| Layout of 1,300 | ≤ 5 ms |
| Report build | ≤ 50 ms |

---

## 9. Tests and QA

- **Unit:** as listed in §5 and §6; the rounds vectors shared by Go and vitest; Wall interaction tests (halves by click position, cap refusal, clear by re-click, keys, peek, aria); Strip counters; Report rendering from a fixture report; `architecture.test.ts` unchanged (no tool imports).
- **Fixture generator:** `go run ./modules/picks/fixture/gen <dir> [-n 1300] [-sets 32]` writes synthetic JPEGs (3:2 and 2:3, with EXIF orientation on some) in sets with a colour theme and a big number per photo, so sets are visible and the analysis groups them. Output goes into `.dev/` only. **Never the user's shoot.**
- **Sandbox QA** (dev build, sandbox env vars, CDP harness `.dev/p10-qa/cdp.mjs`):
  - a 1,300-photo session through all three rounds at 1180×720 and 960×600, light and dark;
  - screenshots of each round and the report into `.dev/p27-qa/`;
  - scroll fps and click latency measured with `Performance` traces;
  - Finish then Export picks;
  - the report's Save and Copy.

## 10. Acceptance criteria

1. A new 1,300-photo session opens on the Round 1 wall in Studio mode. At 1180×720 it shows 3 rows by default, and −/+ go from 1 to 8 rows. Photos are never cropped and the rows are exactly the window's width.
2. Left half likes, right half dislikes, a re-click clears, and A/D/S do the same. The 401st like is refused with the toast. Undo/redo work. Nothing on screen jumps.
3. Round 2 shows each set's likes alone and as big as fit. Cuts work. Sets without likes are skipped. The set list jumps.
4. Round 3 shows every survivor and caps likes at the session's Target (20). Finish makes exactly those the picks, replaces earlier picks after saying so, and puts them at the top of your order.
5. Going back and changing Round 1 or 2 updates later rounds as §3.3 says. Go and vitest agree on every vector.
6. The Report ranks sets by the score, shows the timeline and the findings whose conditions hold, and saves `.md` + `.csv` into the Library (`ResultRow` with Reveal/Open/Save a copy). Copy gives the same Markdown.
7. Every budget in §8 holds.
8. The other Picks modes still work on the same session. Exports and the "Proofs to picks" template are unchanged.
9. 960 × 600 and both themes pass the polish rules: the strip never wraps, and there are no scrollbars except the wall's own.
10. `go build/vet/test`, `gofmt -l`, `npm run check` pass. The only failure allowed is the known GradeView one.

---

## 11. Work packages

| WP | Owner | Depends on | Files |
|---|---|---|---|
| **W0** foundation | architect | none | `document.go` types (§3.1) + `normalize` stub; `rounds.go`/`report.go` signatures with stub bodies; service method stubs; bindings; `lib/api.ts`; `tools/picks/rounds.ts` and `wall/layout.ts` exported signatures (stubs throwing "not built"); `Mode` `"rounds"`; the `core/testdata/picks-rounds.json` schema with 3 cases; `docs/specs/phase-26.md` archive; CLAUDE.md "Picks Rounds" section |
| **W1** Go | builder | W0 | `modules/picks/rounds.go`, `report.go`, `service.go` (the new methods only), `options.go`/`export.go` (Report), `group.go` (Regroup clears Visited2), `modules/picks/fixture/gen/`, the vectors writer, tests |
| **W2** wall engine | builder | W0 | `tools/picks/rounds.ts`, `tools/picks/wall/layout.ts`, their tests (vectors) |
| **W3** UI | builder | W0 (W2 for real behaviour; codes against the frozen signatures) | `tools/picks/wall/Wall.tsx` + css, `tools/picks/rounds/**`, `store.ts` (rounds slice and keys), `StageSwitch.tsx`, `Bar.tsx`, `Start.tsx`, `actions.ts`, their tests |
| **QA** | architect | all | sandbox QA §9, fixes, DECISIONS, summary |

W1, W2 and W3 run in parallel after W0. W3's tests use small fixture docs and mock the service.

---

## 12. Questions for you (proposed answers in bold; edit if you disagree)

- **Q1. Round 2 default:** a liked photo starts as **going on, and you cut**. The alternative is starting out and clicking the ones that go on. Cutting is fewer clicks when most of your Round 1 likes are good.
- **Q2. Round 2 shows only the set's likes:** **yes**, with a read-only "show the rest" for context. You said "the remaining photos from each set".
- **Q3. The older modes** (narrow, This or this?, elimination): **keep them for now**, reachable from the bar. If Rounds replaces them in practice, a later clean-up can retire them.
- **Q4. Dislike in Rounds 1 and 3** only marks "seen, no" (it dims the photo and feeds the report). Not voting at all has the same effect on the funnel. **Keep it**, because it's what lets you sweep with both halves.
- **Q5. Finish replaces earlier picks** (made in other modes) **after a confirmation that says how many**. The alternative is adding to them.

---

## 13. Amendment (2026-12-12, after you saw it): mass operations

Your words: "show me as many at once as possible, as large as possible … We look at the whole list or as much of it as we can, and we mass operate. Let. Me. Mass. Operate."

Every round's wall gets **mass operations**, on top of the one-click halves. Each one is **one undo step**.

- **Drag to paint.** Press on a photo's half and keep the button down. Every photo the pointer crosses gets the same mark: like/dislike, or keep/cut in Round 2. Going back over a photo during the same drag doesn't toggle it. Release to stop. Dragging near the top or bottom edge auto-scrolls. Starting on a photo that's already marked with that half paints "clear" instead.
- **Shift+click a range.** Every photo between the last photo you marked and the one you shift-click, in wall order, gets the mark of the half you shift-clicked.
- **The whole screen.** **Shift+A** likes (keeps), **Shift+D** dislikes (cuts) and **Shift+S** clears every photo at least half on screen. The strip's "…" menu has the same three, labelled "Like everything on screen" and so on. In Round 2, "Keep all" and "Cut all" act on the whole set.
- **Caps hold:** a mass like that would pass the cap likes photos in wall order up to the cap. The cap toast then says how many didn't fit ("Liked 37; 12 more would pass 400").
- **Denser by default, denser allowed:** the default is `clamp(round(viewportH / 180), 3, 10)` rows per screen (4 at 720 px, 6 at 1080, 8 at 1440), and −/+ go up to **12** rows.
- **The wall is where Picks opens.** Every session opens in Rounds at its round, finished ones on the Report, unless you were in another mode when you last left that session. The one-photo loupe is never the first thing you see.
- **Data:** `FunnelEvent` gains `B int \`json:"b,omitempty"\``, a batch number (0 = a single vote). Undo pops the last event and every event before it with the same non-zero `B`, and redo restores the whole batch. The replay ignores `B`, so the vectors don't change.

## 14. Amendment (2026-12-12): Round 1 keeps up to two thirds

Your words: "raise the picks in round one to be 2/3 of the set". Round 1's like cap (Cap1) defaults to **two thirds of the session's photos, rounded up** (867 of 1,300) instead of 400. `FunnelVersion` is 2. A version 1 funnel still at the old default of 400 is raised to two thirds when it loads; a cap you set yourself is kept. You can still change the cap in the strip's Limits.

## 15. Amendment (2026-12-13): two set rounds, "good enough" then "flaws"

Your words: "split phase 2 sets into picking which move on, and then another set round eliminating. I find that the order of analysis matters. Good enough, then find flaws and be critical."

Rounds become four, then the Report:

```
Round 1  Sweep        all N photos                                   left = like, right = dislike   likes ≤ Cap1 (two thirds)
Round 2  Good enough  one set at a time, the set's Round 1 likes      left = good enough, right = not   only "good enough" goes on
Round 3  Flaws        one set at a time, the set's good-enough photos  everything starts in; right = cut, left = keep
Round 4  Final        every survivor on one wall                       likes ≤ Target (Cap4)
Report   (screen 5)
```

- **Round 2 picks, it doesn't cut.** A photo goes on only when you mark it good enough (left half, A, drag, Shift+click, Shift+A = the whole set). Unmarked photos don't go on. A right-half "not" is an explicit no (dimmed). Tile words: **good** (left) and **not** (right).
- **Round 3 is the critical pass** (the old Round 2): the set's good-enough photos fill the screen with Fit, everything starts in, you **cut** the flawed ones (right half, D, drag, Shift+D = the whole set). Tile words: **keep** and **cut**.
- **Navigation** in rounds 2 and 3 is the old Round 2's: Enter / Shift+Enter, "Next set →", the set list (each round skips sets with nothing to show: Round 2 sets without Round 1 likes, Round 3 sets without good-enough photos). "Show the rest of this set (n)" peeks at the set's photos not on screen, read-only.
- **The set you're on is saved** (`Funnel.Set2`, `Funnel.Set3`, the set key; absent = the first set with something to show), so quitting Toolbox comes back to the same set.
- **Leaving Round 2** (Next round →) asks when anything in a set with likes is unanswered: "41 photos in 6 sets have no answer yet. They don't go on. Go to Flaws?" Leaving Round 3 asks as the old Round 2 did: "3 sets you haven't looked at go on with all their photos (24). Go to the final?"
- **Strip:** `1 Sweep · 2 Good enough · 3 Flaws · 4 Final · Report`. Counters: Round 2 `Set 7 of 31 · 12 here · 9 good enough · 210 good enough in all`; Round 3 `Set 7 of 24 · 9 here · 2 cut · 143 going to the final`; Round 4 as the old Round 3.

### 15.1 Data (FunnelVersion 3)

```go
type Funnel struct {
	Version  int           `json:"version"`  // 3
	Started  int64         `json:"started"`
	Cap1     int           `json:"cap1"`
	Cap4     int           `json:"cap4"`     // the final's like cap (= Doc.Target); was cap3
	Round    int           `json:"round"`    // 1..4; 5 = Report
	Reached  int           `json:"reached"`  // 1..5
	Seen1    int           `json:"seen1"`
	Visited2 []int         `json:"visited2"` // set keys opened in Round 2; cleared by Regroup
	Visited3 []int         `json:"visited3"` // set keys opened in Round 3; cleared by Regroup
	Set2     *int          `json:"set2,omitempty"` // the set on screen in Round 2 (key); nil = the first with likes
	Set3     *int          `json:"set3,omitempty"` // the same for Round 3
	Events   []FunnelEvent `json:"events"`   // R is 1..4
	Finished int64         `json:"finished"`
}
type FunnelState struct {
	V1, V2, V3, V4 []int
	Liked1   []bool // v1 = 1
	Good2    []bool // liked1 ∧ v2 = 1            (goes to Round 3)
	Survives []bool // good2 ∧ v3 ≠ −1            (goes to the final)
	Picked   []bool // survives ∧ v4 = 1          (after the over-cap trim)
	Count1, Count2, Count3, Count4 int // liked1, good2, survives, picked
}
```

**Replay:** Round 1 as before. Round 2 events apply only to items liked1 at that moment; Round 3 only to items good2 at that moment; Round 4 as the old Round 3 (survivors only, likes capped at Cap4, the same over-cap trim keeping the earliest by their latest like event). In TS: `RoundNo = 1|2|3|4`, `Screen = 1..5`, `FunnelState` gets `v4`, `good2`, `picked` (replacing `picked3`), `count4`; `FUNNEL_VERSION = 3`; `cap4`. The shared vectors (`core/testdata/picks-rounds.json`) are regenerated.

**Migration (Go `normalize`, version < 3; your session is the reason it exists):**
- Old Round 2 events (cuts and keeps) become Round 3 events; old Round 3 events become Round 4. Your Round 1 votes don't change.
- `Round`/`Reached`: 4 → 5, 3 → 4; 2 stays 2 (Good enough). `Visited2` stays; `Visited3` starts empty. `cap3` is dropped (Cap4 comes from Target).
- A funnel that had **passed** the old Round 2 (`Reached ≥ 3`) gets one synthetic batch of Round 2 "good enough" votes, inserted before the first non-Round-1 event, for every photo liked in Round 1 at that point (plus one right after each later Round 1 like), so everything that went on still goes on.
- A funnel **in** the old Round 2 keeps its position: sets before the one on screen were already judged under the old rule (everything not cut went on), so they get the same synthetic "good enough" batch. Only the person can say which set is on screen (it wasn't saved before version 3), so for your session it's done once, by hand, after a backup (DECISIONS 2026-12-13).

### 15.2 Report

- Per set: `liked`, `good` (good enough), `survived` (went to the final), `picked`. Score: `picks × 9 + final × 3 + good enough × 2 + liked`; ranking stays picks first, then score, then like rate.
- Headline: "You picked 20 from 1,284 in 4 rounds: 767 liked in round 1, 210 good enough, 143 went on to the final."
- A new finding after the shoot arc: "Flaws cut 67 of your 210 good-enough photos (32 %); hardest on Setup 7 (9 of 12)." (only with ≥ 1 cut; the hardest set needs ≥ 3 good-enough photos). At most 7 findings.
- Pace reads round 1 and round 4 ("the final"). Markdown and CSV gain the good-enough column (`good_enough`).

## 16. Amendment (2026-12-13): your picks' names and folders you might want

Your words: "make the report include the 20 names in a copy-paste box and a parent folder with the 20 photos in a child [folder], but also different photo collections in folders that I might want anyway based on how i engaged with the pick activity."

- **Names box:** the Report shows the final picks' names (camera names, e.g. `DSC09967.ARW`, else the file name), one per line, in the order you picked them, in a read-only box with **Copy names**. `FunnelReport.Picks` (Go). Before Finish it shows the final's current likes. The Markdown report ends with the same list in a `text` block.
- **Make folders** (Report action; export job with `ExportOptions{Report, Collections}`): one parent folder `<library>/Picks/<session>/` with the report (`.md`, `.csv`), `About these folders.txt` (what each folder is, with counts, then the names) and child folders of **copies** (originals untouched; files named by camera name). Empty folders are left out. Tiers 1–5 don't overlap; 6–8 cut across them:
  1. `1 Picks`: the final picks.
  2. `2 Close calls`: in the final, liked at some point, then let go.
  3. `3 Finalists`: made the final, not picked.
  4. `4 Cut for flaws`: good enough, then cut in Flaws.
  5. `5 Liked in the sweep`: liked in round 1, not marked good enough.
  6. `6 Second thoughts`: photos liked in round 1 whose mark you changed or took back at least once, in any round.
  7. `7 Best of each set`: per set with any like, the photo in the highest tier (earliest first).
  8. `8 Favourite set - <name>`: everything you liked in the report's first set.
- `FunnelReport.Collections` (`folder`, `about`, `count`) lets the Report show what "Make folders" will write before it runs. `ExportResult.Collections` lists the folders written (`name`, `folder`, `count`); the Report shows the parent with the kit's `ResultRow` (Reveal, Open, Save a copy) and each child folder with its count.
- The folders need Rounds (a funnel), not picks: they work before Finish.

## 17. Amendment (2026-12-13): super likes and turning photos

- **Super like** is the far-left strip of every photo on a Rounds wall (22 % of its width; the like half keeps the next 28 %, the dislike half the right 50 %), or **Q** on the hovered/focused photo. It is a like with a blue star (event `s: 1`, only on `v: 1`). In Flaws it is a keep with a star. Again on a super liked photo leaves a plain like; the like half on it does the same. Drag and Shift+click from the strip super like many at once (one batch, one Ctrl+Z).
- **The star** shows top left on the wall (the heart moves beside it) in the round it was given and every round after; the peek shows it too. A later dislike, clear or plain like in the same round takes it off; caps count it as a like. `FunnelState.Super[r-1]` (Go) / `stars[r-1]` (TS), shared vectors.
- **Make folders** adds "9 Super likes": every photo liked in round 1 with a star from any round.
- **Turning** a photo: hover the middle of its top edge for ↺ ↻ (or **R** / **Shift+R** on the hovered photo). `Item.Rot` (0/90/180/270, clockwise, `omitempty`) turns it on the wall, in the peek and in the report's thumbnails; the wall lays it out on its side without scrolling. The file is never changed and copies stay as shot.
