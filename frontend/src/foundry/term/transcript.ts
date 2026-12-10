/**
 * A run's transcript.jsonl (Claude Code stream-json lines) as readable rows
 * (SPEC §9.3). Pure: lines in, rows out. Unknown line types are skipped, so a
 * newer CLI never breaks the view.
 */

export interface InitRow {
  kind: "init";
  key: string;
  model: string;
  mode: string;
  session: string;
  cwd: string;
}
export interface TextRow {
  kind: "text";
  key: string;
  role: "assistant" | "user";
  text: string;
}
export interface ThinkingRow {
  kind: "thinking";
  key: string;
  text: string;
}
export interface ToolResult {
  text: string;
  isError: boolean;
  /** A hook or the permission mode refused the call. */
  denied: boolean;
}
export interface ToolRow {
  kind: "tool";
  key: string;
  toolId: string;
  name: string;
  /** One line: the file, command or pattern. */
  summary: string;
  /** Pretty JSON of the input. */
  input: string;
  result: ToolResult | null;
}
export interface ResultRow {
  kind: "result";
  key: string;
  ok: boolean;
  text: string;
  turns: number;
  costUsd: number;
  durationMs: number;
  inTokens: number;
  outTokens: number;
  cacheRead: number;
  cacheWrite: number;
}
export type TranscriptRow = InitRow | TextRow | ThinkingRow | ToolRow | ResultRow;

type Json = Record<string, unknown>;

function obj(v: unknown): Json | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null;
}
function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** The text of a tool_result's content (a string or a list of text blocks). */
export function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => {
        const o = obj(c);
        return o && o.type === "text" ? str(o.text) : "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

/** One line describing a tool call's input. */
export function toolSummary(name: string, input: unknown): string {
  const o = obj(input);
  if (!o) return "";
  const first = (...keys: string[]) => {
    for (const k of keys) {
      const v = str(o[k]);
      if (v) return v;
    }
    return "";
  };
  switch (name) {
    case "Bash":
    case "PowerShell":
      return first("command").split("\n")[0] ?? "";
    case "Read":
    case "Edit":
    case "Write":
    case "NotebookEdit":
      return first("file_path", "notebook_path", "path");
    case "Grep":
    case "Glob":
      return first("pattern");
    default: {
      for (const v of Object.values(o)) if (typeof v === "string" && v) return v.split("\n")[0] ?? "";
      return "";
    }
  }
}

function isDenial(text: string, isError: boolean): boolean {
  if (!isError) return false;
  return /hook error|denied|not allowed|permission/i.test(text);
}

/** Parses transcript lines (blank and malformed ones are skipped). */
export function parseTranscript(lines: readonly string[], keyBase = 0): TranscriptRow[] {
  const rows: TranscriptRow[] = [];
  const toolsById = new Map<string, ToolRow>();
  lines.forEach((line, idx) => {
    if (!line.trim()) return;
    let ev: Json | null;
    try {
      ev = obj(JSON.parse(line));
    } catch {
      return;
    }
    if (!ev) return;
    const key = `${keyBase + idx}`;
    const type = str(ev.type);
    if (type === "system") {
      if (str(ev.subtype) === "init") {
        rows.push({ kind: "init", key, model: str(ev.model), mode: str(ev.permissionMode), session: str(ev.session_id), cwd: str(ev.cwd) });
      }
      return;
    }
    if (type === "result") {
      const usage = obj(ev.usage) ?? {};
      rows.push({
        kind: "result",
        key,
        ok: !ev.is_error && str(ev.subtype) === "success",
        text: str(ev.result),
        turns: num(ev.num_turns),
        costUsd: num(ev.total_cost_usd),
        durationMs: num(ev.duration_ms),
        inTokens: num(usage.input_tokens),
        outTokens: num(usage.output_tokens),
        cacheRead: num(usage.cache_read_input_tokens),
        cacheWrite: num(usage.cache_creation_input_tokens),
      });
      return;
    }
    if (type !== "assistant" && type !== "user") return;
    const msg = obj(ev.message);
    const content = msg?.content;
    if (typeof content === "string") {
      if (content.trim()) rows.push({ kind: "text", key, role: type, text: content });
      return;
    }
    if (!Array.isArray(content)) return;
    content.forEach((c, ci) => {
      const b = obj(c);
      if (!b) return;
      const bkey = `${key}.${ci}`;
      switch (str(b.type)) {
        case "text": {
          const text = str(b.text);
          if (text.trim()) rows.push({ kind: "text", key: bkey, role: type, text });
          break;
        }
        case "thinking": {
          const text = str(b.thinking);
          if (text.trim()) rows.push({ kind: "thinking", key: bkey, text });
          break;
        }
        case "tool_use": {
          const name = str(b.name);
          const row: ToolRow = {
            kind: "tool",
            key: bkey,
            toolId: str(b.id),
            name,
            summary: toolSummary(name, b.input),
            input: JSON.stringify(b.input ?? {}, null, 2),
            result: null,
          };
          rows.push(row);
          if (row.toolId) toolsById.set(row.toolId, row);
          break;
        }
        case "tool_result": {
          const text = resultText(b.content);
          const isError = b.is_error === true;
          const result: ToolResult = { text, isError, denied: isDenial(text, isError) };
          const owner = toolsById.get(str(b.tool_use_id));
          if (owner) owner.result = result;
          break;
        }
      }
    });
  });
  return rows;
}

/** The searchable/copyable text of a row. */
export function rowText(r: TranscriptRow): string {
  switch (r.kind) {
    case "init":
      return `Session ${r.session} · ${r.model} · ${r.mode}`;
    case "text":
    case "thinking":
      return r.text;
    case "tool":
      return `${r.name} ${r.summary}\n${r.input}${r.result ? `\n${r.result.text}` : ""}`;
    case "result":
      return r.text;
  }
}

/** Rows whose text contains `query` (case-insensitive); an empty query keeps all. */
export function filterRows(rows: readonly TranscriptRow[], query: string): TranscriptRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...rows];
  return rows.filter((r) => rowText(r).toLowerCase().includes(q));
}

/** The whole transcript as plain text (Copy / Save a copy). */
export function transcriptToText(rows: readonly TranscriptRow[]): string {
  return rows
    .map((r) => {
      switch (r.kind) {
        case "init":
          return `# ${rowText(r)}`;
        case "text":
          return `${r.role === "user" ? "You" : "Claude"}: ${r.text}`;
        case "thinking":
          return `(thinking) ${r.text}`;
        case "tool":
          return `> ${r.name} ${r.summary}${r.result ? `\n${r.result.isError ? "! " : "= "}${r.result.text}` : ""}`;
        case "result":
          return `# Result (${r.ok ? "ok" : "failed"}, ${r.turns} turns): ${r.text}`;
      }
    })
    .join("\n\n");
}

/** First `n` lines of a text and how many were cut. */
export function firstLines(text: string, n: number): { head: string; more: number } {
  const all = text.replace(/\r\n/g, "\n").split("\n");
  if (all.length <= n) return { head: all.join("\n"), more: 0 };
  return { head: all.slice(0, n).join("\n"), more: all.length - n };
}
