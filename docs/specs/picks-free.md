# Picks — rank freely, label anything, look closer, upscale the picks

Status: approved by the request of 2026-12-02 (no review stop; see CLAUDE.md "Autonomy").

The user's words: *"let me freely rank at all points! this is too restrictive and ensures the process is slow. let the user move stuff around and freely annotate something as a pick, a favorite, whatever, AND see the image in the greatest detail. also for all picks, should be able to run upscale on everything."*

## 0. Interpretation

"This or this?" and Elimination are guided paths: they decide what the user sees next and only accept the answer they ask for. That is slow when the user already knows. This phase adds freedom **everywhere, at every point**, without taking the guided paths away:

1. **Your order.** One order of every picture, best first, that the user changes by **moving pictures** anywhere: dragging cards or using keys. They can do this in the new **Lineup** screen, in every elimination heat, and from the inspector. The exports list picks in it.
2. **Mark anything, anywhere.** Pick, Reject, **Favorite** (a heart) and the user's **own labels** ("For the album", "Print") can be set on any picture shown, in every mode: the loupe, the grid, compare, narrow, This or this?, elimination heats, the final, Lineup and the inspector. Marks never wait for the guided path's turn.
3. **Look closer.** Any picture opens in the **inspector**: the original at full resolution, from fit up to 1600 %, with true pixels above 200 %, pan, a navigator, and arrows to walk the pictures of the screen it came from.
4. **Upscale the picks.** One button opens the Upscaler inside Picks with all picks (or the favourites, or a label, or what Lineup shows) loaded in your order. The Upscaler's own view sets the model and scale and runs the batch. The results land in the Library under Upscaled, as any upscale does.

Non-goals: editing pictures; a free-form canvas (pictures placed anywhere in 2-D); changing how "This or this?" searches (its `Rank` stays as it is; your order is separate, see §2); syncing labels into files (XMP).

## 1. Document (Go: done in the foundation)

`modules/picks/document.go`:

- `Doc.Order []int` (`order,omitempty`): your order. Empty means not arranged yet. `Normalize` repairs it into a permutation of the items (drops indexes that are out of range or repeated, then appends the missing pictures in shooting order). `Validate` refuses a non-permutation.
- `Doc.Labels []Label` (`labels,omitempty`): the session's own labels. `Label{ID, Name, Color}`. ID is `[a-z0-9-]{1,24}`, never `"fav"`. Name is 1..32 runes. Color is one of `LabelColors` (`red orange yellow green teal blue purple pink gray`). At most `MaxLabels` = 9.
- `Item.Labels []string` (`labels,omitempty`): label ids on the picture. `"fav"` (`LabelFav`) is the built-in Favorite. `Normalize` drops unknown ids and repeats.
- `PickedInOrder` follows `Order` when it is set; otherwise it keeps the old behaviour (ranking, then input order).
- `picks.csv` gains a last column, `labels`: the label names joined with `"; "`, with Favorite first.
- `Descriptor.Parts = ["upscaler"]`.

TS (`logic.ts`): `Doc.order?: number[]`, `Doc.labels?: Label[]`, `Item.labels?: string[]`. `normalizeDoc` fills them with `[]`. Code reads them with `?? []`, because test fixtures may omit them.

## 2. Your order (`order.ts`: done in the foundation)

- `effectiveOrder(doc)` returns the order of every picture, best first, from the first of these that applies:
  - `doc.order` (repaired);
  - with no order of the user's own: `rank.ranked`, then each `rank.inGroup` list;
  - then the remaining pictures in shooting order.

  It is cached per document object. `placeOf`, `sortByOrder` and `hasOwnOrder` read it.
- **Moves** return a new document with `order` set to the whole permutation; the first move materialises the derived order:
  - `moveItems(doc, items, before | null)` keeps the moved pictures' relative order;
  - `moveBy(doc, items, ±1, within)` moves one place among the pictures on screen;
  - `moveToEdge(doc, items, "top" | "bottom", within)`;
  - `moveToPlace(doc, items, place, within)`.
