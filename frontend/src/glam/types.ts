/**
 * Glam (Phase 25) — FROZEN CONTRACT since Wave 0 (SPEC §3.1, §4.3, §5.2).
 *
 * Three groups of types live here:
 * 1. The look (`GlamLook` and its layers): what built-ins, saved looks, `.glamlook` files, job options
 *    (`LookJSON`) and pipeline steps hold. `glam/validate.ts` is the authority on ranges.
 * 2. Face data (`FaceData`): what the finder found in one photo; `faces.json` on disk (Go mirrors it in
 *    modules/glam/facedata.go). `glam/track/format.ts` parses and writes it.
 * 3. Pass payloads (`*Payload`): the JSON each glam post pass receives in its `layer` string param. `compileGlam`
 *    (glam/compile.ts) writes them, the passes (viz/post/glam*.ts) read them. Face geometry is baked into the
 *    payload (no aux binding): a pass needs nothing but its params and, for some, the parts map (`u_parts`).
 *
 * Coordinates: face points are in 0..1 of the photo, x right, y DOWN (top-left origin, MediaPipe's). Shaders
 * convert from their v-up uv. `aspect` (w / h) makes distances isotropic.
 */
import type { GradeRecipe } from "@/grade/types";

// ---------------------------------------------------------------------------------------------------------------
// 1. The look
// ---------------------------------------------------------------------------------------------------------------

export const GLAM_LOOK_VERSION = 1;
/** Largest look JSON (job options, saved looks, files). */
export const MAX_LOOK_BYTES = 64 * 1024;

export const COLLECTIONS = [
  "natural", "glam", "soft", "doll", "y2k", "kawaii", "fantasy", "hair",
  "eyes", "funny", "moods", "seasons", "dreamy", "art", "booth",
] as const;
export type CollectionId = (typeof COLLECTIONS)[number];
/** "#rrggbb" (validated). */
export type Hex = string;

export interface GlamLook {
  v: 1;
  /** [a-z0-9-]{1,48}; saved looks "mine-<base36>". */
  id: string;
  /** 1..40 chars. */
  name: string;
  collection: CollectionId | "mine";
  /** ≤ 80 chars, one line. */
  blurb: string;
  /** ≤ 8, [a-z0-9-]{1,20}. */
  tags: string[];
  skin?: SkinLayer;
  shape?: ShapeLayer;
  makeup?: MakeupLayer;
  eyes?: EyesLayer;
  hair?: HairLayer;
  /** ≤ 6 */
  paint?: PaintItem[];
  /** ≤ 8 */
  stickers?: StickerItem[];
  color?: ColorLayer;
  /** ≤ 6 */
  fx?: FxItem[];
  frame?: FrameLayer;
  /** ≤ 6 */
  reactions?: Reaction[];
}

export const LOOK_CAPS = { paint: 6, stickers: 8, fx: 6, reactions: 6, tags: 8, stack: 4 } as const;

export interface SkinLayer {
  /** 0..1 edge-aware smoothing on face skin. */
  smooth: number;
  /** 0..1 reduces redness and blotches towards the person's own mean (never shifts it). */
  even: number;
  /** 0..1 dewy highlights on the high planes of the face. */
  glow: number;
  /** 0..1 (default 0.5) how much pore-scale detail is added back. */
  keepTexture: number;
  /** Also smooth body skin (neck, arms) from the parts map. */
  body: boolean;
}

/** Every number −1..1, 0 = unchanged; missing = 0. */
export interface ShapeLayer {
  eyes?: number;
  faceSlim?: number;
  jaw?: number;
  chin?: number;
  nose?: number;
  lips?: number;
  smile?: number;
  forehead?: number;
  head?: number;
  cheeks?: number;
  mirror?: "off" | "left" | "right";
  /** 0..1 jelly motion (only moves in "Make it move"; identity at time 0). */
  wobble?: number;
}
export const SHAPE_FIELDS = ["eyes", "faceSlim", "jaw", "chin", "nose", "lips", "smile", "forehead", "head", "cheeks"] as const;
export type ShapeField = (typeof SHAPE_FIELDS)[number];

