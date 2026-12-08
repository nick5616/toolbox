/**
 * The built-in looks (SPEC §6) and the collections' labels. FROZEN exports since Wave 0; one file per
 * collection (174 looks).
 */
import type { CollectionId, GlamLook } from "../types";
import { ART_LOOKS } from "./art";
import { BOOTH_LOOKS } from "./booth";
import { DOLL_LOOKS } from "./doll";
import { DREAMY_LOOKS } from "./dreamy";
import { EYES_LOOKS } from "./eyes";
import { FANTASY_LOOKS } from "./fantasy";
import { FUNNY_LOOKS } from "./funny";
import { GLAM_LOOKS } from "./glam";
import { HAIR_LOOKS } from "./hair";
import { KAWAII_LOOKS } from "./kawaii";
import { MOODS_LOOKS } from "./moods";
import { NATURAL_LOOKS } from "./natural";
import { SEASONS_LOOKS } from "./seasons";
import { SOFT_LOOKS } from "./soft";
import { Y2K_LOOKS } from "./y2k";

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

export const BUILT_IN_LOOKS: readonly GlamLook[] = [
  ...NATURAL_LOOKS, ...GLAM_LOOKS, ...SOFT_LOOKS, ...DOLL_LOOKS, ...Y2K_LOOKS, ...KAWAII_LOOKS, ...FANTASY_LOOKS, ...HAIR_LOOKS,
  ...EYES_LOOKS, ...FUNNY_LOOKS, ...MOODS_LOOKS, ...SEASONS_LOOKS, ...DREAMY_LOOKS, ...ART_LOOKS, ...BOOTH_LOOKS,
];

export function builtInLook(id: string): GlamLook | undefined {
  return BUILT_IN_LOOKS.find((l) => l.id === id);
}

export function looksIn(collection: CollectionId): GlamLook[] {
  return BUILT_IN_LOOKS.filter((l) => l.collection === collection);
}
