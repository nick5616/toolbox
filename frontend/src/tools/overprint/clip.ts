/**
 * What a clip of a print looks like, worked out from the sheet: which stretch,
 * when the drums hit, how loud each song is, what is sung and when. Pure; the
 * frames are painted from the result by blocks/press-clip.
 */
import { inkAt, type PressPrint } from "@/blocks/looks/press";
import { seedOf } from "@/blocks/looks/common/rand";
import { LEVEL_HZ, type ClipLine, type ClipSection, type ClipSpec, type ClipStyle } from "@/blocks/press-clip/types";
import { energyAt, factor, ownBarAt, trackHex, trackIndex, type Block, type Doc, type Grid, type Placed, type Print, type Section, type Study } from "./model";
import { heardIn } from "./songs";
import { clockOf } from "./time";
import { linesOf, msBar, type Word } from "./words";

export const SHORTEST = 15;
export const LONGEST = 60;
const USUAL = 22;
/** How far before the first frame a word of a running phrase may have been sung. */
const LEAD = 2;

export interface Stretch {
  /** Print bars. */
  from: number;
  to: number;
}

const isLift = (s: Section): boolean => s.color === "pink" || /chorus|drop|hook|peak/i.test(s.name);
const isVoice = (role: string): boolean => role === "lead-vocal" || role === "backing-vocal";

const endOf = (p: Print): number => Math.max(p.bars, ...p.sections.map((s) => s.bar + s.bars));

/**
 * A stretch that lasts 15 to 60 seconds (the whole print when it is shorter),
 * keeping the end that was moved where it was put.
 */
export function clampStretch(p: Print, want: Stretch, moved: "from" | "to" = "to"): Stretch {
  const clock = clockOf(p);
  const end = endOf(p);
  let from = Math.max(0, Math.min(end, want.from));
  let to = Math.max(from, Math.min(end, want.to));
  const lasts = () => clock.at(to) - clock.at(from);
  if (moved === "to") {
    if (lasts() > LONGEST) to = clock.bar(clock.at(from) + LONGEST);
    if (lasts() < SHORTEST) to = Math.min(end, clock.bar(clock.at(from) + SHORTEST));
    if (lasts() < SHORTEST) from = Math.max(0, clock.bar(clock.at(to) - SHORTEST));
  } else {
    if (lasts() > LONGEST) from = clock.bar(clock.at(to) - LONGEST);
    if (lasts() < SHORTEST) from = Math.max(0, clock.bar(clock.at(to) - SHORTEST));
    if (lasts() < SHORTEST) to = Math.min(end, clock.bar(clock.at(from) + SHORTEST));
  }
  return { from, to };
}

/** The best moment: from the start of a section, a chorus with a voice for choice, around the print's best bar. */
export function bestStretch(doc: Doc, p: Print): Stretch {
  const clock = clockOf(p);
  const tracks = trackIndex(doc);
  const sections = [...p.sections].sort((a, b) => a.bar - b.bar);
  const voiced = (from: number, to: number) => p.blocks.some((b) => !b.muted && b.bar < to - 0.5 && b.bar + b.bars > from + 0.5 && isVoice(tracks.get(b.source)?.track.role ?? ""));
  if (!sections.length) {
    const at = Math.floor(p.bestBar);
    return clampStretch(p, { from: at, to: clock.bar(clock.at(at) + USUAL) });
  }
  let best: { score: number; stretch: Stretch } | null = null;
  sections.forEach((s, i) => {
    let to = s.bar + s.bars;
    for (let j = i + 1; j < sections.length && clock.at(to) - clock.at(s.bar) < USUAL; j++) to = sections[j]!.bar + sections[j]!.bars;
    const stretch = clampStretch(p, { from: s.bar, to });
    const score =
      (isLift(s) ? 4 : 0) +
      (voiced(s.bar, s.bar + s.bars) ? 3 : voiced(stretch.from, stretch.to) ? 1 : 0) +
      (p.bestBar >= stretch.from && p.bestBar < stretch.to ? 2 : 0) +
      (heardIn(doc, p, stretch.from, stretch.to).length > 1 ? 1 : 0) +
      (clock.at(stretch.to) - clock.at(stretch.from) >= SHORTEST ? 2 : 0) -
      // the ways in and out of a record are not its best moment
      (sections.some((x) => /intro|outro/i.test(x.name) && x.bar < stretch.to - 0.5 && x.bar + x.bars > stretch.from + 0.5) ? 3 : 0);
    if (!best || score > best.score) best = { score, stretch };
  });
  return best!.stretch;
}