export const LIP_FINISHES = ["matte", "satin", "gloss", "shimmer", "ombre"] as const;
export const BLUSH_PLACEMENTS = ["apple", "draped", "nose", "heart", "lifted"] as const;
export const SHADOW_STYLES = ["wash", "smoky", "cut-crease", "halo", "graphic"] as const;
export const LINER_STYLES = ["tight", "wing", "puppy", "cat", "graphic", "glitter"] as const;
export const LASH_STYLES = ["natural", "doll", "spiky"] as const;

export interface MakeupLayer {
  lips?: { color: Hex; color2?: Hex; finish: (typeof LIP_FINISHES)[number]; amount: number };
  blush?: { color: Hex; placement: (typeof BLUSH_PLACEMENTS)[number]; amount: number };
  /** colors 1..3 */
  shadow?: { colors: Hex[]; style: (typeof SHADOW_STYLES)[number]; amount: number; shimmer: number };
  liner?: { color: Hex; style: (typeof LINER_STYLES)[number]; amount: number };
  lashes?: { style: (typeof LASH_STYLES)[number]; amount: number };
  /** lift −1..1 (a shape warp limited to the brows). */
  brows?: { color?: Hex; fill: number; lift: number };
  /** Relative darkening of the person's own skin. */
  contour?: { amount: number };
  /** color tints the sheen only. */
  highlight?: { amount: number; color?: Hex };
}

export const IRIS_STYLES = ["tint", "solid", "ring", "galaxy", "heart", "star", "slit", "glow"] as const;
export type IrisStyle = (typeof IRIS_STYLES)[number];
export interface EyesLayer {
  iris?: { color: Hex; color2?: Hex; style: IrisStyle; amount: number };
  /** 0..1 catchlights. */
  sparkle: number;
  /** 0..0.5 eye whites only. */
  brighten: number;
}

export const HAIR_STYLES = ["solid", "ombre", "rainbow", "highlights", "roots", "galaxy"] as const;
export interface HairLayer {
  color: Hex;
  color2?: Hex;
  style: (typeof HAIR_STYLES)[number];
  amount: number;
  shine: number;
}

export const PAINT_FINISHES = ["matte", "shimmer", "glitter", "neon"] as const;
export interface PaintItem {
  /** glam/art/paint registry id. */
  design: PaintId;
  /** 1..3 */
  colors: Hex[];
  finish: (typeof PAINT_FINISHES)[number];
  /** 0..1 */
  opacity: number;
  seed?: number;
}

export const ANCHORS = [
  "head-top", "forehead", "brows", "eyes", "left-eye", "right-eye", "nose", "cheeks",
  "left-cheek", "right-cheek", "mouth", "chin", "ears", "face", "around-head", "shoulders",
] as const;
export type Anchor = (typeof ANCHORS)[number];
/** Anchors that place a mirrored pair. */
export const PAIRED_ANCHORS: ReadonlySet<Anchor> = new Set<Anchor>(["cheeks", "ears", "eyes"]);

export const STICKER_MOTIONS = ["none", "bob", "wiggle", "spin", "pulse", "float"] as const;
export interface StickerItem {
  /** glam/art/stickers registry id. */
  art: StickerId;
  anchor: Anchor;
  /** 0.2..3, in face widths × the art's natural size. */
  scale: number;
  /** Face units (1 = inter-eye distance), x right, y down; each −4..4. */
  offset?: [number, number];
  /** 0..3 recolour slots. */
  colors?: Hex[];
  motion: (typeof STICKER_MOTIONS)[number];
  /** Hidden where the person (parts map ≠ background) is in front. */
  behind: boolean;
}

