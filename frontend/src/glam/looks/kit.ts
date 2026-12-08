/**
 * Small builders the collection files share. Art ids are typed from glam/art/ids.ts, so a typo fails the typecheck.
 * Ids are the kebab-case of the name.
 */
import type { FrameArtId, PaintArtId, StickerArtId } from "../art/ids";
import type {
  Anchor, BLUSH_PLACEMENTS, CollectionId, ColorLayer, EyesLayer, FxItem, FxKind, GlamLook, HairLayer, IrisStyle, LASH_STYLES, LINER_STYLES,
  LIP_FINISHES, MakeupLayer, Mood, Emitter, PaintItem, Reaction, SHADOW_STYLES, ShapeLayer, SkinLayer, StickerItem, FrameLayer, Hex,
} from "../types";
import type { GradeRecipe } from "@/grade/types";

export type Layers = Partial<Omit<GlamLook, "v" | "id" | "name" | "collection" | "blurb" | "tags">>;

export function kebab(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** A built-in look; id = kebab(name). */
export function mk(collection: CollectionId, name: string, blurb: string, tags: string[], layers: Layers = {}): GlamLook {
  return { v: 1, id: kebab(name), name, collection, blurb, tags, ...layers };
}

export const skin = (smooth: number, even: number, glow: number, keepTexture = 0.5, body = false): SkinLayer => ({ smooth, even, glow, keepTexture, body });
export const shape = (s: ShapeLayer): ShapeLayer => s;

type Finish = (typeof LIP_FINISHES)[number];
export const lips = (color: Hex, finish: Finish, amount: number, color2?: Hex): NonNullable<MakeupLayer["lips"]> =>
  color2 ? { color, color2, finish, amount } : { color, finish, amount };
export const blush = (color: Hex, placement: (typeof BLUSH_PLACEMENTS)[number], amount: number): NonNullable<MakeupLayer["blush"]> => ({ color, placement, amount });
export const shadow = (colors: Hex[], style: (typeof SHADOW_STYLES)[number], amount: number, shimmer = 0): NonNullable<MakeupLayer["shadow"]> => ({ colors, style, amount, shimmer });
export const liner = (color: Hex, style: (typeof LINER_STYLES)[number], amount: number): NonNullable<MakeupLayer["liner"]> => ({ color, style, amount });
export const lashes = (style: (typeof LASH_STYLES)[number], amount: number): NonNullable<MakeupLayer["lashes"]> => ({ style, amount });
export const brows = (fill: number, lift = 0, color?: Hex): NonNullable<MakeupLayer["brows"]> => (color ? { color, fill, lift } : { fill, lift });

export const iris = (color: Hex, style: IrisStyle, amount: number, color2?: Hex): NonNullable<EyesLayer["iris"]> =>
  color2 ? { color, color2, style, amount } : { color, style, amount };
export const eyes = (sparkle = 0, brighten = 0, i?: EyesLayer["iris"]): EyesLayer => (i ? { iris: i, sparkle, brighten } : { sparkle, brighten });

export const hair = (color: Hex, style: HairLayer["style"], amount: number, shine = 0.3, color2?: Hex): HairLayer =>
  color2 ? { color, color2, style, amount, shine } : { color, style, amount, shine };

export const paint = (design: PaintArtId, colors: Hex[], finish: PaintItem["finish"] = "matte", opacity = 0.8, seed?: number): PaintItem =>
  seed === undefined ? { design, colors, finish, opacity } : { design, colors, finish, opacity, seed };

interface StickerOpts {
  off?: [number, number];
  colors?: Hex[];
  motion?: StickerItem["motion"];
  behind?: boolean;
}
export function stk(art: StickerArtId, anchor: Anchor, scale = 1, o: StickerOpts = {}): StickerItem {
  const s: StickerItem = { art, anchor, scale, motion: o.motion ?? "none", behind: o.behind ?? false };
  if (o.off) s.offset = o.off;
  if (o.colors) s.colors = o.colors;
  return s;
}

interface FxOpts {
  size?: number;
  speed?: number;
  colors?: Hex[];
  seed?: number;
}
export function fx(kind: FxKind, emit: Emitter, amount: number, o: FxOpts = {}): FxItem {
  const f: FxItem = { kind, emit, amount, size: o.size ?? 1, speed: o.speed ?? 1 };
  if (o.colors) f.colors = o.colors;
  if (o.seed !== undefined) f.seed = o.seed;
  return f;
}

export const frame = (kind: FrameArtId, colors?: Hex[], text?: string): FrameLayer => {
  const f: FrameLayer = { kind };
  if (colors) f.colors = colors;
  if (text !== undefined) f.text = text;
  return f;
};

/** A Color Grader built-in look. */
export const grade = (look: string, wild = 0.5): ColorLayer => ({ look, wild });
export const gradeRecipe = (recipe: GradeRecipe, wild = 0.7): ColorLayer => ({ recipe, wild });

export const react = (when: Mood, o: { fx?: FxItem; sticker?: StickerItem }): Reaction => ({ when, ...o });
