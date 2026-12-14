/**
 * The live-preview scanner: turns a note's text into the marks the editor
 * draws (headings, emphasis, bullets, checkboxes, [[links]], #tags, embeds,
 * images, quotes, code). Pure and framework-free so it is table-tested; the
 * CodeMirror layer (editor/live.ts) turns marks into decorations.
 * Code (fenced and inline) is never scanned for links or tags, like the Go
 * parser (core/notes/parse.go).
 */

export type Mark =
  | { type: "heading"; level: number; line: number; from: number; to: number; markFrom: number; markTo: number }
  | { type: "emphasis"; style: "bold" | "italic" | "strike"; line: number; from: number; to: number; open: number; close: number }
  | { type: "code"; line: number; from: number; to: number }
  | { type: "fence"; line: number; from: number; to: number }
  | { type: "quote"; line: number; from: number; to: number; markTo: number }
  | { type: "bullet"; line: number; from: number; to: number; ordered: boolean }
  | { type: "task"; line: number; from: number; to: number; checked: boolean }
  | { type: "link"; line: number; from: number; to: number; target: string; heading: string; alias: string; labelFrom: number; labelTo: number }
  | { type: "embed"; line: number; from: number; to: number; lineEnd: number; target: string; alias: string }
  | { type: "image"; line: number; from: number; to: number; lineEnd: number; url: string; alt: string }
  | { type: "tag"; line: number; from: number; to: number; tag: string };

const FENCE = /^ {0,3}(```|~~~)/;
const HEADING = /^( {0,3})(#{1,6})[ \t]+(.*?)[ \t#]*$/;
const QUOTE = /^( {0,3}>[ ]?)/;
const BULLET = /^(\s*)([-*+]|\d{1,9}[.)])[ \t]+/;
const TASK = /^(\s*[-*+][ \t]+)\[( |x|X)\](?=[ \t]|$)/;
const WIKI = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
const IMAGE = /!\[([^\]\n]*)\]\(([^)\n]+)\)/g;
const TAG = /(^|[\s(,;])#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu;
const BOLD = /\*\*(?=\S)(.+?)(?<=\S)\*\*|__(?=\S)(.+?)(?<=\S)__/g;
const ITALIC = /(?<![*\w])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![*\w])|(?<![_\w])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![_\w])/g;
const STRIKE = /~~(?=\S)(.+?)(?<=\S)~~/g;

function splitInner(inner: string): { target: string; heading: string; alias: string } {
  let rest = inner;
  let alias = "";
  let heading = "";
  const bar = rest.indexOf("|");
  if (bar >= 0) {
    alias = rest.slice(bar + 1).trim();
    rest = rest.slice(0, bar);
  }
  const hash = rest.indexOf("#");
  if (hash >= 0) {
    heading = rest.slice(hash + 1).trim();
    rest = rest.slice(0, hash);
  }
  return { target: rest.trim(), heading, alias };
}

const blank = (s: string, from: number, to: number) => s.slice(0, from) + " ".repeat(to - from) + s.slice(to);

/** Scans `text` (a whole note) for marks, in document order within each line. */
export function scanNote(text: string): Mark[] {
  const marks: Mark[] = [];
  let offset = 0;
  let fenced = false;
  const lines = text.split("\n");
  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li]!;
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const from = offset;
    const to = from + line.length;
    offset += raw.length + 1;

    if (FENCE.test(line)) {
      fenced = !fenced;
      marks.push({ type: "fence", line: li, from, to });
      continue;
    }
    if (fenced) {
      marks.push({ type: "fence", line: li, from, to });
      continue;
    }

    let masked = line;
    // Inline code first: it hides everything inside it.
    const ticks: number[] = [];
    for (let i = 0; i < line.length; i++) if (line[i] === "`") ticks.push(i);
    if (ticks.length >= 2) {
      const pairs = ticks.length - (ticks.length % 2);
      for (let k = 0; k < pairs; k += 2) {
        const a = ticks[k]!;
        const b = ticks[k + 1]!;
        marks.push({ type: "code", line: li, from: from + a, to: from + b + 1 });
        masked = blank(masked, a, b + 1);
      }
    }

    const h = HEADING.exec(masked);
    if (h) {
      const markFrom = h[1]!.length;
      const markTo = markFrom + h[2]!.length + (masked.slice(markFrom + h[2]!.length).match(/^[ \t]+/)?.[0].length ?? 0);
      marks.push({ type: "heading", level: h[2]!.length, line: li, from, to, markFrom: from + markFrom, markTo: from + markTo });
      scanInline(marks, line, masked, li, from, true);
      continue;
    }

    const q = QUOTE.exec(masked);
    if (q) marks.push({ type: "quote", line: li, from, to, markTo: from + q[1]!.length });

    const t = TASK.exec(masked);
    const b = BULLET.exec(masked);
    if (t) {
      const bStart = from + (b ? b[1]!.length : 0);
      marks.push({ type: "bullet", line: li, from: bStart, to: bStart + (b ? b[2]!.length : 1), ordered: false });
      const boxFrom = from + t[1]!.length;
      marks.push({ type: "task", line: li, from: boxFrom, to: boxFrom + 3, checked: t[2] !== " " });
    } else if (b) {
      const bStart = from + b[1]!.length;
      marks.push({ type: "bullet", line: li, from: bStart, to: bStart + b[2]!.length, ordered: /\d/.test(b[2]!) });
    }
    scanInline(marks, line, masked, li, from, false);
  }
  return marks;
}

