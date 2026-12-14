/**
 * Media queries as React state (layouts that change shape on small windows).
 *
 * Phase 28 §11.3: inside a desktop window, width and height features are
 * evaluated against the window's content size, not the screen's, so a tool
 * lays out by its own window. Other features (reduced motion, colour scheme)
 * still go to `matchMedia`.
 */
import { useContext, useSyncExternalStore } from "react";
import { AppWindowContext, type WindowHandle } from "@/desktop/window/context";

/** The sidebar became an icon rail below this window width (kept for the shell and Settings). */
export const NARROW_QUERY = "(max-width: 1179px)";

/** Short windows: strips and headers give their height to the work area. */
export const SHORT_QUERY = "(max-height: 759px)";

function query(q: string): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(q) : null;
}

type Feature = { kind: "min-width" | "max-width" | "min-height" | "max-height"; px: number };

/**
 * Parses a query made only of width/height features (`(max-width: 1099px)`,
 * joined by `and` within a clause and `,` between clauses). Returns null when
 * any other feature appears: that query goes to `matchMedia`.
 */
export function parseSizeQuery(q: string): Feature[][] | null {
  const clauses = q.split(",").map((c) => c.trim()).filter(Boolean);
  if (clauses.length === 0) return null;
  const out: Feature[][] = [];
  for (const c of clauses) {
    const parts = c.split(/\s+and\s+/i).map((p) => p.trim());
    const feats: Feature[] = [];
    for (const p of parts) {
      const m = /^\(\s*(min-width|max-width|min-height|max-height)\s*:\s*(\d+(?:\.\d+)?)px\s*\)$/i.exec(p);
      if (!m || !m[1] || !m[2]) return null;
      feats.push({ kind: m[1].toLowerCase() as Feature["kind"], px: Number(m[2]) });
    }
    out.push(feats);
  }
  return out;
}

/** Evaluates a parsed size query against a box. */
export function matchSize(parsed: Feature[][], w: number, h: number): boolean {
  return parsed.some((clause) =>
    clause.every((f) => {
      switch (f.kind) {
        case "min-width":
          return w >= f.px;
        case "max-width":
          return w <= f.px;
        case "min-height":
          return h >= f.px;
        case "max-height":
          return h <= f.px;
      }
    }),
  );
}

const parsedCache = new Map<string, Feature[][] | null>();
function parsedOf(q: string): Feature[][] | null {
  if (!parsedCache.has(q)) parsedCache.set(q, parseSizeQuery(q));
  return parsedCache.get(q) ?? null;
}

function windowSnapshot(h: WindowHandle, parsed: Feature[][]): boolean {
  const { size } = h.getInfo();
  // Before the first measure (0×0) fall back to the screen so first paint matches the old layout.
  if (size.w === 0 && size.h === 0) return matchSize(parsed, window.innerWidth, window.innerHeight);
  return matchSize(parsed, size.w, size.h);
}

export function useMediaQuery(q: string): boolean {
  const handle = useContext(AppWindowContext);
  const parsed = handle && handle.id ? parsedOf(q) : null;
  return useSyncExternalStore(
    (cb) => {
      if (handle && parsed) return handle.subscribe(cb);
      const mq = query(q);
      if (!mq) return () => undefined;
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => (handle && parsed ? windowSnapshot(handle, parsed) : (query(q)?.matches ?? false)),
    () => false,
  );
}

/** The screen's answer right now (shell code; tools use `useMediaQuery`). */
export function matchesNow(q: string): boolean {
  return query(q)?.matches ?? false;
}
