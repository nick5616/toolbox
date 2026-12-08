/**
 * The built-in looks (SPEC §6) and the collections' labels. FROZEN exports since Wave 0; W4 fills the
 * collections (one file per collection) to ≥ 174 looks.
 */
import type { CollectionId, GlamLook } from "../types";

export interface CollectionInfo {
  id: CollectionId;
  label: string;
  /** A lucide icon name registered in components/Icon.tsx. */
  icon: string;
  blurb: string;
}

export const COLLECTION_INFO: readonly CollectionInfo[] = [
  { id: "natural", label: "Natural glow", icon: "sun", blurb: "Soft skin and a little glow" },
  { id: "glam", label: "Full glam", icon: "gem", blurb: "Lips, liner, lashes: the works" },
  { id: "soft", label: "Soft & pastel", icon: "cloud", blurb: "Pastel, hazy and sweet" },
  { id: "doll", label: "Doll & porcelain", icon: "flower", blurb: "Big eyes, rosebud lips" },
  { id: "y2k", label: "Y2K & sparkle", icon: "sparkles", blurb: "Glitter, chrome and butterfly clips" },
  { id: "kawaii", label: "Kawaii", icon: "cat", blurb: "Ears, noses and tiny hearts" },
  { id: "fantasy", label: "Fantasy", icon: "wand-sparkles", blurb: "Fairies, mermaids and galaxies" },
  { id: "hair", label: "Hair colour", icon: "brush", blurb: "Pastel, bright and ombre hair" },
  { id: "eyes", label: "Eye colour", icon: "eye", blurb: "Icy, emerald, galaxy and heart eyes" },
  { id: "funny", label: "Funny", icon: "laugh", blurb: "Bug eyes, bobbleheads and jelly" },
  { id: "moods", label: "Moods", icon: "smile", blurb: "Looks that react to your expression" },
  { id: "seasons", label: "Seasons", icon: "snowflake", blurb: "Snow, blossoms, pumpkins and confetti" },
  { id: "dreamy", label: "Dreamy & film", icon: "film", blurb: "Film, haze and light leaks" },
  { id: "art", label: "Art & toon", icon: "palette", blurb: "Comic, sketch and pop art" },
  { id: "booth", label: "Booth & frames", icon: "frame", blurb: "Photo strips, instant photos and stickers" },
];

/** Wave 0 example; W4 replaces this list with the collections' files. */
const EXAMPLE: GlamLook = {
  v: 1, id: "fresh-face", name: "Fresh Face", collection: "natural", blurb: "Light smoothing and even skin", tags: ["natural"],
  skin: { smooth: 0.35, even: 0.3, glow: 0.15, keepTexture: 0.5, body: false },
};

export const BUILT_IN_LOOKS: readonly GlamLook[] = [EXAMPLE];

export function builtInLook(id: string): GlamLook | undefined {
  return BUILT_IN_LOOKS.find((l) => l.id === id);
}

export function looksIn(collection: CollectionId): GlamLook[] {
  return BUILT_IN_LOOKS.filter((l) => l.collection === collection);
}