function scanInline(marks: Mark[], line: string, maskedIn: string, li: number, from: number, inHeading: boolean) {
  let masked = maskedIn;
  // [[links]] and ![[embeds]].
  for (const m of masked.matchAll(WIKI)) {
    const at = m.index ?? 0;
    const end = at + m[0].length;
    const { target, heading, alias } = splitInner(m[2]!);
    if (!target) continue;
    if (m[1] === "!") {
      marks.push({ type: "embed", line: li, from: from + at, to: from + end, lineEnd: from + line.length, target, alias });
    } else {
      const innerStart = at + 2;
      let labelFrom = innerStart;
      let labelTo = end - 2;
      if (alias) {
        const afterBar = m[2]!.slice(m[2]!.indexOf("|") + 1);
        labelFrom = innerStart + m[2]!.indexOf("|") + 1 + (afterBar.length - afterBar.trimStart().length);
        labelTo = labelFrom + alias.length;
      }
      marks.push({ type: "link", line: li, from: from + at, to: from + end, target, heading, alias, labelFrom: from + labelFrom, labelTo: from + labelTo });
    }
    masked = blank(masked, at, end);
  }
  for (const m of masked.matchAll(IMAGE)) {
    const at = m.index ?? 0;
    marks.push({ type: "image", line: li, from: from + at, to: from + at + m[0].length, lineEnd: from + line.length, url: m[2]!.trim(), alt: m[1]! });
    masked = blank(masked, at, at + m[0].length);
  }
  // Emphasis, bold first so ** isn't read as two italics.
  for (const [re, style, n] of [[BOLD, "bold", 2], [STRIKE, "strike", 2], [ITALIC, "italic", 1]] as const) {
    for (const m of masked.matchAll(re)) {
      const at = m.index ?? 0;
      const end = at + m[0].length;
      marks.push({ type: "emphasis", style, line: li, from: from + at, to: from + end, open: n, close: n });
      masked = blank(masked, at, at + n) ;
      masked = blank(masked, end - n, end);
    }
  }
  if (inHeading) return;
  for (const m of masked.matchAll(TAG)) {
    const at = (m.index ?? 0) + m[1]!.length;
    const tag = m[2]!.replace(/[/-]+$/, "").toLowerCase();
    if (!tag || /^\d+$/.test(tag)) continue;
    marks.push({ type: "tag", line: li, from: from + at, to: from + at + 1 + tag.length, tag });
  }
}

/** Splits text into the line containing `pos` (start and end offsets). */
export function lineBounds(text: string, pos: number): { from: number; to: number } {
  const from = text.lastIndexOf("\n", pos - 1) + 1;
  const nl = text.indexOf("\n", pos);
  return { from, to: nl < 0 ? text.length : nl };
}
