/**
 * Foundry's markdown parser (Phase 26, SPEC §9.1): a small CommonMark + GFM subset to an AST.
 * Pure TypeScript, no React, no DOM, never throws, roughly linear in the input size.
 * HTML in the source is never interpreted: it stays literal text.
 *
 * The AST is checked against core/testdata/foundry-md.json.
 */

export type Inline =
  | { t: "text"; v: string }
  | { t: "code"; v: string }
  | { t: "em"; c: Inline[] }
  | { t: "strong"; c: Inline[] }
  | { t: "del"; c: Inline[] }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "image"; href: string; alt: string }
  | { t: "br" };

export type CalloutKind = "note" | "risk" | "decision" | "question";
export type Align = "" | "left" | "center" | "right";

export interface ListItem {
  /** null = not a task item. */
  checked: boolean | null;
  c: Block[];
}

export type Block =
  | { t: "heading"; level: number; c: Inline[] }
  | { t: "p"; c: Inline[] }
  | { t: "code"; lang: string; v: string }
  | { t: "quote"; c: Block[] }
  /** label is the marker as written, upper-cased (NOTE, WARNING, …); kind is what it is styled as. */
  | { t: "callout"; kind: CalloutKind; label: string; c: Block[] }
  | { t: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { t: "table"; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { t: "hr" };

const MAX_BLOCK_DEPTH = 16;
const MAX_INLINE_DEPTH = 6;

const CALLOUTS: Readonly<Record<string, CalloutKind>> = {
  NOTE: "note",
  RISK: "risk",
  DECISION: "decision",
  QUESTION: "question",
  WARNING: "note",
  TIP: "note",
  IMPORTANT: "note",
};

const ASCII_PUNCT = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";

// ── block level ──

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}>/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const LIST = /^( {0,3})(?:([-+*])|(\d{1,9})([.)]))( +|$)/;
const DELIM_CELL = /^:?-+:?$/;

function expandTabs(line: string): string {
  if (!line.includes("\t")) return line;
  let out = "";
  let col = 0;
  for (const ch of line) {
    if (ch === "\t") {
      const n = 4 - (col % 4);
      out += " ".repeat(n);
      col += n;
    } else {
      out += ch;
      col++;
    }
  }
  return out;
}

function isBlank(l: string): boolean {
  return l.trim() === "";
}

function indentOf(l: string): number {
  let n = 0;
  while (n < l.length && l.charCodeAt(n) === 32) n++;
  return n;
}

interface Marker {
  indent: number;
  ordered: boolean;
  /** The bullet char or the ordered delimiter. */
  sym: string;
  num: number;
  contentIndent: number;
}

function listMarker(line: string): Marker | null {
  const m = LIST.exec(line);
  if (!m) return null;
  const indent = m[1]!.length;
  const ordered = m[3] !== undefined;
  const markerLen = ordered ? m[3]!.length + 1 : 1;
  const spaces = m[5]!.length;
  const rest = line.slice(indent + markerLen + spaces);
  const contentIndent = rest.trim() === "" || spaces >= 5 ? indent + markerLen + 1 : indent + markerLen + spaces;
  return { indent, ordered, sym: ordered ? m[4]! : m[2]!, num: ordered ? Number(m[3]) : 1, contentIndent };
}

function sameList(a: Marker, b: Marker): boolean {
  return a.ordered === b.ordered && a.sym === b.sym;
}

function isFenceOpen(line: string): boolean {
  const m = FENCE.exec(line);
  if (!m) return false;
  return !(m[2]![0] === "`" && m[3]!.includes("`"));
}

