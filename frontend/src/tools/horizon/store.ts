/**
 * What the Horizon window shows. Edits go through `edit` so every one can be
 * undone; a drag is one step (`begin` … `end`). Sound, jobs and saving live in
 * session.ts, which watches this.
 */
import { create } from "zustand";
import type { SoundBody } from "@bindings/modules/arrangework/models";
import type { Join } from "@bindings/modules/horizon/crossings/models";
import type { Dealt } from "@bindings/modules/horizon/dares/models";
import type { Branch } from "./forks/source";
import { emptyDoc, type Doc } from "./model";

export const HISTORY = 200;
export const SOUND_OFF_KEY = "toolbox.horizon.soundOff";

export interface Selection {
  part: string;
  block: string | null;
}

export interface View {
  from: number;
  to: number;
}

export interface Arriving {
  path: string;
  /** 0..1 */
  progress: number;
  jobId: string;
}

export interface Forking {
  atBar: number;
  kind: "forks" | "endings";
  seed: number;
  /** null = being painted. */
  branches: Branch[] | null;
}

export interface DealtDare {
  card: Dealt;
  /** The document it made: taking it back is only offered while it is still the one on screen. */
  made: Doc | null;
  kept: boolean;
}

export interface FileResult {
  path: string;
  outputId: string;
  label: string;
}

export interface HorizonState {
  /** "" = not saved yet. */
  projectId: string;
  name: string;
  doc: Doc;
  past: Doc[];
  future: Doc[];
  base: Doc | null;

  ready: boolean;
  sel: Selection | null;
  /** The part whose effect rack is open, or null. */
  chainFor: string | null;
  solo: string[];
  view: View;
  blueprint: boolean;
  /** What a drag on the sky does: walk/pan, or draw a new horizon. */
  redraw: boolean;
  bloomPen: boolean;
  soundOff: boolean;
  playing: boolean;
  /** At the end, going round the last bars. */
  looping: boolean;
  /** The bar being heard (≈ 10 times a second; the picture reads the engine itself). */
  bar: number;
  needsTouch: boolean;
  bodies: Record<string, SoundBody | undefined>;
  arriving: Arriving[];
  /** When a new horizon started rising (performance.now), or null. */
  grewAt: number | null;
  growing: boolean;
  notes: string[];
  problem: string;
  overlay: "pieces" | "export" | null;
  /** The songs of a folder, to pick one from. */
  choosing: { name: string; paths: string[] }[] | null;
  results: FileResult[];
  jobs: string[];
  /** Where the path is splitting, or null. */
  forking: Forking | null;
  /** The dare on the table. */
  dare: DealtDare | null;
  /** Places where neighbours don't belong together. */
  joins: Join[];
  /** The crossing slip that is open, by bar. */
  crossingAt: number | null;
  ghostsOpen: boolean;
  askOpen: boolean;
  /** "This turns a lot: stay longer?" (once a piece). */
  lingerOffer: boolean;
  /** One line for a thing that just happened for the first time, then gone. */
  moment: string;
  /** A new stretch is drying from this bar on (with grewAt). */
  grewFrom: number;

  edit(f: (d: Doc) => Doc): void;
  begin(): void;
  end(): void;
  cancel(): void;
  undo(): void;
  redo(): void;
  open(projectId: string, name: string, doc: Doc): void;
  select(sel: Selection | null): void;
  set(p: Partial<HorizonState>): void;
}

const readSoundOff = (): boolean => {
  try {
    return localStorage.getItem(SOUND_OFF_KEY) === "1";
  } catch {
    return false;
  }
};

export function firstState() {
  return {
    projectId: "",
    name: "Untitled scroll",
    doc: emptyDoc(),
    past: [] as Doc[],
    future: [] as Doc[],
    base: null,
    ready: false,
    sel: null,
    chainFor: null as string | null,
    solo: [] as string[],
    view: { from: -0.5, to: 128.5 },
    blueprint: false,
    redraw: false,
    bloomPen: false,
    soundOff: readSoundOff(),
    playing: false,
    looping: false,
    bar: 0,
    needsTouch: false,
    bodies: {},
    arriving: [] as Arriving[],
    grewAt: null,
    growing: false,
    notes: [] as string[],
    problem: "",
    overlay: null,
    choosing: null,
    results: [] as FileResult[],
    jobs: [] as string[],
    forking: null,
    dare: null,
    joins: [] as Join[],
    crossingAt: null,
    ghostsOpen: false,
    askOpen: false,
    lingerOffer: false,
    moment: "",
    grewFrom: 0,
  };
}

const push = (past: Doc[], d: Doc) => [...past.slice(-HISTORY + 1), d];

export const useHorizon = create<HorizonState>((set, get) => ({
  ...firstState(),
  edit(f) {
    const { doc, base, past } = get();
    const next = f(doc);
    if (next === doc) return;
    set(base ? { doc: next } : { doc: next, past: push(past, doc), future: [] });
  },
  begin() {
    if (!get().base) set({ base: get().doc });
  },
  end() {
    const { base, doc, past } = get();
    if (!base) return;
    set(base === doc ? { base: null } : { base: null, past: push(past, base), future: [] });
  },
  cancel() {
    const { base } = get();
    if (base) set({ doc: base, base: null });
  },
  undo() {
    get().end();
    const { past, future, doc } = get();
    const prev = past[past.length - 1];
    if (prev) set({ doc: prev, past: past.slice(0, -1), future: [doc, ...future] });
  },
  redo() {
    const { past, future, doc } = get();
    const next = future[0];
    if (next) set({ doc: next, past: push(past, doc), future: future.slice(1) });
  },
  open(projectId, name, doc) {
    set({ projectId, name, doc, past: [], future: [], base: null, sel: null, chainFor: null, solo: [], redraw: false, bloomPen: false, grewAt: null, growing: false, notes: [], problem: "", results: [], bar: 0, looping: false, ready: true, forking: null, dare: null, joins: [], crossingAt: null, ghostsOpen: false, askOpen: false, lingerOffer: false, moment: "", grewFrom: 0 });
  },
  select(sel) {
    set({ sel, ...(sel ? {} : { bloomPen: false }) });
  },
  set(p) {
    if (p.soundOff !== undefined) {
      try {
        localStorage.setItem(SOUND_OFF_KEY, p.soundOff ? "1" : "0");
      } catch {
        // private mode: it lasts as long as the window
      }
    }
    set(p);
  },
}));
