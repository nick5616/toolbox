/** A fake 2D context for tests: accepts every call, counts them, and records style assignments. Not used by the app. */
import type { ArtContext } from "./types";

export interface FakeContext {
  ctx: ArtContext;
  /** Calls by method name. */
  calls: Map<string, number>;
  /** Total calls. */
  total(): number;
  /** Every value assigned to a property (`fillStyle`, `font`…), plus every gradient stop colour under `colorStop`. */
  assigned: Map<string, unknown[]>;
  /** Text drawn through fillText. */
  texts: string[];
}

export function fakeContext(): FakeContext {
  const calls = new Map<string, number>();
  const assigned = new Map<string, unknown[]>();
  const texts: string[] = [];
  const gradient = {
    addColorStop(_o: number, color: string) {
      const list = assigned.get("colorStop") ?? [];
      list.push(color);
      assigned.set("colorStop", list);
    },
  };
  const target: Record<string, unknown> = {};
  const proxy: unknown = new Proxy(target, {
    get(_t, prop: string) {
      if (prop in target) return target[prop];
      if (prop === "measureText") return (s: string) => ({ width: String(s).length * 10 });
      return (...args: unknown[]) => {
        calls.set(prop, (calls.get(prop) ?? 0) + 1);
        if (prop === "fillText" || prop === "strokeText") texts.push(String(args[0]));
        if (prop.startsWith("create")) return gradient;
        return undefined;
      };
    },
    set(_t, prop: string, value: unknown) {
      target[prop] = value;
      const list = assigned.get(prop) ?? [];
      list.push(value);
      assigned.set(prop, list);
      return true;
    },
  });
  return {
    ctx: proxy as ArtContext,
    calls,
    total: () => [...calls.values()].reduce((a, b) => a + b, 0),
    assigned,
    texts,
  };
}
