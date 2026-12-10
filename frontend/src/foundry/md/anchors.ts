/**
 * Stable block ids for pinned notes (SPEC §9.1): a path of heading slugs and per-section
 * indices, e.g. `h2:design/p:3`, `h2:design/ul:1/li:2`. An id depends only on the headings
 * above the block and on how many blocks of its kind come before it in the same section,
 * so editing another section never changes it.
 */
import { inlineText, type Block, type Inline } from "./parse";

/** A block a note can be pinned to. */
export interface Unit {
  anchor: string;
  /** p, h2, pre, table, bq, co, li, hr */
  kind: string;
  /** Plain text of the block (a list item: its own text without nested lists). */
  text: string;
}

export interface Anchored {
  /** Anchor id for every block and list item (by object identity). */
  ids: Map<object, string>;
  /** The pinnable blocks, in document order. */
  units: Unit[];
}

export function slugify(text: string): string {
  const s = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return s || "section";
}

export function blockText(b: Block): string {
  switch (b.t) {
    case "heading":
    case "p":
      return inlineText(b.c);
    case "code":
      return b.v;
    case "hr":
      return "";
    case "quote":
    case "callout":
      return b.c.map(blockText).filter(Boolean).join("\n");
    case "list":
      return b.items.map((it) => it.c.map(blockText).filter(Boolean).join("\n")).join("\n");
    case "table": {
      const cell = (c: Inline[]) => inlineText(c);
      return [b.head.map(cell).join(" | "), ...b.rows.map((r) => r.map(cell).join(" | "))].join("\n");
    }
  }
}

function kindOf(b: Block): string {
  switch (b.t) {
    case "heading":
      return `h${b.level}`;
    case "p":
      return "p";
    case "code":
      return "pre";
    case "quote":
      return "bq";
    case "callout":
      return "co";
    case "list":
      return b.ordered ? "ol" : "ul";
    case "table":
      return "table";
    case "hr":
      return "hr";
  }
}

class Counter {
  private m = new Map<string, number>();
  next(key: string): number {
    const n = (this.m.get(key) ?? 0) + 1;
    this.m.set(key, n);
    return n;
  }
}

/** Assigns anchors to every block and list item of a parsed document. */
export function anchorize(doc: readonly Block[]): Anchored {
  const ids = new Map<object, string>();
  const units: Unit[] = [];

  const walk = (blocks: readonly Block[], base: string, top: boolean, emit: "all" | "lists" | "none") => {
    const counters = new Map<string, Counter>(); // per scope path
    const scopeCounter = (path: string) => {
      let c = counters.get(path);
      if (!c) counters.set(path, (c = new Counter()));
      return c;
    };
    const stack: Array<{ level: number; id: string }> = [];
    const prefix = (extra: string) => (extra ? `${extra}/` : "");
    for (const b of blocks) {
      if (top && b.t === "heading") {
        while (stack.length && stack[stack.length - 1]!.level >= b.level) stack.pop();
      }
      const scope = top ? stack.map((s) => s.id).join("/") : "";
      const path = [base, scope].filter(Boolean).join("/");
      const counter = scopeCounter(path);
      const kind = kindOf(b);
      let id: string;
      if (b.t === "heading") {
        const slug = slugify(inlineText(b.c));
        const n = counter.next(`${kind}:${slug}`);
        id = `${prefix(path)}${kind}:${slug}${n > 1 ? `-${n}` : ""}`;
        if (top) {
          stack.push({ level: b.level, id: id.slice(prefix(path).length) });
        }
      } else {
        id = `${prefix(path)}${kind}:${counter.next(kind)}`;
      }
      ids.set(b, id);
      if (b.t === "list") {
        b.items.forEach((it, k) => {
          const liId = `${id}/li:${k + 1}`;
          ids.set(it, liId);
          const own = it.c.filter((c) => c.t !== "list");
          if (emit !== "none") units.push({ anchor: liId, kind: "li", text: own.map(blockText).filter(Boolean).join("\n") });
          walk(it.c, liId, false, emit === "none" ? "none" : "lists");
        });
      } else {
        if (emit === "all") units.push({ anchor: id, kind, text: blockText(b) });
        if (b.t === "quote" || b.t === "callout") walk(b.c, id, false, "none");
      }
    }
  };
  walk(doc, "", true, "all");
  return { ids, units };
}
