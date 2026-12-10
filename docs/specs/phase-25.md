# Toolbox — Phase 25 Spec: Glam (cute looks for your photos)

Status: **Built** (2026-12-07; QA fixes through 2026-12-09). The first draft, which also had a live camera and video, was narrowed the same day to photos you've already taken. Q1 and Q2 were settled as proposed (see DECISIONS). Phase 24 (Outside tools) is archived in `docs/specs/phase-24.md`. Every earlier rule still holds unless §0 changes it. That includes:
- every tool standing on its own, and every sidebar tool being a pipeline step;
- the file contract (`ResultRow`, Reveal/Open/Save a copy);
- accessibility, 960 × 600, light/dark;
- the performance rules and workspace isolation;
- the engine determinism rules (`viz/`): no `Math.random`, `Date` or `performance.now` in render code.

**What you asked for:** "a tool for just filters for beauty and like tiktok on steroids like sooooo many different cute filters and we can go crazy like all the way", and then: "for photos I've already taken, I want some cute looks".

**The answer in one paragraph:** **Glam** (module `glam`) puts cute looks on photos you already have. You drop in photos and it finds every face on this computer: 478 points per face, the expression (smiling, winking, mouth open…) and how the head is turned, plus where the hair and skin are. Then you flick through **174 looks in 15 collections**, each shown as a live thumbnail of *your* photo. A look can bring any of these:
- soft skin that keeps pores and freckles;
- makeup;
- eye and hair colour;
- face paint;
- stickers (ears, crowns, glasses…) that sit on the head at its angle;
- sparkles and hearts;
- colour looks (the Color Grader's, reused);
- frames.

Some looks react to the photo: smiling faces get hearts, a wink gets a star. You can also:
- stack up to 4 looks;
- roll a random new look with the dice;
- tweak anything and save your own looks;
- save one photo or all of them, make a grid of one photo in many looks, make a before/after, a photo strip, or "Make it move" (a short looping clip where the sparkles move).

No camera, no video, nothing leaves the machine, and no AI-generated images: every effect is shader maths and art drawn by our own code.

---

## 0. Rule amendments (approved 2026-12-07)

**0.1 Glam is a bespoke tool.** Under the "Bespoke tools" rule (Paint+ and Flipbook so far), Glam gets its own design language, "**Candy**" (§7.1):
- tokens under `[data-design="glam"]` in `tools/glam/ui/tokens.css`;
- components in `tools/glam/ui/**`;
- its own layout and motion.

It keeps everything the rule says it keeps: accessibility, 960 × 600, light/dark, colours from (its own) tokens, the kit's file contract and the global affordances.

**0.2 Originality.** "Like TikTok" is a vibe, not a source. Glam has:
- **no names** of other apps, their filter products or their branded effects. A test fails on a list of them in Glam's code and strings (§11.1);
- **no third-party art.** Every sticker, face-paint design, particle and frame is drawn by our own code (`glam/art/**`: vector paths and procedural shaders). Emoji fonts are never rasterised: they're licensed per platform and look different on Windows and macOS.

**0.3 Faces stay private** (a new App rule).
- **Face data stays local.** Face points, expression readings and hair/skin maps are computed on this machine. They are stored only per photo in `cache/glam/` (§4.3), never in the DB, never in Smart search, never in job options or logs, and never sent anywhere.
- **Glam never identifies anyone.** There's no recognition, no face embeddings and no matching across photos. Face numbers (0, 1, 2…) only mean "the faces in this photo, largest first".
- **"Forget faces"** (Glam → More) deletes every Glam face file; per photo, "Forget this photo's faces" does the same for one photo.

**0.4 Glam finds faces in the webview, not in the AI engine.** The face finder is Google's MediaPipe Tasks for Web (`@mediapipe/tasks-vision`, Apache-2.0), running as WebAssembly and WebGL in the webview:
- **Why there:** it's fast, small, and means Glam needs **no AI engine** (no Python, no torch). Its pack is FFmpeg plus about 20 MB of models.
- **The WebAssembly files** are bundled by Vite from the pinned npm package and loaded lazily, only by Glam and the render host (startup JS is unchanged).
- **The models** are pinned, sha256-verified downloads into `<models>/glam/` through `core.ModelProvider`, like every other model. The webview reads them through `MediaService` URLs (`fetchAll`). Nothing self-downloads.

  | Model | What for | Size |
  |---|---|---|
  | `face_landmarker.task` (v2, with blendshapes) | faces, expressions, head angle | ≈ 3.6 MB |
  | `selfie_multiclass_256x256.tflite` | hair / face skin / body skin / clothes / background | ≈ 16 MB |

  Spike S1 pins the exact URLs and hashes from the official model storage; nothing is guessed.
- **The canonical face mesh** (triangles and texture coordinates, from MediaPipe's `canonical_face_model.obj`, Apache-2.0, pinned commit) is converted once into `glam/face/mesh.ts` and credited in About → Licences.

---

## 1. Goals and non-goals

**Goals**
1. **Sooo many cute looks.** At least 174 built-in looks in 15 collections (§6), each made of layers anyone can tweak, plus Mix, Stack, saved looks and look files.
2. **Pretty, not plastic.** Smoothing keeps pores, edges and freckles (texture control). Makeup follows the face, keeps the skin's texture under it and sits at the head's angle.
3. **Fun that goes all the way.** Stickers placed with the head's angle, face paint mapped onto the face surface, warps, sparkles, looks that react to the expression in the photo, and "Make it move".
4. **The export matches the preview**, because both run the same passes on the same face data.
5. **A complete tool on its own:** batch, before/after, look grids, photo strips, Save a copy, Library history. On top of that it has a pipeline step.
6. **Fast.** Switching looks on a photo in ≤ 150 ms; look thumbnails computed only for cards on screen (§5.6).

**Design principles (for every look and control)**
- **Glam never changes skin tone.** It has no "whiten", "lighten" or "tan the skin" control and no look does it:
  - smoothing and evening keep each person's own local colour;
  - contour and highlight are relative to the person's own skin, never a fixed colour;
  - colour looks apply to the whole picture, never to skin alone.
- **Natural means natural.** The Natural collection has no reshaping. Reshaping lives in Glam, Doll and Funny looks and in Tweak → Shape, where it is labelled for what it is.
- **"Hold to compare"** is always one press away (button and `\`).

**Non-goals (this phase)**
- **The camera.** Glam never turns on the camera or microphone.
- **Videos** (Glam on video clips, and face effects in the Video Editor): §12, later.
- **Hand gestures** (peace sign → confetti): later.
- Generative or AI-restyled looks ("make me anime" models). Toon and anime-style looks are procedural (§6, Art & toon).
- Recognising people or remembering faces across photos.
- Body reshaping and background replacement (Background Remover already exists; "Sticker Me" uses the hair/skin map only for a cut-out border).
- 3D model stickers. Stickers are flat art placed with the head's angle (2.5D).
- Glam in the demo.

---

## 2. Concepts and words

- **Look:** a named set of **layers** (§3). Built-in looks belong to a **collection**. Saved looks are "Mine".
- **Amount:** one master slider per look, 0–150 % (default 100 %), that scales every layer's strength.
- **Stack:** up to 4 looks layered into one effective look (§3.3).
- **Mix:** a look made from parts of built-in looks by a seeded dice roll (§3.4).
- **Face data:** what Glam found in a photo, kept in `cache/glam/<photo key>/` (§4.3):
  - **faces:** per face, 478 points, 52 expression readings and the head's 4 × 4 pose matrix;
  - **parts:** a class map with background, hair, body skin, face skin, clothes and other.
- **Mood:** a 0..1 reading per face from the expression or the head's angle: smile, mouth open, eyes closed, wink, brows up, kiss, cheek puff, head tilt. A **reaction** is a look layer that shows only when a face's mood is on (§4.2).

---

## 3. The look (frozen after Wave 0)

### 3.1 Types (`frontend/src/glam/types.ts`)

```ts
export const GLAM_LOOK_VERSION = 1;
export type CollectionId =
  | "natural" | "glam" | "soft" | "doll" | "y2k" | "kawaii" | "fantasy" | "hair"
  | "eyes" | "funny" | "moods" | "seasons" | "dreamy" | "art" | "booth";
export type Hex = string; // "#rrggbb", validated

export interface GlamLook {
  v: 1;
  id: string;                 // [a-z0-9-]{1,48}; saved looks "mine-<base36>"
  name: string;               // 1..40 chars
  collection: CollectionId | "mine";
  blurb: string;              // ≤ 80 chars, one line ("Pink cat ears, whiskers and a button nose")
  tags: string[];             // ≤ 8, [a-z0-9-]{1,20}; used by search and Mix
  skin?: SkinLayer;
  shape?: ShapeLayer;
  makeup?: MakeupLayer;
  eyes?: EyesLayer;
  hair?: HairLayer;
  paint?: PaintItem[];        // ≤ 6
  stickers?: StickerItem[];   // ≤ 8
  color?: ColorLayer;
  fx?: FxItem[];              // ≤ 6
  frame?: FrameLayer;
  reactions?: Reaction[];     // ≤ 6
}

export interface SkinLayer {
  smooth: number;       // 0..1  edge-aware smoothing on face skin
  even: number;         // 0..1  reduces redness and blotches towards the person's own mean (never shifts it)
  glow: number;         // 0..1  dewy highlights on the high planes of the face
  keepTexture: number;  // 0..1  (default 0.5) how much pore-scale detail is added back
  body: boolean;        // also smooth body skin (neck, arms) from the parts map
}

export interface ShapeLayer {   // every field -1..1, 0 = unchanged; missing = 0
  eyes?: number; faceSlim?: number; jaw?: number; chin?: number; nose?: number;
  lips?: number; smile?: number; forehead?: number; head?: number; cheeks?: number;
  mirror?: "off" | "left" | "right";  // symmetric face from one side
  wobble?: number;                    // 0..1 jelly motion (only moves in "Make it move")
}

export interface MakeupLayer {
  lips?: { color: Hex; color2?: Hex; finish: "matte" | "satin" | "gloss" | "shimmer" | "ombre"; amount: number };
  blush?: { color: Hex; placement: "apple" | "draped" | "nose" | "heart" | "lifted"; amount: number };
  shadow?: { colors: Hex[]; style: "wash" | "smoky" | "cut-crease" | "halo" | "graphic"; amount: number; shimmer: number }; // colors 1..3
  liner?: { color: Hex; style: "tight" | "wing" | "puppy" | "cat" | "graphic" | "glitter"; amount: number };
  lashes?: { style: "natural" | "doll" | "spiky"; amount: number };
  brows?: { color?: Hex; fill: number; lift: number };     // lift -1..1 (a shape warp limited to the brows)
  contour?: { amount: number };                              // relative darkening of the person's own skin
  highlight?: { amount: number; color?: Hex };               // color tints the sheen only (champagne, pink, holo)
}

export type IrisStyle = "tint" | "solid" | "ring" | "galaxy" | "heart" | "star" | "slit" | "glow";
export interface EyesLayer {
  iris?: { color: Hex; color2?: Hex; style: IrisStyle; amount: number };
  sparkle: number;   // 0..1 catchlights
  brighten: number;  // 0..0.5 eye whites only (reddish veins reduced), never the iris or skin
}

export interface HairLayer {
  color: Hex; color2?: Hex;
  style: "solid" | "ombre" | "rainbow" | "highlights" | "roots" | "galaxy";
  amount: number; shine: number;
}

export interface PaintItem {      // a design mapped onto the face surface (canonical UV)
  design: PaintId;                 // see glam/art/paint/index.ts (≥ 30 designs)
  colors: Hex[];                   // 1..3
  finish: "matte" | "shimmer" | "glitter" | "neon";
  opacity: number;                 // 0..1
  seed?: number;                   // designs with randomness (freckles, gems)
}

export type Anchor =
  | "head-top" | "forehead" | "brows" | "eyes" | "left-eye" | "right-eye" | "nose" | "cheeks"
  | "left-cheek" | "right-cheek" | "mouth" | "chin" | "ears" | "face" | "around-head" | "shoulders";
export interface StickerItem {
  art: StickerId;                  // glam/art/stickers/index.ts (≥ 60)
  anchor: Anchor;                  // paired anchors (cheeks, ears, eyes) place a mirrored pair
  scale: number;                   // 0.2..3, in face widths × art's natural size
  offset?: [number, number];       // face units (1 = inter-eye distance), x right, y down
  colors?: Hex[];                  // 0..3 recolour slots of the art
  motion: "none" | "bob" | "wiggle" | "spin" | "pulse" | "float"; // only moves in "Make it move"
  behind: boolean;                 // hidden where the person (parts map ≠ background) is in front
}

export interface ColorLayer {      // the Color Grader's looks, reused as is
  look?: string;                   // a Color Grader built-in look id, or…
  recipe?: GradeRecipe;            // …an inline recipe (saved looks keep the recipe)
  wild: number;                    // 0..1
}

export type FxKind =
  | "sparkles" | "hearts" | "stars" | "petals" | "snow" | "confetti" | "bubbles" | "bokeh"
  | "embers" | "leaves" | "butterflies" | "glitter-dust" | "rainbow" | "lasers"
  | "light-leak" | "halation" | "haze" | "lens-flare" | "film-dust" | "flash";
export type Emitter = "screen" | "around-head" | "mouth" | "eyes" | "highlights" | "cheeks";
export interface FxItem {
  kind: FxKind; emit: Emitter;
  amount: number;                  // 0..1 density / strength
  size: number;                    // 0.25..4 relative
  speed: number;                   // 0..3 relative ("Make it move" only)
  colors?: Hex[];                  // 0..4 (else the kind's default palette)
  seed?: number;
}

export interface FrameLayer {
  kind: FrameId;                   // glam/art/frames/index.ts (≥ 12)
  colors?: Hex[];
  text?: string;                   // ≤ 40 chars; "{date}" → the photo's date (EXIF, else file date)
}

export type Mood = "smile" | "mouth-open" | "eyes-closed" | "wink" | "brows-up" | "kiss" | "cheek-puff" | "head-tilt";
export interface Reaction {        // shows only on faces whose mood is on
  when: Mood;
  fx?: FxItem;
  sticker?: StickerItem;
}

export type PaintId = string;      // validated against the art registry
export type StickerId = string;
export type FrameId = string;
```

Ranges are validated by `glam/validate.ts`, and an out-of-range value is an error, never a clamp. Go only checks the version, the size (≤ 64 KiB as JSON), `id` and `name`. The TS validator is the authority. Shared vectors live in `core/testdata/glam-looks.json` (valid and invalid examples; Go and vitest both run them).

### 3.2 Amount

`applyAmount(look, a)` with `a` from 0 to 1.5 returns a look whose numeric strengths are multiplied by `a`:
- strengths are `amount`, `opacity`, `smooth/even/glow`, shape fields, `sparkle`, `brighten`, `wild` and fx `amount`;
- each result is clamped to its range;
- sizes, speeds, colours, anchors and counts don't change.

At 0 the look is an exact identity, apart from the frame, which an Amount of 0 also removes.

### 3.3 Stack (`glam/merge.ts`)

`stackLooks(looks)` (1–4 looks, later looks on top) gives one effective look:
- **`skin`:** the maximum of each field; `body` is true if any look has it.
- **`shape`:** sum of each field, clamped to −1..1; the last look's `mirror` that isn't "off"; the maximum `wobble`.
- **`makeup`:** per item (lips, blush, …), the later look's item replaces the earlier one.
- **`eyes` and `hair`:** the later look's layer replaces the earlier one.
- **`paint`, `stickers`, `fx`, `reactions`:** concatenated, keeping the **last** N when over the cap. A note under the Stack chips says "Stack is full: the oldest stickers were dropped".
- **`color` and `frame`:** the later one wins.

The stack is shown as chips, can be reordered by drag or keyboard, and is saved with a saved look as its merged result.

### 3.4 Mix (`glam/mix.ts`)

`mixLook(seed, { collections?, wildness })` builds a look from the built-ins' own layers, so every part is a part we already designed:
- **The parts:** pick a palette from `glam/palettes.ts` (40 named palettes), then 3–6 slots from skin/makeup/eyes/hair/paint/stickers/color/fx/frame/reactions, weighted by `wildness`. Each slot takes its layer from a random built-in in the allowed collections, and colours are remapped into the palette.
- **The random source** is `mulberry32(seed)` only.
- **Determinism:** the same seed and arguments always give the same look. The dice button rolls a new seed. A mixed look is named from the palette and its main ingredient ("Peach Kitty #7f3a").

---

## 4. Finding faces

### 4.1 Finder (`frontend/src/glam/track/`)

- **`mediapipe.ts`:** loads tasks-vision lazily.
  - The WebAssembly comes from Vite `?url` imports of the pinned package's `wasm/` files, passed to `FilesetResolver` as explicit loader and binary paths.
  - The models come from `GlamService.ModelURLs()` → `fetchAll` → `modelAssetBuffer`.
  - It uses the GPU delegate and falls back to CPU, logged once.
- **`finder.ts`:** `createFinder({ maxFaces 1..6 })` gives `find(img: ImageBitmap) → FaceData`, in IMAGE mode.
  - **Faces:** landmarks, blendshapes and pose matrices. Faces are sorted largest first and numbered 0..n−1.
  - **Big photos:** the face model runs on the photo scaled to ≤ 2048 px on the long side. When no face is found there, it tries again on 4 overlapping tiles (for small faces in group shots), and merges duplicates by box IoU ≥ 0.3.
  - **Parts map:** the segmenter runs once on the whole photo (256 × 256 model input). For each face it runs again on a head crop: the face box × 2.6, square, clamped. The results are combined into one class map at ≤ 1024 px on the long side, so hair edges hold up.
- **Where it runs:** in a worker (`track/worker.ts`) when S1 finds tasks-vision works in a WebView2 worker; otherwise on the main thread of the window doing the work (logged in DECISIONS). It runs in two places:
  - the Glam view, for the photo on screen;
  - the main window's RenderHost (plan kind `glam-faces`, §8.4), for jobs and pipeline steps.

### 4.2 Moods (`glam/track/moods.ts`, pure)

Per face, 0..1:

| Mood | Reading |
|---|---|
| `smile` | `mean(mouthSmileLeft, mouthSmileRight)` |
| `mouth-open` | `jawOpen` |
| `eyes-closed` | `min(eyeBlinkLeft, eyeBlinkRight)` |
| `wink` | `|eyeBlinkLeft − eyeBlinkRight|`, gated by max > 0.6 |
| `brows-up` | `browInnerUp` |
| `kiss` | `mouthPucker` |
| `cheek-puff` | `cheekPuff` |
| `head-tilt` | `clamp(|roll| / 25°, 0, 1)` from the pose |

A mood is **on** at ≥ 0.5. A reaction draws on the faces whose mood is on. Tweak → Faces shows each face's moods as chips, and you can switch a mood on or off by hand per face. Your override is kept with the face data (§4.3), e.g. "count this as a smile".

### 4.3 Face data on disk

- **Where:** `cache/glam/<photoKey>/`, with `photoKey` = a hash of path + size + mtime (as `cache/visualizer`):
  - `faces.json`;
  - `parts.png` (8-bit grey, values 0..5);
  - `stage.<ext>`: the oriented, HEIC-converted copy the renders read (≤ 8192 px, as Color Grader's `stagePicture`).
- **`faces.json`** (frozen after Wave 0; `glam/track/format.ts` and `modules/glam/facedata.go`):

  ```json
  { "v": 1, "w": 4032, "h": 3024, "models": { "face": "<sha 12>", "parts": "<sha 12>" },
    "faces": [ { "box": [x, y, w, h], "score": 0.97,
                 "pts": "<base64 of f32[1434]: x, y in 0..1 of the photo, z relative>",
                 "shapes": "<base64 of f32[52] in MediaPipe's order>",
                 "pose": [16 numbers, column-major],
                 "moods": { "smile": true } } ],
    "parts": "parts.png", "createdMs": 0 }
  ```

  `moods` holds only your overrides. Limits: ≤ 6 faces, ≤ 1 MiB. Anything else counts as corrupt: the file is deleted and found again, with one log line.
- **Shared vectors:** `core/testdata/glam-faces.json` (Go and vitest read and write the same examples).
- **Saving from the view:** the Glam view finds faces itself, then saves them with `GlamService.SaveFaces(path, facesJson, partsPngBase64)`. Go validates the data and writes it atomically. Jobs reuse it. When it's missing, jobs ask the RenderHost (§8.3).
- **Pruning:** at start, in the deferred chores: older than 60 days, then oldest first above 2 GB. Forget faces deletes `cache/glam/`.

---

## 5. Rendering

### 5.1 One renderer

- **The engine:** Glam renders on the editor's `EditEngine`, like the Color Grader: a look compiles into **editor effects** (`EditPost[]`) on a one-clip edit of the staged photo. The same compiled effects draw:
  - the Stage preview;
  - the look thumbnails;
  - the still export (`RenderPlan.Still`);
  - "Make it move" (the edit worker's video stream over a still clip).
- **The plan:** `glam/plan.ts` `applyGlamPlan(project, plan, files)` is to Glam what `applyGradePlan` is to the grader: it compiles the look with the same `compileGlam` the preview uses and puts the posts and the face data on the first picture clip. It's called from `viz/edit/still.ts` and `viz/edit/worker.ts`.
- **Face data in passes:** `ClipAux` gains `faces?: { data: string }` (a `faces.json` URL; its `parts.png` is loaded alongside). The clip renderer binds:
  - `u_faces`: an RGBA32F data texture, 480 texels × faces (points, then pose, then box);
  - `u_faceCount`;
  - `u_parts`: the class map as R8, nearest.

  The GLSL helpers live in `GLSL_FACES`. `AuxKind` gains `"faces"` and `"parts"`. This extends the frozen aux contract; the extension is logged in DECISIONS.

### 5.2 Compile (`glam/compile.ts`, pure)

`compileGlam(look, amount, faceData, seed)` returns `{ posts: EditPost[]; needs: AuxKind[]; dropped: string[] }`. It emits, in this order:

| # | Pass (`viz/post/…`) | From | Needs |
|---|---|---|---|
| 1 | `glamshape` | `shape`, `makeup.brows.lift` | faces |
| 2 | `glamskin` | `skin`, `makeup.contour`, `makeup.highlight` | faces, parts |
| 3 | `glamhair` | `hair` | parts (faces for the head crop weighting) |
| 4 | `glammakeup` | `makeup` (lips, blush, shadow, liner, lashes, brows fill) | faces |
| 5 | `glameyes` | `eyes` | faces |
| 6 | `glampaint` | `paint` | faces |
| 7 | `gradelook` (+ gates, via `compileRecipe`) | `color` | — |
| 8 | `glamstickers` | `stickers`, reaction stickers | faces (parts for `behind`) |
| 9 | `glamfx` | `fx`, reaction fx | faces per emitter |
| 10 | `glamframe` | `frame` | parts for "sticker-border" |

- **Shape first:** the warp runs before everything else, and every later pass reads landmarks through the same warp (the CPU-side forward map, §5.3). Makeup lands on the warped face.
- **Which faces:** reactions are resolved per face at compile time from the moods (with your overrides). The face pick (All / Largest / chosen faces) limits every face layer.
- **Missing data:** a layer whose needs the photo lacks (no face found) is dropped and named in `dropped`. The UI shows one chip: "No face found — face layers are off".
- **Params:** every glam pass has two params:
  - `layer`: a JSON string of its layer slice, packed into a data texture once per distinct string, like `gradelook`'s `table`;
  - `amount`: a number 0..1.5.

  `"{}"` / amount 0 is an exact identity (tested).

### 5.3 Face geometry (`glam/face/`, pure TS, shared by all passes)

- **`mesh.ts`:** generated from the canonical model: 468 vertices' UVs and the triangle list (898 triangles in the canonical model; S1 confirms), plus the 10 iris points.
- **`regions.ts`:** named landmark index sets: face oval, lips (outer/inner), eyes and eyelids (upper/lower), irises, brows, nose bridge/tip/wings, cheekbones, apples of the cheeks, temples, forehead, jaw, chin. Plus UV masks per region, rasterised once into a 1024 × 1024 RGBA "region atlas" (lips, eye area, brows, cheeks, contour bands) by `regionAtlas.ts`.
- **`anchors.ts`:** sticker and emitter anchors from landmarks plus the pose:
  - `head-top` comes from the forehead points pushed out along the face's up vector by 0.55 face heights;
  - `ears` are approximated from the temple and jaw corners pushed out along the face's side vector;
  - scale is in face units: 1 unit = the inter-eye distance.
- **`pose.ts`:** yaw, pitch and roll from the matrix. Stickers sit at the head's angle (2.5D). Paired anchors fade out one side when it's turned away (|yaw| > 50°).
- **`warp.ts`:** builds the shape layer into ≤ 24 **local warps** per face. Each warp is one of:
  - a radial scale: eyes, lips, nose, head;
  - a directional pull: face slim, jaw, chin, forehead, smile corners, brows.

  Each warp has a centre, radius, direction and strength, with smooth falloff (`(1 − r²)³`). Rules:
  - **No folding:** each warp's strength is clamped so the displacement's gradient stays below 0.6, and the sum is re-checked on a sample grid (property test).
  - **Background stays put:** nothing moves beyond 1.6 × the face box.
  - **Mirror:** builds a symmetric face by warping the other half onto the reflected landmarks (left/right of the face's midline from the pose).
  - **Wobble:** a time-varying sum of the same warps; at time 0 (a saved photo) it's the identity.
  - **Outputs:** the pass gets the warps as uniforms (inverse map, solved per pixel with 3 fixed-point iterations). Other passes get `forwardPoints(pts, warps)` for the warped landmarks.
- **`meshDraw.ts`:** draws the face mesh in image space with per-vertex canonical UVs, into an offscreen target (RGBA16F) per face. Makeup and paint sample their designs in UV space through it. Lips and eyes have their own polygons for crisp inner edges (mouth opening and eyeball are cut out).

### 5.4 The passes (what each draws)

All passes follow the existing post rules: premultiplied linear HDR in and out, `PASS_HEAD`, deterministic (`ctx.rng(key)` only), and `f.integral` for anything that moves at a speed (only "Make it move" has time).

- **`glamskin`:** a guided filter (radius scales with face size) inside the face-skin mask. The mask is the parts map's face skin ∩ the face oval, minus the eyes, brows, lips and nostrils, feathered.
  - **Texture:** `keepTexture` adds back high-pass detail.
  - **Even:** pulls chroma variance towards the face's own mean chroma in OKLab. Luminance mean is preserved, so tone isn't shifted. Tested on the reference math.
  - **Glow:** a soft sheen on the forehead, nose bridge and cheekbones, modulated by the photo's own luminance.
  - **Contour / highlight:** multiply / screen of the person's own skin colour in the contour bands and on the high points.
  - **`body`:** extends smoothing to the body-skin class.
- **`glamhair`:** recolours hair-class pixels in OKLab:
  - target hue and chroma, keeping the original luminance structure; dark hair is lifted just enough that the colour shows (capped);
  - `ombre` and `roots` run along the head's up axis, from the top of the hair mask to its bottom;
  - `rainbow` and `galaxy` sample a procedural gradient or noise in head space;
  - `highlights` are noise strands along the hair's flow, from the structure tensor of the image;
  - `shine` is an anisotropic sheen;
  - mask edges are refined with a joint bilateral upsample of the class map on the photo.
- **`glammakeup`:** colour blends that keep the skin's texture:
  - **lips:** a multiply/overlay mix by finish; `gloss` adds a specular from the photo's luminance plus the light direction from the pose; `shimmer` adds seeded glints; `ombre` blends `color` → `color2` from outer to inner;
  - **blush:** placements are UV-space shapes;
  - **shadow:** styles are UV-space gradients between the lid crease and the lash line;
  - **liner:** shapes are drawn in UV space, extended past the outer corner for wing and cat;
  - **lashes:** procedural strands along the upper eyelid points, thickened by style;
  - **brows fill:** fills the brow region with hair-like strokes in the brow colour (default: the brows' own colour, darkened slightly).
- **`glameyes`:** iris recolour inside the iris circle (from the iris points) ∩ the eyelid opening; nothing for closed eyes.
  - styles are procedural; `heart`, `star` and `slit` shape the pupil;
  - `sparkle` places catchlights on the pose's light side;
  - `brighten` works on the eye whites only (the eyelid opening minus the iris), lifting luminance a little and reducing red.
- **`glampaint`:** each `PaintItem` samples its design from the paint atlas (§5.5) in canonical UV through `meshDraw`. Finishes:
  - `shimmer`: glints;
  - `glitter`: seeded flakes;
  - `neon`: an emissive glow, a blurred copy added on top.
- **`glamstickers`:** sprites from the sticker atlas, placed at anchors with the pose's rotation and a perspective squash from yaw/pitch. `behind` multiplies by (1 − person mask), where the person mask is the parts map ≠ background. `motion` only moves in "Make it move".
- **`glamfx`:** particles drawn with `QuadBatch` SDF shapes and atlas sprites.
  - **Emitters:** screen, around-head (a ring in head space), mouth (out along the face's forward vector, projected), eyes (lasers are beams), highlights (bright spots of the photo) and cheeks.
  - **Placement:** seeded per (emitter, face number). A still is a frozen moment of the same particle system "Make it move" plays.
  - **Light kinds** (light-leak, halation, haze, lens-flare, film-dust, flash) reuse the existing posts' shaders through their exported GLSL where those exist (`halation`, `lightleak`, `glow`) instead of copying them.
- **`glamframe`:** frames drawn from the frame atlas plus text in the app's bundled UI fonts (`viz/text`). **`sticker-border`** is a die-cut white outline around the person from the parts map, on a pastel background. The photo strip layout is done at export (§7.5), not by this pass.

### 5.5 Art (`glam/art/`)

- **What it is:** all art is our own, drawn by code:
  - `stickers/*.ts`, `paint/*.ts` and `frames/*.ts` each export `{ id, label, slots: number, draw(ctx: OffscreenCanvasRenderingContext2D, size, colors) }`, using Path2D, gradients and procedural patterns;
  - particles are SDF shapes in GLSL (`fx/shapes.glsl.ts`).
- **Atlases:** rasterised at first use into atlases: stickers 512 px per item, paint designs 1024 × 1024 in canonical UV, frames at the output's size per render.
  - Atlases are cached per page by (id, colours).
  - The rasterisation is deterministic for a given machine. GlamLab goldens are per machine, like VizLab's.
- **Minimum counts:** 60 stickers, 30 paint designs, 16 particle shapes, 12 frames, listed in each folder's `index.ts`. Every built-in look's references must exist (test).
- **Planned sets:**
  - **Stickers:** cat ears, bunny ears, bear ears, puppy ears + nose + tongue, fox ears, deer ears, frog hat, chick, bow, flower crown, leaf crown, halo, devil horns, unicorn horn, butterfly clips, star clips, heart clips, crown, tiara, party hat, beanie, sunglasses (×4 styles), heart glasses, star glasses, nerd glasses, whiskers, pink nose, freckle hearts, hearts (×3), stars (×3), sparkle cluster, cloud, rainbow, moon, sun, speech bubbles "yay!"/"omg"/"cute", wings (fairy, angel, bat), antlers, snowflake, pumpkin, ghost, bat, Santa hat, bunny nose, panda patches, blush stickers, kiss mark, cherries, strawberry, mushroom, daisy, sakura, lightning, exclamation, question, music notes, "zzz", and more.
  - **Paint:** freckles (natural, star, heart, gold), glitter tears, rhinestone gems, butterfly mask, mermaid scales, galaxy cheeks, constellation, moon brow, tiger stripes, cat face, skeleton, sugar flowers, pierrot tear, rainbow cheeks, holo highlighter, frost lace, war-paint stripes, dragon scales, leaf vines, petals, stars across the nose, heart on the cheek, lightning bolt, sequins, pearl dots, spiderweb, pumpkin cheeks, snowflake cheeks, hearts under the eyes.
  - **Frames:** Polaroid, film strip, scrapbook with tape, heart vignette, Y2K window, chrome bubble, trading card, magazine cover, postcard, date stamp, sticker border, knit (winter).

### 5.6 Performance budgets (checked by GlamLab)

| What | Target (Windows dev box) |
|---|---|
| Find faces, 12 MP photo, 1 face | ≤ 1.5 s (first photo of a session ≤ 4 s with model load) |
| Look switch, 12 MP photo, preview at window size | ≤ 150 ms to the new frame |
| Look thumbnails | cards on screen only, ≤ 4 in flight, from a ≤ 512 px stage, cached per (look, amount, photo) |
| Save, 12 MP photo, heaviest look | ≤ 3 s |
| Make it move, 5 s at 1080p30 | ≤ 15 s |

If a budget isn't met, record the measured number in DECISIONS and say what was done about it.

---

## 6. Built-in looks (`glam/looks/<collection>.ts`)

**How they're built and checked:**
- Each look is data (`GlamLook`), with a name and a blurb.
- Built-ins validate, have unique IDs and names, and every collection has ≥ 10 looks (tests).
- They are reviewed visually in GlamLab sheets (§11.3), and tuned there until each one looks good on the QA faces.
- The ingredients below are the brief for each look, not a straitjacket.

**Natural glow** (`natural`, no shape):
- Fresh Face: light smooth, even.
- No-Makeup Makeup: smooth, tinted lip, brushed brows.
- Dewy: glow .6.
- Sun-Kissed: warm colour look, light freckles, nose blush.
- Clean Girl: glow, gloss lip, brows.
- Soft Focus: light halation.
- Morning Light: soft light leak.
- Rosy: apple blush.
- Glass Skin: glow .8, highlight.
- Peachy: peach blush and lip.
- Matte Velvet: matte skin, satin lip.
- Golden Hour: warm look, highlight, lens flare.

**Full glam** (`glam`):
- Red Carpet: red matte lip, wing, contour.
- Smoky Night: smoky shadow, nude lip.
- Cut Crease: two-tone shadow, lashes.
- Nude Gloss.
- Berry Stain.
- Bronze Goddess: bronze shadow, highlight, warm look.
- Siren Eyes: cat liner, slim .2.
- Old Hollywood: red lip, wing, mono look with the lips kept red.
- Disco Glam: shimmer lip, glitter liner, sparkles.
- Champagne: champagne highlight and shadow.
- Plum Noir.
- Coral Pop.

**Soft & pastel** (`soft`):
- Strawberry Milk.
- Cloud Nine: haze, pastel look.
- Peach Fuzz.
- Lavender Haze.
- Cotton Candy: pink-blue ombre hair, blush.
- Bunny Blush: draped blush, small bunny ears.
- Marshmallow.
- Baby Blue.
- Mint Choco.
- Sakura: petals, pink look.
- Honey Glow.
- Dreamy Doll: eyes .2, doll lashes.

**Doll & porcelain** (`doll`):
- Porcelain: smooth .7, rosy lip.
- Big-Eye Doll: eyes .45, iris sparkle.
- Button Nose: nose −.4, blush.
- Rosebud Lips: lips −.2, ombre lip.
- Lash Queen.
- Painted Freckles.
- Music Box: doll lashes, pastel look, frame.
- Cameo: soft vignette, rose lip.
- Tea Party: heart blush, bow.
- Pinafore.

**Y2K & sparkle** (`y2k`):
- Chrome Heart: chrome frame, glitter.
- Butterfly Clips.
- Lip Gloss Era.
- Frosted: frosted blue shadow.
- Bling: sparkles on highlights.
- Pixel Babe: pixel frame.
- Star Freckles.
- Glitter Bomb.
- Iridescent: holo highlighter paint.
- Flip Phone: low-fi look, date stamp.
- Rhinestones: gem paint.
- Disco Ball: bokeh, glitter dust.

**Kawaii** (`kawaii`):
- Kitty: cat ears, whiskers, pink nose.
- Bunny.
- Bear Cub.
- Puppy: ears, nose, tongue when the mouth is open.
- Fox.
- Fawn: deer ears, spot freckles.
- Froggy: frog hat.
- Chick.
- Hamster: cheeks +.4, blush.
- Panda: eye patches.
- Big Bow.
- Heart Eyes: heart irises, floating hearts.
- Angel: halo, glow.
- Little Devil: horns, red iris ring.

**Fantasy** (`fantasy`):
- Fairy: gold freckles, sparkles, wings behind.
- Mermaid: scales, teal hair, bubbles.
- Galaxy Skin: galaxy cheeks, star irises.
- Unicorn: horn, rainbow hair.
- Moon Child: moon brow, silver freckles.
- Ice Queen: frost lace, icy irises, snow.
- Fire Spirit: embers, amber irises.
- Forest Nymph: leaf crown, vines.
- Celestial: constellation.
- Vampire: red irises, dark lip, haze (no skin change).
- Dragon: dragon scales, slit irises.
- Siren of the Deep: dark teal look, glowing irises.

**Hair colour** (`hair`):
- Pastel Pink.
- Lilac.
- Ocean Blue.
- Mint.
- Cherry Red.
- Copper.
- Platinum.
- Blue-Black.
- Rainbow.
- Sunset Ombre.
- Galaxy Ombre.
- Peekaboo Highlights.

**Eye colour** (`eyes`):
- Ice Blue.
- Emerald.
- Amethyst.
- Honey.
- Storm Grey.
- Galaxy.
- Heart Pupils.
- Star Pupils.
- Cat Eye.
- Glow Ring.

**Funny** (`funny`):
- Bug Eyes: eyes 1.
- Tiny Face: head −.6.
- Bobblehead: head +.8.
- Long Face.
- Wide Face.
- Mega Smile.
- Fish Lips.
- Alien: big dark irises, forehead +.6, green paint.
- Squish.
- Mirror Twin: mirror left.
- Jelly: wobble .8 (wiggles in "Make it move").
- Big Nose.

**Moods** (`moods`, react to each face's expression):
- Smile Hearts: smile → hearts around the head.
- Kiss Kiss: kiss → a heart stream from the lips.
- Rainbow Mouth: mouth open → a rainbow.
- Wink Star: wink → a star and sparkle.
- Sleepy: eyes closed → "zzz", moon and stars.
- Surprise!: brows up → "!" sticker and burst.
- Cheeky: cheek puff → blush bubbles.
- Giggles: smile + mouth open → confetti.
- Tilted Halo: head tilt → a tilted halo and sparkles.
- Laser Eyes: brows up → lasers from the eyes.
- Sweet Pea: smile → flower crown; otherwise a single daisy.
- Party Face: any mood → party hat and confetti.

**Seasons** (`seasons`):
- Snow Day.
- Cozy Winter: knit frame, snow, rosy.
- Twinkle Lights: coloured bokeh.
- Spring Blossom.
- Summer Sun: sunglasses, light leak, freckles.
- Beach Day: sunglasses, bubbles.
- Autumn Leaves.
- Pumpkin Spice.
- Spooky: bats, fog, dark lip.
- Skeleton paint.
- Valentine: hearts, red lip.
- New Year: party hat, confetti, sparkle frame.

**Dreamy & film** (`dreamy`, using the Color Grader's looks):
- Disposable: flash, date stamp.
- Instant Photo: Polaroid frame, faded.
- Super 8.
- Halation Dream.
- Haze.
- Lens Bloom.
- Bokeh Night.
- Rainbow Leak.
- Film Noir.
- Vintage Rose.
- 35mm.
- Hazy Summer.

**Art & toon** (`art`, procedural, using the existing posts: outline, posterize, halftone, mono, duotone, pixelate):
- Comic.
- Sketch.
- Watercolour.
- Pop Art.
- Neon Outline.
- Pastel Crayon.
- Pixel.
- Risograph.
- Cel Shade.
- Ink Wash.

**Booth & frames** (`booth`):
- Photo Strip.
- Instant.
- Scrapbook.
- Sticker Me: sticker border on pastel.
- Heart Frame.
- Film Strip.
- Cover Star: magazine frame, headline text.
- Trading Card.
- Retro Window.
- Postcard.

---

## 7. The tool

### 7.1 Design language "Candy" (`tools/glam/ui/`)

- **Light ("Candy"):** cream paper background, bubble-gum pink and lilac accents, mint for success, soft inner shadows. Look cards are die-cut stickers: a rounded rectangle with a 3 px white rim and a soft drop shadow.
- **Dark ("After-party"):** a deep plum background, neon pink and cyan accents, the same sticker cards with a glowing rim.
- **Type:** the app's UI font, with rounded weights for collection names.
- **Motion:**
  - cards wobble 2° on hover;
  - the stage cross-fades 120 ms on look change;
  - the collection switch bounces cards in (staggered 20 ms).

  All motion is off with `prefers-reduced-motion`.
- **Tokens:** every colour is a `--gl-*` token in `tokens.css`. Look art and look colours are data and exempt.

### 7.2 Layout

```
┌ ToolHeader (portalled): Glam · undo/redo · More · [Save ▾] ─────────────────┐
│ rail │                       Stage (edge to edge)                     │
│ ♥ ⟲  │   face chips (if > 1 face) ········· [Hold to compare] [Tweak]  │
│ 🌿 💄 │                                                                 │
│ ...  │              ─ Amount ●──────── 100 % ─                          │
│ 🎲   ├─────────────────────────────────────────────────────────────────┤
│ Mine │  Stack: [Kitty ×] [Sakura ×] +      Photos (12) ▸                │
│      │  ‹ [card][card][card][card][card][card][card][card] ›          │
└──────┴─────────────────────────────────────────────────────────────────┘
```

- **Rail (72 px; 56 px when narrow):** Favourites, Recent, the 15 collections (round candy icons with tooltips), Mix (dice), Mine. It never scrolls. When it can't fit, collections overflow into a "More collections" popover.
- **Look carousel:** live thumbnails of *your* photo in each look of the collection, with the name under each.
  - Click applies the look; ♥ favourites it (on hover/focus); "+" stacks it.
  - ←/→ moves between looks, like swiping. ↑/↓ changes collection.
  - The selected card is raised. A look whose face layers were dropped shows a small "no face" dot.
- **Stack chips** appear above the carousel when the stack has more than one look. You can drag to reorder and × to remove.
- **Photos (n):** a click-in with the photos you added (thumbnails). Choosing one switches the Stage. Each photo remembers its own look until you save. "Same look for all" applies the current look to every photo.
- **Tweak:** a click-in drawer (right) with one section per layer: Skin, Shape, Makeup, Eyes, Hair, Face paint, Stickers, Colour, Sparkle (fx), Frame, Moods, Faces.
  - Each section has an on/off switch and a few controls: sliders, swatches (palette plus a picker) and art pickers (grids of the art, drawn in the current colours).
  - **Faces:** which faces get the look (All / Largest / pick by chip); each face's moods with on/off overrides; "Forget this photo's faces".
  - Changing anything makes the look "Edited: <name>", with **Save as my look** and **Reset**.
- **Hold to compare:** while the button or `\` is held, the Stage shows the original.
- **Save ▾:**
  - **Save** (the default): this photo in its look;
  - **Save all photos** (each in its own look);
  - **Look grid…**;
  - **Make it move…**;
  - **Before / after…**;
  - **Photo strip…** (2–4 photos).
- **More:** Import look…, Export look…, Forget faces, Open the Glam folder in the Library.
- **Results:** the "Made" click-in lists this session's and earlier results (`ResultRow`: drag, Send to, Reveal, Open, Save a copy). After an export, `LastExport` shows in the bar.

### 7.3 States

| State | What shows |
|---|---|
| No photo | Candy empty state: a drop zone ("Drop your photos"), **Add photos**, **From Library**, and the tagline "Hundreds of cute looks for your photos. All on this computer." |
| Pack missing | one `DepsGate` banner: "Glam needs its face models (≈ 20 MB) and FFmpeg" → install the Glam pack |
| Finding faces | the Stage shows the photo with non-face layers live and a shimmer "Finding faces…". Cards show their non-face layers until the faces are ready |
| No face found | chip "No face found — face layers are off" (colour, sparkles and frames still apply). Tweak → Faces explains: faces must be ≥ 48 px and mostly facing the camera |
| Saving | the Save button turns into progress with Cancel; the job also shows in the tray |
| Error | the kit's error banner with the AppError's message and hint |

### 7.4 Keyboard

| Key | Does |
|---|---|
| ← / → | previous / next look |
| ↑ / ↓ | previous / next collection |
| `\` (hold) | compare with the original |
| `[` / `]` | Amount −/+ 10 % |
| F | favourite the look |
| M | Mix (new roll) |
| T | open Tweak |
| Mod+S | Save |
| Mod+O | add photos |

All keys are listed in the "?" overlay and as palette commands.

### 7.5 Exports (all are `glam` jobs, §8.2)

| Export | Output |
|---|---|
| Save | same format as the photo by default (JPEG/PNG/WebP choice; HEIC saves as JPEG); metadata copied as Color Grader does (`copyMetadata`), at full resolution (≤ 8192 px) |
| Look grid | one photo through 4–16 chosen looks (the current stack plus picks from a checklist), a grid PNG/JPEG with optional names under each tile |
| Make it move | a 2–10 s seamless loop (`.mp4`, and optionally a `.gif` through the FFmpeg palette as `gif` does). Sparkles, stickers' motion, wobble and glitter animate; the loop seam is hidden by rendering t ∈ [0, T) with the particles warmed up from −8 s |
| Before / after | side by side or a diagonal split |
| Photo strip | 2–4 photos stacked into a 2 × 6 in strip at 600 dpi (1200 × 3600), with the frame's text at the bottom |

Names:
- Save, Make it move and Before / after: `<photo name> — <look name>.<ext>`, made unique;
- Look grid: `<photo name> — look grid.<ext>`;
- Photo strip: `Photo strip <date>.<ext>`.

Folders:
- `<library>/Glam/` for results;
- `Glam/Grids/` for look grids;
- `Glam/Moving/` for Make it move.

Lineage is recorded with `OutputFrom`. Glam never changes your photos: it always writes new files.

### 7.6 Saved looks and look files

- **Saved looks** live in `<support>/glam/looks.json`, at most 200 (`GlamService.Looks/SaveLook/RenameLook/DeleteLook`). Names are unique; saving with a taken name asks to replace.
- **Look files:** **Export look…** writes `<name>.glamlook`, the look's JSON plus `{"app":"toolbox-glam","v":1}`. **Import look…** reads one or more of those files: ≤ 64 KiB each, validated, and an ID clash gets a new ID.
- **Favourites and Recent** (the last 24) are kept in module state (`SetModuleState`). So is the open session: the photos and each one's look.

---

## 8. Go side

### 8.1 Module (`modules/glam/`)

- **`glam`** (sidebar tool): name "Glam", icon `sparkles`, category Photo.
  - Accepts jpg, jpeg, png, webp, heic, heif, tif, tiff and bmp.
  - Requires `ffmpeg` (WebP, Make it move); the models come through `ModelProvider`.
  - `OutputSubdir` is "Glam". It's `Interactive` for single-photo jobs.

### 8.2 Options (`options.go`)

```go
type Action string
const (
    ActionSave    Action = ""        // one photo in its look
    ActionGrid    Action = "grid"
    ActionMove    Action = "move"
    ActionCompare Action = "compare"
    ActionStrip   Action = "strip"   // 2–4 inputs in one job
)

type Options struct {
    Action   Action   `json:"action,omitempty"`
    LookJSON string   `json:"lookJson"`        // the effective look (stack merged), ≤ 64 KiB
    Amount   float64  `json:"amount"`          // 0..1.5
    Seed     uint32   `json:"seed"`
    Faces    FacePick `json:"faces"`
    Format   string   `json:"format"`          // "same" | "jpg" | "png" | "webp"
    Grid     *Grid    `json:"grid,omitempty"`    // LooksJSON 4..16, Cols 2..4, Labels
    Move     *Move    `json:"move,omitempty"`    // Seconds 2..10, GIF bool
    Compare  *Compare `json:"compare,omitempty"` // Layout "side" | "split"
    Strip    *Strip   `json:"strip,omitempty"`   // Text string
}
type FacePick struct {
    Mode string `json:"mode"` // "all" | "largest" | "picked"
    IDs  []int  `json:"ids"`  // face numbers (picked)
}
```

"Save all photos" submits one job per photo, each with that photo's look.

### 8.3 Run

1. Stage the photo (`stage.<ext>`, as Color Grader's `stagePicture`).
2. Get the face data. Use the cache when it's there. Otherwise ask the RenderHost with plan kind `glam-faces`, which returns the `faces.json` + `parts.png` in one JSON reply (`{"faces": {...}, "partsPng": "<base64>"}`). Then validate it and cache it.
3. Render through a RenderPlan with `Edit` (a one-clip edit of the stage), `Glam` and:
   - **Save:** `Still`. The host writes the file; Go copies the metadata and registers the output.
   - **Grid:** one `Still` per look into TempDir, then a pure-Go composite.
   - **Move:** a stream plan over a still clip of `Seconds`, then FFmpeg into mp4 (+ GIF).
   - **Compare:** `Still` plus the original, composited in pure Go.
   - **Strip:** pure Go, plus the frame text drawn by a `Still` of the strip canvas through the host.

With no window open, jobs and steps that need the RenderHost wait with `core.ErrWaiting("Open Toolbox to render")`, as Composer's do.

### 8.4 Plan types (`core/viz/types.go`, added in Wave 0)

```go
// GlamPlan applies a Glam look to the edit's first picture clip
// (frontend/src/glam/plan.ts applyGlamPlan: the preview's compiler).
type GlamPlan struct {
    LookJSON string  `json:"lookJson"`
    Amount   float64 `json:"amount"`
    Seed     uint32  `json:"seed"`
    Faces    string  `json:"faces"`     // "all" | "largest" | "picked:0,2"
    FaceData string  `json:"faceData"`  // faces.json path → URL when the plan is written ("" = none found)
    TimeMs   int64   `json:"timeMs"`    // 0 for stills
}
// GlamFacesPlan asks the host to find faces in a staged photo (single JSON reply).
type GlamFacesPlan struct {
    Image    string `json:"image"`
    MaxFaces int    `json:"maxFaces"` // 6
}
// GlamMixPlan asks the host for a mixed look (single JSON reply: the look).
type GlamMixPlan struct {
    Seed        uint32   `json:"seed"`
    Collections []string `json:"collections"`
    Wildness    float64  `json:"wildness"`
}
```

- `RenderPlan` gains `Glam *GlamPlan` (with `Edit` and `Still`, or with `Edit` for a stream), `GlamFaces *GlamFacesPlan` and `GlamMix *GlamMixPlan` (each alone).
- `hostKind()` maps those two to the new single-reply kinds `"glam-faces"` and `"glam-mix"`, answered like `recipe`.
- `RenderStart.Kind` gains both. RenderHost handles them with `glam/track/finder.ts` and `glam/mix.ts`.

### 8.5 Service (`service.go`, `GlamService`)

```go
Defaults() Options
Enqueue(paths []string, opts Options) ([]core.Job, error)
FaceState(path string) (FaceState, error)                         // {state: ready|missing, faces: n, moods per face, facesUrl, partsUrl, stageUrl}
SaveFaces(path, facesJSON, partsPNGBase64 string) error            // validated, atomic
SetMood(path string, face int, mood string, on *bool) error        // nil = back to automatic
ModelURLs() (ModelURLs, error)                                     // MediaService URLs of the two models; CodeDependencyMissing when not installed
Looks() ([]SavedLook, error); SaveLook(SavedLook) (SavedLook, error); RenameLook(id, name string) error; DeleteLook(id string) error
ImportLooks(paths []string) ([]SavedLook, error); ExportLook(id, path string) error
ForgetFaces(path string) error                                     // "" = all
StepShape() StepOptions
```

`SavedLook` is `{id, name, lookJson, createdMs}`. The staged copy is made by `FaceState` when missing (fast; the same `stagePicture`).

### 8.6 Other Go changes

- **`modules/glam/models.go`:** two pinned `{file, url, sha256, bytes}` presets, `FetchModel` (Go downloads with sha verification; no engine involved). The pack component is `glam-faces` ("Glam face models", Apache-2.0).
- **`core/packs/catalog.go`:** the new pack **Glam** (`glam`, icon `sparkles`), with components `ffmpeg` and `glam-faces`. It unlocks `glam` (needs `glam-faces`).
- **main.go wiring:** `wiring_glam.go` (register, service, deferred `PruneCache`).
- **CLAUDE.md:** a new "Glam (Phase 25)" section, plus the "Faces stay private" App rule.

---

## 9. Pipeline step and template

- **Step `glam`** ("Give photos a Glam look"). Accepts pictures; produces role `glammed`; one job per photo.
- **StepOptions:**

  ```go
  { Look string; LookJSON string /* resolved by the step editor, hidden */; Amount float64;
    Mix bool; MixCollections []string; Seed uint32 /* takes {vars} */;
    Faces string; Format string; Move bool; MoveSeconds int }
  ```

  With `Mix` on, each photo gets `mixLook(seed + itemIndex, …)` through the host's `glam-mix`. Without a window, it waits as other render steps do.
- **StepUI** (`pipelines/steps/glam.tsx`): a look picker (collections and Mine, thumbnails of a built-in sample card, not of your photos), Amount, Mix with collection checkboxes, Faces, Format, Make it move. Param overrides go in `paramDefs.ts`.
- **Template 34, "Glam party pack":** Glam (Mix from Kawaii + Moods + Y2K, a different look per photo) → Zip, with a run parameter "Collections".

---

## 10. Errors and edge cases

| Case | Behaviour |
|---|---|
| Models not installed | `ModelURLs` returns `CodeDependencyMissing`; the view shows the DepsGate; jobs fail fast with the install hint |
| WebGL2 or the GPU delegate fails | CPU delegate (slower, logged); if WebGL2 itself is missing, `GLUnavailableError` → "Glam needs graphics acceleration" |
| No face / face too small (< 48 px) / side view | face layers dropped, chip shown; colour, sparkles and frames still apply |
| > 6 faces | the 6 largest are found; chip "6 of the faces" |
| Something in front of the face (a hand, a cup) | the face mesh carries on underneath; makeup may draw over it. Accepted |
| Sunglasses / closed eyes | eye layers skip faces whose eyes aren't visible (closed by the mood reading; iris not found) |
| HEIC / huge photos | staged like grade (≤ 8192), EXIF orientation applied |
| Corrupt face data | deleted and found again once; second failure → `AppError{code:"glam.faces"}` "Couldn't read the faces in this photo" |
| Saved looks file corrupt | renamed to `looks.broken-<ts>.json`, empty list, one toast |
| Look file invalid | "This isn't a Glam look (or it's from a newer version)" |
| Disk full | the usual job error with hint |

---

## 11. Tests and acceptance

### 11.1 Automated

- **Go (`modules/glam`, `core/viz`, `core/packs`, main):**
  - options validation table;
  - face data validation plus vectors and the corrupt-input limits;
  - `SaveFaces` atomicity, `SetMood`, cache layout, prune (age and size);
  - looks store (cap, unique names, rename, delete, import/export, corrupt file);
  - planning for each action, and `ErrWaiting` without a host;
  - Move's FFmpeg argv (fake FFmpeg via re-exec);
  - `Chainable` (Describe, Prepare, Mix through a fake host);
  - the pack catalog (every non-hidden module in one pack);
  - `TestEveryToolIsAPipelineStep` and `workspace_isolation_test` pass.
- **TS (vitest):**
  - **`validate`:** shared vectors, every built-in valid, ≥ 174 looks, every collection ≥ 10, unique IDs and names, all art references exist, Natural has no `shape`;
  - **`applyAmount`:** 0 = identity apart from the frame, clamping;
  - **`stackLooks`:** each merge rule, caps;
  - **`mixLook`:** deterministic per seed, within caps, the palette applied;
  - **`compileGlam`:** order, dropped layers without faces, reactions per face mood and overrides, face pick, identity at `{}`;
  - **face geometry on synthetic faces:** the canonical mesh is posed by known yaw/pitch/roll and projected. Tests cover anchors, pose angles, region sets, and that `mesh.ts` has valid indices;
  - **warps:** a property test of no fold-over (Jacobian > 0 on a grid) for random shape layers, nothing moving beyond 1.6 × the face box, identity at 0;
  - **reference maths:** skin "even" keeps the mean luminance and mean chroma; hair recolour keeps luminance order;
  - **moods:** readings and thresholds;
  - **face data format:** round-trip and vectors;
  - **`GlamView`:** empty, missing pack, finding faces, no face, several photos with a look each, keyboard, Hold to compare, Tweak edits → "Edited", Save as my look, mood overrides, `ResultRow`/`LastExport`;
  - **the step editor and `everyTool.test.tsx`;**
  - **`architecture.test.ts`:** `src/glam/` never imports `src/tools/`; `tools/glam` imports no other tool;
  - **originality:** no banned names (other apps and their branded effects) in `src/glam/**`, `src/tools/glam/**` and `modules/glam/**`;
  - **no camera:** nothing under `src/glam/**` or `src/tools/glam/**` calls `getUserMedia` or `MediaRecorder`;
  - **`iconNames.test.ts`.**

### 11.2 What can't be tested without a GPU

The passes' GL code is checked in GlamLab (§11.3). Their maths has a CPU reference in `glam/math/*.ts`, kept line by line equal to the GLSL like `grade/math.ts`.

### 11.3 GlamLab (dev only)

- **Run:** `TOOLBOX_GLAMLAB=1 TOOLBOX_VIEW=glamlab bin/toolbox.exe`, with the sandbox env vars.
- **Inputs:** the QA photos (§11.4), with faces found by the lab on first run. Plus a **synthetic mannequin**: a face drawn by our code from the canonical mesh, with face data injected from the posed mesh. It needs no detector, so it works anywhere.
- **Output:** every look in every collection on every photo, written to `<support>/tmp/glamlab/`:
  - `sheet-<collection>-<photo>.png`;
  - `hash.json` (goldens per machine);
  - `times.json` (find, switch, save, move);
  - `tone.json` (the skin-tone check of acceptance item 4);
  - `done.json`.
- **Narrowing:** `TOOLBOX_GLAMLAB_ONLY=<look id>`, `TOOLBOX_GLAMLAB_PHOTO=<name>`.

### 11.4 QA photos (never committed)

- `frontend/scripts/glam-qa-fixtures.mjs` downloads a pinned set of **public-domain portraits** into `.dev/glam-qa/`, with URLs and sha256 in the script. The portraits are works of the US federal government, e.g. NASA astronaut portraits. The set has at least 6 people of different skin tones, ages and hair, 2 with glasses, 1 smiling with an open mouth, and 1 group photo with 3+ faces.
- Nothing from these goes into the repo, a committed screenshot or the demo. QA screenshots stay in `.dev/`. Your own photos are never used for development or tests.

### 11.5 Acceptance (sandbox app, 1180 × 720 and 960 × 600, light and dark)

1. **Install:** install the Glam pack from the DepsGate; both models verify.
2. **Speed:** drop a portrait. Faces are found within the budget, the carousel shows the face in looks, and ←/→ switches looks at ≤ 150 ms each.
3. **Kawaii:** Kitty, Bunny and Heart Eyes sit right on all 6 QA faces, including tilted heads (GlamLab sheets reviewed).
4. **Beauty:** at Amount 100 % Natural looks keep pores and freckles. "Hold to compare" works. Skin tone is unchanged: the mean OKLab L, a, b of the face-skin mask moves ≤ 2 % for every Natural look on every QA photo (`tone.json`).
5. **Moods:** Smile Hearts shows on the smiling face and not on the others in the group photo; turning a mood on by hand adds it.
6. **Group photo:** all faces get the look; Faces → Largest limits it; a picked face chip limits it.
7. **Tweak:** change the lip colour and hair, then Save as my look. It appears in Mine, exports as `.glamlook` and imports back.
8. **Stack and Mix:** stack Sakura + Kitty + Disposable. Mix 10 rolls gives 10 different, valid looks; the same seed gives the same look.
9. **Exports:** Save, Save all photos (12 photos, each with its own look), Look grid (9 looks), Make it move (5 s mp4 + gif, loops seamlessly), Before / after and Photo strip all work, with `ResultRow` actions and Library lineage. The original photos are byte-identical afterwards.
10. **Saved matches preview:** the saved file matches the preview at the same size (mean difference ≤ 1/255).
11. **Pipeline:** template 34 on a folder of 5 QA photos gives 5 different looks plus a zip; the step waits "Open Toolbox to render" with no window.
12. **Privacy:** Forget faces empties `cache/glam/`. No face data is in the DB or in job options and logs.
13. **Shell:** Glam passes the polish rules and the "stands on its own" five points with no other tool open.

---

## 12. Later (not in this phase)

- **Glam on videos**, and face effects in the Video Editor (face data per frame, smoothing, looks reacting over time).
- **A live selfie camera** (needs a camera rule change, like Flipbook's).
- **Hand gestures** (peace sign → confetti) with MediaPipe's gesture model (≈ 8 MB).
- 3D stickers (glTF hats and glasses).
- Background swaps per look (using Background Remover's model).
- Glam on macOS: everything is designed to work there (WKWebView has WebGL2 and WebAssembly), but QA on the Mac happens when you're on it. DECISIONS will say what was checked where.

---

## 13. Work packages

| WP | Owner | Depends on | Files |
|---|---|---|---|
| **S1 Spike** | architect | — | `.dev/` only. tasks-vision in WebView2 (worker vs main thread, GPU vs CPU, timings for both models on 12 MP photos); pin the npm version, model URLs and sha256; generate `glam/face/mesh.ts` from the canonical model at a pinned commit; findings into DECISIONS |
| **W0 Foundation** | architect | S1 | `glam/types.ts` (frozen), `glam/track/format.ts` + `modules/glam/facedata.go` + vectors, `core/viz` plan types + host kinds, `ClipAux` faces/parts + `GLSL_FACES` helper signatures + `AuxKind` additions, `POST_TYPES` + `effectCatalog` entries for the 9 glam passes (identity stubs registered; a "Face" category hidden from the editor's picker), `applyGlamPlan` call sites in `still.ts`/`worker.ts` (stub), the module skeleton (Descriptor, Options, Service signatures), the pack entry and model presets, bindings, `lib/api.ts` re-exports, CLAUDE.md + the faces rule, the art registry interfaces (`glam/art/*/index.ts` with 1 example each) |
| **W1 Face finder** | builder | W0 | `glam/track/**` (mediapipe loader, finder with tiles and head crops, moods, format impl, worker), `viz/RenderHost.tsx` handling of `glam-faces` and `glam-mix` |
| **W2 Face passes** | builder | W0 | `glam/face/**`, `glam/math/**`, `viz/post/glam{shape,skin,hair,makeup,eyes,paint}.ts`, `viz/edit/clipAux.ts` binding of faces/parts (below the frozen contract) |
| **W3 Art, stickers, sparkles, frames** | builder | W0 | `glam/art/**` (≥ 60 stickers, ≥ 30 paint designs, ≥ 16 particle shapes, ≥ 12 frames), `viz/post/glam{stickers,fx,frame}.ts` |
| **W4 Looks** | builder | W0 | `glam/{compile,merge,mix,validate,amount,palettes,plan}.ts`, `glam/looks/**` (174 looks, first pass; tuned in W8) |
| **W5 Go module** | builder | W0 | `modules/glam/**` (save/grid/move/compare/strip, face data store + cache + prune, looks store, models, pipeline.go), `wiring_glam.go`, main.go hook, `modules/pipelines/templates_glam.go` |
| **W6 Tool UI** | builder | W0 (+ W1/W4 for the real preview; builds against fakes first) | `tools/glam/**` (Candy design, workspace, carousel and thumbnails, Tweak, Stack, Photos, exports, results), `tools/index.ts` line, `shell/keywords.ts` entry |
| **W7 Step UI** | builder | W5 | `pipelines/steps/glam.tsx`, `paramDefs.ts` entry |
| **W8 GlamLab, QA, look tuning** | architect (+ a builder for tuning rounds) | all | `glam/lab/**`, `glamlab.go`, fixtures script, sheet reviews, budget checks, DECISIONS |

W1–W5 run in parallel after W0. W6 starts after W0 against the frozen types and fakes, and wires in the real pieces as they merge. W7 follows W5.

---

## 14. Questions (settled at approval, 2026-12-07)

- **Q1. Name:** "Glam", as proposed.
- **Q2. Reshaping:** as proposed. Beauty reshaping is allowed in Glam and Doll looks and in Tweak → Shape; Natural never reshapes; there are no skin-tone controls anywhere.
