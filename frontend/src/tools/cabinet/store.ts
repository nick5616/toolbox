/** What the Cabinet window shows and remembers. The sound itself lives in session.ts. */
import { create } from "zustand";
import { EFFECTS, effect } from "@/blocks/cabinet/registry";
import { fullParams } from "@/blocks/cabinet/params";
import type { FileSource, Slot, Source } from "./plan";

export const MAX_SLOTS = 8;

export interface Memory {
  preset: string;
  params: Record<string, number>;
  seed: number;
}

/** A result row: a recording or a finished "through the cabinet" file. */
export interface Result {
  path: string;
  outputId: string;
  label: string;
}

export interface Remembered {
  source: Source;
  slots: Slot[];
  active: string;
  /** Each effect as you last left it. */
  memory: Record<string, Memory>;
  plain: boolean;
  tail: number;
  results: Result[];
}

export interface CabinetState extends Remembered {
  playing: boolean;
  /** Sound is waiting for a first touch. */
  needsTouch: boolean;
  /** Reading or computing a source. */
  busy: string;
  /** Seconds of the take so far; null = not recording. */
  recording: number | null;
  jobs: string[];
  problem: string;
  /** Goes up each time a file has been read, so its overview is drawn again. */
  read: number;
}

let slotCount = 0;
export const slotId = () => `s${Date.now().toString(36)}${(slotCount++).toString(36)}`;

export function newSlot(effectId: string, from?: Memory): Slot {
  const def = effect(effectId) ?? EFFECTS[0]!;
  const preset = def.presets[0];
  const m = from ?? { preset: preset?.id ?? "", params: preset?.params ?? {}, seed: preset?.seed ?? 1 };
  return { id: slotId(), effect: def.id, preset: m.preset, params: fullParams(def.dsp.params, m.params), seed: m.seed, off: false };
}

export function firstState(): CabinetState {
  const slot = newSlot(EFFECTS[0]?.id ?? "");
  return {
    source: { file: null, loop: null, recent: [] },
    slots: [slot],
    active: slot.id,
    memory: {},
    plain: false,
    tail: 6,
    results: [],
    playing: false,
    needsTouch: false,
    busy: "",
    recording: null,
    jobs: [],
    problem: "",
    read: 0,
  };
}

export const useCabinet = create<CabinetState>(() => firstState());

export const remembered = (s: CabinetState): Remembered => ({
  source: s.source,
  slots: s.slots,
  active: s.active,
  memory: s.memory,
  plain: s.plain,
  tail: s.tail,
  results: s.results,
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const numbers = (v: unknown): Record<string, number> => Object.fromEntries(Object.entries(isRecord(v) ? v : {}).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])));

/** Turns saved JSON back into state, dropping whatever no longer makes sense. */
export function restore(json: string): Partial<Remembered> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return {};
  }
  if (!isRecord(raw)) return {};
  const out: Partial<Remembered> = {};
  if (Array.isArray(raw.slots)) {
    const slots = raw.slots.flatMap((s: unknown): Slot[] => {
      if (!isRecord(s) || typeof s.effect !== "string" || !effect(s.effect)) return [];
      const slot = newSlot(s.effect, { preset: String(s.preset ?? ""), params: numbers(s.params), seed: Number(s.seed) || 1 });
      return [{ ...slot, id: typeof s.id === "string" ? s.id : slot.id, off: s.off === true }];
    });
    if (slots.length) {
      out.slots = slots.slice(0, MAX_SLOTS);
      out.active = out.slots.some((s) => s.id === raw.active) ? (raw.active as string) : out.slots[0]!.id;
    }
  }
  if (isRecord(raw.source)) {
    const src = raw.source;
    const f = isRecord(src.file) && typeof src.file.path === "string" ? (src.file as unknown as FileSource) : null;
    const loop = Array.isArray(src.loop) && typeof src.loop[0] === "number" && typeof src.loop[1] === "number" && src.loop[1] > src.loop[0] ? ([src.loop[0], src.loop[1]] as [number, number]) : null;
    const recent = (Array.isArray(src.recent) ? src.recent : []).filter((p): p is string => typeof p === "string").slice(0, 8);
    out.source = { file: f, loop: f ? loop : null, recent };
  }
  if (isRecord(raw.memory))
    out.memory = Object.fromEntries(Object.entries(raw.memory).flatMap(([k, m]) => (isRecord(m) ? [[k, { preset: String(m.preset ?? ""), params: numbers(m.params), seed: Number(m.seed) || 1 }]] : [])));
  if (typeof raw.plain === "boolean") out.plain = raw.plain;
  if (typeof raw.tail === "number") out.tail = Math.max(0, Math.min(30, raw.tail));
  if (Array.isArray(raw.results)) out.results = raw.results.filter((r): r is Result => isRecord(r) && typeof r.path === "string" && typeof r.outputId === "string" && typeof r.label === "string").slice(0, 6);
  return out;
}
