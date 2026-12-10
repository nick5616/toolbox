/** Unified diff text -> hunks and flat render rows (SPEC §8.2). Pure. */

export type DiffLineKind = "ctx" | "add" | "del" | "note";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  /** Line number in the old file (null for added lines and notes). */
  oldNo: number | null;
  /** Line number in the new file (null for removed lines and notes). */
  newNo: number | null;
}

export interface Hunk {
  header: string;
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

export interface ParsedDiff {
  /** "diff --git", "index", "---", "+++" … lines before the first hunk. */
  head: string[];
  hunks: Hunk[];
  adds: number;
  dels: number;
}

/** One row of the rendered diff (a hunk header or a line), so a long diff can be windowed. */
export type FlatRow = { type: "hunk"; header: string } | ({ type: "line" } & DiffLine);

const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Parses a unified diff (git's or plain). Text with no hunks yields none. */
export function parseUnifiedDiff(patch: string): ParsedDiff {
  const out: ParsedDiff = { head: [], hunks: [], adds: 0, dels: 0 };
  if (!patch) return out;
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  let cur: Hunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  for (const raw of lines) {
    const m = HUNK_RE.exec(raw);
    if (m) {
      cur = { header: raw, oldStart: Number(m[1]), newStart: Number(m[2]), lines: [] };
      oldNo = cur.oldStart;
      newNo = cur.newStart;
      out.hunks.push(cur);
      continue;
    }
    if (!cur) {
      out.head.push(raw);
      continue;
    }
    const c = raw[0];
    if (c === "+") {
      cur.lines.push({ kind: "add", text: raw.slice(1), oldNo: null, newNo: newNo++ });
      out.adds++;
    } else if (c === "-") {
      cur.lines.push({ kind: "del", text: raw.slice(1), oldNo: oldNo++, newNo: null });
      out.dels++;
    } else if (c === "\\") {
      cur.lines.push({ kind: "note", text: raw, oldNo: null, newNo: null });
    } else {
      cur.lines.push({ kind: "ctx", text: raw.startsWith(" ") ? raw.slice(1) : raw, oldNo: oldNo++, newNo: newNo++ });
    }
  }
  return out;
}

/** Hunk headers and lines in one list. */
export function flattenDiff(d: ParsedDiff): FlatRow[] {
  const rows: FlatRow[] = [];
  for (const h of d.hunks) {
    rows.push({ type: "hunk", header: h.header });
    for (const l of h.lines) rows.push({ type: "line", ...l });
  }
  return rows;
}

/** The visible window of `total` fixed-height rows. */
export function visibleRange(scrollTop: number, viewport: number, rowHeight: number, total: number, overscan = 8): { start: number; end: number } {
  const first = Math.floor(scrollTop / rowHeight);
  const count = Math.ceil(viewport / rowHeight);
  return { start: Math.max(0, first - overscan), end: Math.min(total, first + count + overscan) };
}

/** Digits needed to show the largest line number of a diff. */
export function gutterWidth(d: ParsedDiff): number {
  let max = 0;
  for (const h of d.hunks) {
    max = Math.max(max, h.oldStart + h.lines.length, h.newStart + h.lines.length);
  }
  return Math.max(2, String(max).length);
}

/** A whole change (every file's patch) as one `.patch` text. */
export function combinePatches(files: ReadonlyArray<{ path: string; patch: string; binary: boolean }>): string {
  return files
    .filter((f) => !f.binary && f.patch)
    .map((f) => (f.patch.endsWith("\n") ? f.patch : `${f.patch}\n`))
    .join("");
}
