import { PickState } from "@/lib/api";
import { normalizeDoc, type Doc } from "./logic";

/**
 * A generated session for tests: `setups` setups of `bursts` bursts of
 * `per` pictures each, in shooting order, nothing decided.
 */
export function makeDoc(opts: { setups?: number; bursts?: number; per?: number; target?: number; analyzed?: number } = {}): Doc {
  const { setups = 3, bursts = 5, per = 3, target = 5, analyzed = 1 } = opts;
  const items = [];
  const setupGroups = [];
  const burstGroups = [];
  let i = 0;
  let b = 0;
  for (let s = 0; s < setups; s++) {
    const sItems: number[] = [];
    for (let k = 0; k < bursts; k++) {
      const bItems: number[] = [];
      for (let p = 0; p < per; p++) {
        items.push({
          path: `C:/shoot/DSC${String(i).padStart(5, "0")}.jpg`,
          camera: `DSC${String(i).padStart(5, "0")}.ARW`,
          state: PickState.StateNone,
          stars: 0,
          note: "",
          setup: analyzed ? s : -1,
          burst: analyzed ? b : -1,
          focus: 0.5,
          exposure: 1,
          faces: [],
          w: 1200,
          h: 800,
        });
        bItems.push(i);
        sItems.push(i);
        i++;
      }
      if (analyzed) burstGroups.push({ id: b, name: "", items: bItems });
      b++;
    }
    if (analyzed) setupGroups.push({ id: s, name: `Setup ${s + 1}`, items: sItems });
  }
  return normalizeDoc({ version: 1, name: "Test shoot", target, note: "", items, setups: setupGroups, bursts: burstGroups, rounds: [], analyzed, signals: [], done: false });
}

/** A doc with `n` pictures in one setup, each its own burst. */
export function flatDoc(n: number, target = 20): Doc {
  return makeDoc({ setups: 1, bursts: n, per: 1, target });
}
