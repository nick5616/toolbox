import type { LaterItem } from "@/lib/api";

// Pure helpers for Later (Phase 28 Part B §B2.5).

export type Section = "next" | "snoozed" | "done";

export const isSnoozed = (it: Pick<LaterItem, "snoozeUntil" | "state">, now: number): boolean => it.state !== "done" && it.snoozeUntil > now;

/** Which section an item belongs to. */
export function sectionOf(it: Pick<LaterItem, "snoozeUntil" | "state">, now: number): Section {
  if (it.state === "done") return "done";
  return isSnoozed(it, now) ? "snoozed" : "next";
}

/** Items to show in a section, filtered by a search; Doing first, then the newest touched. */
export function visibleItems(items: readonly LaterItem[], section: Section, query: string, now: number): LaterItem[] {
  const q = query.trim().toLowerCase();
  const rank = (it: LaterItem) => (it.state === "doing" ? 0 : 1);
  return items
    .filter((it) => sectionOf(it, now) === section)
    .filter((it) => q === "" || `${it.title} ${it.note} ${it.url} ${hostOf(it.url)}`.toLowerCase().includes(q))
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt);
}

export function counts(items: readonly LaterItem[], now: number): Record<Section, number> {
  const c: Record<Section, number> = { next: 0, snoozed: 0, done: 0 };
  for (const it of items) c[sectionOf(it, now)]++;
  return c;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p;

/** What an item points at, for a row's second line: the site, or the file name. */
export function whereText(it: Pick<LaterItem, "url" | "path" | "kind">): string {
  if (it.url) return hostOf(it.url) || it.url;
  if (it.path) return baseName(it.path);
  return "Note";
}

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

export interface AddText {
  urls: string[];
  /** What's left when the links are taken out (used as a note-item title when there are no links). */
  rest: string;
}

/** Pulls links out of what a person pasted or typed. */
export function parseAddText(text: string): AddText {
  const urls: string[] = [];
  for (const m of text.matchAll(URL_RE)) {
    const u = m[0].replace(/[),.;:!?]+$/, "");
    if (!urls.includes(u)) urls.push(u);
  }
  return { urls, rest: text.replace(URL_RE, " ").replace(/\s+/g, " ").trim() };
}

export interface SnoozePreset {
  id: string;
  label: string;
  until: number;
}

function at(base: Date, dayOffset: number, hour: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, 0, 0, 0);
  return d;
}

/** The "Snooze until…" choices, in local time, always in the future. */
export function snoozePresets(now: Date): SnoozePreset[] {
  const out: SnoozePreset[] = [{ id: "hour", label: "In an hour", until: now.getTime() + 3_600_000 }];
  const tonight = at(now, 0, 18);
  if (tonight.getTime() > now.getTime() + 15 * 60_000) out.push({ id: "tonight", label: "This evening", until: tonight.getTime() });
  out.push({ id: "tomorrow", label: "Tomorrow morning", until: at(now, 1, 9).getTime() });
  const toSaturday = (6 - now.getDay() + 7) % 7 || 7;
  out.push({ id: "weekend", label: "This weekend", until: at(now, toSaturday, 9).getTime() });
  const toMonday = (1 - now.getDay() + 7) % 7 || 7;
  out.push({ id: "week", label: "Next week", until: at(now, toMonday, 9).getTime() });
  return out;
}

/** "Mon, Dec 14, 9:00" */
export function snoozeText(until: number): string {
  return new Date(until).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "12:05" / "1:02:05" for a position in a video. */
export function positionText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}

/** Range selection over a list of ids (Shift+click). */
export function rangeIds(ids: readonly string[], anchor: string, to: string): string[] {
  const a = ids.indexOf(anchor);
  const b = ids.indexOf(to);
  if (a < 0 || b < 0) return b < 0 ? [] : [to];
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return ids.slice(lo, hi + 1);
}

export const KIND_ICON: Record<string, string> = { link: "link", video: "film", pdf: "file-text", file: "file", note: "pencil" };
export const KIND_LABEL: Record<string, string> = { link: "Link", video: "Video", pdf: "PDF", file: "File", note: "Note" };
