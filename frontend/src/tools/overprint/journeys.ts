/**
 * Journeys: one shape over a whole print for one of its rows. The tempo climbs,
 * the singers hand over, the drums hold back until half way. Each is worked out
 * section by section with the same edits a hand would make there, so any of it
 * can be changed afterwards. Pure.
 */
import { shiftKey } from "@/lib/keys";
import type { Doc, Group, Print } from "./model";
import { seatOf, sitting, takers, toggleSeat, type Seat } from "./sections";
import { songsOf } from "./songs";
import { withTune } from "./tunes";

export type Row = "song" | "voice" | "drums" | "band" | "key" | "tempo" | "pattern";
type Section = Print["sections"][number];

/** How far along each shape is at t, 0 to 1. */
const CURVES = {
  climb: (t: number) => t,
  fall: (t: number) => 1 - t,
  peak: (t: number) => Math.sin(Math.PI * Math.min(1, t * 0.83)),
  dip: (t: number) => 1 - Math.sin(Math.PI * t),
  peaks: (t: number) => (t < 0.5 ? Math.sin(Math.PI * t * 2) * 0.75 : Math.sin(Math.PI * (t - 0.5) * 1.6)),
  waves: (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * 6 * t),
  late: (t: number) => (t < 0.34 ? 0 : 1),
  end: (t: number) => (t < 0.8 ? 0 : 1),
} as const;
export type Curve = keyof typeof CURVES;

export interface Shape {
  id: string;
  name: string;
  curve: Curve;
}

export const SHAPES: Record<Row, Shape[]> = {
  song: [
    { id: "burn", name: "Slow burn", curve: "climb" },
    { id: "peak", name: "One big peak", curve: "peak" },
    { id: "peaks", name: "Two peaks", curve: "peaks" },
    { id: "waves", name: "Comes in waves", curve: "waves" },
    { id: "down", name: "Starts big, winds down", curve: "fall" },
  ],
  tempo: [
    { id: "climb", name: "Keeps getting faster", curve: "climb" },
    { id: "peak", name: "Up, and back down", curve: "peak" },
    { id: "dip", name: "Slows in the middle", curve: "dip" },
    { id: "waves", name: "Pushes and pulls", curve: "waves" },
    { id: "down", name: "Winds down", curve: "fall" },
  ],
  key: [
    { id: "climb", name: "Climbs a step at a time", curve: "climb" },
    { id: "choruses", name: "Every chorus lifts", curve: "waves" },
    { id: "end", name: "Only the ending lifts", curve: "end" },
    { id: "fifths", name: "Goes away and comes home", curve: "peak" },
  ],
  voice: [
    { id: "round", name: "Pass it round", curve: "waves" },
    { id: "over", name: "One hands over to another", curve: "climb" },
    { id: "gather", name: "One voice, then two", curve: "climb" },
    { id: "late", name: "Hold back, then come in", curve: "late" },
    { id: "gone", name: "Gone in the middle", curve: "dip" },
  ],
  drums: [
    { id: "late", name: "Hold back, then come in", curve: "late" },
    { id: "over", name: "One kit hands over to another", curve: "climb" },
    { id: "round", name: "A new kit every section", curve: "waves" },
    { id: "gone", name: "Gone in the middle", curve: "dip" },
    { id: "choruses", name: "Only for the choruses", curve: "waves" },
  ],
  band: [
    { id: "over", name: "One band hands over to another", curve: "climb" },
    { id: "round", name: "Pass it round", curve: "waves" },
    { id: "gather", name: "One band, then two", curve: "climb" },
    { id: "gone", name: "Gone in the middle", curve: "dip" },
  ],
  pattern: [
    { id: "build", name: "Builds from nothing", curve: "climb" },
    { id: "choruses", name: "Only for the choruses", curve: "waves" },
    { id: "half", name: "Half time in the middle", curve: "dip" },
    { id: "strip", name: "Strips back to claps", curve: "fall" },
  ],
};

const BARS = "▁▂▃▄▅▆▇█";
/** The shape drawn in eight characters, for a menu. */
export const drawn = (c: Curve) => Array.from({ length: 8 }, (_, i) => BARS[Math.round(Math.max(0, Math.min(1, CURVES[c](i / 7))) * 7)]).join("");

const isChorus = (s: Section) => /chorus|drop|hook/i.test(s.name) || s.color === "pink";

