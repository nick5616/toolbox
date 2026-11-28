# Toolbox — Phase 23 Spec: Proofs to picks (Contact Sheet Splitter, Watermark Remover, Picks)

Status: **Approved 2026-11-28.** Built before Phase 22 (Flipbook, approved the same day, `docs/specs/phase-22.md`), which follows it.

Phase 22 (Flipbook) waits in `docs/specs/phase-22.md` and is built right after this phase. Neither depends on the other. This phase takes migration `0012`; Flipbook takes the next free one (`0013`).

Every earlier rule still holds:
- **every tool stands on its own** (CLAUDE.md, 2026-11-06): where the result went, Reveal / Open / Save a copy, keep text results, find past results, know when it finished;
- every sidebar tool is a pipeline step with a `StepUI` and deliberate `paramDefs` labels;
- every file row is a draggable `ResultRow`; native picks have a Library counterpart;
- accessibility, 960 × 600, light/dark, the polish rules, the performance rules (2026-11-17);
- workspaces and "Hide personal details";
- **never start a real Focus session while developing.**

---

## 0. Rule amendments and the material this phase is built from (need your OK)

**0.1 The reference sheet is private.** The phase is designed from your contact sheet (`Downloads/Copy of Nicole_Contact_Sheet.pdf`, 81 pages, 110 MB). It's a personal shoot, so:
- it is **never copied into the repo**, a fixture, a test, a screenshot that gets committed, the demo or `demoAssets/`;
- acceptance reads it **in place** (read-only) and runs in your **Personal workspace** (amended at approval, 2026-11-28: "create this in the personal workspace and just leave it there"). The split pictures (`<library>/Contact Sheets/Copy of Nicole_Contact_Sheet/`) and a **Picks session** over them (N = 20, nothing picked) are left there for you to continue. Ground-truth checks that need throwaway files (§8.2, §8.3) run in `.dev/workspaces/p23-qa/`, which is deleted afterwards;
- builders never see it; they work from synthetic fixtures (§7.1) shaped like it;
- QA screenshots of the three tools use the synthetic fixtures; screenshots of your sheet are never committed;
- the demo scene (§11, Wave 3) uses a synthetic sheet made from `demoAssets/` stock photos.

**0.2 Watermark removal keeps the credit.** Watermark Remover removes the *visible* mark only. It copies the source's metadata unchanged, including copyright, creator and rights fields (EXIF `Artist`/`Copyright`, XMP `dc:creator`/`dc:rights`, IPTC). It never adds, edits or strips them. The intended use is your own proofs, to judge pictures without the mark in the way; the tool says nothing beyond a one-line note in its empty state: "Removes a visible mark. Credits in the file's metadata are kept."

---

## Overview

You get proofs from a photographer as a contact sheet: a PDF (or an image) with a grid of small pictures, a caption under each (the camera file name, `DSC09967.ARW`), and their logo over every picture. You want to pull the pictures out, see them without the logo, and choose the N you're paying to have edited, then send the photographer the list of file names.

What your sheet actually is (measured on page 1, 2026-11-28):
- **81 pages, 4 × 4 grid, 1,284 pictures** (80 full pages + 4 on the last), each captioned with its camera file name as **real PDF text** (not pixels).
- **Each picture is its own embedded JPEG**, 283 × 425 px (≈ 170 dpi at its 120 × 180 pt box), with an ICC profile. They're proof-sized: fine for choosing, not for printing or posting.
- **The logo is a separate layer.** One 7200 × 4800 RGBA PNG is drawn 16 times per page (72 × 48 pt, centred on each picture, through an ExtGState). **The embedded JPEGs have no logo on them.**
- The content stream draws pictures **column by column** (Im0..Im3 are the first column), so reading order must come from positions, not stream order.

So for a PDF like yours, the splitter alone gives clean pictures, byte-for-byte as embedded. Watermark Remover is for the other common case: proofs whose logo is **burned into the pixels** (a JPEG proof gallery, a screenshot, a flattened PDF, a scanned print). Your sheet is also the perfect test for it: render the page with the logo, split, remove, and compare against the clean embedded JPEGs (§10).

Three tools, one flow, each usable alone:

1. **Contact Sheet Splitter** (`sheet-split`): a sheet in, one file per picture out, named by its caption.
2. **Watermark Remover** (`unwatermark`): learn a logo from a batch ("isolate the logo"), then remove it from every picture.
3. **Picks** (`picks`): go through a shoot by setup, rate, compare, narrow to exactly N, add edit notes, and export the list for the photographer.

Plus a template pipeline, **Proofs to picks**: Splitter → (Watermark Remover, off by default) → Picks (waits for you) → the list on the clipboard and in a file.

### Goals
- Exact extraction from PDFs that embed pictures; good extraction from flat images and scans.
- Captions become file names, and every picture stays traceable to its camera file and sheet position.
- A watermark learned once from many pictures, saved, and reused; un-blending where the logo is see-through, inpainting only where it's solid.
- Culling 1,000+ pictures down to N in one sitting, by keyboard, with near-duplicates grouped and a running "picked / N" count.
- A hand-off the photographer can act on: file names + notes, as text, CSV and a picks sheet PDF.

