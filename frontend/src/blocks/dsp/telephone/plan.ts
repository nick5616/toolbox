/**
 * What eight strangers do to a loop. A pure function of the seed, shared by the
 * sound and the picture. Each generation starts from the one before and only
 * ever changes slices nobody has changed yet (and mumbles the changed ones a
 * little more), so it drifts further from the original every time and never
 * finds its way back.
 */
import { mulberry32 } from "../lib/math";

export const SLICES = 16;
export const GENERATIONS = 8;
export type Kind = "kept" | "swapped" | "echoed" | "backwards" | "retuned" | "stuttered" | "lost";

export interface Op {
  /** Which slice of the original is heard here. */
  src: number;
  kind: Kind;
  /** Steps along the chord, for retuned slices. */
  degree: number;
  reverse: boolean;
  /** How many times it has been passed on since it went wrong (dulls it). */
  mumble: number;
}

export function generations(seed: number): Op[][] {
  const rand = mulberry32((seed >>> 0) + 71);
  // the order in which slices get misheard: never the downbeat until late
  const order = Array.from({ length: SLICES }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  order.sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : 0));
  let now: Op[] = Array.from({ length: SLICES }, (_, i) => ({ src: i, kind: "kept", degree: 0, reverse: false, mumble: 0 }));
  const out = [now];
  for (let g = 1; g <= GENERATIONS; g++) {
    const next = now.map((o) => ({ ...o, mumble: o.kind === "kept" ? 0 : o.mumble + 1 }));
    for (let k = 0; k < 2; k++) {
      const at = order[(g - 1) * 2 + k]!;
      const op = next[at]!;
      const pick = Math.floor(rand() * 6);
      if (pick === 0) {
        // a slice from the same place in another beat: the groove survives
        op.src = (at + 4 * (1 + Math.floor(rand() * 3))) % SLICES;
        op.kind = "swapped";
      } else if (pick === 1) {
        op.src = (at + SLICES - 1) % SLICES;
        op.kind = "echoed";
      } else if (pick === 2) {
        op.reverse = true;
        op.kind = "backwards";
      } else if (pick === 3) {
        op.degree = (rand() < 0.5 ? -1 : 1) * (1 + Math.floor(rand() * 2));
        op.kind = "retuned";
      } else if (pick === 4) {
        op.src = (at + SLICES - 2) % SLICES;
        op.kind = "stuttered";
      } else op.kind = "lost";
    }
    out.push(next);
    now = next;
  }
  return out;
}

/** How far a generation has wandered from the original. */
export const drift = (ops: readonly Op[]): number => ops.reduce((n, o) => n + (o.kind === "kept" ? 0 : 1 + 0.12 * o.mumble), 0);