/** Each section with how far along it is, 0 to 1: of the print, or of the song of the set it is in. */
function along(doc: Doc, print: Print, eachSong: boolean): { sec: Section; t: number; i: number; n: number }[] {
  const secs = [...print.sections].sort((a, b) => a.bar - b.bar);
  const parts = eachSong && print.songs.length ? songsOf(doc, print).map((x) => secs.filter((s) => s.bar >= x.bar - 1e-6 && s.bar < x.bar + x.bars - 1e-6)) : [secs];
  return parts.flatMap((list) => list.map((sec, i) => ({ sec, i, n: list.length, t: list.length > 1 ? i / (list.length - 1) : 0 })));
}

const others = (seat: Seat): Seat[] => (["voice", "drums", "band"] as Seat[]).filter((x) => x !== seat);

/** Exactly these songs in a seat of a section; nobody only where something else still plays. */
function seat(doc: Doc, print: Print, sec: Section, which: Seat, want: readonly Group[]): Print {
  const now = sitting(doc, print, sec, which);
  // what is locked stays as it is
  const mine = new Set(doc.groups.flatMap((g) => g.tracks.filter((t) => seatOf(t.role) === which).map((t) => t.id)));
  if (print.blocks.some((b) => b.section === sec.id && mine.has(b.source) && (print.locked.includes(b.id) || print.locked.includes(b.source)))) return print;
  if (!want.length && !others(which).some((o) => sitting(doc, print, sec, o).length)) return print;
  let p = print;
  for (const g of want) if (!now.includes(g)) p = toggleSeat(doc, p, sec.id, which, g.id);
  for (const g of now) if (!want.includes(g)) p = toggleSeat(doc, p, sec.id, which, g.id);
  return p;
}

/** The songs of a seat, those heard most on the print first. */
function byUse(doc: Doc, print: Print, which: Seat): Group[] {
  const n = new Map<Group, number>();
  for (const s of print.sections) sitting(doc, print, s, which).forEach((g) => n.set(g, (n.get(g) ?? 0) + s.bars));
  return [...takers(doc, which)].sort((a, b) => (n.get(b) ?? 0) - (n.get(a) ?? 0));
}

function seats(doc: Doc, print: Print, which: Seat, id: string, eachSong: boolean): Print {
  const who = byUse(doc, print, which);
  const [a, b] = who;
  if (!a) return print;
  let p = print;
  let turn = 0;
  for (const { sec, t, i, n } of along(doc, print, eachSong)) {
    const now = sitting(doc, print, sec, which);
    const here = now.length ? now : [a];
    let want: readonly Group[] = here;
    if (id === "round") want = [who[turn++ % who.length]!];
    else if (id === "over") want = !b ? [a] : t < 0.4 ? [a] : t < 0.6 ? [a, b] : [b];
    else if (id === "gather") want = !b || t < 0.5 ? here.slice(0, 1) : [here[0]!, here[1] ?? who.find((g) => g !== here[0])!];
    else if (id === "late") want = n > 1 && t < 0.34 ? [] : here;
    else if (id === "gone") want = i > 0 && i < n - 1 && t > 0.36 && t < 0.64 ? [] : here;
    else if (id === "choruses") want = isChorus(sec) ? here : [];
    p = seat(doc, p, sec, which, want);
  }
  return p;
}

function tempo(doc: Doc, print: Print, id: string, far: number, eachSong: boolean): Print {
  const curve = CURVES[SHAPES.tempo.find((x) => x.id === id)?.curve ?? "climb"];
  let p = print;
  for (const { sec, t } of along(doc, print, eachSong)) {
    const v = id === "down" ? -far * t : id === "dip" ? -far * (1 - curve(t)) : id === "waves" ? far * (curve(t) - 0.5) : far * curve(t);
    const bpm = Math.max(40, Math.min(260, Math.round((print.bpm + v) * 2) / 2));
    p = { ...p, tunes: withTune(p, sec.id, { bpm: Math.abs(bpm - print.bpm) < 0.3 ? 0 : bpm, glide: false }) };
  }
  return p;
}

