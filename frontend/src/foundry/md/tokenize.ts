/**
 * A small code tokeniser for Foundry's markdown (SPEC §9.1): go, ts/tsx/js, py, json, sh/bash/powershell,
 * css, md and diff. Not a parser: keywords, strings, comments and numbers only. The tokens always
 * concatenate back to the input. Spans are coloured by tokens in md.module.css.
 */

export type TokKind = "plain" | "kw" | "str" | "com" | "num" | "key" | "var" | "add" | "del" | "hunk";
export interface Token {
  k: TokKind;
  v: string;
}

export type Lang = "go" | "ts" | "py" | "json" | "sh" | "ps" | "css" | "md" | "diff";

const ALIASES: Readonly<Record<string, Lang>> = {
  go: "go",
  golang: "go",
  ts: "ts",
  tsx: "ts",
  typescript: "ts",
  js: "ts",
  jsx: "ts",
  javascript: "ts",
  mjs: "ts",
  py: "py",
  python: "py",
  json: "json",
  jsonc: "json",
  sh: "sh",
  bash: "sh",
  shell: "sh",
  zsh: "sh",
  console: "sh",
  powershell: "ps",
  ps1: "ps",
  pwsh: "ps",
  css: "css",
  md: "md",
  markdown: "md",
  diff: "diff",
  patch: "diff",
};

export function normalizeLang(lang: string): Lang | "" {
  return ALIASES[lang.trim().toLowerCase()] ?? "";
}

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

const KEYWORDS: Readonly<Record<Lang, Set<string>>> = {
  go: words(
    "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false iota",
  ),
  ts: words(
    "as async await break case catch class const continue debugger default delete do else enum export extends false finally for from function if implements import in instanceof interface let new null of private protected public readonly return static super switch this throw true try type typeof undefined var void while yield satisfies declare namespace abstract keyof",
  ),
  py: words(
    "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield match case self",
  ),
  json: words("true false null"),
  sh: words("if then else elif fi for while until do done case esac in function return exit export local readonly set unset source cd"),
  ps: words(
    "begin break catch class continue data do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using var while $true $false $null",
  ),
  css: words(""),
  md: words(""),
  diff: words(""),
};

interface Cfg {
  line: string[];
  block: [string, string] | null;
  quotes: string;
  triple: boolean;
  /** `#` only starts a comment at a word start (shell). */
  hashWord: boolean;
  dollarVars: boolean;
  ci: boolean;
}

const CFG: Partial<Record<Lang, Cfg>> = {
  go: { line: ["//"], block: ["/*", "*/"], quotes: "\"'`", triple: false, hashWord: false, dollarVars: false, ci: false },
  ts: { line: ["//"], block: ["/*", "*/"], quotes: "\"'`", triple: false, hashWord: false, dollarVars: false, ci: false },
  py: { line: ["#"], block: null, quotes: "\"'", triple: true, hashWord: false, dollarVars: false, ci: false },
  json: { line: [], block: null, quotes: '"', triple: false, hashWord: false, dollarVars: false, ci: false },
  sh: { line: ["#"], block: null, quotes: "\"'", triple: false, hashWord: true, dollarVars: true, ci: false },
  ps: { line: ["#"], block: ["<#", "#>"], quotes: "\"'", triple: false, hashWord: true, dollarVars: true, ci: true },
  css: { line: [], block: ["/*", "*/"], quotes: "\"'", triple: false, hashWord: false, dollarVars: false, ci: false },
};

const IDENT_START = /[A-Za-z_]/;
const IDENT = /[A-Za-z0-9_]/;
const NUMBER = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)/;

function merge(tokens: Token[]): Token[] {
  const out: Token[] = [];
  for (const t of tokens) {
    if (!t.v) continue;
    const last = out[out.length - 1];
    if (last && last.k === t.k) last.v += t.v;
    else out.push({ k: t.k, v: t.v });
  }
  return out;
}