### Non-goals (this phase)
- Upscaling the 283 px proofs (Upscale exists: Send to).
- Face recognition, naming people, or any "who is this" signal. Faces are only *located* (YuNet, already shipped) to zoom comparisons and measure focus.
- An aesthetic-score model or anything trained to rate photos. Suggestions use focus, exposure, duplicates and spread only (§5.4).
- Removing watermarks from video.
- Emailing the photographer (Toolbox makes no outbound calls); you copy or save the list.
- Reading RAW files. Picks works on the proofs; RAW names come from captions.

---

## 1. Product — what a user can do (the standalone checklist)

### 1.1 Contact Sheet Splitter
- Drop or pick sheets (PDF, JPG, PNG, TIFF, WebP, HEIC), or **From Library…**. Several sheets at once.
- The preview shows each page with a box around every picture found and its caption under it; a count: "1,284 pictures on 81 pages · named from captions".
- **Mode** (primary setting): **Auto** (default: PDF pictures if the PDF has them, else Find on page), **PDF pictures**, **Find on page**, **Grid** (rows × columns + margins + gaps, dragged on the preview).
- Click a box to leave that picture out; drag a box's edges to fix it (Find/Grid modes); per page "Use this layout for every page".
- **Names** (primary): **From captions** (default when captions exist), or a pattern with `{sheet} {page} {row} {col} {n} {caption}`.
- Advanced: Find sensitivity, Trim borders (px), Output format (Keep as embedded / JPEG / PNG), Render DPI for Find mode (default 300), Include layers drawn over pictures (off; §4.2), Skip pictures smaller than (px, default 64).
- Result: a folder `<library>/Contact Sheets/<sheet name>/` with the pictures and `sheet.json`; result rows with Reveal / Open / Save a copy / Send to (Picks and Watermark Remover first); "Show all in Library".

### 1.2 Watermark Remover
- **Step 1, Find the logo.** Drop a batch (or a Splitter folder). The tool looks at up to 300 of them and shows **the isolated logo** on a checkerboard (its colour and see-through-ness), its box over a sample, and how sure it is. You can drag the box, or **paint** over the logo on one picture when it can't find it.
- **Save the logo** with a name ("Sinner Vision proofs") to reuse on the next batch. Saved logos are listed in a click-in.
- **Step 2, Remove.** A before/after slider on 6 samples (the most confident and the least). **Remove from N pictures** runs the batch.
- Settings: Method **Auto** (default; un-blend where see-through, fill where solid) / **Un-blend only** / **Fill only**; Strength (0.8–1.2, how much logo to take out; default 1.0); Clean edges (on).
- Each result row shows a **clean score**; pictures under the threshold are listed under "Need a look" with **Fix in Object Eraser** (hand-off with the mask preset).
- Output: `<library>/Unwatermarked/<batch name>/<same names>`; metadata copied as-is (§0.2).

### 1.3 Picks
- Start a **picks session** from a folder, a Splitter result, Library files or a drop. Set **N** ("How many edits does your package include?"), default 20.
- The session is a project (saved, listed, resumable; Library → Projects).
- **Sets** view: pictures grouped into **setups** (outfit/location/lighting changes) and within a setup into **bursts** (near-duplicates). One row per setup: name ("Setup 3 · 112 pictures · 2 picked"), thumbnails.
- **Loupe**: one picture large; ← → move, ↑ ↓ jump burst, `P` pick, `X` reject, `U` unmark, `1`–`5` stars, `C` compare, `N` note, `Z` zoom to face, `Space` pick and go to the next burst.
- **Compare**: 2–4 side by side, synced zoom and pan, optional "zoom to face". Pick one = the others in the burst get "Not this one" (soft reject, reversible).
- **Narrow to N**: when picked > N, a tournament asks "Which one?" between pairs (same setup first) until exactly N remain; you can stop any time. When picked < N, it offers the best unpicked from setups with no picks.
- **Suggest a start** (optional): proposes one picture per burst-group, spread across setups, sharp and well exposed, up to N. Shown as "Suggested" (a dashed ring) until you accept each or all.
- **Notes**: a short note per pick ("soften the shine on the shoulder", "crop tighter"). A session note for the whole set.
- **Counter** always visible: "17 / 20 picked".
- **Send to the photographer** (primary action): a sheet with
  - the list (one line per pick: camera file name, note), with Copy and Save as `.txt`/`.csv`;
  - **Picks sheet PDF**: the picks in a grid, captioned with file names and notes;
  - **Copy pictures to a folder** (the proofs themselves).
  Files go to `<library>/Picks/<session name>/`.

---

## 2. Data (frozen in Wave 0)

### 2.1 `sheet.json` (Splitter manifest, `modules/sheetsplit/manifest.go`, bindings-visible)