/** The print bars at which a block reads its song's own bar `own`: the other way round from ownBarAt. */
export function printBarsOf(b: Block, own: number, f: number, ownLength: number): number[] {
  if (b.reverse) return [];
  const speed = b.speed || 1;
  const rel = own * f - b.offset;
  const out: number[] = [];
  if (b.loop) {
    const span = b.loopBars > 0 ? b.loopBars : ownLength * f - b.offset;
    if (span <= 0 || rel < 0 || rel >= span) return [];
    for (let k = 0; k * span + rel < b.bars * speed - 1e-9; k++) out.push(b.bar + (k * span + rel) / speed);
    return out;
  }
  const t = b.bar + rel / speed;
  return rel >= -1e-9 && t < b.bar + b.bars - 1e-9 ? [Math.max(b.bar, t)] : [];
}

export interface Hit {
  ms: number;
  strength: number;
}

export interface ClipInput {
  doc: Doc;
  print: Print;
  press: PressPrint;
  studies: ReadonlyMap<string, Study>;
  /** Each song's drum hits (OverprintService.Registration), by group. */
  hits: ReadonlyMap<string, readonly Hit[]>;
  /** What each voice sings, by file. */
  words: Readonly<Record<string, readonly Word[]>>;
  stretch: Stretch;
  style: ClipStyle;
  width: number;
  height: number;
  fps: number;
  name: string;
}

const base64 = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

const round = (v: number) => Math.round(v * 1000) / 1000;

/** Where the clip's first frame and its length fall, in the print's seconds. */
export function timingOf(p: Print, stretch: Stretch, fps: number): { from: number; frames: number } {
  const clock = clockOf(p);
  const from = clock.at(stretch.from);
  return { from, frames: Math.max(1, Math.min(LONGEST * fps, Math.floor((clock.at(stretch.to) - from) * fps + 1e-6))) };
}

interface Voiced {
  block: Block;
  placed: Placed;
  grid: Grid;
  f: number;
  study: Study | undefined;
}

