/** stackLooks (SPEC §3.3): 1–4 looks, later on top, → one effective look. */
import { LOOK_CAPS, SHAPE_FIELDS, type GlamLook, type MakeupLayer, type ShapeLayer } from "./types";

export interface Stacked {
  look: GlamLook;
  /** Which lists dropped their oldest items to fit the caps ("paint", "stickers", "fx", "reactions"). */
  trimmed: string[];
}

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

function hash36(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

/** Concatenates lists and keeps the last `cap`. */
function joinCapped<T>(lists: Array<T[] | undefined>, cap: number): { items: T[] | undefined; trimmed: boolean } {
  const all = lists.flatMap((l) => l ?? []);
  if (all.length === 0) return { items: undefined, trimmed: false };
  return { items: all.slice(-cap), trimmed: all.length > cap };
}

/** 1–4 looks (the last 4 when given more), later on top → one effective look (named after the stack). */
export function stackLooks(looks: readonly GlamLook[]): Stacked {
  if (looks.length === 0) throw new Error("Nothing to stack");
  const src = looks.slice(-LOOK_CAPS.stack).map((l) => structuredClone(l));
  if (src.length === 1) return { look: src[0] as GlamLook, trimmed: [] };

  const out: GlamLook = {
    v: 1,
    id: `stack-${hash36(src.map((l) => l.id).join("+"))}`,
    name: fit(src.map((l) => l.name).join(" + "), 40),
    collection: "mine",
    blurb: fit(`A stack of ${src.length}: ${src.map((l) => l.name).join(", ")}`, 80),
    tags: [...new Set(src.flatMap((l) => l.tags))].slice(0, LOOK_CAPS.tags),
  };

  // skin: the maximum of each field.
  const skins = src.flatMap((l) => (l.skin ? [l.skin] : []));
  if (skins.length) {
    out.skin = {
      smooth: Math.max(...skins.map((s) => s.smooth)),
      even: Math.max(...skins.map((s) => s.even)),
      glow: Math.max(...skins.map((s) => s.glow)),
      keepTexture: Math.max(...skins.map((s) => s.keepTexture)),
      body: skins.some((s) => s.body),
    };
  }

  // shape: sum clamped; the last mirror that isn't "off"; the largest wobble.
  const shapes = src.flatMap((l) => (l.shape ? [l.shape] : []));
  if (shapes.length) {
    const sh: ShapeLayer = {};
    for (const k of SHAPE_FIELDS) {
      const vals = shapes.map((s) => s[k]).filter((v): v is number => v !== undefined);
      if (vals.length) sh[k] = clamp(vals.reduce((a, b) => a + b, 0), -1, 1);
    }
    const mirror = [...shapes].reverse().find((s) => s.mirror !== undefined && s.mirror !== "off")?.mirror;
    if (mirror) sh.mirror = mirror;
    const wobbles = shapes.map((s) => s.wobble).filter((v): v is number => v !== undefined);
    if (wobbles.length) sh.wobble = Math.max(...wobbles);
    out.shape = sh;
  }

  // makeup: per item, the later look's replaces.
  const mk: MakeupLayer = {};
  for (const l of src) {
    if (!l.makeup) continue;
    for (const key of Object.keys(l.makeup) as Array<keyof MakeupLayer>) {
      (mk as Record<string, unknown>)[key] = l.makeup[key];
    }
  }
  if (Object.keys(mk).length) out.makeup = mk;

  // eyes, hair, color, frame: the later layer wins.
  for (const l of src) {
    if (l.eyes) out.eyes = l.eyes;
    if (l.hair) out.hair = l.hair;
    if (l.color) out.color = l.color;
    if (l.frame) out.frame = l.frame;
  }

  const trimmed: string[] = [];
  const lists = [
    ["paint", LOOK_CAPS.paint],
    ["stickers", LOOK_CAPS.stickers],
    ["fx", LOOK_CAPS.fx],
    ["reactions", LOOK_CAPS.reactions],
  ] as const;
  for (const [key, cap] of lists) {
    const r = joinCapped(src.map((l) => l[key] as unknown[] | undefined), cap);
    if (r.items) (out as unknown as Record<string, unknown>)[key] = r.items;
    if (r.trimmed) trimmed.push(key);
  }
  return { look: out, trimmed };
}

function fit(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}