```go
type SheetManifest struct {
    Version   int          `json:"version"`   // 1
    Source    string       `json:"source"`    // absolute path of the sheet
    SourceSHA string       `json:"sourceSha"` // sha256 of the sheet file
    Mode      SplitMode    `json:"mode"`      // pdf-pictures | find | grid
    Pages     int          `json:"pages"`
    Cells     []SheetCell  `json:"cells"`     // reading order: page, then row, then col
    Overlays  []SheetLayer `json:"overlays"`  // layers drawn over pictures (not written unless asked)
    CreatedAt int64        `json:"createdAt"` // unix ms
}

type SheetCell struct {
    N        int     `json:"n"`        // 1-based in reading order
    Page     int     `json:"page"`     // 1-based
    Row, Col int     `json:"row"`/`json:"col"` // 1-based in the page's lattice; 0 if not on a lattice
    Box      Rect    `json:"box"`      // page units: PDF points (pdf-pictures) or source pixels (find/grid), top-left origin
    Caption  string  `json:"caption"`  // "" when none
    Stem     string  `json:"stem"`     // caption without extension ("DSC09967"), "" when none
    CaptionSource string `json:"captionSource"` // pdf-text | ocr | none
    File     string  `json:"file"`     // output file name (in the manifest's folder)
    Width, Height int `json:"width"`/`json:"height"` // output pixels
    Exact    bool    `json:"exact"`    // bytes are the embedded stream unchanged
    Skipped  string  `json:"skipped"`  // "" or why it wasn't written (excluded, too-small)
}

type SheetLayer struct {
    Page int  `json:"page"`
    Box  Rect `json:"box"`
    Over []int `json:"over"` // cell Ns it covers
    Hash string `json:"hash"` // sha256 of the layer's pixels (same logo → same hash)
}

type Rect struct{ X, Y, W, H float64 }
```

(The struct tags above are written compactly; Wave 0 writes one field per line.)

`SplitMode` values: `auto` (options only, never in a manifest), `pdf-pictures`, `find`, `grid`.

Other tools read the manifest when it sits next to their inputs (`core/contactsheet.Lookup(path) (SheetCell, SheetManifest, bool)`, §4.1). That's how Picks shows "DSC09967.ARW" for `DSC09967.jpg` and Watermark Remover carries the caption through.

### 2.2 Watermark template (`<support>/watermarks/<id>/`)
- `logo.png`: RGBA, straight (not premultiplied) alpha; RGB = the logo's colour, A = how opaque it is. Size = the logo's box at the reference size.
- `meta.json`:

```go
type Watermark struct {
    ID        string    `json:"id"`        // 16 hex
    Name      string    `json:"name"`
    RefW, RefH int      `json:"refW"`/`json:"refH"` // the picture size the box is measured at
    Box       Rect      `json:"box"`       // in reference pixels
    Anchor    Anchor    `json:"anchor"`    // center | top-left | top-right | bottom-left | bottom-right | free
    Scale     ScaleRule `json:"scale"`     // with-width | with-short-side | fixed
    Solid     float64   `json:"solid"`     // alpha at or above which pixels are filled, not un-blended (default 0.85)
    Samples   int       `json:"samples"`   // pictures it was learned from
    Quality   float64   `json:"quality"`   // 0..1, how consistent the estimate was
    FromMask  bool      `json:"fromMask"`  // painted by hand (alpha 1 everywhere in the mask, fill only)
    CreatedAt int64     `json:"createdAt"`
}
```

Max 50 saved watermarks; `WatermarkService` CRUD. They live in the workspace support dir (workspace rule).

### 2.3 Picks session (projectdocs kind `picks`, `modules/picks/document.go`)

```go
type PicksDoc struct {
    Version  int          `json:"version"` // 1
    Name     string       `json:"name"`
    Target   int          `json:"target"`  // N, 1..500
    Note     string       `json:"note"`    // for the photographer
    Items    []PickItem   `json:"items"`   // input order
    Setups   []PickGroup  `json:"setups"`  // computed; recomputed on "Regroup"
    Bursts   []PickGroup  `json:"bursts"`
    Rounds   []PickRound  `json:"rounds"`  // tournament history (undo)
}

type PickItem struct {
    Path     string `json:"path"`
    Camera   string `json:"camera"`   // "DSC09967.ARW" from the manifest, else the file name
    State    PickState `json:"state"` // none | picked | rejected | not-this | suggested
    Stars    int    `json:"stars"`    // 0..5
    Note     string `json:"note"`
    Setup, Burst int `json:"setup"`/`json:"burst"` // indexes
    Focus    float64 `json:"focus"`   // 0..1, §5.4
    Exposure float64 `json:"exposure"` // 0..1 (1 = no clipping)
    Faces    []Rect  `json:"faces"`   // normalised 0..1 boxes, for zoom only
}

type PickGroup struct{ ID int; Name string; Items []int }
type PickRound struct{ A, B, Winner int; At int64 }
```

New `core.ProjectPicks = "picks"` and a migration adding the kind (as `0007_project_kind_edit.sql` did), at the next free number.

---

## 3. Design

