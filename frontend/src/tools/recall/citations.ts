import type { RecallAnswer, RecallSource } from "@/lib/api";

/** A piece of an answer: plain text, or one citation chip ([1] or [2, 3]) made of source numbers. */
export type Segment = { text: string } | { cite: number[] };

const CITE = /\[(\d{1,2}(?:\s*[,;]\s*\d{1,2})*)\]/g;

/**
 * Splits an answer at its [n] citations. Numbers that aren't a source (a model
 * citing [7] when it read 3) stay plain text, so nothing links to nothing.
 */
export function splitCitations(text: string, sources: number): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(CITE)) {
    const nums = m[1]!
      .split(/[,;\s]+/)
      .filter(Boolean)
      .map(Number);
    if (nums.length === 0 || !nums.every((n) => n >= 1 && n <= sources)) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ cite: nums });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Where in its source a passage sits: "section Parts, line 12", "page 3", "at 1:02". */
export function positionLabel(s: RecallSource): string {
  if (s.kind === "note") {
    const parts: string[] = [];
    if (s.heading) parts.push(`section ${s.heading}`);
    if (s.line > 0) parts.push(`line ${s.line}`);
    return parts.join(", ");
  }
  if (s.kind === "inbox") return "Inbox";
  switch (s.via) {
    case "speech":
      return `at ${clock(s.pos)}`;
    case "pdf":
    case "doc":
      return s.pos >= 0 ? `page ${s.pos + 1}` : "";
    case "ocr":
      return "text read from a picture";
    case "caption":
      return "caption";
    case "subs":
      return "subtitles";
    case "look":
      return "matched by how it looks";
    default:
      return "";
  }
}

/** The answer as Markdown (Copy, Save as…): the question, the answer and its sources. */
export function answerMarkdown(a: RecallAnswer): string {
  const cited = new Set(a.cited ?? []);
  const lines = (a.sources ?? [])
    .filter((s) => cited.size === 0 || cited.has(s.n))
    .map((s) => {
      const where = positionLabel(s);
      return `${s.n}. ${s.kind === "note" ? `[[${s.title}]]` : s.title}${where && s.kind !== "note" ? `, ${where}` : ""}`;
    });
  const q = a.question.split(/\s+/).join(" ");
  return `# ${q}\n\n> ${q}\n\n${a.text.trim()}\n${lines.length > 0 ? `\nSources:\n${lines.join("\n")}\n` : ""}`;
}

/** A file name for Save as…: "Recall - what filter did I pick.md". */
export function answerFileName(a: RecallAnswer): string {
  const stem = a.question
    .replace(/[<>:"/\\|?*]+/g, "")
    .split(/\s+/)
    .join(" ")
    .trim()
    .slice(0, 50)
    .trim();
  return `Recall - ${stem || "answer"}.md`;
}