export interface ColorLayer {
  /** A Color Grader built-in look id (grade/builtins.ts), or… */
  look?: string;
  /** …an inline recipe (saved looks keep the recipe). */
  recipe?: GradeRecipe;
  /** 0..1 */
  wild: number;
}

export const FX_KINDS = [
  "sparkles", "hearts", "stars", "petals", "snow", "confetti", "bubbles", "bokeh",
  "embers", "leaves", "butterflies", "glitter-dust", "rainbow", "lasers",
  "light-leak", "halation", "haze", "lens-flare", "film-dust", "flash",
] as const;
export type FxKind = (typeof FX_KINDS)[number];
/** Kinds that are light over the whole picture rather than particles. */
export const LIGHT_FX: ReadonlySet<FxKind> = new Set<FxKind>(["light-leak", "halation", "haze", "lens-flare", "film-dust", "flash"]);
export const EMITTERS = ["screen", "around-head", "mouth", "eyes", "highlights", "cheeks"] as const;
export type Emitter = (typeof EMITTERS)[number];
export interface FxItem {
  kind: FxKind;
  emit: Emitter;
  /** 0..1 density / strength. */
  amount: number;
  /** 0.25..4 */
  size: number;
  /** 0..3 ("Make it move" only). */
  speed: number;
  /** 0..4 (else the kind's default palette). */
  colors?: Hex[];
  seed?: number;
}

export interface FrameLayer {
  /** glam/art/frames registry id. */
  kind: FrameId;
  colors?: Hex[];
  /** ≤ 40 chars; "{date}" → the photo's date. */
  text?: string;
}

export const MOODS = ["smile", "mouth-open", "eyes-closed", "wink", "brows-up", "kiss", "cheek-puff", "head-tilt"] as const;
export type Mood = (typeof MOODS)[number];
export interface Reaction {
  when: Mood;
  fx?: FxItem;
  sticker?: StickerItem;
}

export type PaintId = string;
export type StickerId = string;
export type FrameId = string;

