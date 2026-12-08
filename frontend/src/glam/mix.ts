/**
 * mixLook (SPEC §3.4): a look built from the built-ins' own layers, with every colour remapped into one of the 40
 * palettes. `mulberry32(seed)` is the only random source, so the same seed and options give the same look.
 */
import { mulberry32 } from "@/grade/chaos";
import { BUILT_IN_LOOKS } from "./looks";
import { PALETTES, type Palette } from "./palettes";
import { LOOK_CAPS, type CollectionId, type GlamLook, type Hex, type MakeupLayer } from "./types";
import { validateLook } from "./validate";

export interface MixOptions {
  /** Built-in collections to take parts from (default: all). */
  collections?: readonly CollectionId[];
  /** 0..1: more slots and wilder parts. */
  wildness: number;
}

type Slot = "skin" | "lips" | "blush" | "shadow" | "liner" | "lashes" | "brows" | "eyes" | "hair" | "paint" | "stickers" | "color" | "fx" | "frame" | "reactions";

const MAKEUP_SLOTS = ["lips", "blush", "shadow", "liner", "lashes", "brows"] as const;

/** Slots in the order they name a mixed look ("Peach Kitty": the first one present). */
const NAMING: Slot[] = ["stickers", "hair", "paint", "eyes", "reactions", "fx", "frame", "color", "lips", "shadow", "blush", "liner", "lashes", "brows", "skin"];

const HEX = /^#[0-9a-fA-F]{6}$/;

function weight(slot: Slot, w: number): number {
  const calm = 1.3 - 0.7 * w;
  switch (slot) {
    case "skin": return 3 * calm;
    case "lips": return 3 * calm;
    case "blush": return 2.5 * calm;
    case "shadow": return 2 * calm;
    case "liner": return 1.5 * calm;
    case "lashes": return 1.5 * calm;
    case "brows": return 1 * calm;
    case "eyes": return 2 * calm;
    case "color": return 2.5 * calm;
    case "hair": return 1 + 3 * w;
    case "paint": return 1 + 2 * w;
    case "stickers": return 1 + 3 * w;
    case "fx": return 1.5 + 2 * w;
    case "frame": return 0.5 + 1.5 * w;
    case "reactions": return 0.3 + 2 * w;
  }
}

const ALL_SLOTS: Slot[] = ["skin", "lips", "blush", "shadow", "liner", "lashes", "brows", "eyes", "hair", "paint", "stickers", "color", "fx", "frame", "reactions"];

function has(look: GlamLook, slot: Slot): boolean {
  switch (slot) {
    case "skin": return !!look.skin;
    case "eyes": return !!look.eyes;
    case "hair": return !!look.hair;
    case "paint": return !!look.paint?.length;
    case "stickers": return !!look.stickers?.length;
    case "color": return !!look.color;
    case "fx": return !!look.fx?.length;
    case "frame": return !!look.frame;
    case "reactions": return !!look.reactions?.length;
    default: return !!look.makeup?.[slot];
  }
}

function lum(hex: Hex): number {
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Every #rrggbb in a value, in encounter order (colour looks are not walked). */
function collectHex(v: unknown, out: string[]): void {
  if (typeof v === "string") {
    if (HEX.test(v)) out.push(v.toLowerCase());
  } else if (Array.isArray(v)) {
    for (const x of v) collectHex(x, out);
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) if (k !== "color" || typeof x === "string") collectHex(x, out);
  }
}

function mapHex<T>(v: T, map: ReadonlyMap<string, string>): T {
  if (typeof v === "string") return (HEX.test(v) ? (map.get(v.toLowerCase()) ?? v) : v) as T;
  if (Array.isArray(v)) return v.map((x) => mapHex(x, map)) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = k === "color" && typeof x === "object" ? x : mapHex(x, map);
    return out as T;
  }
  return v;
}

/** Remaps the distinct colours into the palette by lightness rank (the lightest stays the lightest). */
function remap(look: GlamLook, palette: Palette): GlamLook {
  const found: string[] = [];
  const { color, ...rest } = look;
  collectHex(rest, found);
  const distinct = [...new Set(found)].sort((a, b) => lum(a) - lum(b));
  const pal = [...palette.colors].map((c) => c.toLowerCase()).sort((a, b) => lum(a) - lum(b));
  const map = new Map<string, string>();
  distinct.forEach((c, i) => {
    let idx: number;
    if (distinct.length === 1) {
      idx = pal.reduce((best, p, j) => (Math.abs(lum(p) - lum(c)) < Math.abs(lum(pal[best] as string) - lum(c)) ? j : best), 0);
    } else {
      idx = Math.round((i * (pal.length - 1)) / (distinct.length - 1));
    }
    map.set(c, pal[idx] as string);
  });
  const out = mapHex(rest, map) as GlamLook;
  if (color) out.color = color;
  return out;
}

