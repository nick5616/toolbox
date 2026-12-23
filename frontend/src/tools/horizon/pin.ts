/** Pin the moment: one press keeps what is sounding now as the gold disc. */
import { toast } from "@/components";
import { activePath, gathering, resting, type Doc } from "./model";
import { knock } from "./preview";
import type { Session } from "./session";
import { useHorizon } from "./store";

export const PIN_BARS = 8;

export function pinned(d: Doc, bar: number): Doc["pin"] {
  const playing = d.parts.filter((p) => (gathering(d) ? !resting(d, p.id) : activePath(d).blocks.some((b) => b.source === p.id && !b.muted && bar >= b.bar && bar < b.bar + b.bars))).map((p) => p.id);
  // gathering, the moment has no place yet: the horizon finds it one
  return { bar: gathering(d) ? -1 : Math.floor(bar / 4) * 4, bars: PIN_BARS, parts: playing, name: "" };
}

export function pinPress(session: Session): void {
  const st = useHorizon.getState();
  const d = st.doc;
  if (!d.parts.length) return;
  if (d.pin && gathering(d)) {
    st.edit((x) => ({ ...x, pin: null }));
    return;
  }
  const bar = session.barNow();
  if (d.pin && Math.floor(bar / 4) * 4 === d.pin.bar) {
    st.edit((x) => ({ ...x, pin: null }));
    return;
  }
  st.edit((x) => ({ ...x, pin: pinned(x, bar) }));
  knock(1);
  if (!gathering(d)) toast({ title: "Pinned. Grow again and the song will earn it." });
}
