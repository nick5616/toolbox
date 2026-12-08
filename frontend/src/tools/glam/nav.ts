/** Moving through looks and collections from the keyboard (SPEC §7.4). */
import { rollMix, toggleFavourite } from "./actions";
import { topLook } from "./doc";
import { RAIL_ITEMS, looksFor } from "./railItems";
import { MODULE_ID, useGlam } from "./store";

export { MODULE_ID };

/** ← / →: the previous or next look of the rail's choice, worn at once (like swiping). */
export function stepLook(dir: -1 | 1): void {
  const s = useGlam.getState();
  const doc = s.docs[s.selected];
  if (!doc) return;
  const list = looksFor(s.rail, s);
  if (list.length === 0) return;
  const cur = topLook(doc);
  const at = list.findIndex((l) => l.id === cur?.id);
  const next = at < 0 ? 0 : Math.min(list.length - 1, Math.max(0, at + dir));
  const look = list[next];
  if (look && next !== at) s.chooseLook(look);
}

/** ↑ / ↓: the previous or next entry of the rail. */
export function stepRail(dir: -1 | 1): void {
  const s = useGlam.getState();
  const at = RAIL_ITEMS.findIndex((r) => r.id === s.rail);
  const next = RAIL_ITEMS[Math.min(RAIL_ITEMS.length - 1, Math.max(0, at + dir))];
  if (!next) return;
  s.setRail(next.id);
  if (next.id === "mix" && s.mixed.length === 0) rollMix(false);
}

/** [ and ]: Amount ∓ 10 %. */
export function nudgeAmount(delta: number): void {
  const s = useGlam.getState();
  const d = s.docs[s.selected];
  if (!d || d.stack.length === 0) return;
  s.setAmount(Math.round((d.amount + delta) * 100) / 100);
}

/** F: favourite the look on the photo (the top of its stack). */
export function favouriteCurrent(): void {
  const s = useGlam.getState();
  const d = s.docs[s.selected];
  const look = d ? topLook(d) : null;
  if (look) void toggleFavourite(look);
}

/** M: a new mix. */
export function mixNow(): void {
  const s = useGlam.getState();
  if (!s.selected) return;
  s.setRail("mix");
  rollMix(true);
}