function fit(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

function fallback(seed: number, palette: Palette): GlamLook {
  return {
    v: 1,
    id: `mix-${(seed >>> 0).toString(36)}`,
    name: fit(`${palette.name} Glow`, 40),
    collection: "mine",
    blurb: `A soft mix in ${palette.name}`,
    tags: ["mix"],
    skin: { smooth: 0.3, even: 0.25, glow: 0.2, keepTexture: 0.5, body: false },
    makeup: { lips: { color: palette.colors[0] as string, finish: "satin", amount: 0.5 } },
  };
}

/** A look built from the built-ins' own layers; the same seed and options give the same look. */
export function mixLook(seed: number, opts: MixOptions): GlamLook {
  const rng = mulberry32(seed >>> 0);
  const w = Math.max(0, Math.min(1, Number.isFinite(opts.wildness) ? opts.wildness : 0.5));
  const allowed = opts.collections && opts.collections.length ? new Set<string>(opts.collections) : null;
  let pool = BUILT_IN_LOOKS.filter((l) => !allowed || allowed.has(l.collection));
  if (pool.length === 0) pool = [...BUILT_IN_LOOKS];

  const palette = PALETTES[Math.floor(rng() * PALETTES.length)] as Palette;
  const t = 0.5 * w + 0.5 * rng();
  const want = 3 + Math.min(3, Math.floor(t * 4));

  const out: GlamLook = {
    v: 1,
    id: `mix-${(seed >>> 0).toString(36)}`,
    name: "",
    collection: "mine",
    blurb: "",
    tags: [],
  };
  const makeup: MakeupLayer = {};
  const donors = new Map<Slot, GlamLook>();
  const remaining = ALL_SLOTS.filter((s) => pool.some((l) => has(l, s)));

  while (donors.size < want && remaining.length > 0) {
    const total = remaining.reduce((a, s) => a + weight(s, w), 0);
    let r = rng() * total;
    let pick = 0;
    for (let i = 0; i < remaining.length; i++) {
      r -= weight(remaining[i] as Slot, w);
      if (r <= 0) {
        pick = i;
        break;
      }
    }
    const slot = remaining.splice(pick, 1)[0] as Slot;
    const candidates = pool.filter((l) => has(l, slot));
    const donor = candidates[Math.floor(rng() * candidates.length)] as GlamLook;
    donors.set(slot, donor);
    switch (slot) {
      case "skin": out.skin = structuredClone(donor.skin); break;
      case "eyes": out.eyes = structuredClone(donor.eyes); break;
      case "hair": out.hair = structuredClone(donor.hair); break;
      case "color": out.color = structuredClone(donor.color); break;
      case "frame": out.frame = structuredClone(donor.frame); break;
      case "paint": out.paint = takeSome(donor.paint ?? [], rng, w, LOOK_CAPS.paint); break;
      case "stickers": out.stickers = takeSome(donor.stickers ?? [], rng, w, LOOK_CAPS.stickers); break;
      case "fx": out.fx = takeSome(donor.fx ?? [], rng, w, LOOK_CAPS.fx); break;
      case "reactions": out.reactions = takeSome(donor.reactions ?? [], rng, 0, 1); break;
      default: (makeup as Record<string, unknown>)[slot] = structuredClone((donor.makeup as MakeupLayer)[slot as (typeof MAKEUP_SLOTS)[number]]);
    }
  }
  if (Object.keys(makeup).length) out.makeup = makeup;

  const base = remap(out, palette);
  const main = NAMING.find((s) => donors.has(s));
  const ingredient = main ? (donors.get(main) as GlamLook).name : "Glow";
  const suffix = Math.floor(rng() * 36 ** 4).toString(36).padStart(4, "0");
  const tail = ` #${suffix}`;
  base.name = fit(`${palette.name} ${ingredient}`, 40 - tail.length) + tail;
  const parts = [...donors.keys()];
  base.blurb = fit(`A ${palette.name.toLowerCase()} mix of ${parts.join(", ")}`, 80);
  base.tags = ["mix", palette.id, ...new Set([...donors.values()].map((d) => d.collection))].slice(0, LOOK_CAPS.tags);

  if (donors.size === 0) return fallback(seed, palette);
  const checked = validateLook(base);
  return checked.ok ? checked.look : fallback(seed, palette);
}

/** 1 item (2 or more as wildness grows), distinct, from a donor's list; deep copies. */
function takeSome<T>(items: readonly T[], rng: () => number, w: number, cap: number): T[] {
  const idx = items.map((_, i) => i);
  let n = 1;
  if (w > 0.5 && rng() < w) n = 2;
  if (w > 0.85 && rng() < w) n = 3;
  const picked: T[] = [];
  while (picked.length < Math.min(n, idx.length, cap)) {
    const j = Math.floor(rng() * idx.length);
    picked.push(structuredClone(items[idx.splice(j, 1)[0] as number] as T));
  }
  return picked;
}
