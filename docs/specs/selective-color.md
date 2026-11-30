# Selective Color (2026-11-29)

Status: approved by the user up front ("don't even ask for approval, just get to work").

## Goal

Grade a picture with any look (black and white is the obvious one) and give chosen parts of it their own colour:
click a nail and it's selected, click the next nail and it joins, and the selection keeps its original colour, gets a
pop of saturation, or both. It is a variant of Color Grader (`Descriptor.Base = "grade"`), shown in the sidebar as
**Selective Color**, and the same feature is a panel inside Color Grader. Both work on the same store, so the
untouched original ("raw") is always the source: a look never bakes into the file.

## Non-goals (this version)

- Videos (selections would need tracking; `matte.select` can do it later). The panel says so for a video.
- A brush. Selections are made by clicks (object or colour) and tidied with edge softness and "only its own colour".
- A whole second look per selection. A selection gets treatments (original colour, pop, brightness, warmth, hue).

## Words

- **Selection** (code: *spot*): up to **3** per picture, each a name, treatments and pieces. Slot = index (0..2).
- **Piece**: one click's worth of a selection.
  - `object`: SAM 2.1 tiny (Edit Studio's "select" model, `matte-select`) on a crop around the clicks; points are
    normalised to the upright picture, positive or negative.
  - `color`: similar colours to the colour at a point (or a given hex in a pipeline step), connected (flood) or
    everywhere, with a tolerance.
  - `minus` pieces subtract.
- **Spot map**: one RGB PNG per picture (R, G, B = selections 0, 1, 2; 0..255 = how much), long side ≤ 3072,
  upright, made in Go. Plus one grey overlay PNG per selection (long side ≤ 1024) for the on-screen tint.

## Treatments (per selection)

| Field | Range | What it does |
|---|---|---|
| `keep` | `"" \| "color" \| "shot"` | `color`: the look's light and shade with the original colour (default). `shot`: the original pixels, as shot. `""`: the look as it is. |
| `pop` | 0..1 | Saturation and vibrance, hue kept (balance: saturation 1 + 1.5·pop, vibrance 0.6·pop). |
| `bright` | -1..1 | Exposure ±1 stop. |
| `warm` | -1..1 | Temperature. |
| `hue` | -180..180 | Hue shift (hsl op, every band). |
| `soft` | 0..1 | Edge softness: a blur of radius soft × 1.5 % of the long side, made into the map. |
| `limit` | `{on, tol, hex}` | Only its own colour: intersect with colours near `hex` (auto: the median colour inside the selection). |

## Data (Go `modules/grade/spots.go`; TS `frontend/src/grade/spots.ts`)

```jsonc
// <cache>/grade/<fileKey>/spots.json (+ spots/<piece>.png masks, spots-<hash>.png map, spot<i>-<hash>.png overlays)
{ "v": 1, "spots": [ { "id": "ab12cd", "name": "Nails", "on": true, "keep": "color", "pop": 0.6, "bright": 0, "warm": 0, "hue": 0,
    "soft": 0.15, "limit": { "on": false, "tol": 0.3, "hex": "" },
    "pieces": [ { "id": "p1a2b3", "kind": "object", "minus": false, "points": [{"x": 0.41, "y": 0.62, "pos": true}],
                  "mask": "<abs path>", "crop": [0.3, 0.5, 0.2, 0.2] },
                { "id": "p4c5d6", "kind": "color", "minus": false, "x": 0.4, "y": 0.6, "hex": "#b0182a", "tol": 0.25, "connected": true } ] } ],
  "map": "<abs path>", "overlays": ["<abs path>", "", ""], "w": 3072, "h": 2048 }
```

Validation (both sides): ≤ 3 spots, ≤ 64 pieces per spot, ≤ 16 points per object piece, numbers clamped,
ids `[A-Za-z0-9_-]{6}`, names ≤ 40 runes, `mask` and `map` only ever paths inside the picture's cache folder
(Go re-derives them; a path from the UI is never trusted).

## Engine (render)

- `grade/pack.ts`: a table region may be `{kind: "spot", slots, invert?}` (`slots` a bit mask of selections; code 9,
  `slots` in the split float). The weight is the largest selected channel of the map (the map is already soft).
  `math.ts` mirrors it (`PixelCtx.spots`).
- `viz/edit/clipAux.ts`: a fourth map `u_spots` (RGB; missing = 0, nothing selected). A clip's spot map is the
  EditFiles image `s:<clip id>`; `clipAuxOf` finds it, so the preview (clip `grade`) and the export (clip `c1`)
  read it the same way.
- `gradelook` `restore` gets `restoreMode`: `pixels` (as before) or `color` (the current light with the stashed
  colour: `org − luma(org) + luma(cur)` in sRGB).
- `grade/spots.ts` `compileGrade(recipe, wild, aux, spots)`: `[stash "spots"]` + `compileRecipe(..., 8 − reserved)` +
  one restore per keep mode used (gate row: region spot of those slots, inverted) + one `gradelook` with each
  selection's balance/hsl rows on its own slot. Without a map, or no selection on, it is `compileRecipe` unchanged.
  `compileRecipe` takes an optional post budget.
- `core/viz.GradePlan.SpotsJSON` carries the set to the host; `applyGradePlan` uses `compileGrade`.

## Jobs and services

- Hidden quiet module **`grade-spots`** (`Immediate`, interactive, one at a time). Input: the picture. Options:
  `{set}`. It validates the set, makes every object piece's mask that is missing (cached by piece id + points),
  samples colour pieces' hex, composes the map and overlays (skipped when the geometry hash is unchanged), saves
  `spots.json`, and returns the resolved set as its result. Pieces whose mask can't be made fail the job with the
  reason (the UI drops the pending pieces and says why).
- **SAM crop (small things like nails):** start with a square around the clicks of side max(512, long/8, 1.6 ×
  the points' extent), scaled to ≤ 1024; when the mask touches the crop's edge for more than 2 % of its border,
  double the crop and try again (≤ 4 tries, then the whole picture).
- `GradeService.Spots(path)`: the saved set (or an empty one). `MapState.Select` says whether the object model
  is installed (`missing: "matte-select"` otherwise; the colour tool always works).
- The grade job (pictures): when the picture has a saved set with a selection on (or the options carry one),
  it ensures the map, adds `images["s:c1"]` and `GradePlan.SpotsJSON`. `Options.Spots` (`*SpotSet`) overrides the
  saved set; `Options.NoSpots` ignores it.

## Selective Color tool (`selective-color`)

- Go: `modules/grade` `SelectiveModule` (Base `grade`, pictures only, `OutputSubdir: "Graded"`), whose jobs are
  grade jobs. It belongs to the **Color** pack (which gains `matte-select`).
- Pipeline step **"Keep a colour"**: a look (default Noir), wildness, colours to keep (hex + tolerance, ≤ 3),
  pop, keep mode, "Use the picture's own selections when it has them" (on), format. One job per picture: colour
  pieces everywhere (not connected) build the set.
- Frontend: `tools/selective-color/` view = Color Grader's view opened on the **Selective** panel with the
  Noir look when nothing is picked yet. Same store, same family pop-out.

## UI (Color Grader rail ▸ Selective; the tool opens on it)

- List of selections (name, on, colour swatch of its overlay, pieces count); **New selection** (≤ 3).
- The active selection: **Select** toggle (preview cursor becomes a crosshair, compare is hidden), tool
  **Object / Colour**, and the hint line: "Click to add · Shift-click to grow the last · Alt-click to take away".
  - Object: click = new piece; Shift = positive point on the last object piece; Alt = negative point on it.
  - Colour: click = new piece; Alt = minus piece; tolerance slider; Connected toggle.
- Treatments: Colour (Original colour / As shot / Look), Pop, Brightness, Warmth, Hue, Edge softness,
  Only its own colour (+ tolerance). Remove piece (list), Undo last piece, Delete selection.
- The overlay tints the active selection with `--accent` (mask-image of its overlay PNG) while selecting.
- Keys while selecting: Esc stops selecting, Mod+Z undoes the last piece.

## Tests

- Go: spots validation/clamping, compose (colour connected/everywhere, minus, limit, soft), crop growth, the
  grade job adding `s:c1` and SpotsJSON, the selective step's jobs, pack membership.
- TS: pack region spot, CPU region weight, `compileGrade` (budget, restores, rows), `clipAuxOf` spot key,
  store actions, panel interactions (click → job options), the selective step UI.
- Visual QA in the sandbox with a synthetic picture (never the user's photos), 1180×720 and 960×600.
