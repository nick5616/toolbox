/**
 * The piece as the ink renderer wants it. Everything painted comes from the
 * sounds' bodies and what the blocks do with them: nothing is decoration.
 */
import type { InkBlock, InkCover, InkGhost, InkPart, InkPath, InkRole, InkScene, InkStage } from "@/blocks/looks/ink";
import type { Arrange } from "@/lib/api";
import { activePath, blocksOf, DIAL_BLOOM, DIAL_STAGES, gathering, songBars, valueAt, type Block, type Doc, type Part } from "./model";

export const PER_BAR = 4;
export type Bodies = Record<string, Arrange.Body | undefined>;

export interface SceneOptions {
  /** File path -> its song's cover (see art.ts). */
  art?: Readonly<Record<string, InkCover>>;
  /** 0..1 while the land is rising; undefined = dry. */
  growing?: number;
  /** Only what starts at or after this bar is wet; the rest has dried. */
  growingFrom?: number;
  solo?: readonly string[];
  /** A stretch being dragged, drawn where its weight has got to. */
  held?: { id: string; bar: number; bars: number } | null;
}

const INK_ROLE: Record<string, InkRole> = {
  drums: "reeds",
  "lead-vocal": "thread",
  "backing-vocal": "thread",
  texture: "mist",
  fx: "birds",
  "one-shot": "stones",
};

export const inkRole = (role: string): InkRole => INK_ROLE[role] ?? "range";

/** The part an ink id stands for ("~shine" is the bright layer of a bed). */
export const partOfInk = (id: string): string => id.split("~")[0] ?? id;

const sample = (a: number[] | null | undefined, f: number, none: number): number => {
  if (!a?.length) return none;
  const x = Math.max(0, Math.min(a.length - 1, f * a.length - 0.5));
  const i = Math.floor(x);
  const t = x - i;
  return (a[i] ?? none) * (1 - t) + (a[Math.min(a.length - 1, i + 1)] ?? none) * t;
};

/** Onsets per slice of the file, 0..1. */
function onsetDensity(body: Arrange.Body, slices: number): number[] {
  const out = new Array<number>(slices).fill(0);
  for (const ms of body.onsets ?? []) {
    const i = Math.floor((ms / Math.max(1, body.durationMs)) * slices);
    if (i >= 0 && i < slices) out[i] = (out[i] ?? 0) + 1;
  }
  const top = Math.max(1, ...out);
  return out.map((v) => v / top);
}

/** Where in its file a part is reading at a song bar, 0..1. */
export function fileAt(part: Part, block: Block | null, bar: number): number {
  if (!block) return part.bars > 0 ? (((bar % part.bars) + part.bars) % part.bars) / part.bars : 0;
  const into = bar - block.bar;
  if (part.bars <= 0) return Math.max(0, Math.min(1, into / Math.max(0.25, block.bars)));
  const span = Math.max(0.25, part.bars - block.offset);
  const pos = block.loop ? ((into % span) + span) % span : Math.max(0, Math.min(span, into));
  return Math.min(1, (block.offset + (block.reverse ? span - pos : pos)) / part.bars);
}

const gainLin = (db: number) => Math.pow(10, Math.max(-48, db) / 40); // gentler than the ear: the picture keeps its quiet hills

function curves(part: Part, body: Arrange.Body | undefined, blocks: Block[], n: number) {
  const energy = new Float32Array(n);
  const brightness = new Float32Array(n);
  const density = new Float32Array(n);
  const pitch = new Float32Array(n).fill(-1);
  const dens = body ? onsetDensity(body, 64) : [];
  let b = 0;
  for (let i = 0; i < n; i++) {
    const bar = (i + 0.5) / PER_BAR;
    while (b < blocks.length - 1 && bar >= (blocks[b] as Block).bar + (blocks[b] as Block).bars) b++;
    const block = blocks[b];
    const covers = block && bar >= block.bar && bar < block.bar + block.bars ? block : null;
    const f = fileAt(part, covers, bar);
    const env = body ? sample(body.envelope, f, 0) : 0.55;
    const gain = gainLin(part.gainDb + (covers ? covers.gainDb + valueAt(covers.gain, bar - covers.bar, 0) : 0));
    let fade = 1;
    if (covers) {
      const into = bar - covers.bar;
      if (covers.fadeIn > 0 && into < covers.fadeIn) fade = into / covers.fadeIn;
      if (covers.fadeOut > 0 && covers.bars - into < covers.fadeOut) fade = (covers.bars - into) / covers.fadeOut;
    }
    energy[i] = env > 0.02 ? Math.min(1.1, (0.3 + 0.7 * Math.pow(env, 0.8)) * gain * fade) : 0;
    brightness[i] = body ? sample(body.brightness, f, 0.5) : 0.5;
    density[i] = body ? sample(dens, f, 0.4) : 0.4;
    const p = body ? sample(body.pitch, f, -1) : -1;
    pitch[i] = p < 0 ? -1 : p;
  }
  return { energy, brightness, density, pitch };
}