Ordinary tools (not bespoke). Kit components, tokens, `ToolHeader`, click-ins, `ResultRow`/`FileActions`/`LastExport`.

- **Splitter**: a form-and-preview tool (like Image Batch): inputs on the left of the header bar, the page preview fills the view with floating zoom and a page strip at the bottom (one line). Boxes are drawn with `--accent` (kept) and `--line-strong` dashed (left out); captions in a chip under each box.
- **Watermark Remover**: two-step workspace: a step switcher in the one-line bar ("1 Find the logo · 2 Remove"). Step 1: the sample picture large with the logo box; the isolated logo on a checkerboard in a floating card. Step 2: before/after slider + sample strip; results list.
- **Picks**: a workspace tool (`defineWorkspace`) with a rail (Sets, Picks, Notes, Export), a big loupe/compare preview, and a one-line bar: counter, stars, Pick / Reject, Compare, Note. Filmstrip at the bottom (the current burst). Dark-neutral backdrop around pictures uses `--surface-sunken` (no new colours). Pick = a filled check badge, reject = dimmed 40 % with a cross, suggested = dashed ring, not-this = dimmed 70 %.
- All three: 960 × 600 works (Picks hides the rail into a click-in under 1080 px wide), keyboard everywhere, tooltips with shortcuts.

---

## 4. Architecture

### 4.1 Files

```
core/contactsheet/         manifest Lookup (reads sheet.json next to a file; cached by dir mtime)
core/pdfium/               + PageImages, PageWords (§4.2)
core/imaging/              + Laplacian focus, exposure clipping, Gaussian/box blur helpers (pure Go)
modules/sheetsplit/        module, options, manifest, pdfpictures.go, find.go, grid.go, captions.go, naming.go, service, pipeline
modules/unwatermark/       module, options, template.go (types + store), estimate.go, locate.go, unblend.go, fill.go (engine LaMa), service, pipeline
modules/picks/             module (export job), document.go, options, group.go, quality.go, suggest.go, narrow.go, export.go (txt/csv/PDF), service, pipeline
frontend/src/tools/sheet-split/   SheetSplitView, PagePreview, GridEditor, steps
frontend/src/tools/unwatermark/   UnwatermarkView, FindLogo, LogoCard, MaskPainter, RemoveStep, BeforeAfter
frontend/src/tools/picks/         PicksView, workspace.ts, Sets, Loupe, Compare, Narrow, Notes, ExportSheet
frontend/src/pipelines/steps/proofs.tsx   the three StepUIs
```

### 4.2 Splitter engine

**PDF pictures** (pure Go through `core/pdfium`, WebAssembly, no FS mounts):
- New `Renderer.PageImages(ctx, src, pw, page) ([]PageImage, error)`: for every image page object in drawing order: `Index`, `Box` (points, top-left origin, from `FPDFPageObj_GetBounds`), `PixelW/H`, `Filters` (`FPDFImageObj_GetImageFilter`), `Raw []byte` (`FPDFImageObj_GetImageDataRaw`, the encoded stream), `Colorspace`, `HasAlpha`, and `Decode() (image.Image, error)` (`FPDFImageObj_GetRenderedBitmap`, lazy).
- New `Renderer.PageWords(ctx, src, pw, page) ([]TextRun, error)`: text runs with boxes (`FPDFText_CountRects`/`GetRect`/`GetBoundedText`), merged into words on the same baseline.
- **Pictures vs layers:** an image is a **layer** when it lies inside an earlier-drawn image's box (≥ 95 % of its area) and is ≤ 60 % of that image's area, or when it has alpha and the same `Raw` hash appears ≥ 2 times on the page over different pictures. Layers go to `Overlays`, not to files, unless "Include layers drawn over pictures" is on, in which case that cell is rendered as it appears (§4.2 render path) instead of exported raw.
- **Output:** a `DCTDecode`-only stream in DeviceRGB/DeviceGray/ICCBased-RGB is written **unchanged** as `.jpg` (`Exact: true`). CMYK/other filters are decoded and written as PNG (or JPEG q 95 when "JPEG" is chosen). Images smaller than the skip size (default 64 px on the short side) are ignored (logos, icons).
- **Captions:** for each picture, the nearest text run whose box centre is horizontally within the picture's box and lies below it within 1.2 × the run's height + 25 % of the picture height; if none, above it with the same rule. Several runs on one line are joined with a space.
- **Order:** cluster tops (tolerance 2 % of page height) into rows, lefts into columns; reading order = row, then column. `Row/Col` from those clusters.

