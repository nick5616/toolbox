/** The rail's choices in order, and the looks each one lists (SPEC §7.2). */
import { COLLECTION_INFO, looksIn } from "@/glam/looks";
import type { GlamLook } from "@/glam/types";
import { lookById, type MineLook, type RailId } from "./store";

export interface RailItem {
  id: RailId;
  label: string;
  icon: string;
  blurb: string;
}

const FIRST: RailItem[] = [
  { id: "favourites", label: "Favourites", icon: "heart", blurb: "Looks you loved" },
  { id: "recent", label: "Recent", icon: "history", blurb: "The last looks you wore" },
];
const LAST: RailItem[] = [
  { id: "mix", label: "Mix", icon: "dices", blurb: "Roll the dice for a new look" },
  { id: "mine", label: "Mine", icon: "star", blurb: "Looks you saved or imported" },
];

export const RAIL_ITEMS: readonly RailItem[] = [
  ...FIRST,
  ...COLLECTION_INFO.map((c) => ({ id: c.id as RailId, label: c.label, icon: c.icon, blurb: c.blurb })),
  ...LAST,
];

export const railItem = (id: RailId): RailItem => RAIL_ITEMS.find((r) => r.id === id) ?? (RAIL_ITEMS[2] as RailItem);

export interface ListSources {
  favourites: readonly string[];
  recent: readonly string[];
  mine: readonly MineLook[];
  mixed: readonly GlamLook[];
}

/** The looks the carousel shows for a rail choice. */
export function looksFor(rail: RailId, s: ListSources): GlamLook[] {
  switch (rail) {
    case "favourites":
      return s.favourites.map((id) => lookById(id, s.mine)).filter((l): l is GlamLook => !!l);
    case "recent":
      return s.recent.map((id) => lookById(id, s.mine)).filter((l): l is GlamLook => !!l);
    case "mix":
      return [...s.mixed];
    case "mine":
      return s.mine.map((m) => m.look);
    default:
      return looksIn(rail);
  }
}

/** What the carousel says when its list is empty. */
export function emptyListText(rail: RailId): string {
  switch (rail) {
    case "favourites":
      return "No favourites yet. Tap the heart on a look you love.";
    case "recent":
      return "The looks you try will show up here.";
    case "mix":
      return "Press the dice (or M) to roll a look.";
    case "mine":
      return "Looks you save with Tweak, or import, live here.";
    default:
      return "No looks here yet.";
  }
}

/** Whether a look draws on faces (so a photo without one shows the "no face" dot). */
export function hasFaceLayers(l: GlamLook): boolean {
  return !!(l.skin || l.shape || l.makeup || l.eyes || l.hair || l.paint?.length || l.stickers?.length || l.reactions?.length);
}
