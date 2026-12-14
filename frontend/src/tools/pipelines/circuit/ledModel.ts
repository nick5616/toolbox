import type { StepRunCounts } from "../graphModel";

// Pure logic of the circuit look (Phase 28 §B3): what a module's LED shows,
// how many light particles a run may draw, and when light moves at all.

/** The LED strip's state (§B3.2). */
export type LedState = "idle" | "queued" | "running" | "you" | "done" | "failed";

/** The state of a step's LED from what its cells are doing across the run's items. */
export function ledState(c: StepRunCounts): LedState {
  if (c.failed > 0) return "failed";
  if (c.needsYou > 0) return "you";
  if (c.running > 0) return "running";
  if (c.waiting > 0 || c.pending > 0) return "queued";
  if (c.done > 0) return "done";
  return "idle";
}

/** At most this many particles are drawn in one run graph (§B3.2, §B5). */
export const MAX_PARTICLES = 200;
/** One wire never draws more than this many particles by itself. */
export const MAX_PER_WIRE = 24;

export interface WireTransit {
  id: string;
  /** Items travelling along the wire right now. */
  transit: number;
}

export interface WireParticles {
  /** Particles drawn. */
  count: number;
  /** More items travel than particles are drawn: the wire shows a denser stream and the count. */
  dense: boolean;
}

/** Splits the particle budget over the wires; the total never exceeds `cap`. */
export function allocateParticles(wires: readonly WireTransit[], cap = MAX_PARTICLES): Map<string, WireParticles> {
  const want = wires.map((w) => Math.min(Math.max(0, Math.floor(w.transit)), MAX_PER_WIRE));
  let total = want.reduce((a, b) => a + b, 0);
  const give = [...want];
  if (total > cap) {
    // Scale down; every busy wire keeps at least one while there is room.
    for (let i = 0; i < give.length; i++) give[i] = want[i] === 0 ? 0 : Math.max(1, Math.floor(((want[i] ?? 0) * cap) / total));
    total = give.reduce((a, b) => a + b, 0);
    while (total > cap) {
      let big = 0;
      for (let i = 1; i < give.length; i++) if ((give[i] ?? 0) > (give[big] ?? 0)) big = i;
      if ((give[big] ?? 0) === 0) break;
      give[big] = (give[big] ?? 0) - 1;
      total--;
    }
  }
  const out = new Map<string, WireParticles>();
  wires.forEach((w, i) => {
    const count = give[i] ?? 0;
    out.set(w.id, { count, dense: Math.floor(w.transit) > count });
  });
  return out;
}

/** Light moves only while the window can be seen and the page is shown. */
export function lightActive(windowVisible: boolean | undefined, pageHidden: boolean): boolean {
  return windowVisible !== false && !pageHidden;
}

/** How bright a wire's core is, 0.5..1: its share of the run's items that have come through. */
export function wireBrightness(reached: number, total: number): number {
  if (total <= 0 || reached <= 0) return 0.5;
  return 0.5 + 0.5 * Math.min(1, reached / total);
}
