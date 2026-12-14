/**
 * Resurface (Part B §B2.8): one older note or board each day. The choice is a
 * pure function of the day and the candidates, so every window shows the same
 * one and it stays put until tomorrow. Dismissing it hides it for the day.
 */
import type { NoteRow, ProjectInfo } from "@/lib/api";

export const RESURFACE_AGE_DAYS = 30;
const DAY = 86_400_000;
const DISMISS_KEY = "toolbox.desktop.resurface";

export interface ResurfaceCandidate {
  kind: "note" | "board";
  /** A note's path under Notes/, or a board's project id. */
  id: string;
  title: string;
  /** Last change, Unix ms. */
  at: number;
}

/** Notes (not the daily journal) and boards, as candidates. */
export function candidatesFrom(notes: readonly NoteRow[], boards: readonly ProjectInfo[]): ResurfaceCandidate[] {
  const out: ResurfaceCandidate[] = [];
  for (const n of notes) if (!n.daily && !n.path.startsWith("Daily/")) out.push({ kind: "note", id: n.path, title: n.title || n.path, at: n.mtime });
  for (const b of boards) out.push({ kind: "board", id: b.id, title: b.name, at: b.updatedAt });
  return out;
}

/** Local calendar day, "2026-12-14". */
export function dayKey(now: number): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** A small stable string hash (FNV-1a). */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const order = (c: ResurfaceCandidate) => `${c.kind}:${c.id}`;

/** The day's pick among candidates older than 30 days; null when there are none. */
export function pickResurface(candidates: readonly ResurfaceCandidate[], now: number): ResurfaceCandidate | null {
  const cut = now - RESURFACE_AGE_DAYS * DAY;
  const old = candidates.filter((c) => c.at > 0 && c.at < cut).sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  if (old.length === 0) return null;
  return old[hash(dayKey(now)) % old.length] ?? null;
}

/** The day the user dismissed Resurface ("" = never). */
export function dismissedDay(): string {
  try {
    return localStorage.getItem(DISMISS_KEY) ?? "";
  } catch {
    return "";
  }
}

export function dismissToday(now: number = Date.now()): void {
  try {
    localStorage.setItem(DISMISS_KEY, dayKey(now));
  } catch {
    /* private mode: it comes back on reload */
  }
}