function key(doc: Doc, print: Print, id: string, far: number, home: string, eachSong: boolean): Print {
  if (!home) return print;
  let p = print;
  let lifts = 0;
  for (const { sec, t, i } of along(doc, print, eachSong)) {
    if (i === 0) lifts = 0;
    let by = 0;
    if (id === "climb") by = Math.min(far, Math.floor(t * (far + 0.999)));
    else if (id === "choruses") {
      if (isChorus(sec)) lifts = Math.min(far, lifts + 1);
      by = lifts;
    } else if (id === "end") by = t >= 0.8 ? far : 0;
    // a fifth away is the nearest place that is somewhere else
    else if (id === "fifths") by = t > 0.3 && t < 0.5 ? 7 : t >= 0.5 && t < 0.72 ? 2 : 0;
    p = { ...p, tunes: withTune(p, sec.id, by ? { key: shiftKey(home, by), host: "", match: "" } : { key: "", host: "", match: "" }) };
  }
  return p;
}

/** The pattern each section gets ("" = the print's own). */
export function patternOf(doc: Doc, print: Print, id: string, eachSong: boolean): { section: string; style: string }[] {
  return along(doc, print, eachSong).map(({ sec, t }) => {
    let style = "";
    if (id === "build") style = t < 0.2 ? "none" : t < 0.45 ? "light" : t < 0.75 ? "back" : "floor";
    else if (id === "choruses") style = isChorus(sec) ? "" : "none";
    else if (id === "half") style = t > 0.36 && t < 0.64 ? "half" : "";
    else if (id === "strip") style = t < 0.3 ? "floor" : t < 0.6 ? "back" : t < 0.85 ? "claps" : "none";
    else if (id === "burn" || id === "peak" || id === "peaks" || id === "waves" || id === "down") {
      const v = CURVES[SHAPES.song.find((x) => x.id === id)!.curve](t);
      style = v < 0.35 ? "none" : v < 0.6 ? "light" : v < 0.85 ? "" : "floor";
    }
    return { section: sec.id, style };
  }).filter((x) => x.style);
}

/** The whole thing at once: who is there, and a tempo that leans the same way. */
function whole(doc: Doc, print: Print, id: string, far: number, eachSong: boolean): Print {
  const curve = CURVES[SHAPES.song.find((x) => x.id === id)?.curve ?? "climb"];
  const kits = byUse(doc, print, "drums");
  const bands = byUse(doc, print, "band");
  const singers = byUse(doc, print, "voice");
  let p = print;
  for (const { sec, t } of along(doc, print, eachSong)) {
    const v = curve(t);
    const have = (which: Seat, all: Group[]) => {
      const now = sitting(doc, print, sec, which);
      return now.length ? now : all.slice(0, 1);
    };
    p = seat(doc, p, sec, "band", have("band", bands).slice(0, v > 0.85 ? 2 : 1));
    p = seat(doc, p, sec, "voice", v < 0.12 && t > 0 ? [] : have("voice", singers).slice(0, v > 0.6 ? 2 : 1));
    p = seat(doc, p, sec, "drums", v < 0.35 ? [] : have("drums", kits).slice(0, 1));
    const bpm = Math.round((print.bpm + far * (v - 0.5)) * 2) / 2;
    p = { ...p, tunes: withTune(p, sec.id, { bpm: Math.abs(bpm - print.bpm) < 0.3 ? 0 : bpm, glide: false }) };
  }
  return p;
}

/** How far a journey goes when nobody said: BPM for tempos, steps for keys. */
export const FAR: Partial<Record<Row, { now: number; min: number; max: number; step: number; said(v: number): string }>> = {
  song: { now: 4, min: 0, max: 20, step: 1, said: (v) => (v ? `Tempo moves ${v} BPM` : "Tempo stays") },
  tempo: { now: 10, min: 1, max: 40, step: 1, said: (v) => `By ${v} BPM` },
  key: { now: 2, min: 1, max: 6, step: 1, said: (v) => `Up to ${v} ${v === 1 ? "step" : "steps"}` },
};

export function travel(doc: Doc, print: Print, row: Row, id: string, far: number, eachSong: boolean, home: string): Print {
  switch (row) {
    case "song":
      return whole(doc, print, id, far, eachSong);
    case "tempo":
      return tempo(doc, print, id, far, eachSong);
    case "key":
      return key(doc, print, id, far, home, eachSong);
    case "pattern":
      return print;
    default:
      return seats(doc, print, row, id, eachSong);
  }
}