function scan(code: string, lang: Lang, cfg: Cfg): Token[] {
  const out: Token[] = [];
  const n = code.length;
  const kws = KEYWORDS[lang];
  let i = 0;
  const push = (k: TokKind, v: string) => out.push({ k, v });
  while (i < n) {
    const ch = code[i]!;
    const prev = code[i - 1];

    // comments
    if (cfg.block && code.startsWith(cfg.block[0], i)) {
      const e = code.indexOf(cfg.block[1], i + cfg.block[0].length);
      const end = e < 0 ? n : e + cfg.block[1].length;
      push("com", code.slice(i, end));
      i = end;
      continue;
    }
    const lc = cfg.line.find((l) => code.startsWith(l, i));
    if (lc && (!cfg.hashWord || prev === undefined || /\s/.test(prev))) {
      const e = code.indexOf("\n", i);
      const end = e < 0 ? n : e;
      push("com", code.slice(i, end));
      i = end;
      continue;
    }

    // strings
    if (cfg.quotes.includes(ch)) {
      let end: number;
      if (cfg.triple && code.startsWith(ch.repeat(3), i)) {
        const e = code.indexOf(ch.repeat(3), i + 3);
        end = e < 0 ? n : e + 3;
      } else {
        end = i + 1;
        const multi = ch === "`";
        while (end < n) {
          const c = code[end]!;
          if (c === "\\" && !(lang === "go" && ch === "`") && lang !== "sh" && lang !== "ps") {
            end += 2;
            continue;
          }
          if (c === ch) {
            end++;
            break;
          }
          if (c === "\n" && !multi) break;
          end++;
        }
        if (end > n) end = n;
      }
      const text = code.slice(i, end);
      let k: TokKind = "str";
      if (lang === "json") {
        let j = end;
        while (code[j] === " " || code[j] === "\t") j++;
        if (code[j] === ":") k = "key";
      }
      push(k, text);
      i = end;
      continue;
    }

    // $variables (shell, powershell)
    if (cfg.dollarVars && ch === "$") {
      const m = /^\$(?:\{[^}\n]*\}|[A-Za-z_][A-Za-z0-9_:]*|[0-9?@#$!*])/.exec(code.slice(i, i + 200));
      if (m) {
        const isKw = cfg.ci && kws.has(m[0].toLowerCase());
        push(isKw ? "kw" : "var", m[0]);
        i += m[0].length;
        continue;
      }
    }

    // css specifics
    if (lang === "css") {
      if (ch === "@") {
        const m = /^@[A-Za-z-]+/.exec(code.slice(i, i + 64));
        if (m) {
          push("kw", m[0]);
          i += m[0].length;
          continue;
        }
      }
      if (ch === "#" && /^#[0-9a-fA-F]{3,8}\b/.test(code.slice(i, i + 12))) {
        const m = /^#[0-9a-fA-F]{3,8}/.exec(code.slice(i, i + 12))!;
        push("num", m[0]);
        i += m[0].length;
        continue;
      }
      if (ch === "-" && code[i + 1] === "-") {
        const m = /^--[A-Za-z0-9_-]+/.exec(code.slice(i, i + 80));
        if (m) {
          push("var", m[0]);
          i += m[0].length;
          continue;
        }
      }
    }

    // numbers
    if (/\d/.test(ch) && !(prev !== undefined && (IDENT.test(prev) || (lang === "css" && prev === "-")))) {
      const m = NUMBER.exec(code.slice(i, i + 40));
      if (m) {
        let len = m[0].length;
        if (lang === "css") {
          const u = /^(?:%|[A-Za-z]+)/.exec(code.slice(i + len, i + len + 8));
          if (u) len += u[0].length;
        }
        push("num", code.slice(i, i + len));
        i += len;
        continue;
      }
    }

    // words
    if (IDENT_START.test(ch) || (ch === "$" && lang === "ts")) {
      let j = i + 1;
      while (j < n && (IDENT.test(code[j]!) || (lang === "css" && code[j] === "-") || (lang === "ts" && code[j] === "$"))) j++;
      const w = code.slice(i, j);
      push(kws.has(cfg.ci ? w.toLowerCase() : w) && prev !== "." ? "kw" : "plain", w);
      i = j;
      continue;
    }

    push("plain", ch);
    i++;
  }
  return out;
}

function scanLines(code: string, lang: "diff" | "md"): Token[] {
  const out: Token[] = [];
  const lines = code.split("\n");
  let inFence = false;
  lines.forEach((line, idx) => {
    const nl = idx < lines.length - 1 ? "\n" : "";
    if (lang === "diff") {
      let k: TokKind = "plain";
      if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") || line.startsWith("index ")) k = "com";
      else if (line.startsWith("@@")) k = "hunk";
      else if (line.startsWith("+")) k = "add";
      else if (line.startsWith("-")) k = "del";
      out.push({ k, v: line + nl });
      return;
    }
    if (/^ {0,3}(```|~~~)/.test(line)) {
      inFence = !inFence;
      out.push({ k: "com", v: line + nl });
    } else if (inFence) out.push({ k: "plain", v: line + nl });
    else if (/^ {0,3}#{1,6}(\s|$)/.test(line)) out.push({ k: "kw", v: line + nl });
    else {
      const re = /`[^`\n]*`|\*\*[^*\n]+\*\*|\[[^\]\n]*\]\([^)\n]*\)|^\s*(?:[-*+]|\d+[.)])\s/g;
      let last = 0;
      for (let m = re.exec(line); m; m = re.exec(line)) {
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        if (m.index > last) out.push({ k: "plain", v: line.slice(last, m.index) });
        out.push({ k: m[0].startsWith("`") ? "str" : m[0].startsWith("[") ? "var" : "kw", v: m[0] });
        last = m.index + m[0].length;
      }
      out.push({ k: "plain", v: line.slice(last) + nl });
    }
  });
  return out;
}

const MAX_CODE = 200_000;

/** Tokens for a code block. Unknown languages come back as one plain token. */
export function tokenize(code: string, lang: string): Token[] {
  const l = normalizeLang(lang);
  if (!l || code.length > MAX_CODE) return code ? [{ k: "plain", v: code }] : [];
  try {
    if (l === "diff" || l === "md") return merge(scanLines(code, l));
    const cfg = CFG[l];
    if (!cfg) return [{ k: "plain", v: code }];
    return merge(scan(code, l, cfg));
  } catch {
    return [{ k: "plain", v: code }];
  }
}