export function clipSpec(input: ClipInput): ClipSpec {
  const { doc, print: p, press, studies, stretch, fps } = input;
  const clock = clockOf(p);
  const { from, frames } = timingOf(p, stretch, fps);
  const seconds = frames / fps;
  const toClip = (bar: number) => clock.at(bar) - from;
  const tracks = trackIndex(doc);
  const playing: Voiced[] = p.blocks.flatMap((block) => {
    const placed = tracks.get(block.source);
    if (!placed || block.muted || toClip(block.bar + block.bars) <= 0 || toClip(block.bar) >= seconds) return [];
    return [{ block, placed, grid: placed.group.grid, f: factor(placed.group.grid.bpm, p.bpm), study: studies.get(block.source) }];
  });

  const plates = press.groups.slice(0, 4);
  const plateOf = (groupId: string, hex = ""): number => {
    const exact = plates.findIndex((x) => x.id === `${groupId}/${hex}`);
    return exact >= 0 ? exact : Math.max(0, plates.findIndex((x) => x.id.startsWith(`${groupId}/`)));
  };

  // loudness: each file against its own loud parts, so a quiet master still moves
  const top = new Map<Study, number>();
  const loudest = (s: Study) => {
    let v = top.get(s);
    if (v === undefined) {
      const sorted = [...s.energy].sort((a, b) => a - b);
      top.set(s, (v = Math.max(0.05, sorted[Math.floor(sorted.length * 0.95)] ?? 1)));
    }
    return v;
  };
  const samples = Math.ceil(seconds * LEVEL_HZ) + 1;
  const bass = new Array<number>(samples).fill(0);
  const levels = plates.map(() => new Array<number>(samples).fill(0));
  for (const v of playing) {
    if (!v.study) continue;
    const plate = plateOf(v.placed.group.id, trackHex(v.placed.group, v.placed.track));
    const isBass = v.placed.track.role === "bass" || v.placed.track.role === "full-mix";
    const first = Math.max(0, Math.ceil(toClip(v.block.bar) * LEVEL_HZ));
    const last = Math.min(samples, Math.ceil(toClip(v.block.bar + v.block.bars) * LEVEL_HZ));
    for (let i = first; i < last; i++) {
      const bar = clock.bar(from + i / LEVEL_HZ);
      const e = round(Math.min(1, energyAt(v.study, ownBarAt(v.block, bar, v.f, v.study.bars)) / loudest(v.study)));
      levels[plate]![i] = Math.max(levels[plate]![i] ?? 0, e);
      if (isBass) bass[i] = Math.max(bass[i]!, e);
    }
  }

  // hits: from the drums, or from a whole mix where a song has no drums of its own
  const drummed = new Set(playing.filter((v) => v.placed.track.role === "drums").map((v) => v.placed.group.id));
  const raw: { at: number; amt: number }[] = [];
  for (const v of playing) {
    const role = v.placed.track.role;
    if (role !== "drums" && !((role === "full-mix" || role === "instrumental") && !drummed.has(v.placed.group.id))) continue;
    for (const h of input.hits.get(v.placed.group.id) ?? []) {
      if (h.strength < 0.25) continue;
      for (const bar of printBarsOf(v.block, msBar(v.grid, h.ms), v.f, v.study?.bars ?? 0)) {
        const at = toClip(bar);
        if (at >= 0 && at < seconds) raw.push({ at: round(at), amt: round(Math.min(1, h.strength)) });
      }
    }
  }
  if (!raw.length)
    // nothing to hear hits in: the beat itself, as loud as the music is
    for (let q = Math.ceil(stretch.from * 4); toClip(q / 4) < seconds; q++) {
      const at = toClip(q / 4);
      const amt = levelOf(levels, at) * (q % 4 === 0 ? 0.8 : 0.45);
      if (at >= 0 && amt > 0.1) raw.push({ at: round(at), amt: round(amt) });
    }
  // one kick at a time: the strongest within a fifth of a second
  const kicks: { at: number; amt: number }[] = [];
  for (const k of raw.sort((a, b) => a.at - b.at)) {
    const last = kicks[kicks.length - 1];
    if (!last || k.at - last.at > 0.2) kicks.push(k);
    else if (k.amt > last.amt) kicks[kicks.length - 1] = k;
  }

  const sections: ClipSection[] = [...p.sections]
    .sort((a, b) => a.bar - b.bar)
    .filter((s) => toClip(s.bar + s.bars) > 0.05 && toClip(s.bar) < seconds - 0.05)
    .map((s) => {
      const lead = heardIn(doc, p, s.bar, s.bar + s.bars)[0];
      return { from: round(toClip(s.bar)), to: round(toClip(s.bar + s.bars)), name: s.name, lift: isLift(s), plate: lead ? plateOf(lead.id) : 0, song: lead?.name ?? "" };
    });
  if (!sections.length) {
    const lead = heardIn(doc, p, stretch.from, stretch.to)[0];
    sections.push({ from: 0, to: round(seconds), name: "", lift: false, plate: lead ? plateOf(lead.id) : 0, song: lead?.name ?? "" });
  }

  const songs = heardIn(doc, p, stretch.from, stretch.to).map((g) => ({ name: g.name, ink: inkAt(plates[plateOf(g.id)]?.ink ?? 0).hex }));
  const marks = [] as number[];
  for (let bar = Math.floor(stretch.from); ; bar++) {
    marks.push(round(toClip(bar)));
    if (marks[marks.length - 1]! > seconds) break;
  }

  return {
    style: input.style,
    width: input.width,
    height: input.height,
    fps,
    seconds,
    name: input.name,
    edition: `${1 + (seedOf(press.id, press.seed) % 29)}/30`,
    songs,
    plates: plates.map((x, i) => ({ ink: inkAt(x.ink).hex, level: levels[i]! })),
    press: {
      id: press.id,
      seed: press.seed,
      layout: press.layout,
      angle: press.angle,
      groups: plates.map((g) => ({
        id: g.id,
        ink: inkAt(g.ink).hex,
        cover: g.cover ? base64(g.cover) : "",
        lanes: g.lanes.map((l) => ({ kind: l.kind, energy: Array.from(l.energy, round) })),
      })),
    },
    sections,
    lines: linesIn(playing, input.words, (track) => plateOf(track.group.id, trackHex(track.group, track.track)), toClip, seconds),
    kicks,
    bass,
    bars: marks,
  };
}