/** A block as painted stretches, split where the dial crosses a stage. */
export function inkBlocks(part: string, b: Block, drying: number | undefined): InkBlock[] {
  const make = (k: number, from: number, to: number, stage: InkStage): InkBlock => ({ id: `${b.id}#${k}`, part, bar: b.bar + from, bars: to - from, stage, ...(drying === undefined ? {} : { drying }) });
  if (b.stage) return [make(0, 0, b.bars, b.stage as InkStage)];
  if (!b.bloom.length) return [make(0, 0, b.bars, "bloom")];
  const out: InkBlock[] = [];
  const stageAt = (x: number): InkStage => DIAL_STAGES[Math.round(Math.max(0, Math.min(4, valueAt(b.bloom, x, DIAL_BLOOM))))] as InkStage;
  let from = 0;
  let cur = stageAt(0.5);
  for (let x = 1; x < b.bars; x++) {
    const s = stageAt(x + 0.5);
    if (s !== cur) {
      out.push(make(out.length, from, x, cur));
      from = x;
      cur = s;
    }
  }
  out.push(make(out.length, from, b.bars, cur));
  return out;
}

function trails(d: Doc, bars: number): InkPath[] {
  return d.paths
    .filter((p) => p.id !== d.activeId && p.blocks.length > 0)
    .slice(-4)
    .map((p, i) => {
      const count = (a: number, b: number) => p.blocks.filter((x) => !x.muted && x.bar < b && x.bar + x.bars > a).length;
      const len = p.bars || bars;
      return { id: p.id, atBar: p.atBar || Math.round(len * (0.18 + 0.17 * i)), bars: len * 0.55, rise: Math.max(-1, Math.min(1, (count(len * 0.6, len) - count(0, len * 0.4)) / 3 + (i % 2 ? -0.35 : 0.35))) };
    });
}

export function inkScene(d: Doc, bodies: Bodies, o: SceneOptions = {}): InkScene {
  const bars = songBars(d);
  const n = Math.max(1, Math.ceil(bars * PER_BAR));
  let all = blocksOf(d);
  if (o.held) {
    const h = o.held;
    all = all.map((b) => (b.id === h.id ? { ...b, bar: h.bar, bars: h.bars } : b));
  }
  const solo = o.solo ?? [];
  const parts: InkPart[] = [];
  const blocks: InkBlock[] = [];
  const bed = d.parts.find((p) => p.role === "music" || p.role === "instrumental" || p.role === "full-mix");
  const ranges = d.parts.filter((p) => inkRole(p.role) === "range").length;
  for (const p of d.parts) {
    if (solo.length && !solo.includes(p.id)) continue;
    const own = all.filter((b) => b.source === p.id && !b.muted).sort((a, b) => a.bar - b.bar);
    if (!own.length) continue; // silent things aren't in the picture
    const role = inkRole(p.role);
    const c = curves(p, bodies[p.path], own, n);
    const hits = role === "birds" || role === "stones" ? own.flatMap((b) => (p.bars > 0 ? Array.from({ length: Math.ceil(b.bars / Math.max(1, p.bars)) }, (_, i) => ({ bar: b.bar + i * p.bars, strength: 0.8 })) : [{ bar: b.bar, strength: 0.9 }])) : undefined;
    const cover = o.art?.[p.path];
    const part: InkPart = { id: p.id, name: p.name, role, pigment: p.color, perBar: PER_BAR, ...c, ...(hits ? { hits } : {}), ...(cover ? { cover } : {}) };
    const layers: InkPart[] = [part];
    // A lone bed is painted twice: how bright it is (far) and how loud (near).
    if (p === bed && ranges < 3) {
      layers.unshift({ ...part, id: `${p.id}~shine`, pigment: p.color === 0 ? 3 : 0, energy: Float32Array.from(c.energy, (e, i) => Math.min(1, e * (0.3 + 1.2 * (c.brightness[i] as number)))), brightness: c.brightness.map(() => 0.95) });
      part.brightness = c.brightness.map(() => 0.5);
    }
    for (const layer of layers) {
      parts.push(layer);
      for (const b of own) {
        const wetFrom = o.growingFrom ?? 0;
        const drying = o.growing === undefined || b.bar < wetFrom ? undefined : Math.max(0, Math.min(1, o.growing * 1.7 - ((b.bar - wetFrom) / Math.max(1, bars - wetFrom)) * 0.7));
        blocks.push(...inkBlocks(layer.id, b, drying !== undefined && drying >= 1 ? undefined : drying));
      }
    }
  }
  const scene: InkScene = { bars, parts, blocks, seed: Number(d.seed % 100000) || 1, paths: trails(d, bars) };
  if (d.pin && d.pin.bar >= 0 && d.pin.bar < bars) scene.pin = { bar: d.pin.bar + (d.pin.bars || 8) / 2 };
  if (!gathering(d)) {
    // A sketch with nothing under it yet: your line, traced faintly as land.
    if (!parts.length) {
      const ghost: InkGhost = { name: "", energy: Float32Array.from({ length: 256 }, (_, i) => heightAt(d, (i / 255) * bars)), turns: [] };
      scene.ghosts = [ghost];
      scene.horizon = d.horizon.map((p) => ({ bar: p.bar, height: p.height }));
    }
  }
  return scene;
}

export function heightAt(d: Doc, bar: number): number {
  return valueAt(d.horizon.map((p) => ({ at: p.bar, v: p.height })), bar, 0.5);
}

export const lockedIds = (d: Doc): string[] => activePath(d).locked;
