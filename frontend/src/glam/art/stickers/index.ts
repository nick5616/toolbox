/** Every sticker (≥ 60; SPEC §5.5). One file per family; add each item to STICKERS. Owned by W3. */
import type { StickerArt } from "../types";
import { heart } from "./basic";

export const STICKERS: readonly StickerArt[] = [heart];

const byId = new Map(STICKERS.map((s) => [s.id, s]));
export function stickerArt(id: string): StickerArt | undefined {
  return byId.get(id);
}
