/** Cabinet's effects: `effects/<id>/index.ts(x)` with a default-exported EffectDef. */
import type { EffectDef } from "./types";

const files = import.meta.glob<{ default: EffectDef }>("./effects/*/index.{ts,tsx}", { eager: true });

const ORDER = ["geode", "black-hole", "weather", "misprint", "laser-box", "thing", "no-far-side"];
const rank = (id: string) => (ORDER.indexOf(id) + ORDER.length + 1) % (ORDER.length + 1);

export const EFFECTS: readonly EffectDef[] = Object.values(files)
  .map((m) => m.default)
  .sort((a, b) => rank(a.id) - rank(b.id) || (a.id < b.id ? -1 : 1));

export const effect = (id: string): EffectDef | undefined => EFFECTS.find((e) => e.id === id);
