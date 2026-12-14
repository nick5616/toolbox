import type { NoteRow } from "@/lib/api";

/** Mirrors core/notes NormTarget: trimmed, forward slashes, no .md, lowercase. */
export function normTarget(t: string): string {
  let s = t.trim().replace(/\\/g, "/");
  s = s.replace(/\.md$/i, "");
  return s.replace(/^\/+|\/+$/g, "").toLowerCase();
}

export function stemOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  return base.replace(/\.md$/i, "");
}

/**
 * A link resolver over the note list, with the same rule as Go's ResolveLink:
 * a target with a "/" matches a note's path, a bare name matches its file
 * name; the shortest path wins when several notes share a name.
 */
export function makeResolver(rows: readonly NoteRow[]): (target: string) => NoteRow | undefined {
  const byPath = new Map<string, NoteRow>();
  const byName = new Map<string, NoteRow>();
  for (const r of rows) {
    byPath.set(normTarget(r.path), r);
    const name = normTarget(stemOf(r.path));
    const cur = byName.get(name);
    if (!cur || r.path.length < cur.path.length) byName.set(name, r);
  }
  return (target) => {
    const n = normTarget(target);
    if (!n) return undefined;
    return byPath.get(n) ?? (n.includes("/") ? undefined : byName.get(n));
  };
}

/** The text to put in `[[…]]` for a note: its bare name unless another note has it too. */
export function linkTextFor(row: NoteRow, rows: readonly NoteRow[]): string {
  const name = stemOf(row.path);
  const dup = rows.some((r) => r.path !== row.path && normTarget(stemOf(r.path)) === normTarget(name));
  return dup ? row.path.replace(/\.md$/i, "") : name;
}