- `clearOrder(doc)` ("Use the ranking's order", or "Back to shooting order" when there is no ranking) empties `order`.
- **The ranking keeps going separately.** Once the user has moved a picture, more "This or this?" answers don't move pictures in your order. Lineup shows the line "Your order differs from the ranking · Use the ranking's order" when a ranking exists and `hasOwnOrder` is true. Recorded in DECISIONS.

## 3. Labels (`labels.ts`, tokens: done in the foundation)

- **Labels:** `FAV`, `FAVORITE`, `labelsOf(doc)` (Favorite first), `hasLabel`, `isFavorite`, `withLabel`.
- **Changing them:** `setLabel`, `toggleLabel`, `addLabel` (with `addLabelProblem`, `labelId` and `nextColor`), `editLabel` and `deleteLabel`.
- **Colours:** each `LABEL_COLORS` id maps to the token `var(--label-<color>)` in `styles/tokens.css`, for both themes. A label is shown as a dot in its colour; Favorite is the `heart` icon in `--label-pink`.

## 4. Store (`store.ts`: contract frozen in the foundation; WP-A implements)

The fields and actions are declared, with stubs, under "Free ranking, labels, the inspector". The rules:

- **`hover`**: every card and pane calls `setHover(item)` on pointer enter and `setHover(-1)` on leave. It isn't bridged.
- **`actTarget()`**: `hover` when it is 0 or more. Otherwise it is the mode's focused picture:

  | Mode | Focused picture |
  |---|---|
  | loupe, grid | `cursor` |
  | compare | `compareSet[compareFocus]` |
  | narrow | -1 |
  | rank | `rankQ.item` (the picture being placed); in a round, `roundSel`'s card |
  | elim | `elimShown[elimFocus]` (-1 at the start screen, a break or the result) |
  | lineup | `lineupFocus`, else the first of `lineupItems()` |

  When the inspector is open it acts on `inspect`.
- **`shownList()`**: the pictures the screen shows, in the order the arrows walk them.

  | Mode | Pictures |
  |---|---|
  | loupe | the cursor's setup (`setupOf`) |
  | grid | the cursor's setup |
  | compare | `compareSet` |
  | narrow | `[pair.a, pair.b]` |
  | rank | the question's pictures (`[item, against]`, or the round's cards in `roundOrder`) |
  | elim | `elimShown` |
  | lineup | `lineupItems()` |
- **`togglePick(items)` / `toggleReject(items)`**: if every picture in `items` is already picked (or rejected), they all go to `none`; otherwise they all become picked (or rejected).
  - Ctrl+Z takes it back (`remember` with labels).
  - In mode `elim`, with a heat on screen, picking a card of that heat adds it to `elimKept`, and rejecting removes it. Unpicking leaves `elimKept` alone.
- **`toggleLabelOn`, `addLabel`, `editLabel`, `deleteLabel`**: edits; each records a `MarkUndo`.
  - Changing a label on pictures stores those pictures' previous `labels` in `changes[].labels`.
  - Changing the label list stores the previous `doc.labels` in `labelDefs` (deleting a label also stores the labels of every picture it was on).