**Find on page** (images, scans, PDFs without embedded pictures, PDFs whose pictures are already flattened): pure Go, `par.CPUHalf()` across pages.
1. Load (images through `imaging.ToReadable`; PDF pages rendered at the Render DPI). Work copy: long side 2000 px.
2. **Background**: median colour of a 2 % border ring. **Foreground**: max channel distance to it > `18 × (1.5 − sensitivity)`; morphological close 5 px; open 3 px.
3. **Deskew** (scans): try −3°..+3° in 0.25° steps on the foreground mask; keep the angle with the most peaked row profile; apply only if > 0.3°.
4. **Bands**: row and column projection profiles; runs where > 2 % of the line is foreground, gaps ≥ 0.6 % of the side. The bands' crossings are candidate blocks.
5. **Photo vs caption inside a block**: the photo is the largest axis-aligned component with fill ≥ 85 % of its bounding box; foreground left in the block outside it, shorter than 25 % of the block, is the caption band.
6. **Lattice**: cluster block lefts/tops (tolerance 1.5 %); if ≥ 80 % of blocks fit an R × C lattice, snap sizes to the median and fill a missing cell only if its area has foreground ≥ 50 %.
7. **Refine at full resolution**: each edge moves to the first line where ≥ 90 % of pixels differ from the background, at most 3 % of the side (so photos with pale edges aren't eaten); then Trim borders.
8. **Captions**: the caption band is OCR'd through the engine's `ocr.image` (OCR pack). Without the pack, names fall back to the pattern and the UI says "Install Text recognition to name pictures from captions".
9. Crop from the full-resolution source (rendered page or image), oriented; write JPEG q 95 (or PNG).

**Grid**: the user's rows × cols + outer margins (t/r/b/l, % of page) + gaps (h/v) + caption band (above/below/none, % of cell); boxes are computed, then step 7 refines unless "Exact grid" is on.

### 4.3 Watermark Remover engine (pure Go except Fill)

Model: a watermarked pixel is `J = α·W + (1 − α)·I` (J observed, I clean, W the logo's colour, α its opacity), per channel, in sRGB 0..1 (the same space the logo was composited in by the photographer's software).

**Find the logo (estimate)**, from K = min(300, batch) pictures sampled evenly, resized to the batch's median size:
1. **Where**: per-pixel **median of gradient magnitude** (Sobel on luma) across K. Picture content averages out; the logo's edges don't. Threshold at the 99.5th percentile, close 9 px, largest component = the logo box (+ 6 px). Pictures of different sizes are first scaled to the reference size (`Scale` rule `with-width` by default; the rule giving the sharper median wins).
2. **Align**: per picture, search ±3 % of the size around the box with normalised cross-correlation of the gradient against the median gradient; keep pictures with peak ≥ 0.35 (others are "not found" for the estimate).
3. **Colour and opacity**: inside the box, for each pixel x and channel: median over aligned pictures of J(x) → m_J(x); the clean median m_I(x) is estimated from a ring just outside the logo's mask (median of the ring's per-picture medians, blurred inward with a 31 px Gaussian). With W constant over the logo (W = the colour maximising the agreement of α across channels, searched over the 4096-colour cube, then refined), α(x) = (m_J − m_I)/(W − m_I) per channel, combined weighting channels by |W − m_I|, clamped to 0..1, then smoothed with a 3 px edge-preserving filter guided by the median gradient.
4. **Quality** = mean NCC peak × the fraction of pictures aligned; < 0.4 says "Couldn't isolate a logo; paint over it instead".
5. **Paint** (fallback): the painted mask on one picture becomes a template with α = 1 and `FromMask` (fill only), placed by the same anchor/scale rule.

**Remove**, per picture (`par.CPUHalf()` across pictures, results in input order):
1. Locate (step 2 above, ±3 %); if the peak < 0.25 the picture is copied unchanged and marked "logo not found".
2. **Per-picture strength**: a 1-D search k ∈ [0.7, 1.3] × Strength minimising the gradient energy inside the logo's mask of `I = (J − kα·W)/(1 − kα)` (leftover logo leaves edges; over-removal leaves inverted edges).
3. **Un-blend** where kα < `Solid`.
4. **Fill** where kα ≥ `Solid` or where the un-blend clipped (any channel outside −0.02..1.02): the mask, dilated 2 px, goes to the engine's `eraser.inpaint` (LaMa; the Image pack's `inpaint` model). Without the model, Auto falls back to un-blend everywhere and says so in the job warning.
5. **Clean edges**: where residual gradient energy along the logo outline is > 2 × the surrounding median, a 2 px band there is inpainted too (same call).
6. **Clean score** = 1 − (residual gradient energy in the mask / energy in the ring), clamped 0..1. < 0.6 → "Need a look".
7. Write in the source's format (JPEG q 95, PNG, WebP via FFmpeg as Image Batch does); copy all metadata with ExifTool if installed, else Go's JPEG APPn copy (EXIF/XMP/ICC segments copied verbatim); never touch the source.

### 4.4 Picks engine

