/**
 * The look validator (SPEC §3.1), the authority on ranges. Out-of-range values are errors, never clamped; unknown
 * keys are errors too. Runs the shared vectors in core/testdata/glam-looks.json (`tsValid`).
 */
import { validateRecipe } from "@/grade/validate";
import { builtInLook as gradeLook } from "@/grade/builtins";
import { FRAME_IDS, PAINT_IDS, STICKER_IDS } from "./art/ids";
import {
  ANCHORS, BLUSH_PLACEMENTS, COLLECTIONS, EMITTERS, FX_KINDS, GLAM_LOOK_VERSION, HAIR_STYLES, IRIS_STYLES, LASH_STYLES, LINER_STYLES,
  LIP_FINISHES, LOOK_CAPS, MAX_LOOK_BYTES, MOODS, PAINT_FINISHES, SHADOW_STYLES, STICKER_MOTIONS, type GlamLook,
} from "./types";

export type LookCheck = { ok: true; look: GlamLook } | { ok: false; error: string };

class Bad extends Error {}
const bad = (msg: string): never => {
  throw new Bad(msg);
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const ID_RE = /^[a-z0-9-]{1,48}$/;
const TAG_RE = /^[a-z0-9-]{1,20}$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function obj(v: unknown, at: string, keys: readonly string[]): Obj {
  if (!isObj(v)) return bad(`${at} must be an object`);
  for (const k of Object.keys(v)) if (!keys.includes(k)) bad(`${at}: unknown field "${k}"`);
  return v;
}
function num(o: Obj, k: string, at: string, min: number, max: number, required = true): void {
  const v = o[k];
  if (v === undefined) {
    if (required) bad(`${at}.${k} is missing`);
    return;
  }
  if (typeof v !== "number" || !Number.isFinite(v)) bad(`${at}.${k} must be a number`);
  if ((v as number) < min || (v as number) > max) bad(`${at}.${k} must be between ${min} and ${max}`);
}
function int(o: Obj, k: string, at: string): void {
  const v = o[k];
  if (v === undefined) return;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 0xffffffff) bad(`${at}.${k} must be a whole number from 0 to 4294967295`);
}
function bool(o: Obj, k: string, at: string, required = true): void {
  const v = o[k];
  if (v === undefined && !required) return;
  if (typeof v !== "boolean") bad(`${at}.${k} must be true or false`);
}
function oneOf(o: Obj, k: string, at: string, options: readonly string[], required = true): void {
  const v = o[k];
  if (v === undefined && !required) return;
  if (typeof v !== "string" || !options.includes(v)) bad(`${at}.${k} must be one of ${options.join(", ")}`);
}
function hex(v: unknown, at: string): void {
  if (typeof v !== "string" || !HEX_RE.test(v)) bad(`${at} must be a colour like #ff8fb1`);
}
function hexField(o: Obj, k: string, at: string, required = true): void {
  if (o[k] === undefined && !required) return;
  hex(o[k], `${at}.${k}`);
}
function hexList(o: Obj, k: string, at: string, min: number, max: number): void {
  const v = o[k];
  if (v === undefined && min === 0) return;
  if (!Array.isArray(v) || v.length < min || v.length > max) bad(`${at}.${k} must hold ${min === max ? min : `${min} to ${max}`} colours`);
  (v as unknown[]).forEach((c, i) => hex(c, `${at}.${k}[${i}]`));
}
function list(v: unknown, at: string, max: number): unknown[] {
  if (!Array.isArray(v)) return bad(`${at} must be a list`);
  if (v.length > max) bad(`${at} holds at most ${max} items`);
  return v;
}