/** A look plus the Amount it is used at (the UI's and the job's unit). */
export interface LookAtAmount {
  look: GlamLook;
  /** 0..1.5 */
  amount: number;
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Face data (faces.json, SPEC §4.3)
// ---------------------------------------------------------------------------------------------------------------

export const FACE_DATA_VERSION = 1;
export const MAX_FACES = 6;
/** Points per face: 468 mesh + 10 iris. */
export const FACE_POINTS = 478;
/** MediaPipe blendshapes (the first is "_neutral"). */
export const BLENDSHAPES = 52;
/** Largest faces.json. */
export const MAX_FACE_DATA_BYTES = 1024 * 1024;

/** One face as stored (base64 of little-endian Float32). */
export interface StoredFace {
  /** x, y, w, h in 0..1 of the photo (y down). */
  box: [number, number, number, number];
  /** 0..1 */
  score: number;
  /** base64 of f32[478 × 3]: x, y in 0..1 (y down), z relative (MediaPipe's). */
  pts: string;
  /** base64 of f32[52] in MediaPipe's order. */
  shapes: string;
  /** 4 × 4 facial transformation matrix, column-major. */
  pose: number[];
  /** The user's mood overrides only. */
  moods?: Partial<Record<Mood, boolean>>;
}

export interface StoredFaceData {
  v: 1;
  /** The photo's size in pixels (the staged copy). */
  w: number;
  h: number;
  /** First 12 hex chars of each model's sha256. */
  models: { face: string; parts: string };
  /** Largest first. */
  faces: StoredFace[];
  /** Always "parts.png" (RGB masks: R hair, G skin (1 face, 0.5 body), B person; SPEC §4.3 as amended in DECISIONS). */
  parts: string;
  createdMs: number;
}

/** A face decoded for use. */
export interface Face {
  box: [number, number, number, number];
  score: number;
  /** 478 × 3 */
  pts: Float32Array;
  /** 52 */
  shapes: Float32Array;
  /** 16, column-major */
  pose: Float32Array;
  moods: Partial<Record<Mood, boolean>>;
}

export interface FaceData {
  w: number;
  h: number;
  faces: Face[];
}

/** Which faces get the look. "picked" uses `ids` (face numbers). */
export interface FacePick {
  mode: "all" | "largest" | "picked";
  ids: number[];
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Pass payloads (the `layer` param of each glam pass, SPEC §5.2)
// ---------------------------------------------------------------------------------------------------------------

export const PAYLOAD_VERSION = 1;

/** Glam's post pass types, in compile order (viz/types.ts POST_TYPES has them all). */
export const GLAM_PASSES = ["glamshape", "glamskin", "glamhair", "glammakeup", "glameyes", "glampaint", "glamstickers", "glamfx", "glamframe"] as const;
export type GlamPass = (typeof GLAM_PASSES)[number];

/**
 * One face as a pass sees it. Points are already moved by the shape warp for every pass after glamshape
 * (glamshape itself gets the original points).
 */
export interface PassFace {
  /** The face number (0 = largest) — seeds per-face randomness. */
  n: number;
  /** base64 of f32[478 × 2]: x, y in 0..1 of the photo (y down). */
  pts: string;
  /** 4 × 4 column-major pose matrix. */
  pose: number[];
  /** x, y, w, h in 0..1 (y down), of the (warped) points. */
  box: [number, number, number, number];
  /** Degrees, from the pose. */
  yaw: number;
  pitch: number;
  roll: number;
  /** Inter-eye distance as a fraction of the photo's WIDTH (the face unit). */
  ipd: number;
}

/** Fields every payload has. A pass given "{}" (or v missing) draws nothing (identity). */
export interface PayloadBase {
  v: 1;
  /** Photo width / height. */
  aspect: number;
  faces: PassFace[];
}

/** One local warp (SPEC §5.3), in isotropic photo units (x in 0..aspect, y in 0..1, y down). */
export interface Warp {
  kind: "radial" | "pull";
  /** centre */
  c: [number, number];
  /** radius */
  r: number;
  /** direction (unit) for "pull"; ignored for "radial" */
  d: [number, number];
  /** strength: radial = scale − 1 at the centre; pull = displacement in units of r. Already clamped (no folding). */
  s: number;
  /** wobble phase (radians) and depth 0..1 (0 = static). */
  ph: number;
  wob: number;
}

export interface ShapePayload extends PayloadBase {
  /** warps[i] belongs to faces[i]; ≤ 24 each. */
  warps: Warp[][];
  /** Mirror per face: the midline as a point and a unit normal (isotropic units); null = off. */
  mirror: Array<{ p: [number, number]; n: [number, number]; keep: "left" | "right" } | null>;
}
export interface SkinPayload extends PayloadBase {
  skin: SkinLayer | null;
  contour: number;
  highlight: { amount: number; color?: Hex } | null;
}
export interface HairPayload extends PayloadBase {
  hair: HairLayer;
}
export interface MakeupPayload extends PayloadBase {
  /** contour, highlight and brows.lift are not here (skin and shape take them). */
  makeup: Omit<MakeupLayer, "contour" | "highlight">;
}
export interface EyesPayload extends PayloadBase {
  eyes: EyesLayer;
  /** Per face: eyes closed (skip the iris). */
  closed: boolean[];
}
export interface PaintPayload extends PayloadBase {
  paint: PaintItem[];
}
export interface StickersPayload extends PayloadBase {
  /** `face` indexes `faces`. */
  stickers: Array<{ face: number; item: StickerItem }>;
}
export interface FxPayload extends PayloadBase {
  /** `face` indexes `faces`; −1 = not tied to a face (screen, highlights). */
  fx: Array<{ face: number; item: FxItem }>;
}
export interface FramePayload extends PayloadBase {
  frame: FrameLayer;
  /** `text` with {date} filled in (the caller provides the date). */
  text: string;
}