const levelOf = (levels: number[][], at: number): number => Math.max(0, ...levels.map((l) => l[Math.max(0, Math.round(at * LEVEL_HZ))] ?? 0));

/** The sung lines of the stretch, word by word in clip time, one voice at a time. */
function linesIn(playing: Voiced[], words: ClipInput["words"], plate: (p: Placed) => number, toClip: (bar: number) => number, seconds: number): ClipLine[] {
  const found: (ClipLine & { rank: number })[] = [];
  for (const v of playing) {
    const sung = words[v.placed.track.path];
    if (!sung?.length || !v.grid.bpm) continue;
    // a whole mix says the same words as its own vocal stem
    const rank = v.placed.track.role === "lead-vocal" ? 0 : v.placed.track.role === "backing-vocal" ? 2 : 1;
    const offset = v.placed.track.offsetMs;
    const clip = (ms: number) => printBarsOf(v.block, msBar(v.grid, ms - offset), v.f, v.study?.bars ?? 0);
    let next = 0;
    for (const line of linesOf(sung, v.grid, offset)) {
      // linesOf keeps the words in order: take them until they spell the line
      let end = next + 1;
      while (end < sung.length && sung.slice(next, end).map((w) => w.text).join(" ").length < line.text.length) end++;
      const mine = sung.slice(next, (next = end));
      // a loop sings its line again each time round
      const passes: ClipLine["words"][] = [];
      for (const w of mine) {
        clip(w.startMs).forEach((bar, k) => {
          const at = toClip(bar);
          const end = at + Math.max(0.08, toClip(bar + ((msBar(v.grid, w.endMs) - msBar(v.grid, w.startMs)) * v.f) / (v.block.speed || 1)) - at);
          // a phrase cut by the clip's first frame is still shown whole
          if (at >= -LEAD && at < seconds - 0.1) (passes[k] ??= []).push({ at: round(Math.max(0, at)), end: round(Math.max(0, end)), text: w.text.trim() });
        });
      }
      for (const pass of passes) {
        const said = pass?.filter((w) => w.text);
        // only what is still being sung once the clip has started
        if (!said?.length || said.length * 2 < mine.length || said[said.length - 1]!.end <= 0.2) continue;
        found.push({ at: said[0]!.at, end: said[said.length - 1]!.end, words: said, plate: plate(v.placed), rank });
      }
    }
  }
  const out: ClipLine[] = [];
  for (const { rank: _rank, ...line } of found.sort((a, b) => a.rank - b.rank || a.at - b.at)) {
    if (!out.some((o) => Math.min(o.end, line.end) - Math.max(o.at, line.at) > 0.25)) out.push(line);
  }
  return out.sort((a, b) => a.at - b.at);
}