function skin(v: unknown): void {
  const o = obj(v, "skin", ["smooth", "even", "glow", "keepTexture", "body"]);
  for (const k of ["smooth", "even", "glow", "keepTexture"]) num(o, k, "skin", 0, 1);
  bool(o, "body", "skin");
}
function shape(v: unknown): void {
  const o = obj(v, "shape", ["eyes", "faceSlim", "jaw", "chin", "nose", "lips", "smile", "forehead", "head", "cheeks", "mirror", "wobble"]);
  for (const k of ["eyes", "faceSlim", "jaw", "chin", "nose", "lips", "smile", "forehead", "head", "cheeks"]) num(o, k, "shape", -1, 1, false);
  oneOf(o, "mirror", "shape", ["off", "left", "right"], false);
  num(o, "wobble", "shape", 0, 1, false);
}
function makeup(v: unknown): void {
  const o = obj(v, "makeup", ["lips", "blush", "shadow", "liner", "lashes", "brows", "contour", "highlight"]);
  if (o.lips !== undefined) {
    const l = obj(o.lips, "makeup.lips", ["color", "color2", "finish", "amount"]);
    hexField(l, "color", "makeup.lips");
    hexField(l, "color2", "makeup.lips", false);
    oneOf(l, "finish", "makeup.lips", LIP_FINISHES);
    num(l, "amount", "makeup.lips", 0, 1);
  }
  if (o.blush !== undefined) {
    const b = obj(o.blush, "makeup.blush", ["color", "placement", "amount"]);
    hexField(b, "color", "makeup.blush");
    oneOf(b, "placement", "makeup.blush", BLUSH_PLACEMENTS);
    num(b, "amount", "makeup.blush", 0, 1);
  }
  if (o.shadow !== undefined) {
    const s = obj(o.shadow, "makeup.shadow", ["colors", "style", "amount", "shimmer"]);
    hexList(s, "colors", "makeup.shadow", 1, 3);
    oneOf(s, "style", "makeup.shadow", SHADOW_STYLES);
    num(s, "amount", "makeup.shadow", 0, 1);
    num(s, "shimmer", "makeup.shadow", 0, 1);
  }
  if (o.liner !== undefined) {
    const l = obj(o.liner, "makeup.liner", ["color", "style", "amount"]);
    hexField(l, "color", "makeup.liner");
    oneOf(l, "style", "makeup.liner", LINER_STYLES);
    num(l, "amount", "makeup.liner", 0, 1);
  }
  if (o.lashes !== undefined) {
    const l = obj(o.lashes, "makeup.lashes", ["style", "amount"]);
    oneOf(l, "style", "makeup.lashes", LASH_STYLES);
    num(l, "amount", "makeup.lashes", 0, 1);
  }
  if (o.brows !== undefined) {
    const b = obj(o.brows, "makeup.brows", ["color", "fill", "lift"]);
    hexField(b, "color", "makeup.brows", false);
    num(b, "fill", "makeup.brows", 0, 1);
    num(b, "lift", "makeup.brows", -1, 1);
  }
  if (o.contour !== undefined) num(obj(o.contour, "makeup.contour", ["amount"]), "amount", "makeup.contour", 0, 1);
  if (o.highlight !== undefined) {
    const h = obj(o.highlight, "makeup.highlight", ["amount", "color"]);
    num(h, "amount", "makeup.highlight", 0, 1);
    hexField(h, "color", "makeup.highlight", false);
  }
}
function eyes(v: unknown): void {
  const o = obj(v, "eyes", ["iris", "sparkle", "brighten"]);
  if (o.iris !== undefined) {
    const i = obj(o.iris, "eyes.iris", ["color", "color2", "style", "amount"]);
    hexField(i, "color", "eyes.iris");
    hexField(i, "color2", "eyes.iris", false);
    oneOf(i, "style", "eyes.iris", IRIS_STYLES);
    num(i, "amount", "eyes.iris", 0, 1);
  }
  num(o, "sparkle", "eyes", 0, 1);
  num(o, "brighten", "eyes", 0, 0.5);
}
function hair(v: unknown): void {
  const o = obj(v, "hair", ["color", "color2", "style", "amount", "shine"]);
  hexField(o, "color", "hair");
  hexField(o, "color2", "hair", false);
  oneOf(o, "style", "hair", HAIR_STYLES);
  num(o, "amount", "hair", 0, 1);
  num(o, "shine", "hair", 0, 1);
}
function paint(v: unknown, at: string): void {
  const o = obj(v, at, ["design", "colors", "finish", "opacity", "seed"]);
  oneOf(o, "design", at, PAINT_IDS);
  hexList(o, "colors", at, 1, 3);
  oneOf(o, "finish", at, PAINT_FINISHES);
  num(o, "opacity", at, 0, 1);
  int(o, "seed", at);
}
function sticker(v: unknown, at: string): void {
  const o = obj(v, at, ["art", "anchor", "scale", "offset", "colors", "motion", "behind"]);
  oneOf(o, "art", at, STICKER_IDS);
  oneOf(o, "anchor", at, ANCHORS);
  num(o, "scale", at, 0.2, 3);
  if (o.offset !== undefined) {
    const off = o.offset;
    if (!Array.isArray(off) || off.length !== 2) bad(`${at}.offset must be two numbers`);
    for (const x of off as unknown[]) if (typeof x !== "number" || !Number.isFinite(x) || x < -4 || x > 4) bad(`${at}.offset must be between -4 and 4`);
  }
  hexList(o, "colors", at, 0, 3);
  oneOf(o, "motion", at, STICKER_MOTIONS);
  bool(o, "behind", at);
}
function fx(v: unknown, at: string): void {
  const o = obj(v, at, ["kind", "emit", "amount", "size", "speed", "colors", "seed"]);
  oneOf(o, "kind", at, FX_KINDS);
  oneOf(o, "emit", at, EMITTERS);
  num(o, "amount", at, 0, 1);
  num(o, "size", at, 0.25, 4);
  num(o, "speed", at, 0, 3);
  hexList(o, "colors", at, 0, 4);
  int(o, "seed", at);
}
function color(v: unknown): void {
  const o = obj(v, "color", ["look", "recipe", "wild"]);
  num(o, "wild", "color", 0, 1);
  if (o.look === undefined && o.recipe === undefined) bad("color needs a look or a recipe");
  if (o.look !== undefined) {
    if (typeof o.look !== "string" || !gradeLook(o.look)) bad(`color.look "${String(o.look)}" isn't a Color Grader look`);
  }
  if (o.recipe !== undefined) {
    const r = validateRecipe(o.recipe);
    if (!r.ok) bad(`color.recipe: ${r.error}`);
  }
}
function frame(v: unknown): void {
  const o = obj(v, "frame", ["kind", "colors", "text"]);
  oneOf(o, "kind", "frame", FRAME_IDS);
  hexList(o, "colors", "frame", 0, 4);
  if (o.text !== undefined && (typeof o.text !== "string" || o.text.length > 40)) bad("frame.text must be text of at most 40 characters");
}
function reactions(v: unknown): void {
  list(v, "reactions", LOOK_CAPS.reactions).forEach((r, i) => {
    const at = `reactions[${i}]`;
    const o = obj(r, at, ["when", "fx", "sticker"]);
    oneOf(o, "when", at, MOODS);
    if (o.fx === undefined && o.sticker === undefined) bad(`${at} needs an effect or a sticker`);
    if (o.fx !== undefined) fx(o.fx, `${at}.fx`);
    if (o.sticker !== undefined) sticker(o.sticker, `${at}.sticker`);
  });
}

