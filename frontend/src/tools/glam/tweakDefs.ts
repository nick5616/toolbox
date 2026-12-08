/**
 * What Tweak edits (SPEC §3.1, §7.2): each layer's starting values when a section is switched on, its fields and
 * the choices of its dropdowns. Pure data; the values match the ranges `glam/validate.ts` accepts.
 */
import type {
  Anchor, EyesLayer, FxItem, FxKind, HairLayer, IrisStyle, MakeupLayer, Mood, PaintItem, ShapeLayer, SkinLayer, StickerItem,
} from "@/glam/types";
import type { FieldDef } from "./ui/controls";

export const DEFAULT_SKIN: SkinLayer = { smooth: 0.4, even: 0.3, glow: 0.15, keepTexture: 0.5, body: false };
export const DEFAULT_SHAPE: ShapeLayer = { mirror: "off" };
export const DEFAULT_EYES: EyesLayer = { sparkle: 0.3, brighten: 0.1 };
export const DEFAULT_IRIS = { color: "#6fd3ff", style: "tint" as IrisStyle, amount: 0.6 };
export const DEFAULT_HAIR: HairLayer = { color: "#ff7ac8", style: "solid", amount: 0.6, shine: 0.3 };

export const SKIN_FIELDS: FieldDef[] = [
  { k: "smooth", label: "Smooth", t: "num", pct: true, tip: "Softens skin but keeps pores and freckles" },
  { k: "even", label: "Even out", t: "num", pct: true, tip: "Calms redness and blotches towards the person's own skin colour" },
  { k: "glow", label: "Glow", t: "num", pct: true, tip: "A dewy shine on the high points of the face" },
  { k: "keepTexture", label: "Keep texture", t: "num", pct: true, tip: "How much fine skin detail is added back" },
  { k: "body", label: "Neck and arms too", t: "bool" },
];

export const SHAPE_KEYS = ["eyes", "faceSlim", "jaw", "chin", "nose", "lips", "smile", "forehead", "head", "cheeks"] as const;
const SHAPE_LABELS: Record<(typeof SHAPE_KEYS)[number], string> = {
  eyes: "Eyes", faceSlim: "Slim face", jaw: "Jaw", chin: "Chin", nose: "Nose", lips: "Lips", smile: "Smile", forehead: "Forehead", head: "Head size", cheeks: "Cheeks",
};
export const SHAPE_FIELDS: FieldDef[] = [
  ...SHAPE_KEYS.map<FieldDef>((k) => ({ k, label: SHAPE_LABELS[k], t: "num", pct: true, min: -1, max: 1 })),
  { k: "mirror", label: "Mirror", t: "select", options: ["off", "left", "right"], tip: "Make the face symmetric from one side" },
  { k: "wobble", label: "Jelly wobble", t: "num", pct: true, tip: "Only moves in Make it move" },
];

export const IRIS_STYLES: IrisStyle[] = ["tint", "solid", "ring", "galaxy", "heart", "star", "slit", "glow"];
export const IRIS_FIELDS: FieldDef[] = [
  { k: "color", label: "Colour", t: "color" },
  { k: "color2", label: "Second colour", t: "color", optional: true },
  { k: "style", label: "Style", t: "select", options: IRIS_STYLES },
  { k: "amount", label: "Amount", t: "num", pct: true },
];
export const EYES_FIELDS: FieldDef[] = [
  { k: "sparkle", label: "Catchlights", t: "num", pct: true },
  { k: "brighten", label: "Brighten whites", t: "num", pct: true, min: 0, max: 0.5, tip: "Eye whites only; never the iris or skin" },
];

export const HAIR_FIELDS: FieldDef[] = [
  { k: "color", label: "Colour", t: "color" },
  { k: "color2", label: "Second colour", t: "color", optional: true },
  { k: "style", label: "Style", t: "select", options: ["solid", "ombre", "rainbow", "highlights", "roots", "galaxy"] },
  { k: "amount", label: "Amount", t: "num", pct: true },
  { k: "shine", label: "Shine", t: "num", pct: true },
];