- **Quality** (Go, per picture, `par.CPUHalf()`): `Focus` = variance of the Laplacian on the largest face box (YuNet through the engine's `redact` face detector when the Image pack is installed) else on the centre 50 %, mapped through the batch's 5th–95th percentile to 0..1. `Exposure` = 1 − fraction of pixels with any channel ≤ 2/255 or ≥ 253/255 (over 1 % costs).
- **Bursts**: consecutive pictures (by camera name number, else sheet order, else name, else EXIF time) with dHash Hamming ≤ 12 (64-bit) **or** SigLIP cosine ≥ 0.92 when vectors exist (from the Smart search index if the files are indexed, else `search.embed_images` when the search model is installed). A burst never spans a gap of > 2 in the camera numbers.
- **Setups**: agglomerative clustering of burst centroids (SigLIP if available, else a 16×16 colour layout + dHash), cut at cosine 0.80, constrained to contiguous runs in shooting order (a new setup starts at a boundary, not mid-run). Named "Setup 1…". Regroup is a button.
- **Suggest a start**: score = 0.6·Focus + 0.2·Exposure + 0.2·(stars/5 if any); take the best of each burst, then greedily pick N with max-marginal-relevance across setups (λ = 0.7 score, 0.3 distance to picks so far, SigLIP or dHash distance). Suggestions never override a pick or a reject.
- **Narrow**: candidates = picked; while > Target: pair the two most similar picks (same burst > same setup > nearest), ask; the loser becomes `not-this`. Undo pops `Rounds`. When picked < Target: offer the best suggestion from the setup with the fewest picks.
- **Export** (`picks` job, `OutputSubdir: "Picks"`): `picks.txt` (camera names, one per line, then `— note` when there is one; the session note at the top), `picks.csv` (`n,camera,file,setup,stars,note`), `picks-sheet.pdf` (pure Go via pdfcpu: A4 portrait, 3 × 4 per page, picture + camera name + note under it, Go fonts from `golang.org/x/image/font/gofont`, the session name and date in the header), and optionally the pictures copied (named by camera stem).

### 4.5 Services (bindings-visible; errors are `*core.AppError`)

```go
// modules/sheetsplit
func (s *Service) Defaults() Options
func (s *Service) Analyze(path string, opts Options) (SheetPlan, error)          // fast plan for the preview; PDFs: pages analysed lazily, ≤ 2 s for the first page
func (s *Service) AnalyzePage(path string, page int, opts Options) (PagePlan, error)
func (s *Service) Enqueue(inputs []string, opts Options) ([]core.Job, error)      // opts may carry per-page box edits (Edits map[int][]CellEdit)

// modules/unwatermark
func (s *Service) Defaults() Options
func (s *Service) Estimate(inputs []string, hint *Rect) (core.Job, error)       // interactive job; result: EstimateResult{TempID, Watermark, LogoPNG(data URL ≤ 512 px), Found, Aligned}
func (s *Service) EstimateFromMask(input string, maskPNG string) (Watermark, error)
func (s *Service) Preview(input string, wm WatermarkRef, opts Options) (PreviewResult, error) // before/after data URLs ≤ 1200 px + score
func (s *Service) Watermarks() ([]Watermark, error)
func (s *Service) SaveWatermark(tempID, name string) (Watermark, error)
func (s *Service) RenameWatermark(id, name string) error
func (s *Service) DeleteWatermark(id string) error
func (s *Service) Enqueue(inputs []string, opts Options) ([]core.Job, error)     // opts.Watermark = WatermarkRef{ID | TempID}

// modules/picks
func (s *Service) Create(name string, inputs []string, target int) (core.ProjectSummary, error) // starts a quiet "picks-analyze" job (quality + groups)
func (s *Service) Load(id string) (PicksDoc, error)
func (s *Service) Save(id string, doc PicksDoc) error
func (s *Service) Regroup(id string) (core.Job, error)
func (s *Service) Suggest(id string) (PicksDoc, error)
func (s *Service) Export(id string, opts ExportOptions) (core.Job, error)
func (s *Service) ListText(id string) (string, error)                          // the picks.txt content, for Copy
```

Hidden quiet module `picks-analyze` does the per-picture work and grouping (`Descriptor.Quiet`); `picks` is the export module. Picks is interactive-first: `Interactive` on analyze and export.

### 4.6 Packs and deps
- **Splitter**: built in. OCR naming in Find mode needs the "Text recognition" pack (optional; the DepsGate banner only appears in Find mode with captions on).
- **Watermark Remover**: built in; Fill needs the Image pack (`inpaint`). Un-blend-only works with nothing installed.
- **Picks**: built in; SigLIP grouping uses the search model if installed (pack holding `search-default`), face zoom/focus uses `face-detect` if installed. Both optional, named in a one-line "Better grouping with …" hint in Sets, never a gate.
- No new external tools, no new models, no new Python handlers. (`ocr.image`, `eraser.inpaint`, `search.embed_images` and the face detector are reused as they are.)

---

## 5. Pipeline steps (required)

| Step | Accepts | Produces (roles) | Vars | Notes |
|---|---|---|---|---|
| `sheet-split` | pdf, image | `picture` (many), `manifest` | `count`, `sheet` | fans out; `{caption}` usable in later names |
| `unwatermark` | image | `image` | `cleaned`, `needs_look` | needs a saved watermark (`Watermark` option, a choice of saved names) or `learn` (estimate from this run's files first, then remove) |
| `picks` | image | `picked` (many), `list` (picks.txt), `sheet` (PDF) | `picked_count`, `list` | modes: **Ask me** (default: creates the session, opens Picks, waits with `ErrWaiting("Pick {target} in Picks")` until you press Done) and **Suggest** (automatic, takes the suggestion) |

Template **Proofs to picks** (Practical): Splitter → Watermark Remover (disabled step, "turn on if the logo is in the pixels") → Picks (Ask me, N = run parameter "How many edits?", default 20) → Copy to clipboard (`{list}`).

---

## 6. Errors and limits

- Encrypted PDF: the PDF module's password flow (`passwordRef`), never stored.
- PDF with no pictures in PDF-pictures mode: "This PDF has no embedded pictures. Switch to Find on page." (Auto switches by itself.)
- Find finds 0 or 1 boxes on a page: "Couldn't find a grid on page 3. Use Grid to draw it."
- Max 2,000 pages per sheet, 10,000 cells per run; Find mode renders ≤ 12,000 px on the long side.
- Watermark estimate with < 8 pictures: allowed, quality capped at 0.5 and a hint "More pictures give a cleaner logo"; with 1 picture only Paint is offered.
- Picks: max 5,000 items per session; Target 1..500; picks never edit files.
- Every long operation is a cancellable job; cancel during Splitter keeps the files already written and writes a partial manifest (`"partial": true`).

---

## 7. Tests

### 7.1 Synthetic fixtures (`core/testdata/contactsheet/`, generated by `go run ./core/testdata/contactsheet/gen`)
- `grid4x4.pdf`: 2 pages, 4 × 4 + 4 cells, each a distinct generated photo-like image (gradients + shapes + noise, 283 × 425 JPEG with an ICC profile), captions `TST00001.ARW…` as text, drawn column by column (like your sheet), plus a semi-transparent generated logo (our own shape: a ring and the word "PROOF") drawn over each cell through an ExtGState with 0.35 opacity.
- `grid4x4-flat.pdf`: the same, flattened to one page image per page (no text, no embedded cells).
- `scan.jpg`: page 1 rendered at 200 dpi, rotated 1.2°, JPEG q 80, paper tint + noise.
- `irregular.png`: 3 × 5 with two empty slots and uneven gaps.
- Expected values in `expected.json` (boxes, captions, order).

### 7.2 Go
- `pdfium`: `PageImages` returns raw DCT bytes equal to the embedded streams; `PageWords` boxes.
- `sheetsplit`: PDF pictures → 20 files, byte-identical, named `TST000NN.jpg`, row-major order, overlays detected (none written); flat PDF and scan → 20 boxes within 3 px (flat) / 6 px (scan) of truth; irregular → 13 boxes, no phantom cells; Grid mode math; naming collisions get ` (2)`; manifest round trip; cancel → partial manifest.
- `unwatermark`: composite the fixture logo onto 60 generated pictures with known α → estimate α within 0.04 MAE and W within 3/255; remove → PSNR ≥ 38 dB in the logo region vs ground truth (un-blend), score ≥ 0.8; an opaque logo uses the fill path (fake `Caller`); metadata segments copied byte-for-byte; source never written (mtime + hash).
- `picks`: bursts on a generated sequence (3 setups × 5 bursts); suggest returns N spread across setups; narrow reaches exactly N in exactly (picks − N) questions; export txt/csv contents; PDF has the right page count and text.
- Pipeline: step tests for all three, `TestEveryToolIsAPipelineStep`, template validation.

### 7.3 Frontend
- Splitter preview box editing (drag edges, exclude), Grid editor maths, naming pattern preview.
- Watermark: mask painter, saved list, before/after.
- Picks store: keyboard map, state transitions, counter, narrow flow, suggested → accepted, undo; `everyTool.test.tsx`, `params.test.ts`, icons.

---

## 8. Acceptance (Windows PC, real build; your sheet's results stay in the Personal workspace, §0.1)

1. **Your sheet, PDF pictures:** Splitter on `Copy of Nicole_Contact_Sheet.pdf` (read in place) → **1,284 files**, named `DSC09967.jpg … DSC09966.jpg` from the captions, each **byte-identical** to its embedded stream, 283 × 425, **no logo on any**, 0 layers written, reading order row-major (page 1: 09967, 09968, 09969, 09970 across the top row). Under 60 s.
2. **Your sheet, Find on page:** pages 1–3 rendered with the logo at 300 dpi → 48 boxes within 4 px of the PDF boxes; captions read by OCR match ≥ 46/48.
3. **Watermark Remover against ground truth:** crop the 1,284 cells from the rendered pages (logo burned in), learn the logo, remove → mean PSNR vs the clean embedded JPEGs **≥ 34 dB inside the logo box**, ≥ 95 % with a clean score ≥ 0.6, and the isolated logo visibly matches the PDF's own logo layer (compared by IoU of α > 0.1 ≥ 0.85 after scaling).
4. **Picks:** a session from (1), N = 25: setups and bursts appear in < 30 s; pick, reject, compare, narrow from 31 to exactly 25; notes; export → `picks.txt` lists the 25 `DSC…ARW` names with notes, CSV, picks-sheet PDF; Reveal/Open/Save a copy on each.
5. **Template** "Proofs to picks" on the sheet with N = 10 (Suggest mode) end to end; the list lands on the clipboard (the QA writes and restores the clipboard per the clipboard rules).
6. Synthetic sheets: all of §7.1 through the UI at 1180 × 720 and 960 × 600, light and dark (these screenshots go to `.dev/polish/`).
7. Standalone checklist for each tool with no other tool open.
8. All checks green: `go build/vet/test`, `gofmt -l .`, `npm run check`.

---

## 9. Work packages

### Wave 0 — foundation (architect, sequential, on main)
1. Docs: a CLAUDE.md section "Proofs to picks (Phase 23)" (§0.1 private-material rule, §0.2 metadata rule, the engines' one-liners); DECISIONS for the §10 defaults; ROADMAP row.
2. `core/pdfium`: `PageImages`, `PageWords` + tests (spike first: confirm `FPDFImageObj_GetImageDataRaw`, `GetRenderedBitmap`, `FPDFText_GetRect` work in go-pdfium's WebAssembly build; fallback for raw bytes: pdfcpu by object number, matched by pixel size and order).
3. Contracts: `SheetManifest` & co, `core/contactsheet.Lookup`; `Watermark` + store skeleton; `PicksDoc`, `core.ProjectPicks` + migration; options for all three; services with every method stubbed `NotImplemented` except `Defaults`, `Watermarks`, picks `Create/Load/Save`; `Chainable` with real `StepDefaults`/`DescribeStep`.
4. Fixture generator + `expected.json`.
5. Wiring: `main.go`, `tools/index.ts` stubs, `shell/keywords.ts`, catalog fixture, packs tests, icons (`grid-3x3`, `scissors`, `eraser`, `check-check`, `star` — register what's missing), stub StepUIs and `paramDefs`.
6. Bindings regenerated and re-exported from `lib/api.ts`. All checks green.

### Wave 1 — parallel builders

| Package | Scope | Owns | Needs |
|---|---|---|---|
| **S1 Splitter backend** | §4.2 PDF pictures, Find, Grid, captions (PDF text + OCR), naming, manifest, job, step | `modules/sheetsplit/**` (beyond Wave 0 files) | Wave 0 |
| **W1 Watermark backend** | §4.3 estimate, locate, un-blend, fill, scores, metadata copy, template store, job, step | `modules/unwatermark/**`, `core/imaging` additions for blur/gradients | Wave 0 |
| **P1 Picks backend** | §4.4 quality, bursts, setups, suggest, narrow helpers, export (txt/csv/PDF/copies), analyze + export jobs, step (Ask/Suggest) | `modules/picks/**`, `core/imaging` focus/exposure (coordinate: P1 owns `imaging/quality.go`, W1 owns `imaging/filters.go`) | Wave 0 |
| **U1 Splitter + Watermark UI** | §1.1, §1.2, §3: views, preview + box editing, Grid editor, Find-the-logo, mask painter, saved logos, before/after, results, StepUIs for both | `frontend/src/tools/{sheet-split,unwatermark}/**`, their part of `pipelines/steps/proofs.tsx` | Wave 0 (fakes until S1/W1) |
| **U2 Picks UI** | §1.3, §3: workspace, Sets, Loupe, Compare (synced zoom), Narrow, Notes, Export sheet, keyboard map, StepUI (incl. the waiting state) | `frontend/src/tools/picks/**`, its part of `pipelines/steps/proofs.tsx` | Wave 0 (fakes until P1) |

`pipelines/steps/proofs.tsx` is split by Wave 0 into `proofsSplit.tsx`, `proofsUnwatermark.tsx`, `proofsPicks.tsx` so no two builders share a file.

### Wave 2 — integration (architect)
Merge, bindings, the real engines in the UIs, the template, acceptance §8 with your sheet in the sandboxed workspace (then deleted), QA shots on synthetic sheets, CLAUDE.md final pass, DECISIONS.

### Wave 3 — demo
Scene `48-proofs.mjs` in the Demo workspace: a synthetic contact sheet made from `demoAssets/` stock photos with our own "PROOF" logo, split → remove → pick 6 → export. Never your sheet (§0.1).

---

## 10. Open questions (defaults chosen; change them before approving)

1. **Names.** "Contact Sheet Splitter", "Watermark Remover", "Picks". Alternatives: "Grid Splitter", "Logo Remover", "Shortlist".
2. **Default N** in Picks: 20.
3. **Splitter output for your sheet**: exact embedded JPEGs (default) vs re-encoded. Exact is lossless and keeps the ICC profile.
4. **Watermark Remover's Solid threshold**: 0.85. Lower = more inpainting (smoother, less faithful).
5. **Picks export folder copies** the proofs too: off by default (the list and the sheet PDF are what a photographer needs).
6. **Sidebar category**: all three under **Photo** (with Image Batch, Organizer).