const TOP = ["v", "id", "name", "collection", "blurb", "tags", "skin", "shape", "makeup", "eyes", "hair", "paint", "stickers", "color", "fx", "frame", "reactions"];

/** Checks a parsed value. */
export function validateLook(v: unknown): LookCheck {
  try {
    if (!isObj(v)) return { ok: false, error: "This isn't a Glam look" };
    if (v.v !== GLAM_LOOK_VERSION) return { ok: false, error: "This isn't a Glam look (or it's from a newer version)" };
    const o = obj(v, "look", TOP);
    if (typeof o.id !== "string" || !ID_RE.test(o.id)) bad("id must be 1 to 48 lowercase letters, digits or dashes");
    if (typeof o.name !== "string" || o.name.trim().length < 1 || o.name.length > 40) bad("name must be 1 to 40 characters");
    if (typeof o.collection !== "string" || (o.collection !== "mine" && !(COLLECTIONS as readonly string[]).includes(o.collection))) bad("collection isn't one of the collections");
    if (typeof o.blurb !== "string" || o.blurb.length > 80 || /[\r\n]/.test(o.blurb)) bad("blurb must be one line of at most 80 characters");
    const tags = list(o.tags, "tags", LOOK_CAPS.tags);
    for (const t of tags) if (typeof t !== "string" || !TAG_RE.test(t)) bad("tags must be 1 to 20 lowercase letters, digits or dashes");
    if (o.skin !== undefined) skin(o.skin);
    if (o.shape !== undefined) shape(o.shape);
    if (o.makeup !== undefined) makeup(o.makeup);
    if (o.eyes !== undefined) eyes(o.eyes);
    if (o.hair !== undefined) hair(o.hair);
    if (o.paint !== undefined) list(o.paint, "paint", LOOK_CAPS.paint).forEach((p, i) => paint(p, `paint[${i}]`));
    if (o.stickers !== undefined) list(o.stickers, "stickers", LOOK_CAPS.stickers).forEach((s, i) => sticker(s, `stickers[${i}]`));
    if (o.color !== undefined) color(o.color);
    if (o.fx !== undefined) list(o.fx, "fx", LOOK_CAPS.fx).forEach((f, i) => fx(f, `fx[${i}]`));
    if (o.frame !== undefined) frame(o.frame);
    if (o.reactions !== undefined) reactions(o.reactions);
    return { ok: true, look: v as unknown as GlamLook };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}

/** Checks JSON text (≤ 64 KiB). */
export function parseLook(json: string): LookCheck {
  if (new TextEncoder().encode(json).length > MAX_LOOK_BYTES) return { ok: false, error: "The look is too big" };
  try {
    return validateLook(JSON.parse(json) as unknown);
  } catch {
    return { ok: false, error: "The look can't be read" };
  }
}
