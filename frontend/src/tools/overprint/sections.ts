/**
 * A print section by section: who sings, whose drums, whose band. One click
 * hands a part of a section to the next song; a voice can be pushed early or
 * late. Pure edits of a print.
 */
import type { Block, Doc, Group, Print } from "./model";

export type Seat = "voice" | "drums" | "band";
export const SEATS: { id: Seat; label: string }[] = [
  { id: "voice", label: "Voice" },
  { id: "drums", label: "Drums" },
  { id: "band", label: "Band" },
];

export const seatOf = (role: string): Seat => (role === "lead-vocal" || role === "backing-vocal" ? "voice" : role === "drums" ? "drums" : "band");

type Section = Print["sections"][number];

const inSection = (b: Block, sec: Section) => (b.section ? b.section === sec.id : b.bar >= sec.bar - 1e-6 && b.bar < sec.bar + sec.bars - 1e-6);

function seats(doc: Doc) {
  const out = new Map<string, { group: Group; seat: Seat; role: string }>();
  for (const group of doc.groups) for (const t of group.tracks) out.set(t.id, { group, seat: seatOf(t.role), role: t.role });
  return out;
}

/** The songs holding a seat in a section, most bars first. */
export function sitting(doc: Doc, print: Print, sec: Section, seat: Seat): Group[] {
  const at = seats(doc);
  const bars = new Map<Group, number>();
  for (const b of print.blocks) {
    const s = at.get(b.source);
    if (s && s.seat === seat && !b.muted && inSection(b, sec)) bars.set(s.group, (bars.get(s.group) ?? 0) + b.bars);
  }
  return [...bars].sort((a, b) => b[1] - a[1]).map(([g]) => g);
}

/** The songs that have a file for a seat. */
export const takers = (doc: Doc, seat: Seat): Group[] => doc.groups.filter((g) => g.tracks.some((t) => seatOf(t.role) === seat));

const kind = (name: string) => name.split(":")[0]!.trim().toLowerCase();

/** Puts a song in a section's seat, or takes it out: any number may sit at once. */
export function toggleSeat(doc: Doc, print: Print, sectionId: string, seat: Seat, groupId: string): Print {
  const sec = print.sections.find((x) => x.id === sectionId);
  const group = doc.groups.find((g) => g.id === groupId);
  if (!sec || !group) return print;
  const at = seats(doc);
  const mine = (b: Block) => at.get(b.source)?.seat === seat && at.get(b.source)?.group === group && inSection(b, sec);
  if (print.blocks.some((b) => mine(b) && !b.muted)) return { ...print, blocks: print.blocks.filter((b) => !mine(b)) };
  // chosen by hand: the craft floor doesn't argue with it
  return { ...print, blocks: [...print.blocks.filter((b) => !mine(b)), ...joining(print, sec, seat, group).map((b) => ({ ...b, onPurpose: ["*"] as Block["onPurpose"] }))] };
}

/** The blocks a song brings to a seat in a section. */
function joining(print: Print, sec: Section, seat: Seat, next: Group): Block[] {
  const names = new Map(print.sections.map((x) => [x.id, kind(x.name)]));
  const added: Block[] = [];
  const whole = next.tracks.some((t) => seatOf(t.role) === seat && t.role !== "full-mix");
  for (const t of next.tracks) {
    // a split song's whole mix would double its own stems
    if (seatOf(t.role) !== seat || (whole && t.role === "full-mix")) continue;
    const mine = print.blocks.filter((b) => b.source === t.id && !b.muted);
    const donor = mine.find((b) => names.get(b.section) === kind(sec.name)) ?? [...mine].sort((a, b) => b.bars - a.bars)[0];
    // never on the print before: it reads its song where the section sits
    const offset = donor?.offset ?? sec.bar;
    const have = donor ? (donor.loop && donor.loopBars > 0 ? donor.loopBars : donor.bars) : sec.bars;
    added.push({
      ...(donor ?? blank()),
      id: `${print.id}-${sec.id}-${t.id}`,
      source: t.id,
      section: sec.id,
      bar: sec.bar,
      bars: sec.bars,
      offset,
      loop: have < sec.bars - 1e-6,
      loopBars: have < sec.bars - 1e-6 ? have : 0,
      muted: false,
      moves: [],
      gain: [],
    });
  }
  return added;
}

/**
 * Hands a section's seat to the next song that can take it, then to nobody, then
 * round again. The newcomer plays what it plays elsewhere on this print, in a
 * section of the same kind if there is one: something already known to work.
 */
export function swapSeat(doc: Doc, print: Print, sectionId: string, seat: Seat): Print {
  const sec = print.sections.find((x) => x.id === sectionId);
  if (!sec) return print;
  const order = takers(doc, seat);
  const now = sitting(doc, print, sec, seat)[0];
  const next = order[now ? order.indexOf(now) + 1 : 0];
  const at = seats(doc);
  const rest = print.blocks.filter((b) => !(at.get(b.source)?.seat === seat && inSection(b, sec)));
  return { ...print, blocks: next ? [...rest, ...joining(print, sec, seat, next)] : rest };
}

const blank = (): Block => ({ id: "", source: "", bar: 0, bars: 0, offset: 0, loop: false, loopBars: 0, gainDb: 0, gain: [], bloom: [], stage: "" as Block["stage"], speed: 0, reverse: false, shift: 0, fadeIn: 0, fadeOut: 0, moves: [], effects: [], onPurpose: [], section: "", lane: "", muted: false, seed: 0 });

/** Moves a section's singing earlier or later, in print bars (0.25 = a beat). */
export function nudgeVoice(doc: Doc, print: Print, sectionId: string, by: number): Print {
  const sec = print.sections.find((x) => x.id === sectionId);
  if (!sec) return print;
  const at = seats(doc);
  return { ...print, blocks: print.blocks.map((b) => (at.get(b.source)?.seat === "voice" && inSection(b, sec) ? { ...b, bar: Math.max(0, b.bar + by) } : b)) };
}