- **Moves (`moveItems` … `useRankingOrder`)**: edits; the `MarkUndo` stores the previous `doc.order` (`[]` when it wasn't arranged) in `order`.
- **`undoMark()`**: restores states, labels, `order` and `labelDefs` from the entry, then the cursor and mode as before.
- **Ctrl+Z**:
  - in mode `rank`, Ctrl+Z undoes the last mark or move when that was the last thing done on the rank screen; otherwise it undoes the last answer. Keep a private `lastRankAct: "mark" | "answer"`.
  - in mode `narrow`, Ctrl+Z still undoes the narrow answer.
- **Lineup**:
  - `startLineup(filter?)` sets mode `lineup`, the filter (default `picks` when anything is picked, else `all`), and focus on the first shown picture.
  - `lineupItems()` returns the pictures that match the filter, sorted by your order. It is cached by document and filter. The filters:
    - `picks`: state picked;
    - `all`: everything except rejected;
    - `rejected`: state rejected;
    - `label:<id>`: carries that label.
  - `lineupSelect` and `lineupMoveFocus` keep `lineupFocus` inside the list.
  - The selection is the set of selected pictures. It is cleared when the filter changes.
  - `setLineupSize` snaps to `LINEUP_SIZES` and stores it in localStorage `picks.lineupSize`.
  - Leaving lineup (`setMode`) leaves its state alone.
- **Inspector**:
  - `openInspect(item, list = shownList())` sets `inspect`, `inspectList` and the view `{zoom: 0, cx: .5, cy: .5}`.
  - `inspectStep(±1)` walks the list and wraps at both ends; it resets the view to fit.
  - `closeInspect` sets `inspect` to -1.
  - `setInspectView` clamps zoom to 0 or `[1/64, INSPECT_MAX_ZOOM]`, and cx, cy to 0..1.
- **Elimination, freed**:
  - `elimShown` is `sortByOrder(doc, elimHeat.items)`, recomputed whenever the heat or the document changes. `elimFocus` indexes into `elimShown`, not `elimHeat.items`.
  - `defaultKept(heat, doc?)` also keeps every card of the heat that is picked.
  - `elimChoose` works at any time, mid-heat too (the heat's toggles are dropped).
  - "Go to the final" moves from **F** to **Shift+F**.
  - `applyResult` is unchanged.

### Keys (`handleKey`)

The keys below work in every mode except `start`, the elimination start screen, and while a text field has focus (`useKeys` already skips inputs). With the inspector open, its keys come first.

| Key | Where | Does |
|---|---|---|
| **F** | everywhere | Favorite on/off for the target (Lineup: the selection when the target is in it) |
| **T** | everywhere | Label menu for the target (or the selection) |
| **V** | everywhere | Opens the inspector on the target (closes it when open) |
| **L** | everywhere but narrow | Lineup (pressed in Lineup: back to the loupe on the focused picture) |
| **P / X** | elim, rank, lineup, inspector | Toggle pick / reject on the target (or the selection) |
| **0–5** | elim, lineup, inspector | Stars of the target |
| **[ / ]** | elim (within `elimShown`), lineup (within `lineupItems()`), inspector (within `inspectList`) | Move the target (or the selection) one place earlier / later |
| **{ / }** (Shift+[ ]) | same | Move to the top / bottom of those pictures |
| **#** | lineup | "Move to place…" field |
| **Shift+F** | elim | Go to the final (was F) |

Loupe, grid and compare keep their own P, X, U and Space. Rank keeps its arrows and 1–6. Elim keeps its arrows, Space, Enter, I, O, U, M, Z and Esc.

**Lineup keys:**
- the arrows move focus (±1, ±`lineupCols`), and Shift+arrows extends the selection;
- **Space** opens the inspector;
- **Enter** opens the loupe on the focus;
- **Esc** clears the selection first, then goes back to the loupe;
- **Ctrl+A** selects every shown picture (Ctrl keys pass through as now, so handle `a` with `ctrl`).

**Inspector keys:**
- **← / →** step;
- **Space** toggles fit and 100 % around the pointer point (the component passes the anchor, or uses the centre);
- **+ / =** and **-** zoom by ×1.5 around the centre;
- **P, X, F, T, 0–5, [, ]**;
- **Esc** or **V** closes.

Ctrl+Z works as above. Every other key is unused while the inspector is open, except Ctrl+Z.

## 5. Lineup (`Lineup.tsx`: WP-B)

- **Opening it:** mode `lineup`, from the bar button **Lineup** (icon `list-ordered`, key **L**; `StageSwitch` renders it) and from the Ranking panel's "Open in Lineup".
- **Strip (one line, never wraps; `OneLineBar` or the same measuring):**
  - **Filter chips** with counts: Picks · Favorites · each own label · All · Rejected.
  - **Size control:** S M L XL.
  - **Upscale:** `<UpscalePicks items={lineupItems()} variant="icon" title="Upscale these N" />`.
  - **More:** "Use the ranking's order" or "Back to shooting order" (only with `hasOwnOrder`), "Select all", and "Labels…" (opens the label manager, §7).
  - The line "Your order differs from the ranking" (§2) shows only when it applies.
- **Grid:** a virtualised grid of cards in your order, `lineupSize` px wide, each as tall as its picture's aspect fits in a square cell. Only visible rows plus one on each side are mounted. 5,000 pictures must scroll smoothly.
- **Cards:**
  - the thumbnail (`useLazyThumb(path, size × 2)`);
  - the place number (1-based within the shown list) in the corner;
  - the state mark;
  - a heart if a favourite, label dots, and stars;
  - `CardTools` on hover and focus.
  - A focused card has the focus ring; selected cards are tinted with `--accent-soft`.
- **Mouse:**
  - click selects only that card;
  - Ctrl-click toggles a card in the selection; Shift-click selects a range;
  - double-click opens the inspector.
- **Drag to move:**
  - **Pointer:** pointer down on a card, then a move of 5 px or more starts a drag. It drags the selection when the card is in it, otherwise just the card. The pointer is captured.
  - **While dragging:**
    - a ghost (the thumbnail at half size, with the count when several cards move) follows the pointer;
    - an insertion caret shows between the cards (before the card under the pointer on its left half, after it on its right half);
    - near the top or bottom 48 px, the grid scrolls by itself.
  - **Drop:** `moveItems(dragged, before)`, where `before` is the card the caret precedes, or the shown card after the last one (`null` at the end).
  - **Esc** cancels a drag.
  - **Not** HTML5 drag and drop: that is reserved for file drags (`lib/fileDrag.ts`), and these cards aren't file drag sources.
- **Move to place (#):** a small field "Move to place [n] of N", Enter applies `moveToPlace`, Esc closes.
- **Empty filter:** an `EmptyState` with a short line ("Nothing is picked yet. Pick with P anywhere, or show All.").
- **Bar:**
  - Pick, Reject, Stars and Note are enabled in Lineup and act on `actTarget()`.
  - The filmstrip is hidden (as in the grid).
  - Pick and Reject toggle there (`togglePick([target])`), with no advance.

## 6. The inspector (`Inspector.tsx`, `Inspector.module.css`: WP-C)

- **Placement:** an overlay that fills its offset parent (the stage area; `StageSwitch` wraps the mode's stage in a `position: relative` box and mounts `<Inspector />` and `<LabelMenu />` in it). It shows while `inspect >= 0`, in every mode. It is opaque, with the `--bg-app` background.
- **Loading:** the cached thumbnail (`cachedThumb(path, 1024)`) shows at once; then the original comes from `wholeImageUrl(path)`, and is released on change or unmount. Note that `wholeImageUrl` keeps the file's own bytes, and the webview applies EXIF orientation to an `<img>` and to `drawImage` of an `HTMLImageElement`.
- **Rendering:** a `<canvas>` the size of the box × `devicePixelRatio`, redrawn on view, size or image change (in `requestAnimationFrame`). It draws only the visible source rectangle with `drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh)`. `imageSmoothingEnabled` is false when the zoom is above 2 (true pixels) and true otherwise (`imageSmoothingQuality = "high"`). Never put the full-size picture in the DOM scaled by CSS.
- **View:**
  - **Zoom:** zoom 0 is fit, from which the effective scale is computed. The wheel zooms around the pointer (×1.25 per notch; from fit it starts at the fit scale). Ctrl+wheel isn't special.
  - **Moving around:** dragging pans. Double-click toggles fit and 100 % at the pointer. `setInspectView` is the only state, so the bridged pop-out mirrors it.
  - **Limits:** the pan is clamped so that the picture never leaves the box entirely; when the picture is smaller than the box, it is centred.
- **Chrome** (floating, the `--bg-raised` style, auto-hidden after 2 s without a pointer move, and shown again on a move or a key):
  - **Top line:** the name (`camera || baseName`), "n of N" in `inspectList`, the pixel size (`w × h` when known, else `naturalWidth × naturalHeight`), the place in your order ("#12 in your order"), and a Close button (`x`, Esc).
  - **Bottom line:** Fit, 100 %, a zoom readout ("250 %"), Pick, Reject, Favorite, Labels…, and stars, with the same actions as the keys. Use `components/` buttons with `data-tip` and `kbd`.
  - **Navigator:** at the bottom right when zoomed past fit. It is the thumbnail with the viewport rectangle, and a click or drag in it moves the view.
- **Arrows:** ← and → (keys, plus side buttons on hover) call `inspectStep`. The picture after next is preloaded with `loadThumb(path, 1024)`.
- **Gestures:** pointer events only (a pen or touch pans with one pointer).

## 7. Card tools, the label menu, everywhere (`CardTools.tsx`: WP-B)

- **`<CardTools item group? list? />`** is a small floating toolbar on top of a card, visible while the card is hovered or focused. Its buttons (icon-only, `data-tip` + `kbd`) are:
  - Pick (`check`, P);
  - Favorite (`heart`, F);
  - Reject (`x`, X);
  - Labels (`tag`, T);
  - Look closer (`maximize-2`, V).

  The buttons act on `group` when the card is in it, otherwise on the card, and they show the current state (`aria-pressed`). Clicks on them never reach the card underneath (`stopPropagation`, and no toggle of an elimination card). `heart`, `tag` and `arrow-up-to-line` are registered in the foundation; add any other new lucide icon to `components/Icon.tsx`.
- **`<LabelDots item />`** shows a heart for a favourite and up to 4 colour dots, then "+n". `data-tip` lists the names. It is used on every card and pane caption.
- **`<LabelMenu />`** (mounted once in the stage) opens for `store.labelMenu`. It is a popover anchored on the card of the first picture (`[data-item="<i>"]`), or centred when that card isn't found.
  - **Contents:**
    - a checklist of `labelsOf(doc)` with their colours, where 1–9 (or a click) toggles the nth;
    - a text field "New label…" (Enter adds it with `addLabel(name, undefined, items)`; the problem shows inline);
    - "Edit labels…", which opens the manager.
  - **Closing:** Esc, a click outside, or T.
- **Label manager** (a small dialog): rename, recolour (9 swatches), and delete with a confirmation that names how many pictures carry the label. It is used from the menu and from Lineup's More.
- **Where card tools, `setHover` and dots go:**
  - **Lineup cards.**
  - **The grid (`Stage.tsx` `Grid`):**
    - `Thumb` gets an optional `tools` prop;
    - the thumbnails stay buttons, so `CardTools` renders as a sibling inside a wrapper, never inside the button.
  - **Compare and narrow panes, and the loupe (`ZoomPane`):**
    - `ZoomPane` gets `setHover`, and tools in the corner;
    - the loupe pane shows the tools on hover too;
    - the caption shows `LabelDots`.
  - **This or this? panes and round cards (`ThisOrThis.tsx`).**
  - **Elimination heat cards and final cards (`Elimination.tsx` `HeatCard`):**
    - clicking a card still toggles keep or cut; the tools sit at the card's top edge;
    - cards render in `elimShown` order;
    - drag to move as in Lineup (the same hook; see below), with a 5 px threshold so that a click still toggles;
    - the hover peek keeps working, and hides while dragging.
- **The drag-to-move hook** (`useMoveDrag.ts`, WP-B) is shared by Lineup and the heats. It takes the list in order and the card geometry, and gives the caret position and the drop.
- **Elimination texts:**
  - the instruction line says cards can be dragged into your order and marked;
  - the More menu's "Go to the final" shows **Shift+F**;
  - the start screen's key list is updated.

## 8. Upscale picks (`Upscale.tsx`, panels: WP-C)

- **`<UpscalePicks items variant title />`** wraps `<ToolClickIn host="picks" module="upscaler" inputs={paths} …/>`:
  - `paths` are the items' paths in the order given;
  - the drawer width is 560;
  - the title defaults to "Upscale N pictures";
  - the reason it's disabled, when `items` is empty: "Nothing to upscale here".
- **Uses chip:** `useCompositionInputs("picks", { upscaler: picksPaths })` is called once in `PicksView` with the picks in your order.
- **Export panel:** a new section, **Upscale**, between "Send" and the results. It has a segmented choice (Picks · Favorites · each own label) with counts, and `<UpscalePicks variant="row">`. The line under it reads: "Upscaled copies go to Upscaled in your Library; the originals are never changed."
- **Palette:** the command "Upscale picks…" (`picks.upscale`) opens the Export panel's click-in. It uses `useClickIn()` with the panel's drawer id, plus the upscale drawer id `tool:upscaler`, or `openTool("upscaler", paths)` when that isn't possible. Choose the simplest that works and record it.
- **Results:** no `onUse`, so the Upscaler's own results (ResultRow with Reveal, Open, Save a copy) show in the drawer. "Every tool stands on its own" is satisfied by the Upscaler.

## 9. Work packages

Every package reads this spec, `CLAUDE.md`, and the files it owns. The frozen contract is `order.ts`, `labels.ts`, the store's declared fields and actions, and the stub components' props. Don't change the contract; if it is truly wrong, change it minimally and say so in the report.

- **WP-A — store, keys, elimination engine glue** (owns `store.ts`, `store.test.ts`, new `store.free.test.ts`, and `elim.ts` only if needed):
  - implement §4 entirely: every stub, `remember` and `undoMark` with labels, order and label definitions, `elimShown`, `defaultKept`, `elimChoose` at any time, Shift+F, and every key in the table;
  - **tests:** each action, undo of each kind, the key map per mode (including that loupe P still advances, and rank arrows still answer), `actTarget` per mode, the Lineup filters and cache, and the inspector stepping;
  - update existing tests that the F → Shift+F change breaks.
- **WP-B — Lineup and card tools** (owns `Lineup.tsx` (new), `Lineup.test.tsx` (new), `CardTools.tsx`, `CardTools.test.tsx` (new), `useMoveDrag.ts` (new), `Elimination.tsx`, `Elimination.test.tsx`, `ThisOrThis.tsx`, `ThisOrThis.test.tsx`, `Stage.tsx`, `Thumb.tsx`, `ZoomPane.tsx`, `StageSwitch.tsx`, `Bar.tsx`, `Picks.module.css`, `panels.tsx` (only the RankingPanel's "Open in Lineup"), `components/Icon.tsx`): §5 and §7. Use the store's API even while it is stubbed; tests may set store state directly or stub actions with `usePicks.setState`.
- **WP-C — Inspector and Upscale** (owns `Inspector.tsx`, `Inspector.module.css` (new), `Inspector.test.tsx` (new), `Upscale.tsx`, `Upscale.test.tsx` (new), `panels.tsx` (only the ExportPanel's Upscale section), `PicksView.tsx`): §6 and §8. Put the pure view maths (fit scale, the visible source rectangle, the zoom-around-a-point, the pan clamp, navigator mapping) in exported functions with unit tests.

`panels.tsx` is shared by B (RankingPanel) and C (ExportPanel). Touch only your own function, and the integrator merges.

## 10. Acceptance

- In every mode, F, T, V and P/X (where listed) act on the picture under the pointer; Ctrl+Z takes each back.
- Lineup shows the picks in your order, and dragging a card moves it. The exported `picks.txt` follows the new order, and the CSV has labels.
- In an elimination heat, a dragged card moves in your order. P picks the card and keeps it; Shift+F goes to the final.
- The inspector shows a 24 MP picture at 100 % and 400 % with crisp pixels; panning stays smooth; ← → walk the screen's pictures.
- "Upscale these N" opens the Upscaler with N files, in order.
- `npm run check`, the Go build, vet and tests pass, and gofmt is clean. The UI works at 960×600 and 1180×720 in light and dark.