export type MakeupKey = keyof Omit<MakeupLayer, never>;
export interface MakeupDef {
  key: MakeupKey;
  label: string;
  start: Record<string, unknown>;
  fields: FieldDef[];
}
const AMOUNT: FieldDef = { k: "amount", label: "Amount", t: "num", pct: true };
export const MAKEUP_DEFS: MakeupDef[] = [
  {
    key: "lips", label: "Lips", start: { color: "#e8506f", finish: "satin", amount: 0.6 },
    fields: [{ k: "color", label: "Colour", t: "color" }, { k: "color2", label: "Second colour", t: "color", optional: true }, { k: "finish", label: "Finish", t: "select", options: ["matte", "satin", "gloss", "shimmer", "ombre"] }, AMOUNT],
  },
  {
    key: "blush", label: "Blush", start: { color: "#ff8fa3", placement: "apple", amount: 0.4 },
    fields: [{ k: "color", label: "Colour", t: "color" }, { k: "placement", label: "Placement", t: "select", options: ["apple", "draped", "nose", "heart", "lifted"] }, AMOUNT],
  },
  {
    key: "shadow", label: "Eyeshadow", start: { colors: ["#c68ad8"], style: "wash", amount: 0.5, shimmer: 0.2 },
    fields: [{ k: "style", label: "Style", t: "select", options: ["wash", "smoky", "cut-crease", "halo", "graphic"] }, AMOUNT, { k: "shimmer", label: "Shimmer", t: "num", pct: true }],
  },
  {
    key: "liner", label: "Eyeliner", start: { color: "#2a1a2a", style: "tight", amount: 0.5 },
    fields: [{ k: "color", label: "Colour", t: "color" }, { k: "style", label: "Style", t: "select", options: ["tight", "wing", "puppy", "cat", "graphic", "glitter"] }, AMOUNT],
  },
  {
    key: "lashes", label: "Lashes", start: { style: "natural", amount: 0.5 },
    fields: [{ k: "style", label: "Style", t: "select", options: ["natural", "doll", "spiky"] }, AMOUNT],
  },
  {
    key: "brows", label: "Brows", start: { fill: 0.3, lift: 0 },
    fields: [{ k: "color", label: "Colour", t: "color", optional: true }, { k: "fill", label: "Fill", t: "num", pct: true }, { k: "lift", label: "Lift", t: "num", pct: true, min: -1, max: 1 }],
  },
  { key: "contour", label: "Contour", start: { amount: 0.3 }, fields: [AMOUNT] },
  {
    key: "highlight", label: "Highlight", start: { amount: 0.3 },
    fields: [AMOUNT, { k: "color", label: "Sheen colour", t: "color", optional: true }],
  },
];

export const PAINT_FINISHES = ["matte", "shimmer", "glitter", "neon"] as const;
export const PAINT_FIELDS: FieldDef[] = [
  { k: "finish", label: "Finish", t: "select", options: PAINT_FINISHES },
  { k: "opacity", label: "Opacity", t: "num", pct: true },
];
export const startPaint = (design: string, colors: string[]): PaintItem => ({ design, colors: colors.slice(0, 3).length ? colors.slice(0, 3) : ["#ff6fa8"], finish: "matte", opacity: 0.8 });

export const ANCHORS: Anchor[] = [
  "head-top", "forehead", "brows", "eyes", "left-eye", "right-eye", "nose", "cheeks", "left-cheek", "right-cheek", "mouth", "chin", "ears", "face", "around-head", "shoulders",
];
export const MOTIONS = ["none", "bob", "wiggle", "spin", "pulse", "float"] as const;
export const STICKER_FIELDS: FieldDef[] = [
  { k: "anchor", label: "Where", t: "select", options: ANCHORS, tip: "Stickers follow the head's angle" },
  { k: "scale", label: "Size", t: "num", min: 0.2, max: 3, step: 0.05 },
  { k: "motion", label: "Motion", t: "select", options: MOTIONS, tip: "Only moves in Make it move" },
  { k: "behind", label: "Behind the person", t: "bool" },
];
export const startSticker = (art: string, anchor: Anchor = "head-top"): StickerItem => ({ art, anchor, scale: 1, motion: "none", behind: false });

export const FX_KINDS: FxKind[] = [
  "sparkles", "hearts", "stars", "petals", "snow", "confetti", "bubbles", "bokeh", "embers", "leaves", "butterflies", "glitter-dust", "rainbow", "lasers",
  "light-leak", "halation", "haze", "lens-flare", "film-dust", "flash",
];
export const EMITTERS = ["screen", "around-head", "mouth", "eyes", "highlights", "cheeks"] as const;
export const FX_FIELDS: FieldDef[] = [
  { k: "kind", label: "Kind", t: "select", options: FX_KINDS },
  { k: "emit", label: "From", t: "select", options: EMITTERS },
  { k: "amount", label: "Amount", t: "num", pct: true },
  { k: "size", label: "Size", t: "num", min: 0.25, max: 4, step: 0.05 },
  { k: "speed", label: "Speed", t: "num", min: 0, max: 3, step: 0.05, tip: "Only moves in Make it move" },
];
export const startFx = (): FxItem => ({ kind: "sparkles", emit: "around-head", amount: 0.5, size: 1, speed: 1 });

export const MOOD_LABELS: Record<Mood, string> = {
  smile: "Smile", "mouth-open": "Mouth open", "eyes-closed": "Eyes closed", wink: "Wink", "brows-up": "Brows up", kiss: "Kiss", "cheek-puff": "Cheek puff", "head-tilt": "Head tilt",
};

export const MAX = { paint: 6, stickers: 8, fx: 6, reactions: 6 } as const;