/** Can this (non-blank, indent < 4) line interrupt a paragraph? */
function startsBlock(line: string): boolean {
  if (isFenceOpen(line) || ATX.test(line) || HR.test(line) || QUOTE.test(line)) return true;
  const mk = listMarker(line);
  if (mk && line.slice(mk.indent).trim().length > (mk.ordered ? String(mk.num).length + 1 : 1)) {
    return !mk.ordered || mk.num === 1;
  }
  return false;
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === "\\" && s[i + 1] === "|") {
      cur += "\\|";
      i++;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function tableAt(lines: string[], i: number): { align: Align[]; head: string[] } | null {
  const header = lines[i]!;
  const delim = lines[i + 1];
  if (delim === undefined || !header.includes("|") || !delim.includes("-")) return null;
  if (indentOf(delim) >= 4) return null;
  const dcells = splitRow(delim);
  if (!dcells.every((c) => DELIM_CELL.test(c))) return null;
  const head = splitRow(header);
  if (head.length !== dcells.length) return null;
  const align = dcells.map((c): Align => {
    const l = c.startsWith(":");
    const r = c.endsWith(":");
    return l && r ? "center" : l ? "left" : r ? "right" : "";
  });
  return { align, head };
}

function calloutOf(stripped: string[]): { kind: CalloutKind; label: string; lines: string[] } | null {
  const first = stripped[0];
  if (first === undefined) return null;
  const m = /^\[!([A-Za-z]+)\][ \t]*(.*)$/.exec(first);
  if (!m) return null;
  const label = m[1]!.toUpperCase();
  const kind = CALLOUTS[label];
  if (!kind) return null;
  const rest = m[2] ?? "";
  return { kind, label, lines: rest.trim() === "" ? stripped.slice(1) : [rest, ...stripped.slice(1)] };
}

function parseBlocks(lines: string[], depth: number): Block[] {
  const out: Block[] = [];
  const n = lines.length;
  let i = 0;
  while (i < n) {
    const line = lines[i]!;
    if (isBlank(line)) {
      i++;
      continue;
    }
    const ind = indentOf(line);

    // indented code
    if (ind >= 4) {
      const buf: string[] = [];
      while (i < n && (isBlank(lines[i]!) || indentOf(lines[i]!) >= 4)) {
        buf.push(lines[i]!.slice(4));
        i++;
      }
      while (buf.length && isBlank(buf[buf.length - 1]!)) buf.pop();
      out.push({ t: "code", lang: "", v: buf.join("\n") });
      continue;
    }

    // fenced code
    const fm = FENCE.exec(line);
    if (fm && isFenceOpen(line)) {
      const fence = fm[2]!;
      const lang = (fm[3]!.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const strip = fm[1]!.length;
      const buf: string[] = [];
      i++;
      while (i < n) {
        const l = lines[i]!;
        const cm = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(l);
        if (cm && cm[1]![0] === fence[0] && cm[1]!.length >= fence.length) {
          i++;
          break;
        }
        buf.push(indentOf(l) >= strip ? l.slice(strip) : l.trimStart());
        i++;
      }
      out.push({ t: "code", lang, v: buf.join("\n") });
      continue;
    }

    // ATX heading
    const hm = ATX.exec(line);
    if (hm) {
      out.push({ t: "heading", level: hm[1]!.length, c: parseInline((hm[2] ?? "").trim()) });
      i++;
      continue;
    }

    if (HR.test(line)) {
      out.push({ t: "hr" });
      i++;
      continue;
    }

    // block quote / callout
    if (QUOTE.test(line) && depth < MAX_BLOCK_DEPTH) {
      const buf: string[] = [];
      while (i < n) {
        const l = lines[i]!;
        if (QUOTE.test(l)) {
          buf.push(l.replace(/^ {0,3}> ?/, ""));
          i++;
        } else if (!isBlank(l) && buf.length && !isBlank(buf[buf.length - 1]!) && indentOf(l) < 4 && !startsBlock(l)) {
          buf.push(l);
          i++;
        } else break;
      }
      const co = calloutOf(buf);
      if (co) out.push({ t: "callout", kind: co.kind, label: co.label, c: parseBlocks(co.lines, depth + 1) });
      else out.push({ t: "quote", c: parseBlocks(buf, depth + 1) });
      continue;
    }

    // list
    const first = listMarker(line);
    if (first && depth < MAX_BLOCK_DEPTH) {
      const items: ListItem[] = [];
      while (i < n) {
        let j = i;
        while (j < n && isBlank(lines[j]!)) j++;
        if (j >= n) break;
        const mk = listMarker(lines[j]!);
        if (!mk || !sameList(first, mk)) break;
        i = j;
        const head = lines[i]!.slice(mk.contentIndent);
        const body: string[] = [head];
        i++;
        while (i < n) {
          const l = lines[i]!;
          if (isBlank(l)) {
            let k = i;
            while (k < n && isBlank(lines[k]!)) k++;
            if (k >= n || indentOf(lines[k]!) < mk.contentIndent) break;
            for (let b = i; b < k; b++) body.push("");
            i = k;
            continue;
          }
          const li = indentOf(l);
          const last = body[body.length - 1]!;
          if (li >= mk.contentIndent) {
            body.push(l.slice(mk.contentIndent));
          } else if (li >= 2 && li > mk.indent && listMarker(l)) {
            body.push(l.trimStart());
          } else if (!isBlank(last) && !startsBlock(l) && !listMarker(l)) {
            body.push(l.trimStart());
          } else break;
          i++;
        }
        let checked: boolean | null = null;
        const tm = /^\[([ xX])\](?:[ \t]+|$)/.exec(body[0]!);
        if (tm) {
          checked = tm[1] !== " ";
          body[0] = body[0]!.slice(tm[0].length);
        }
        items.push({ checked, c: parseBlocks(body, depth + 1) });
      }
      out.push({ t: "list", ordered: first.ordered, start: first.num, items });
      continue;
    }

    // table
    const tb = tableAt(lines, i);
    if (tb) {
      const rows: Inline[][][] = [];
      i += 2;
      while (i < n && !isBlank(lines[i]!) && !isFenceOpen(lines[i]!) && !ATX.test(lines[i]!) && !QUOTE.test(lines[i]!)) {
        const cells = splitRow(lines[i]!);
        const row: Inline[][] = [];
        for (let c = 0; c < tb.head.length; c++) row.push(parseInline(cells[c] ?? ""));
        rows.push(row);
        i++;
      }
      out.push({ t: "table", align: tb.align, head: tb.head.map((h) => parseInline(h)), rows });
      continue;
    }

    // paragraph (or setext heading)
    const para = [line.trimStart()];
    i++;
    let setext = 0;
    while (i < n) {
      const l = lines[i]!;
      if (isBlank(l)) break;
      const sm = SETEXT.exec(l);
      if (sm) {
        setext = sm[1]![0] === "=" ? 1 : 2;
        i++;
        break;
      }
      if (indentOf(l) < 4 && startsBlock(l)) break;
      para.push(l.trimStart());
      i++;
    }
    para[para.length - 1] = para[para.length - 1]!.trimEnd();
    if (setext) out.push({ t: "heading", level: setext, c: parseInline(para.join("\n")) });
    else out.push({ t: "p", c: parseInline(para.join("\n")) });
  }
  return out;
}

/** Parses markdown into blocks. Never throws. */
export function parseMarkdown(src: string): Block[] {
  try {
    const lines = src.replace(/\r\n?/g, "\n").split("\n").map(expandTabs);
    return parseBlocks(lines, 0);
  } catch {
    return [{ t: "p", c: [{ t: "text", v: src }] }];
  }
}

// ── inline level ──

function isSpace(ch: string | undefined): boolean {
  return ch === undefined || ch === " " || ch === "\n" || ch === "\t";
}
function isWord(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

/** Index of the closing `]` for each `[` (-1 = none); escapes skipped. */
function bracketPairs(s: string): Int32Array {
  const match = new Int32Array(s.length).fill(-1);
  const stack: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\") i++;
    else if (ch === "[") stack.push(i);
    else if (ch === "]" && stack.length) match[stack.pop()!] = i;
  }
  return match;
}

function unescape(s: string): string {
  return s.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

function parseDest(s: string, p: number): { href: string; end: number } | null {
  const n = Math.min(s.length, p + 2100); // a link target is never longer; keeps hostile input linear
  let i = p;
  while (i < n && isSpace(s[i])) i++;
  let href = "";
  if (s[i] === "<") {
    const j = s.indexOf(">", i);
    if (j < 0) return null;
    href = s.slice(i + 1, j);
    if (href.includes("\n")) return null;
    i = j + 1;
  } else {
    const start = i;
    let depth = 0;
    while (i < n) {
      const c = s[i]!;
      if (c === " " || c === "\n" || c === "\t") break;
      if (c === "\\" && i + 1 < n) {
        i += 2;
        continue;
      }
      if (c === "(") depth++;
      else if (c === ")") {
        if (depth === 0) break;
        depth--;
      }
      i++;
    }
    href = unescape(s.slice(start, i));
  }
  while (i < n && isSpace(s[i])) i++;
  const q = s[i];
  if (q === '"' || q === "'" || q === "(") {
    const close = q === "(" ? ")" : q;
    let j = i + 1;
    while (j < n && s[j] !== close) j += s[j] === "\\" ? 2 : 1;
    if (j >= n) return null;
    i = j + 1;
    while (i < n && isSpace(s[i])) i++;
  }
  if (s[i] !== ")") return null;
  return { href, end: i + 1 };
}

/** Flattens inline nodes to plain text. */
export function inlineText(nodes: readonly Inline[]): string {
  let out = "";
  for (const n of nodes) {
    switch (n.t) {
      case "text":
      case "code":
        out += n.v;
        break;
      case "em":
      case "strong":
      case "del":
      case "link":
        out += inlineText(n.c);
        break;
      case "image":
        out += n.alt;
        break;
      case "br":
        out += " ";
        break;
    }
  }
  return out;
}

/** Finds a closing emphasis marker run (at least m long); returns the index where the last m chars start. */
function findCloser(s: string, from: number, ch: string, m: number): number {
  const n = s.length;
  let p = from;
  while (p < n) {
    const c = s[p]!;
    if (c === "\\") {
      p += 2;
      continue;
    }
    if (c === "`") {
      let q = p;
      while (s[q] === "`") q++;
      const len = q - p;
      let k = q;
      let found = -1;
      while (k < n) {
        const b = s.indexOf("`", k);
        if (b < 0) break;
        let e = b;
        while (s[e] === "`") e++;
        if (e - b === len) {
          found = e;
          break;
        }
        k = e;
      }
      p = found >= 0 ? found : q;
      continue;
    }
    if (c === ch) {
      let q = p;
      while (s[q] === ch) q++;
      const run = q - p;
      const prev = s[p - 1];
      if (p > from && !isSpace(prev) && run >= m && (ch !== "_" || !isWord(s[q]))) return q - m;
      p = q;
      continue;
    }
    p++;
  }
  return -1;
}

function pushText(out: Inline[], v: string) {
  if (!v) return;
  const last = out[out.length - 1];
  if (last && last.t === "text") last.v += v;
  else out.push({ t: "text", v });
}

/** Parses inline markdown. Never throws. */
export function parseInline(s: string, depth = 0, inLink = false): Inline[] {
  const out: Inline[] = [];
  const n = s.length;
  let buf = "";
  const flush = () => {
    pushText(out, buf);
    buf = "";
  };
  const pairs = s.includes("[") ? bracketPairs(s) : null;
  const codeFail = new Map<number, number>();
  const emFail = new Map<string, number>();
  let i = 0;
  while (i < n) {
    const ch = s[i]!;

    if (ch === "\\") {
      const nx = s[i + 1];
      if (nx === "\n") {
        flush();
        out.push({ t: "br" });
        i += 2;
        while (s[i] === " ") i++;
      } else if (nx !== undefined && ASCII_PUNCT.includes(nx)) {
        buf += nx;
        i += 2;
      } else {
        buf += "\\";
        i++;
      }
      continue;
    }

    if (ch === "\n") {
      if (/ {2,}$/.test(buf)) {
        buf = buf.replace(/ +$/, "");
        flush();
        out.push({ t: "br" });
      } else buf = buf.replace(/ +$/, "") + "\n";
      i++;
      while (s[i] === " ") i++;
      continue;
    }

    if (ch === "`") {
      let j = i;
      while (s[j] === "`") j++;
      const len = j - i;
      const failedFrom = codeFail.get(len);
      let found = -1;
      if (failedFrom === undefined || i < failedFrom) {
        let k = j;
        while (k < n) {
          const b = s.indexOf("`", k);
          if (b < 0) break;
          let e = b;
          while (s[e] === "`") e++;
          if (e - b === len) {
            found = b;
            break;
          }
          k = e;
        }
        if (found < 0) codeFail.set(len, i);
      }
      if (found < 0) {
        buf += s.slice(i, j);
        i = j;
        continue;
      }
      let v = s.slice(j, found).replace(/\n/g, " ");
      if (v.length > 2 && v.startsWith(" ") && v.endsWith(" ") && v.trim() !== "") v = v.slice(1, -1);
      flush();
      out.push({ t: "code", v });
      i = found + len;
      continue;
    }

    if ((ch === "[" || (ch === "!" && s[i + 1] === "[")) && pairs) {
      const open = ch === "!" ? i + 1 : i;
      const close = pairs[open] ?? -1;
      if (close > 0 && s[close + 1] === "(" && !(inLink && ch === "[")) {
        const dest = parseDest(s, close + 2);
        if (dest) {
          const label = s.slice(open + 1, close);
          flush();
          if (ch === "!") {
            out.push({ t: "image", href: dest.href, alt: inlineText(parseInline(label, depth + 1, true)) });
          } else {
            out.push({ t: "link", href: dest.href, c: depth >= MAX_INLINE_DEPTH ? [{ t: "text", v: label }] : parseInline(label, depth + 1, true) });
          }
          i = dest.end;
          continue;
        }
      }
      buf += ch;
      i++;
      continue;
    }

    if (ch === "<") {
      const m = /^<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*)>/.exec(s.slice(i, i + 2100));
      const em = m ? null : /^<([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)>/.exec(s.slice(i, i + 400));
      if ((m || em) && !inLink) {
        flush();
        const target = m ? m[1]! : em![1]!;
        out.push({ t: "link", href: m ? target : `mailto:${target}`, c: [{ t: "text", v: target }] });
        i += (m ?? em)![0].length;
        continue;
      }
      buf += ch;
      i++;
      continue;
    }

    if (ch === "h" && !inLink && !isWord(s[i - 1]) && (s.startsWith("http://", i) || s.startsWith("https://", i))) {
      const m = /^https?:\/\/[^\s<]+/.exec(s.slice(i, i + 2100));
      if (m) {
        let url = m[0];
        for (;;) {
          const last = url[url.length - 1]!;
          if (/[.,;:!?'"*_~]/.test(last)) url = url.slice(0, -1);
          else if (last === ")" && (url.match(/\(/g) ?? []).length < (url.match(/\)/g) ?? []).length) url = url.slice(0, -1);
          else break;
        }
        if (url.length > "https://".length) {
          flush();
          out.push({ t: "link", href: url, c: [{ t: "text", v: url }] });
          i += url.length;
          continue;
        }
      }
    }

    if (ch === "*" || ch === "_" || ch === "~") {
      let j = i;
      while (s[j] === ch) j++;
      const run = j - i;
      const tilde = ch === "~";
      const m = tilde ? 2 : Math.min(run, 3);
      const okRun = tilde ? run === 2 : run <= 3;
      const canOpen = okRun && !isSpace(s[j]) && (ch !== "_" || !isWord(s[i - 1])) && depth < MAX_INLINE_DEPTH;
      if (canOpen) {
        const key = ch + m;
        const failedFrom = emFail.get(key);
        let close = -1;
        if (failedFrom === undefined || j < failedFrom) {
          close = findCloser(s, j, ch, m);
          if (close < 0) emFail.set(key, j);
        }
        if (close > j) {
          const inner = parseInline(s.slice(j, close), depth + 1, inLink);
          flush();
          if (tilde) out.push({ t: "del", c: inner });
          else if (m === 1) out.push({ t: "em", c: inner });
          else if (m === 2) out.push({ t: "strong", c: inner });
          else out.push({ t: "em", c: [{ t: "strong", c: inner }] });
          i = close + m;
          continue;
        }
      }
      buf += s.slice(i, j);
      i = j;
      continue;
    }

    buf += ch;
    i++;
  }
  flush();
  return out;
}

/** Only http(s) and mailto links are ever clickable; anything else renders as text. */
export function safeHref(href: string): string | null {
  const h = href.trim();
  return /^(https?:\/\/|mailto:)[^\s]+$/i.test(h) ? h : null;
}
