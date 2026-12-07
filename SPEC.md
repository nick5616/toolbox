# Toolbox — Phase 25 Spec: Glam (beauty and fun face filters)

Status: **draft for your review** (2026-12-07). Nothing is built yet. Phase 24 (Outside tools) is archived in `docs/specs/phase-24.md`. Every earlier rule still holds unless §0 changes it. That includes:
- every tool standing on its own, and every sidebar tool being a pipeline step;
- the file contract (`ResultRow`, Reveal/Open/Save a copy);
- accessibility, 960 × 600, light/dark;
- the performance rules and workspace isolation;
- the engine determinism rules (`viz/`): no `Math.random`, `Date` or `performance.now` in render code;
- **never open the real camera or microphone while developing.**

**What you asked for:** "a tool for just filters for beauty and like tiktok on steroids like sooooo many different cute filters and we can go crazy like all the way".

**The answer in one paragraph:** **Glam** (module `glam`) is a face-filter studio for photos, videos and (with your OK, §0.1) a live camera. It finds every face with an on-device face tracker: 478 points per face, 52 expression readings and the head's pose, plus a hair/skin/clothes map and, optionally, hands. From that it draws:
- skin smoothing and glow;
- face shaping;
- full makeup;
- eye and hair colour;
- face paint;
- stickers that sit on your head and turn with it;
- sparkles, hearts and other particles;
- colour looks (the Color Grader's, reused);
- frames.

It also has **reactions**: smile and hearts pop, open your mouth and a rainbow comes out, flash a peace sign and confetti falls. All of that comes as **174 built-in looks in 15 collections**, plus:
- **Stack** (layer up to 4 looks);
- **Mix** (a new random look from a dice roll);
- a **Tweak** drawer to change any layer;
- your own saved looks, which you can export and share as files.

Everything runs locally. No face ever leaves the machine, and Glam uses no generative or style-transfer model: every effect is shader maths and art drawn by our own code.

---

## 0. Rule amendments (need your OK)

**0.1 Camera and microphone: Glam's Live mode.** Today only Flipbook may use them (approved 2026-11-28). Glam's Live mode is the "selfie camera with filters" part of the request. The new rule extends Flipbook's rule word for word to a second tool:
- **Only Flipbook and Glam** turn them on. Glam uses the camera **only while you're in Live mode**, and the microphone **only while you're recording a clip with Sound on**. Nothing starts them at launch, in the background, from a pipeline or in another window. Live mode works in the main window only. A popped-out Glam says "Live works in the main window" and offers a button that brings Glam back there.
- **You can always see it.** While a stream is live, a red "Camera on" or "Mic on" badge shows in the tool header and on the Stage.
- **Automatic stop.** Every track is stopped (`track.stop()`) when you:
  - leave Live mode or the tool;
  - hide or minimise the window;
  - go 5 minutes without a snap or a recording ("Camera paused — click to resume").

  A recording stops by itself after 60 s.
- **Nothing is kept unless you press.** Only snaps and clips you take are saved. There's no buffer, no preview cache and nothing sent anywhere. The live face tracking runs on each frame in memory and is thrown away.
- **Permission:** unchanged. The browser permission is already granted to the main window only (`allowCameraAndMic`), and the OS permission still applies. `NSCameraUsageDescription`/`NSMicrophoneUsageDescription` gain a mention of Glam.
- **While developing:** unchanged. Tests use a fake `MediaDevices`. Real-app QA of Live mode uses Chromium's fake devices, and this phase adds a fake video file so Live QA has a face to track: `TOOLBOX_FAKE_MEDIA_VIDEO=<.y4m or .mjpeg under .dev/>`, honoured only together with `TOOLBOX_FAKE_MEDIA=1` in a sandboxed run, adds `--use-file-for-fake-video-capture=<file>` (§12.4). The demo never enters Live mode.

**0.2 Glam is a bespoke tool.** Under the "Bespoke tools" rule (Paint+ and Flipbook so far), Glam gets its own design language, "**Candy**" (§7.1):
- tokens under `[data-design="glam"]` in `tools/glam/ui/tokens.css`;
- components in `tools/glam/ui/**`;
- its own layout and motion;
- Studio mode for Live.

It keeps everything the rule says it keeps: accessibility, 960 × 600, light/dark, colours from (its own) tokens, the kit's file contract and the global affordances.

**0.3 Originality.** "Like TikTok" is a vibe, not a source. Glam has:
- **no names** of other apps, their filter products or their branded effects. A test fails on a list of them in Glam's code and strings (§12.1);
- **no look** of their camera UIs;
- **no third-party art.** Every sticker, face-paint design, particle and frame is drawn by our own code (`glam/art/**`: vector paths and procedural shaders). Emoji fonts are never rasterised either: they're licensed per platform and look different on Windows and macOS.

**0.4 Faces stay private** (a new App rule).
- **Face data stays local.** Face points, expression readings and hair/skin maps are computed on this machine. They are stored only as per-file tracks in `cache/glam/` (§4.5) and live tracks only in memory. They are never in the DB, never in Smart search, never in job options or logs, and never sent anywhere.
- **Glam never identifies anyone.** There's no recognition, no face embeddings and no matching across files. A track's face IDs (0, 1, 2…) only follow a face from frame to frame within one file.
- **"Forget faces"** (Glam → More) deletes every Glam track; per file, "Forget this file's faces" does the same for one file.

**0.5 Glam tracks faces in the webview, not in the AI engine.** The face tracker is Google's MediaPipe Tasks for Web (`@mediapipe/tasks-vision`, Apache-2.0), running as WebAssembly and WebGL in the webview:
- **Why there:** it's the only option that is fast enough for live video, and it gives the same results for photos, videos and Live. It also means Glam needs **no AI engine** (no Python, no torch): its pack is FFmpeg plus about 30 MB of models.
- **The WebAssembly files** are bundled by Vite from the pinned npm package and loaded lazily, only by Glam and its workers (startup JS is unchanged).
- **The models** are pinned, sha256-verified downloads into `<models>/glam/` through `core.ModelProvider`, like every other model. The webview reads them through `MediaService` URLs (`fetchAll`). Nothing self-downloads.

  | Model | What for | Size |
  |---|---|---|
  | `face_landmarker.task` (v2, with blendshapes) | faces | ≈ 3.6 MB |
  | `selfie_multiclass_256x256.tflite` | hair / face skin / body skin / clothes / background | ≈ 16 MB |
  | `gesture_recognizer.task` | hands and 7 gestures | ≈ 8 MB |

  Spike S1 pins the exact URLs and hashes from the official model storage; nothing is guessed.
- **The canonical face mesh** (triangles and texture coordinates, from MediaPipe's `canonical_face_model.obj`, Apache-2.0, pinned commit) is converted once into `glam/face/mesh.ts` and credited in About → Licences.

---

## 1. Goals and non-goals

**Goals**
1. **Sooo many looks.** At least 174 built-in looks in 15 collections (§6), each made of layers anyone can tweak, plus Mix, Stack, saved looks and look files.
2. **Beauty that looks good, not plastic.** Smoothing keeps pores, edges and freckles (texture control). Makeup follows the face, keeps the skin's texture under it and turns with the head.
3. **Fun that goes all the way.** Stickers anchored in 3D, face paint mapped onto the face surface, warps, particles, reactions to expressions and hand gestures, and "Make it move" (a photo becomes a looping clip with its sparkles moving).
4. **Photos, videos and Live**, all through one renderer. Exports match the preview because both run the same passes on the same track.
5. **A complete tool on its own:** batch, before/after, look grids, photo strips, Save a copy, Library history. On top of that it has a pipeline step and, in the Video Editor, face effects on any clip (§10).
6. **Fast.** Live at ≥ 24 fps, look switching on a photo in ≤ 150 ms, and look thumbnails computed only for cards that are visible (§5.6).

**Design principles (for every look and control)**
- **Glam never changes skin tone.** It has no "whiten", "lighten" or "tan the skin" control and no look does it:
  - smoothing and evening keep each person's own local colour;
  - contour and highlight are relative to the person's own skin, never a fixed colour;
  - colour looks apply to the whole picture, never to skin alone.
- **Natural means natural.** The Natural collection has no reshaping. Reshaping lives in Glam, Doll and Funny looks and in Tweak → Shape, where it is labelled for what it is.
- **"Hold to compare"** is always one press away (button and `\`), on photos, videos and Live.

**Non-goals (this phase)**
- Generative or AI-restyled looks ("make me anime" models, text-to-filter). Toon and anime looks are procedural (§6, Art & toon).
- Recognising people or remembering faces across files.
- Body reshaping (waist, legs) and background replacement (Background Remover already exists; "Sticker Me" uses the parts map for a cut-out border only).
- Posting to social apps.
- 3D model stickers (glTF). Stickers are flat art placed with the head's pose (2.5D).
- Glam in the demo.

---

## 2. Concepts and words

- **Look:** a named set of **layers** (§3). Built-in looks belong to a **collection**. Saved looks are "Mine".
- **Amount:** one master slider per look, 0–150 % (default 100 %), that scales every layer's strength.
- **Stack:** up to 4 looks layered into one effective look (§3.3).
- **Mix:** a look made from parts of built-in looks by a seeded dice roll (§3.4).
- **Track:** what the tracker found in a file. It has up to three parts:
  - **faces:** per frame, per face, 478 points, 52 expression readings and a 4 × 4 pose matrix;
  - **parts:** per frame, a class map with background, hair, body skin, face skin, clothes and other;
  - **hands:** per frame, up to 2 hands with 21 points and a gesture.
- **Signal:** a 0..1 value per face per frame, read from the expression readings or the pose (smile, mouth open, blink, wink, brows up, kiss, cheek puff, head tilt). Gestures (open palm, peace, thumbs up/down, fist, point up, love) come from hands. An **event** is the moment a signal turns on (§4.4).
- **Reaction:** a look layer that does something when an event fires: a burst of particles, a sticker pop, a zoom punch or a flash.
- **Live:** the camera mode (§7.5). **Snap** takes a photo; **Record** takes a clip of up to 60 s.

---

## 3. The look (frozen after Wave 0)

### 3.1 Types (`frontend/src/glam/types.ts`)

```ts
export const GLAM_LOOK_VERSION = 1;
export type CollectionId =
  | "natural" | "glam" | "soft" | "doll" | "y2k" | "kawaii" | "fantasy" | "hair"
  | "eyes" | "funny" | "party" | "seasons" | "dreamy" | "art" | "booth";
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
  wobble?: number;                    // 0..1 jelly motion (time-based; still on photos)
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
  motion: "none" | "bob" | "wiggle" | "spin" | "pulse" | "float";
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
export type Emitter = "screen" | "around-head" | "mouth" | "eyes" | "hands" | "highlights" | "cheeks";
export interface FxItem {
  kind: FxKind; emit: Emitter;
  amount: number;                  // 0..1 density / strength
  size: number;                    // 0.25..4 relative
  speed: number;                   // 0..3 relative (0 = frozen in place)
  colors?: Hex[];                  // 0..4 (else the kind's default palette)
  seed?: number;
}

export interface FrameLayer {
  kind: FrameId;                   // glam/art/frames/index.ts (≥ 12)
  colors?: Hex[];
  text?: string;                   // ≤ 40 chars; "{date}" → the capture/file date
}

export type TriggerSignal =
  | "smile" | "mouth-open" | "blink" | "wink" | "brows-up" | "kiss" | "cheek-puff" | "head-tilt"
  | "gesture:open-palm" | "gesture:victory" | "gesture:thumb-up" | "gesture:thumb-down"
  | "gesture:fist" | "gesture:point-up" | "gesture:love";
export interface Reaction {
  when: TriggerSignal;
  fx?: FxItem;                     // burst from the item's emitter
  sticker?: StickerItem;           // pops in (scale-up with overshoot) and out
  punch?: number;                  // 0..1 zoom punch
  flash?: number;                  // 0..1 white flash
  holdMs: number;                  // 200..4000 how long the response lasts after the event
  whileOn?: boolean;               // true: lasts while the signal stays on (e.g. rainbow while the mouth is open)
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

## 4. Tracking

### 4.1 Tracker (`frontend/src/glam/track/`)

- **`mediapipe.ts`:** loads tasks-vision lazily.
  - The WebAssembly comes from Vite `?url` imports of the pinned package's `wasm/` files, passed to `FilesetResolver` as explicit loader and binary paths.
  - The models come from `GlamService.ModelURLs()` → `fetchAll` → `modelAssetBuffer`.
  - It uses the GPU delegate and falls back to CPU. The fallback is logged once and shown as "Slower mode (no GPU)" in the Live bar.
- **`tracker.ts`:** `createTracker({ maxFaces 1..4, parts: boolean, hands: boolean, mode: "image" | "video" })` gives
  `detect(img: VideoFrame | ImageBitmap, tMs) → TrackFrame`.
  - Face landmarks with blendshapes and pose matrices are always on.
  - The segmenter runs once on the whole frame (256 × 256 model input). For each face it runs again on a head crop: the face box × 2.6, square, clamped. The results are combined into one class map, at ≤ 1024 on the long side for pictures and ≤ 512 for video, so hair edges hold up.
  - The gesture recogniser runs on demand: only when a look or a reaction needs hands. For analysis, only when the plan asks (§4.5).
- **`smooth.ts`:** a One-Euro filter per face ID per landmark (video and Live only; `minCutoff 1.2`, `beta 0.04`, `dCutoff 1`; the constants are tuned in S1 and frozen in W1).
  - The filter also covers blendshapes (`minCutoff 3`) and the pose (as a quaternion + translation).
  - Pictures aren't smoothed.
- **`ids.ts`:** face IDs follow faces from frame to frame by greedy box IoU (≥ 0.3); otherwise a new ID (0..254, not reused within a file). A track lost for > 1 s ends. Hands are matched the same way, by handedness first.
- **Worker:** analysis runs in a dedicated worker (`track/worker.ts`). A main-thread fallback is used only if S1 finds tasks-vision can't run in a worker in WebView2 or WKWebView (logged in DECISIONS). Live tracking runs in its own worker: the `VideoFrame` is transferred in and the `TrackFrame` comes back.

### 4.2 `TrackFrame` (in memory)

```ts
export interface FaceObs {
  id: number; score: number;                   // 0..1
  pts: Float32Array;                           // 478 × 3 (x, y in 0..1 of the frame, z relative, MediaPipe's)
  shapes: Float32Array;                        // 52 blendshapes in MediaPipe's order
  pose: Float32Array;                          // 4 × 4 column-major facial transformation matrix
}
export interface HandObs { id: number; side: 0 | 1; gesture: GestureId; gestureScore: number; pts: Float32Array /* 21 × 3 */ }
export interface PartsMap { w: number; h: number; cls: Uint8Array /* 0 bg, 1 hair, 2 body skin, 3 face skin, 4 clothes, 5 other */ }
export interface TrackFrame { faces: FaceObs[]; parts: PartsMap | null; hands: HandObs[] }
export type GestureId = 0 /*none*/ | 1 /*fist*/ | 2 /*open-palm*/ | 3 /*point-up*/ | 4 /*thumb-down*/ | 5 /*thumb-up*/ | 6 /*victory*/ | 7 /*love*/;
```

### 4.3 Track file (`.glt`, frozen after Wave 0)

One file per (source file, fps), read by range requests so a long video never loads whole. All integers are little-endian.

```
"GLT1"                                   magic
frame records…                           written in order as the analysis runs
footer JSON (UTF-8)                      see below
u32 footerLength, "GLT1"                 last 8 bytes
```

Footer:

```json
{ "v": 1, "fps": 30, "frames": 900, "width": 1920, "height": 1080,
  "maxFaces": 4, "parts": { "w": 512, "h": 288 }, "hands": true,
  "faces":  { "offsets": [ ...frames+1 ] },
  "partsOffsets": [ ...frames+1 ] | null,
  "handsOffsets": [ ...frames+1 ] | null,
  "summary": { "faceIds": [0, 1], "framesWithFaces": 870, "maxTogether": 2, "handsSeen": true },
  "models": { "face": "<sha256 prefix 12>", "parts": "…", "hands": "…" } }
```

Records:
- **Faces frame:** `u8 n`, then per face: `u8 id`, `u8 score×255`, `f16[1434] pts`, `u8[52] shapes×255`, `f32[16] pose`. That's 2 + 2868 + 52 + 64 = 2986 bytes per face.
- **Parts frame:** a zlib stream of `w × h` bytes. Decoders never inflate past `w × h`.
- **Hands frame:** `u8 n`, then per hand: `u8 id`, `u8 side`, `u8 gesture`, `u8 gestureScore×255`, `f16[63] pts`.

Pictures are tracks with `frames = 1`.

Code and vectors:
- `glam/track/format.ts` (TS) and `modules/glam/trackfmt.go` (Go) both read and write the format.
- Go only needs the footer (state and summary) and a writer for tests.
- Shared vectors: `core/testdata/glam-track.json` (hex dumps plus decoded expectations), written by `go test ./modules/glam -run TestWriteVectors -update`.
- Limits: footer ≤ 4 MiB, frames ≤ 18,000, faces ≤ 4, hands ≤ 2. Anything else is a corrupt track: it's deleted and analysed again, with one log line.

### 4.4 Signals and events (`glam/track/signals.ts`, pure)

- **From blendshapes:**
  - `smile = mean(mouthSmileLeft, mouthSmileRight)`
  - `mouth-open = jawOpen`
  - `blink = min(eyeBlinkLeft, eyeBlinkRight)`
  - `wink = |eyeBlinkLeft − eyeBlinkRight|`, gated by max > 0.6
  - `brows-up = browInnerUp`
  - `kiss = mouthPucker`
  - `cheek-puff = cheekPuff`
- **From the pose:** `head-tilt = clamp(|roll| / 25°, 0, 1)`.
- **From hands:** gestures are 1 while recognised with score ≥ 0.6.
- **Events:** a hysteresis of on ≥ 0.6, off ≤ 0.4, with a minimum on-time of 80 ms (150 ms for gestures). An event fires at the on edge, per face (per hand for gestures).
- **Precomputed:** for a file, `eventsOf(track)` is computed once when the track loads, as a list of `{signal, faceId, startMs, endMs}`. Renders read it with the engine's lookback rule (≤ 8 s), so a frame stays a function of (look, track, size, seed, time).
- **Pictures:** a signal that is on in the still counts as "on since forever". A smiling photo shows its smile reaction at full strength, frozen at `holdMs / 2`.

### 4.5 Analysis jobs and cache

- **The job:** `glam-track` is a hidden, quiet, interactive companion module (§8.1). It:
  1. stages the input: pictures oriented and HEIC converted like Color Grader's `stagePicture` (≤ 8192 px); videos as export-tier edit streams through `modules/editstudio`, as `grade` does;
  2. asks the main window's RenderHost for plan kind **`glam-track`** (§8.4);
  3. receives the `.glt` as a byte stream over the existing render broker (`vz1|<token>|data|…`, codec `glt`);
  4. moves the file into the cache.
- **Cache layout:** `cache/glam/<fileKey>/`, with `fileKey` as in `cache/visualizer` (path + size + mtime hash):
  - `track-<fps>.glt` (pictures: `track-0.glt`);
  - `stage.<ext>` (a staged picture);
  - `meta.json` (`{source, w, h, fps, durMs, hands: bool, createdMs}`).

  A track made without hands is re-made when a look first needs hands; the UI says "Finding hands…".
- **Pruning:** at start, in the deferred chores: older than 30 days, then oldest first above 5 GB. Forget faces deletes `cache/glam/` entirely.
- **Limits:** videos up to **10 minutes** (`MaxVideoMs`). Longer ones are refused at Validate: "Glam works on videos up to 10 minutes. Trim it first (Video Editor or Silence Cutter)." A track keeps up to 4 faces (Tweak → Faces: 1–4; default 4).

---

## 5. Rendering

### 5.1 One renderer

- **The engine:** Glam renders on the editor's `EditEngine`, like the Color Grader. A Glam look compiles into **editor effects** (`EditPost[]`) on a one-clip edit:
  - the Stage preview of a photo or video;
  - the look thumbnails;
  - the still export (`RenderPlan.Still`);
  - the video export (the edit worker);
  - Live.
- **Live** uses `LiveFrameProvider` (`glam/live/provider.ts`). It implements `FrameProvider` for the stream key `v:live`: `frame()` returns the newest camera `VideoFrame` and closes the one before it (exactly once). Live track frames are bound as the clip's aux.
- **The plan:** `glam/plan.ts` `applyGlamPlan(project, plan, files)` is to Glam what `applyGradePlan` is to the grader. It compiles the look with the same `compileGlam` the preview uses and puts the posts and aux on the first picture clip. It's called from `viz/edit/still.ts`, `viz/edit/worker.ts` and the live renderer.

### 5.2 Compile (`glam/compile.ts`, pure)

`compileGlam(look, amount, caps, seed)` returns `{ posts: EditPost[]; needs: AuxKind[]; dropped: string[] }`, where `caps = { faces, parts, hands }` (booleans: what the track has). It emits, in this order:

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
| 9 | `glamfx` | `fx`, reaction fx/punch/flash | faces/hands per emitter |
| 10 | `glamframe` | `frame` | parts for "sticker-border" |

- **Shape first:** the warp runs before everything else, and every later pass reads landmarks through the same warp (the CPU-side forward map, §5.3). Makeup lands on the warped face.
- **Missing data:** a layer whose needs the track lacks is dropped and named in `dropped`. The UI shows one chip: "No face found — face layers are off" / "No hands seen".
- **Params:** every glam pass has two params:
  - `layer`: a JSON string of its layer slice, packed into a data texture once per distinct string, like `gradelook`'s `table`;
  - `amount`: a number 0..1.5, so editor keyframes and signal mods work on it.

  `"{}"` / amount 0 is an exact identity (tested).

### 5.3 Face geometry (`glam/face/`, pure TS, shared by all passes)

- **`mesh.ts`:** generated from the canonical model: 468 vertices' UVs and the triangle list (898 triangles in the canonical model; S1 confirms), plus the 10 iris points.
- **`regions.ts`:** named landmark index sets: face oval, lips (outer/inner), eyes and eyelids (upper/lower), irises, brows, nose bridge/tip/wings, cheekbones, apples of the cheeks, temples, forehead, jaw, chin. Plus UV masks per region, rasterised once into a 1024 × 1024 RGBA "region atlas" (lips, eye area, brows, cheeks, contour bands) by `regionAtlas.ts`.
- **`anchors.ts`:** sticker and emitter anchors from landmarks plus the pose:
  - `head-top` comes from the forehead points pushed out along the face's up vector by 0.55 face heights;
  - `ears` are approximated from the temple and jaw corners pushed out along the face's side vector;
  - scale is in face units: 1 unit = the inter-eye distance.
- **`pose.ts`:** yaw, pitch and roll from the matrix. Stickers turn with the head (2.5D). Paired anchors fade out one side as it turns away (|yaw| > 50°).
- **`warp.ts`:** builds the shape layer into ≤ 24 **local warps** per face. Each warp is one of:
  - a radial scale: eyes, lips, nose, head;
  - a directional pull: face slim, jaw, chin, forehead, smile corners, brows.

  Each warp has a centre, radius, direction and strength, with smooth falloff (`(1 − r²)³`). Rules:
  - **No folding:** each warp's strength is clamped so the displacement's gradient stays below 0.6, and the sum is re-checked on a sample grid (property test).
  - **Background stays put:** nothing moves beyond 1.6 × the face box.
  - **Mirror:** builds a symmetric face by warping the other half onto the reflected landmarks (left/right of the face's midline from the pose).
  - **Wobble:** a time-varying sum of the same warps (sin, `f.integral`, never `param × time`).
  - **Outputs:** the pass gets the warps as uniforms (inverse map, solved per pixel with 3 fixed-point iterations). Other passes get `forwardPoints(pts, warps)` for the warped landmarks.
- **`meshDraw.ts`:** draws the face mesh in screen space with per-vertex canonical UVs, into an offscreen target (RGBA16F) per face. Makeup and paint sample their designs in UV space through it. Lips and eyes have their own screen-space polygons for crisp inner edges (mouth opening and eyeball are cut out).

### 5.4 The passes (what each draws)

All passes follow the existing post rules: premultiplied linear HDR in and out, `PASS_HEAD`, deterministic (`ctx.rng(key)` only), and `f.integral` for anything that moves at a speed.

- **`glamskin`:** a guided filter (radius scales with face size) inside the face-skin mask. The mask is the parts map's face skin ∩ the face oval, minus the eyes, brows, lips and nostrils, feathered.
  - **Texture:** `keepTexture` adds back high-pass detail.
  - **Even:** pulls chroma variance towards the face's own mean chroma in OKLab. Luminance mean is preserved, so tone isn't shifted. Tested on the reference math.
  - **Glow:** a soft specular on the forehead, nose bridge and cheekbones, modulated by the image's own luminance.
  - **Contour / highlight:** multiply / screen of the person's own skin colour in the contour bands and on the high points.
  - **`body`:** extends smoothing to the body-skin class.
- **`glamhair`:** recolours hair-class pixels in OKLab:
  - target hue and chroma, keeping the original luminance structure; dark hair is lifted just enough that the colour shows (capped);
  - `ombre` and `roots` run along the head's up axis, from the top of the hair mask to its bottom;
  - `rainbow` and `galaxy` sample a procedural gradient or noise in head space;
  - `highlights` are noise strands along the hair's flow, from the structure tensor of the image;
  - `shine` is an anisotropic sheen;
  - mask edges are refined with a joint bilateral upsample of the class map on the image.
- **`glammakeup`:** colour blends that keep the skin's texture:
  - **lips:** a multiply/overlay mix by finish; `gloss` adds a moving specular from the image's luminance plus the light direction from the pose; `shimmer` adds seeded glints; `ombre` blends `color` → `color2` from outer to inner;
  - **blush:** placements are UV-space shapes;
  - **shadow:** styles are UV-space gradients between the lid crease and the lash line;
  - **liner:** shapes are drawn in UV space, extended past the outer corner for wing and cat;
  - **lashes:** procedural strands along the upper eyelid points, thickened by style;
  - **brows fill:** fills the brow region with hair-like strokes in the brow colour (default: the brows' own colour, darkened slightly).
- **`glameyes`:** iris recolour inside the iris circle (from the iris points) ∩ the eyelid opening:
  - styles are procedural; `heart`, `star` and `slit` shape the pupil;
  - `sparkle` places catchlights at the pose's light side;
  - `brighten` works on the sclera only (the eyelid opening minus the iris), lifting luminance a little and reducing red.
- **`glampaint`:** each `PaintItem` samples its design from the paint atlas (§5.5) in canonical UV through `meshDraw`. Finishes:
  - `shimmer`: glints;
  - `glitter`: seeded flakes that twinkle with time and head motion;
  - `neon`: an emissive glow, a blurred copy added on top.
- **`glamstickers`:** sprites from the sticker atlas, placed at anchors with the pose's rotation and a perspective squash from yaw/pitch.
  - **Motion:** `motion` is a function of time via `f.integral`.
  - **`behind`:** multiplies by (1 − person mask), where the person mask is the parts map ≠ background.
  - **Reaction stickers** pop in with a spring curve from their event.
- **`glamfx`:** particles drawn with `QuadBatch` SDF shapes and atlas sprites:
  - **Emitters:** screen, around-head (a ring in head space), mouth (out along the face's forward vector, projected), eyes (lasers are beams), hands (palm centre), highlights (bright spots of the image) and cheeks.
  - **Randomness:** spawning is seeded per (emitter, face ID, event index), and particles live ≤ 8 s (the lookback rule).
  - **Light kinds** (light-leak, halation, haze, lens-flare, film-dust, flash) reuse the existing posts' shaders through their exported GLSL where those exist (`halation`, `lightleak`, `glow`) instead of copying them.
- **`glamframe`:** frames drawn from the frame atlas plus text in the app's bundled UI fonts (`viz/text`).
  - **`sticker-border`:** a die-cut white outline around the person from the parts map, on a pastel background.
  - **Booth formats** (photo strip, Polaroid) are output layouts done at export (§7.6), not a frame pass.

### 5.5 Art (`glam/art/`)

- **What it is:** all art is our own, drawn by code:
  - `stickers/*.ts`, `paint/*.ts` and `frames/*.ts` each export `{ id, label, slots: number, draw(ctx: OffscreenCanvasRenderingContext2D, size, colors) }`, using Path2D, gradients and procedural patterns;
  - particles are SDF shapes in GLSL (`fx/shapes.glsl.ts`).
- **Atlases:** rasterised at first use into atlases: stickers 512 px per item, paint designs 1024 × 1024 in canonical UV, frames at the output's size per render.
  - Atlases are cached per page by (id, colours).
  - The rasterisation is deterministic for a given machine. GlamLab goldens are per machine, like VizLab's.
- **Minimum counts:** 60 stickers, 30 paint designs, 16 particle shapes, 12 frames, listed in each folder's `index.ts`. Every built-in look's references must exist (test).
- **Planned sets:**
  - **Stickers:** cat ears, bunny ears, bear ears, puppy ears + nose + tongue, fox ears, deer ears, frog hat, chick, bow, flower crown, leaf crown, halo, devil horns, unicorn horn, butterfly clips, star clips, heart clips, crown, tiara, party hat, beanie, sunglasses (×4 styles), heart glasses, star glasses, nerd glasses, whiskers, pink nose, freckle hearts, hearts (×3), stars (×3), sparkle cluster, cloud, rainbow, moon, sun, bubble speech "yay!"/"omg"/"cute", wings (fairy, angel, bat), antlers, snowflake, pumpkin, ghost, bat, snowman hat, Santa hat, bunny nose, panda patches, blush stickers, kiss mark, cherries, strawberry, mushroom, daisy, sakura, lightning, exclamation, question, music notes, and more.
  - **Paint:** freckles (natural, star, heart, gold), glitter tears, rhinestone gems, butterfly mask, mermaid scales, galaxy cheeks, constellation, moon brow, tiger stripes, cat face, skeleton, sugar flowers, clown-free "pierrot" tear, rainbow cheeks, holo highlighter, frost lace, war-paint stripes, dragon scales, leaf vines, petals, stars across the nose, heart on the cheek, lightning bolt, sequins, pearl dots, spiderweb, pumpkin cheeks, snowflake cheeks, hearts under the eyes.
  - **Frames:** Polaroid, film strip, scrapbook with tape, heart vignette, Y2K window, chrome bubble, trading card, magazine cover, postcard, date stamp, sticker border, knit (winter).

### 5.6 Performance budgets (checked by GlamLab and the Live probe)

| What | Target (Windows dev box) |
|---|---|
| Live preview, 1280 × 720, heaviest built-in look, 1 face | ≥ 24 fps (p95 frame ≤ 42 ms); tracking ≥ 20 Hz with the newest result used |
| Photo look switch, 12 MP source, preview at window size | ≤ 150 ms to the new frame |
| Look thumbnails | visible cards only, ≤ 4 in flight, from a ≤ 512 px stage, cached per (look, amount, source) |
| Video analysis, 1080p30, 1 face, parts on | ≥ 2× real time |
| Video export, 1080p30, heaviest look | ≥ 1× real time |

If a budget isn't met, record the measured number in DECISIONS and degrade, in this order:
1. Live parts map every other frame (interpolated by nearest);
2. Live stickers' `behind` off;
3. lower Live resolution to 960 × 540.

---

## 6. Built-in looks (`glam/looks/<collection>.ts`)

**How they're built and checked:**
- Each look is data (`GlamLook`), with a name and a blurb.
- Built-ins validate, have unique IDs and names, and every collection has ≥ 10 looks (tests).
- They are reviewed visually in GlamLab sheets (§12.3), and tuned there until each one looks good on the QA faces.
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
- Puppy: ears, nose, tongue reaction on mouth-open.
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
- Jelly: wobble .8.
- Big Nose.

**Party (reactions)** (`party`):
- Smile Hearts: smile → hearts.
- Kiss Kiss: kiss → heart stream from the mouth.
- Rainbow Mouth: mouth-open, whileOn → rainbow.
- Blink Sparkle.
- Wink Star.
- Brow Pop: brows-up → "!" sticker plus punch.
- Peace Out: victory → confetti.
- Magic Hands: open palm → sparkle trail from the hand.
- Thumbs Up: star burst plus a "yay!" bubble.
- Head Bop: head-tilt → swing.
- Confetti Cannon: mouth-open → confetti.
- Laser Eyes: brows-up, whileOn → lasers from the eyes.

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
  - the collection switch bounces cards in (staggered 20 ms);
  - snap does a white flash and the thumbnail flies to the corner.

  All motion is off with `prefers-reduced-motion`.
- **Tokens:** every colour is a `--gl-*` token in `tokens.css`. Look art and look colours are data and exempt.

### 7.2 Layout (photo and video)

```
┌ ToolHeader (portalled): Glam · [Photos & videos | Live] · undo/redo · More · [Save ▾] ─┐
│ rail │                       Stage (edge to edge)                     │
│ ◎ ★  │   face chips (if > 1 face) ········· [Hold to compare] [Tweak]  │
│ 🌿 💄 │                                                                 │
│ ...  │   ─ Amount ●──────── 100 % ─   (video: ▶ ──●────── 0:04 / 0:12) │
│ 🎲   ├─────────────────────────────────────────────────────────────────┤
│ Mine │  Stack: [Kitty ×] [Sakura ×] +      Files (3) ▸                   │
│      │  ‹ [card][card][card][card][card][card][card][card] ›          │
└──────┴─────────────────────────────────────────────────────────────────┘
```

- **Rail (72 px; 56 px when narrow):** Favourites, Recent, the 15 collections (round candy icons with tooltips), Mix (dice), Mine. It never scrolls. When it can't fit, collections overflow into a "More collections" popover.
- **Look carousel:** live thumbnails of *your* picture (or the video's current frame) in each look of the collection, with the name under each.
  - Click applies the look; ♥ favourites it (on hover/focus); "+" stacks it.
  - ←/→ moves between looks, like swiping. ↑/↓ changes collection.
  - The selected card is raised. A look whose face layers were dropped shows a small "no face" dot.
- **Stack chips** appear above the carousel when the stack has more than one look. You can drag to reorder and × to remove.
- **Files (n):** a click-in with the inputs (thumbnails). Choosing one switches the Stage. "Apply to all" saves every file with the current look.
- **Tweak:** a click-in drawer (right) with one section per layer: Skin, Shape, Makeup, Eyes, Hair, Face paint, Stickers, Colour, Sparkle (fx), Frame, Reactions, Faces.
  - Each section has an on/off switch and a few controls: sliders, swatches (palette plus a picker) and art pickers (grids of the art, drawn in the current colours).
  - **Faces:** 1–4 faces; which faces get the look (All / Largest / pick by chip); a "Forget this file's faces" button.
  - Changing anything makes the look "Edited: <name>", with **Save as my look** and **Reset**.
- **Hold to compare:** while the button or `\` is held, the Stage shows the original.
- **Save ▾:**
  - **Save** (the default): the current file in the current look;
  - **Save all files**;
  - **Look grid…**;
  - **Make it move…** (photos);
  - **Before / after…**;
  - **Photo strip…** (2–4 photos or a burst).
- **More:** Import look…, Export look…, Forget faces, Open the Glam folder in the Library.
- **Results:** the "Made" click-in lists this session's and earlier results (`ResultRow`: drag, Send to, Reveal, Open, Save a copy). After an export, `LastExport` shows in the bar.

### 7.3 States

| State | What shows |
|---|---|
| No input | Candy empty state: a drop zone ("Drop photos or videos"), **Add files**, **From Library**, **Go live** (if §0.1 is approved), and the tagline "Hundreds of looks for your face. All on this computer." |
| Pack missing | one `DepsGate` banner: "Glam needs its face models (≈ 30 MB) and FFmpeg" → install the Glam pack |
| Finding faces | the Stage shows the picture with non-face layers live and a shimmer bar "Finding faces… 40 %". Cards show their non-face layers until the track is ready |
| No face found | chip "No face found — face layers are off" (non-face layers still apply). Tweak → Faces explains: faces must be ≥ 48 px and facing the camera |
| Video | transport under the Stage (play/pause, scrub, time); preview at the preview tier. Reactions play from the track's events |
| Export running | the Save button turns into progress with Cancel; the job also shows in the tray |
| Error | the kit's error banner with the AppError's message and hint |
| Pop-out | everything but Live; Live shows "Live works in the main window" + "Bring Glam back" |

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
| Space | play/pause (video), snap (Live) |
| R | start/stop recording (Live) |
| Mod+O | add files |

All keys are listed in the "?" overlay and as palette commands.

### 7.5 Live mode (if §0.1 is approved)

- **Entering:** the header's segmented control. Live goes to Studio mode, which hides the shell's sidebar and top bar; Esc leaves it. The camera starts only when you click **Start camera** the first time in a session; after that, entering Live starts it.
- **Stage:** the camera, mirrored by default (toggle), at 1280 × 720 when available (the camera picker is in the Live bar's ⋯). The same rail, carousel, Stack, Tweak and Hold to compare as for files. Thumbnails in Live are a fixed snapshot taken when Live starts, refreshed by a button, never a stream.
- **Live bar** (bottom centre, over the Stage):
  - a big round **shutter** (click = snap; hold ≥ 400 ms = record while held);
  - a **record** toggle (click to start/stop);
  - **Timer** (off / 3 s / 10 s);
  - **Burst** (4 snaps 1.5 s apart → Photo strip);
  - **Smile to snap** (a smile held 0.6 s snaps, with a 2 s cooldown);
  - **Sound** (on/off for clips);
  - **Mirror**.

  The "Camera on" badge shows on the Stage and in the header; "Mic on" shows while recording with Sound on. A 60 s ring fills while recording.
- **Snap:**
  - **Captured:** the raw camera frame at the camera's resolution, mirrored if Mirror is on ("save as you see it"), JPEG 0.95.
  - **Saved:** `GlamService.SaveSnap(jpegBase64)` (≤ 20 MB) writes `<library>/Glam/Camera/Snap <date time>.jpg` (the original, so you can re-filter it), then submits a normal `glam` render job with the current look.
  - **Rendered:** the result goes to `<library>/Glam/` and the thumbnail flies to the corner with Reveal.
  - **Re-tracked:** the render re-tracks the full-resolution snap, so tiny differences from the live preview are expected (smoothing). This is documented in the Tweak → Faces help line.
- **Record:**
  1. `MediaRecorder` records the **raw** camera, plus the microphone if Sound is on. The type is WebM (VP8/VP9 + Opus) in WebView2, MP4 (H.264 + AAC) in WKWebView, whichever `isTypeSupported` says.
  2. Chunks (1 s) stream to Go over raw messages `gl1|<token>|data|<base64>`, then `gl1|<token>|done`. The token comes from `GlamService.BeginClip()` (a 128-bit random value, valid until done, cancel or 2 min idle; the app's own origin only). They land in `<support>/tmp/glam-clips/<token>.<ext>`, capped at 512 MB.
  3. On done, Go runs a `glam` **ingest** job, which writes `<library>/Glam/Camera/Clip <date time>.mp4`: FFmpeg to H.264 CRF 18, CFR 30, AAC 160k, with `hflip` when mirrored.
  4. A render job then applies the current look, so the filter stays editable afterwards: re-open the clip and pick another look.

  Cancel (Esc while recording) deletes the temp file. Leaving Live, hiding the window or the 60 s limit stop the recording and keep it.
- **Errors** reuse Flipbook's mapping (`blocks/camera/errors.ts`, §8.6): no camera, denied (with how to allow it in Windows privacy settings / macOS), in use by another app, and "Camera paused — click to resume" after 5 minutes idle.

### 7.6 Exports (all are `glam` jobs, §8.2)

| Export | Output |
|---|---|
| Save | pictures: same format by default (JPEG/PNG/WebP choice); metadata copied as Color Grader does (`copyMetadata`), never location if the source had none. Videos: `.mp4` H.264 + the source audio (CRF 18) |
| Look grid | one picture through 4–16 chosen looks (the current stack plus picks from a checklist), a grid PNG/JPEG with optional names under each tile |
| Make it move | a photo → a 2–10 s seamless loop (`.mp4`, and optionally a `.gif` through the FFmpeg palette as `gif` does). Fx, stickers' motion, wobble and glitter animate; loop seams are hidden by rendering t ∈ [0, T) with the particle lookback warmed up from −8 s |
| Before / after | pictures: side by side or a diagonal split; videos and moves: a wipe |
| Photo strip | 2–4 pictures (or a burst) stacked into a 2 × 6 in strip at 600 dpi (1200 × 3600), with the frame's text at the bottom |

Names:
- Save, Make it move and Before / after: `<input name> — <look name>.<ext>`, made unique;
- Look grid: `<name> — look grid.<ext>`;
- Photo strip: `Photo strip <date>.<ext>`.

Folders:
- `<library>/Glam/` for results;
- `Glam/Camera/` for Live originals;
- `Glam/Grids/` for look grids;
- `Glam/Moving/` for Make it move.

Lineage is recorded with `OutputFrom`.

### 7.7 Saved looks and look files

- **Saved looks** live in `<support>/glam/looks.json`, at most 200 (`GlamService.Looks/SaveLook/RenameLook/DeleteLook`). Names are unique; saving with a taken name asks to replace.
- **Look files:** **Export look…** writes `<name>.glamlook`, the look's JSON plus `{"app":"toolbox-glam","v":1}`. **Import look…** reads one or more of those files: ≤ 64 KiB each, validated, and an ID clash gets a new ID.
- **Favourites and Recent** (the last 24) are kept in module state (`SetModuleState`). So is the last look per tool session.

---

## 8. Go side

### 8.1 Modules (`modules/glam/`)

- **`glam`** (sidebar tool): name "Glam", icon `sparkles`, category Photo & video.
  - Accepts pictures (jpg, jpeg, png, webp, heic, heif, tif, tiff, bmp) and videos (mp4, mov, m4v, mkv, webm).
  - Requires `ffmpeg`; the models come through `ModelProvider`.
  - `OutputSubdir` is "Glam". It's `Interactive` for single-file render jobs.
- **`glam-track`:** hidden, quiet, interactive. One input per job.

### 8.2 Options (`options.go`)

```go
type Action string
const (
    ActionRender  Action = ""        // apply the look to one file
    ActionGrid    Action = "grid"
    ActionMove    Action = "move"
    ActionCompare Action = "compare"
    ActionStrip   Action = "strip"   // 2–4 inputs in one job
    ActionIngest  Action = "ingest"  // a Live clip: Options.ClipToken
)

type Options struct {
    Action    Action    `json:"action,omitempty"`
    LookJSON  string    `json:"lookJson"`            // the effective look (stack merged), ≤ 64 KiB
    Amount    float64   `json:"amount"`              // 0..1.5
    Seed      uint32    `json:"seed"`
    Faces     FacePick  `json:"faces"`
    MaxFaces  int       `json:"maxFaces"`            // 1..4
    Format    string    `json:"format"`              // "same" | "jpg" | "png" | "webp"
    Grid      *Grid     `json:"grid,omitempty"`      // LooksJSON 4..16, Cols 2..4, Labels
    Move      *Move     `json:"move,omitempty"`      // Seconds 2..10, GIF bool
    Compare   *Compare  `json:"compare,omitempty"`   // Layout "side" | "split" | "wipe"
    Strip     *Strip    `json:"strip,omitempty"`     // Text string
    ClipToken string    `json:"clipToken,omitempty"` // ingest only
    Mirror    bool      `json:"mirror,omitempty"`    // ingest only
    ThenLook  bool      `json:"thenLook,omitempty"`  // ingest: also render LookJSON after
}
type FacePick struct {
    Mode string `json:"mode"` // "all" | "largest" | "ids"
    IDs  []int  `json:"ids"`
}
```

### 8.3 Run

- **Pictures:** `stagePicture`, then the track (from the cache, or run `glam-track` inline through `JobContext.Scoped` when it's missing), then a RenderPlan with `Edit` (a one-clip edit), `Still` and `Glam`. The host writes the file; Go copies the metadata and registers the output.
- **Videos:** export-tier streams, then the track, then a RenderPlan with `Edit` and `Glam` (stream), then the mux with the source audio (`core/viz` mux) into `.mp4`.
- **Grid / Move / Compare / Strip:** built from the same plan pieces.
  - Grid: one Still per look into TempDir, then a pure-Go composite.
  - Move: a stream plan over a still clip of `Seconds`, then FFmpeg into mp4 (+ GIF).
  - Compare: Still/stream plus the original, composited in Go (pictures) or with FFmpeg (wipe).
  - Strip: pure Go plus the frame text through the host (`glamframe` on a Still of the strip canvas).
- **Without a window:** steps and jobs that need the RenderHost while no window is open wait with `core.ErrWaiting("Open Toolbox to render")`, as Composer's do.

### 8.4 Plan types (`core/viz/types.go`, added in Wave 0)

```go
// GlamPlan applies a Glam look to the edit's first picture clip
// (frontend/src/glam/plan.ts applyGlamPlan: the preview's compiler).
type GlamPlan struct {
    LookJSON string  `json:"lookJson"`
    Amount   float64 `json:"amount"`
    Seed     uint32  `json:"seed"`
    Faces    string  `json:"faces"`    // "all" | "largest" | "ids:0,2"
    Track    string  `json:"track"`    // .glt path → URL when the plan is written
}
// GlamTrackPlan asks the host to track a picture or a stream; the host
// streams the .glt back (codec "glt").
type GlamTrackPlan struct {
    Image    string         `json:"image,omitempty"`  // a staged picture, or…
    Stream   EditPlanStream `json:"stream"`           // …an export-tier edit stream
    FPS      int            `json:"fps"`
    Frames   int            `json:"frames"`
    MaxFaces int            `json:"maxFaces"`
    Hands    bool           `json:"hands"`
}
```

- `RenderPlan` gains `Glam *GlamPlan` (with `Edit`; also with `Still`) and `GlamTrack *GlamTrackPlan` (alone).
- `hostKind()` maps `GlamTrack` to a new kind `"glam-track"`. Its data is a byte stream like a video stream, but `Codec "glt"` and it isn't muxed.
- `RenderStart.Kind` gains `"glam-track"`. RenderHost runs `glam/track/worker.ts` for it.
- `RenderPlan` also gains `GlamMix *GlamMixPlan` (`{Seed uint32; Collections []string; Wildness float64}`), host kind `"glam-mix"`: the host answers with the mixed look's JSON as a single file (codec `json`), like `recipe`. Only the pipeline step uses it (§9).

### 8.5 Service (`service.go`, `GlamService`)

```go
Defaults() Options
Enqueue(paths []string, opts Options) ([]core.Job, error)
Track(path string, maxFaces int, hands bool) (core.Job, error)   // glam-track
TrackState(path string) (TrackState, error)                      // {state: ready|missing|running, fps, frames, summary, trackUrl}
ModelURLs() (ModelURLs, error)                                    // MediaService URLs of the three models; CodeDependencyMissing when not installed
Looks() ([]SavedLook, error); SaveLook(SavedLook) (SavedLook, error); RenameLook(id, name string) error; DeleteLook(id string) error
ImportLooks(paths []string) ([]SavedLook, error); ExportLook(id, path string) error
ForgetFaces(path string) error                                   // "" = all
SaveSnap(jpegBase64 string, mirrored bool) (string, error)       // → <library>/Glam/Camera/…
BeginClip(ext string) (string, error); CancelClip(token string) error
StepShape() StepOptions
```

`SavedLook` is `{id, name, lookJson, createdMs}`.

### 8.6 Other Go changes

- **`modules/glam/clips.go`:** the `gl1|` raw-message sink. It's wired in main.go's `RawMessageHandler` before the viz broker, like `paintLab.handle`. It accepts only the app's own origin and active tokens, writes in order, and enforces a 512 MB cap and a 2 min idle timeout.
- **`modules/glam/models.go`:** three pinned `{file, url, sha256, bytes}` presets, `FetchModel` (Go downloads with sha verification; no engine involved). The pack component is `glam-vision` ("Glam face models", Apache-2.0).
- **`core/packs/catalog.go`:** the new pack **Glam** (`glam`, icon `sparkles`): components `ffmpeg` and `glam-vision`; unlocks `glam` (needs `glam-vision`; videos and exports also need `ffmpeg`, as the DepsGate says).
- **Camera code to `blocks/camera/`:** move `frontend/src/flipbook/camera/{camera,errors,fakeMedia}.ts` (+ tests) to `frontend/src/blocks/camera/`. Flipbook imports it from there. The camera is no longer Flipbook-private, and tools may import blocks.
- **`fakeMediaArgs`:** honours `TOOLBOX_FAKE_MEDIA_VIDEO` (§0.1): the path must be absolute, inside the repo's `.dev/`, and `.y4m` or `.mjpeg`. Otherwise it's ignored, with one log line. Tests cover it.
- **main.go wiring:** `wiring_glam.go` (register, service, sink, deferred `PruneCache`).
- **CLAUDE.md:** a new "Glam (Phase 25)" section, plus the amended App rules (camera and microphone, faces stay private).

---

## 9. Pipeline step and template

- **Step `glam`** ("Apply a Glam look"). Accepts pictures and videos; produces role `glammed`; one job per file.
- **StepOptions:**

  ```go
  { Look string; LookJSON string /* resolved by the step editor, hidden */; Amount float64;
    Mix bool; MixCollections []string; Seed uint32 /* {vars} allowed via Templates: "/seed" as text */;
    Faces string; Format string; Move bool; MoveSeconds int }
  ```

  With `Mix` on, each item gets `mixLook(seed + itemIndex, …)`. Because Mix lives in the frontend, `PrepareStep` asks the RenderHost for the look with plan kind `"glam-mix"` (a JSON reply). Without a window, it waits as other render steps do.
- **StepUI** (`pipelines/steps/glam.tsx`): a look picker (collections and Mine, small thumbnails of a built-in sample card, not of user files), Amount, Mix with collection checkboxes, Faces, Format, Make it move. Param overrides go in `paramDefs.ts`.
- **Template 34, "Glam party pack":** Glam (Mix from Kawaii + Party + Y2K, a different look per file) → Zip, with a run parameter "Collections". It ships with the schedule off.

---

## 10. Face effects in the Video Editor (Part B, WP-G)

- **Clip document:** a clip gains `Faces *ClipTrack` (`omitempty`; `{ID string, Path string}`) in `modules/editstudio/document.go`. Older documents load unchanged.
- **Find faces:** the clip's selection bar offers **Find faces**, which runs a `glam-track` job on the clip's source and sets `Faces`. EditFiles gains `tracks: Record<"gt:<clip id>", url>`, and `clipAuxOf` reads it into `ClipAux.faces/parts/hands`.
- **The effects:** effect category **Face** (`EFFECT_CATEGORIES` gains "Face"):
  - **Glam look:** pass `glamlook`, a wrapper that compiles a look by `enum` param `look` (every built-in ID plus saved looks) and `amount`;
  - **Skin smoothing**, **Eye colour**, **Hair colour**, **Face stickers** and **Sparkles**: the single passes with editable params.

  The picker hides the Face category for clips without `Faces` and shows "Find faces first" with the button.
- **Reactions** in the editor use the clip's events mapped to timeline time (`InMs`, speed).

---

## 11. Errors and edge cases

| Case | Behaviour |
|---|---|
| Models not installed | `ModelURLs` returns `CodeDependencyMissing`; the view shows the DepsGate; jobs fail fast with the install hint |
| WebGL2 or the GPU delegate fails | CPU delegate; "Slower mode (no GPU)" chip; if WebGL2 itself is missing, `GLUnavailableError` → "Glam needs graphics acceleration" |
| No face / face too small (< 48 px) / profile view | face layers dropped, chip shown; non-face layers apply |
| > 4 faces | the 4 largest get the look; chip "4 of 6 faces" |
| Faces appear/disappear mid-video | layers fade in/out over 150 ms by track presence (deterministic from the track) |
| Occlusion (hand over face) | MediaPipe keeps the mesh; makeup may draw over fingers. Accepted; stickers with `behind` respect the person mask only |
| Video > 10 min | Validate refuses with the hint (§4.5) |
| Odd fps / VFR | export-tier streams are CFR at a picked fps (`pickFPS` as grade); the track uses that fps |
| HEIC / huge pictures | staged like grade (≤ 8192), EXIF orientation applied |
| Corrupt track | deleted and re-tracked once; second failure → `AppError{code:"glam.track"}` "Couldn't read faces in this file" |
| Live: camera denied / missing / busy | Flipbook's messages and fixes (§7.5) |
| Live: window hidden while recording | the recording stops and is kept; toast "Recording stopped — window hidden" |
| Live: recording upload interrupted | temp file deleted after 2 min idle; toast "Clip lost — recording was interrupted" |
| Saved looks file corrupt | renamed to `looks.broken-<ts>.json`, empty list, one toast |
| Look file invalid | "This isn't a Glam look (or it's from a newer version)" |
| Disk full | the usual job error with hint |

---

## 12. Tests and acceptance

### 12.1 Automated

- **Go (`modules/glam`, `core/viz`, `core/packs`, main):**
  - options validation table;
  - trackfmt read/write plus vectors and the corrupt-input limits;
  - track state and cache layout, prune (age and size);
  - looks store (cap, unique names, rename, delete, import/export, corrupt file);
  - the clip sink (origin, tokens, order, cap, idle, cancel);
  - ingest (fake FFmpeg via re-exec: argv incl. `hflip`, CFR, audio);
  - render planning (plans for each action, `ErrWaiting` without a host);
  - `Chainable` (Describe, Prepare, Mix through a fake host);
  - `fakeMediaArgs` with `TOOLBOX_FAKE_MEDIA_VIDEO`;
  - the pack catalog (every non-hidden module in one pack);
  - `TestEveryToolIsAPipelineStep` passes;
  - `workspace_isolation_test` passes.
- **TS (vitest):**
  - **`validate`:** shared vectors, every built-in valid, ≥ 174 looks, every collection ≥ 10, unique IDs and names, all art references exist, Natural has no `shape`;
  - **`applyAmount`:** 0 = identity apart from the frame, clamping;
  - **`stackLooks`:** each merge rule, caps;
  - **`mixLook`:** deterministic per seed, within caps, the palette applied;
  - **`compileGlam`:** order, dropped layers per caps, identity at `{}`;
  - **face geometry on synthetic faces:** the canonical mesh is posed by known yaw/pitch/roll and projected. Tests cover anchors, pose angles, region sets, and that `mesh.ts` has 898 triangles and valid indices;
  - **warps:** a property test of no fold-over (Jacobian > 0 on a grid) for random shape layers, nothing moving beyond 1.6 × the face box, and identity at 0;
  - **reference maths:** skin "even" keeps the mean luminance and mean chroma; hair recolour keeps luminance order;
  - **signals and events:** hysteresis, minimum on-time, gestures, `whileOn`;
  - **One-Euro and ID matching;**
  - **`format.ts`:** round-trip and vectors;
  - **`LiveFrameProvider`:** closes every `VideoFrame` exactly once;
  - **the camera block:** Flipbook's existing tests, moved;
  - **Live UI with the fake `MediaDevices`:** start only on click, badges, stops on leaving/hidden/5-min idle, the 60 s cap, Smile to snap with fake tracks, Sound on → Mic badge only while recording;
  - **`GlamView`:** empty, missing pack, finding faces, no face, video, pop-out without Live, keyboard, Hold to compare, Tweak edits → "Edited", Save as my look, `ResultRow`/`LastExport`;
  - **the step editor and `everyTool.test.tsx`;**
  - **`architecture.test.ts`:** `src/glam/` never imports `src/tools/`; `tools/glam` imports no other tool;
  - **originality:** no banned names (other apps and their branded effects) in `src/glam/**`, `src/tools/glam/**` and `modules/glam/**`;
  - **`iconNames.test.ts`.**

### 12.2 What can't be tested without a GPU

The passes' GL code is checked in GlamLab (§12.3). Their maths has a CPU reference in `glam/math/*.ts`, kept line by line equal to the GLSL like `grade/math.ts`.

### 12.3 GlamLab (dev only)

- **Run:** `TOOLBOX_GLAMLAB=1 TOOLBOX_VIEW=glamlab bin/toolbox.exe`, with the sandbox env vars.
- **Fixtures** (§12.4) with their tracks precomputed by the lab on first run. Plus a **synthetic mannequin**: a face drawn by our code from the canonical mesh, with tracks injected from the posed mesh. It needs no detector, so it works anywhere.
- **Output:** every look in every collection on every fixture, written to `<support>/tmp/glamlab/`:
  - `sheet-<collection>-<fixture>.png`;
  - `hash.json` (goldens per machine);
  - `fps.json` (the Live probe on the fake video, and the export rate);
  - `done.json`.
- **Narrowing:** `TOOLBOX_GLAMLAB_ONLY=<look id>`, `TOOLBOX_GLAMLAB_FIXTURE=<name>`.

### 12.4 QA fixtures (never committed)

- **What and where:** `frontend/scripts/glam-qa-fixtures.mjs` downloads a pinned set into `.dev/glam-qa/`, with URLs and sha256 in the script:
  - **public-domain portraits** (works of the US federal government, e.g. NASA astronaut portraits): at least 6 people of different skin tones, ages and hair, 2 with glasses, 1 group photo with 3+ faces;
  - **a public-domain video interview clip** (≤ 60 s) from the same kind of source.
- **Generated from those:**
  - `face-motion.y4m`: one portrait with slow pan/zoom/rotate via FFmpeg, for `TOOLBOX_FAKE_MEDIA_VIDEO`;
  - `face-motion.mp4`: the same, for video tests.
- **Rule:** nothing from these goes into the repo, a committed screenshot or the demo. QA screenshots stay in `.dev/`.

### 12.5 Acceptance (sandbox app, 1180 × 720 and 960 × 600, light and dark)

1. **Install:** install the Glam pack from the DepsGate; the three models verify.
2. **Photo:** drop a portrait. Faces are found in ≤ 2 s, the carousel shows the face in looks, and ←/→ switches looks at ≤ 150 ms each.
3. **Kawaii:** Kitty, Bunny and Heart Eyes sit right on 6 different faces (GlamLab sheets reviewed). Stickers turn with the head on the motion clip.
4. **Beauty:** at Amount 100 % Natural looks keep pores and freckles. "Hold to compare" works. Skin tone is unchanged: the mean OKLab L, a, b of the face-skin mask moves ≤ 2 % for every Natural look on every fixture (GlamLab check).
5. **Group photo:** all faces get the look; Faces → Largest limits it; a picked face chip limits it.
6. **Video:** drop the motion clip. Analysis runs at ≥ 2× real time, the preview plays with stickers locked on, Party → Smile Hearts fires on the fixture's smiles, and the export matches the preview (frame diff on 3 frames ≤ 1/255 mean).
7. **Tweak:** change the lip colour and hair, then Save as my look. It appears in Mine, exports as `.glamlook` and imports back.
8. **Stack and Mix:** stack Sakura + Kitty + Disposable. Mix 10 rolls gives 10 different, valid looks; the same seed gives the same look.
9. **Exports:** Look grid (9 looks), Make it move (5 s mp4 + gif, loops seamlessly), Before / after, Photo strip, all with `ResultRow` actions and Library lineage.
10. **Live** (fake media + fake video, if §0.1 is approved):
    - Start camera, then switch looks at ≥ 24 fps;
    - snap (original + result saved);
    - record 10 s with Sound, giving an mp4 with audio and the look applied;
    - the badges show;
    - leave Live and the tracks stop (checked via `MediaStreamTrack.readyState`);
    - the 5-min idle stop (with a shortened test timeout);
    - a pop-out has no Live.
11. **Pipeline:** template 34 on a folder of 5 fixtures gives 5 different looks plus a zip; the step waits "Open Toolbox to render" with no window.
12. **Editor (WP-G):** Find faces on a clip, add the Glam look effect, keyframe Amount, export.
13. **Privacy:** Forget faces empties `cache/glam/`. No face data is in the DB (grep the store for `glt`/landmarks) or in job options and logs.
14. **Shell:** Glam passes the polish rules and the "stands on its own" five points with no other tool open.

---

## 13. Later (not in this phase)

- 3D stickers (glTF hats and glasses with real occlusion).
- Background swaps per look (using Background Remover's model).
- AR "games" (catch falling hearts with your mouth): fun, but a game loop isn't a filter.
- Beat-synced Glam (reactions on the music's beats, through the Visualizer analysis) for clips with songs.
- Body tracking (pose) for full-body stickers and effects.
- Glam on macOS: everything is designed to work there (WKWebView has WebGL2, WebCodecs and `MediaRecorder` MP4), but QA on the Mac happens when you're on it. DECISIONS will say what was checked where.

---

## 14. Work packages

| WP | Owner | Depends on | Files |
|---|---|---|---|
| **S1 Spike** | architect | — | `.dev/` only. tasks-vision in WebView2 (worker vs main thread, GPU vs CPU, timings for the three models at 720p/1080p); pin the npm version, model URLs and sha256; generate `glam/face/mesh.ts` from the canonical model at a pinned commit; fake-video capture in WebView2 with a `.y4m`; findings into DECISIONS |
| **W0 Foundation** | architect | S1 | `glam/types.ts` (frozen), `glam/track/format.ts` signatures + `modules/glam/trackfmt.go` + vectors, `core/viz` plan types + host kind, `ClipAux` faces/parts/hands + `GLSL_FACES` helpers (signatures) + `AuxKind` additions, `POST_TYPES` + `effectCatalog` ("Face" category) for the 10 glam passes (the 9 in §5.2 plus `glamlook`; identity stubs registered), `applyGlamPlan` call sites in `still.ts`/`worker.ts` (stub), the camera move to `blocks/camera/`, the module skeleton (Descriptor, Options, Service signatures), the pack entry and model presets, `fakeMediaArgs`, bindings, `lib/api.ts` re-exports, CLAUDE.md + rule amendments, the art registry interfaces (`glam/art/*/index.ts` with 1 example each) |
| **W1 Tracking** | builder | W0 | `glam/track/**` (mediapipe loader, tracker, smooth, ids, signals, format impl, analysis worker), `glam/live/provider.ts` + live tracker, `viz/RenderHost.tsx` handling of `glam-track` and `glam-mix` |
| **W2 Face passes** | builder | W0 | `glam/face/**`, `glam/math/**`, `viz/post/glam{shape,skin,hair,makeup,eyes,paint}.ts`, `viz/edit/clipAux.ts` binding of faces/parts/hands (below the frozen contract) |
| **W3 Art, stickers, fx, frames** | builder | W0 | `glam/art/**` (≥ 60 stickers, ≥ 30 paint designs, ≥ 16 particle shapes, ≥ 12 frames), `viz/post/glam{stickers,fx,frame}.ts` |
| **W4 Looks** | builder | W0 | `glam/{compile,merge,mix,validate,amount,palettes,plan}.ts`, `glam/looks/**` (174 looks, first pass; tuned in W8) |
| **W5 Go module** | builder | W0 | `modules/glam/**` (track job, render/grid/move/compare/strip/ingest, cache + prune, looks store, clip sink, models, pipeline.go), `wiring_glam.go`, main.go hook, `modules/pipelines/templates_glam.go` |
| **W6 Tool UI** | builder | W0 (+ W1/W4 for the real preview; builds against fakes first) | `tools/glam/**` (Candy design, workspace, carousel and thumbnails, Tweak, Stack, exports, results, Live mode with the camera block), `tools/index.ts` line, `shell/keywords.ts` entry |
| **W7 Step UI** | builder | W5 | `pipelines/steps/glam.tsx`, `paramDefs.ts` entry |
| **WP-G Editor face effects** | builder | W1, W2, W4, W5 | `modules/editstudio/document.go` (`Faces`), `editor/**` (Find faces, Face category filtering), `viz/post/glamlook.ts` |
| **W8 GlamLab, QA, look tuning** | architect (+ a builder for tuning rounds) | all | `glam/lab/**`, `glamlab.go`, fixtures script, sheet reviews, budget checks, DECISIONS |

W1–W5 run in parallel after W0. W6 starts after W0 against the frozen types and fakes, and wires in the real pieces as they merge. W7 and WP-G follow W5.

---

## 15. Questions for you

- **Q1. Live camera** (§0.1). Approve Glam's Live mode under the same camera and microphone rules as Flipbook (proposed), or keep Glam to photos and videos for now? Without it, §7.5, the Live tests and acceptance item 10 drop out. Nothing else changes.
- **Q2. Name.** "Glam" (proposed), or something else ("Sparkle", "Glow-Up", "Face Fun")?
- **Q3. Reshaping.** Proposed: beauty reshaping (slim, eyes, nose, lips) in Glam and Doll looks and in Tweak → Shape; the Natural collection never reshapes; no skin-tone controls anywhere (§1). Keep, or leave beauty reshaping out entirely and keep only the obviously silly warps (Funny)?
- **Q4. Hands.** Gesture reactions (peace → confetti, open palm → sparkles) need the 8 MB hand model, tracked only when a look uses it. In this phase (proposed) or later?
- **Q5. Video Editor face effects** (§10, WP-G). In this phase (proposed, last) or later?
- **Q6. Clips' sound.** Should Live clips record sound by default (proposed: Sound on, with the "Mic on" badge only while recording), or default to silent?
