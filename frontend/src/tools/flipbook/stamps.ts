/**
 * The stamp shelf: the built-in stamps plus the user's own (kept across
 * flipbooks by `FlipbookService.Stamps/SaveStamp/DeleteStamp`).
 */
import { create } from "zustand";
import type { StampDef } from "@/flipbook/api";
import type { InkBitmap } from "@/flipbook/types";
import { FlipbookService } from "@/lib/api";
import { engine } from "./engine";

interface StampsState {
  user: StampDef[];
  loaded: boolean;
  load(): Promise<void>;
  add(name: string, bmp: InkBitmap): Promise<StampDef>;
  remove(id: string): Promise<void>;
}

export const MAX_USER_STAMPS = 200;

export const useStamps = create<StampsState>((set, get) => ({
  user: [],
  loaded: false,
  async load() {
    if (get().loaded) return;
    const list = await FlipbookService.Stamps().catch(() => null);
    set({
      loaded: true,
      user: (list ?? []).map((u) => ({ id: u.id, name: u.name, bmp: engine.decodeStamp(u.data, u.w, u.h), user: true })),
    });
  },
  async add(name, bmp) {
    const saved = await FlipbookService.SaveStamp({ id: "", name, w: bmp.w, h: bmp.h, data: engine.encodeStamp(bmp) });
    const def: StampDef = { id: saved.id, name: saved.name || name, bmp, user: true };
    set((s) => ({ user: [...s.user, def], loaded: true }));
    return def;
  },
  async remove(id) {
    await FlipbookService.DeleteStamp(id);
    set((s) => ({ user: s.user.filter((u) => u.id !== id) }));
  },
}));

/** The stamp with this id (built-in or the user's). */
export function findStamp(id: string): StampDef | undefined {
  return engine.BUILTIN_STAMPS.find((s) => s.id === id) ?? useStamps.getState().user.find((s) => s.id === id);
}
