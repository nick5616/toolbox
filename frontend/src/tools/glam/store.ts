/**
 * Glam's state (SPEC §7): the photos, each one's document (its looks, Amount and face pick) with its own undo
 * history, what was found in each photo, the rail's collection, favourites, recent looks, saved looks and Mix's
 * rolls. Jobs and results are followed through `useJobs`; only their ids live here.
 */
import { create } from "zustand";
import { builtInLook } from "@/glam/looks";
import type { FaceData, FacePick, GlamLook, CollectionId, Mood } from "@/glam/types";
import type { Format } from "./exports";
import {
  NO_HISTORY,
  addToStack,
  applyLook,
  emptyDoc,
  moveInStack,
  pushHistory,
  redoHistory,
  removeFromStack,
  resetEdit,
  sameLookAs,
  seedFor,
  topLook,
  tweak,
  undoHistory,
  withAmount,
  withPick,
  type History,
  type PhotoDoc,
} from "./doc";

export const MODULE_ID = "glam";
export const FALLBACK_EXTS = ["jpg", "jpeg", "png", "webp", "heic", "heif", "bmp", "tif", "tiff"];
export const RECENT_MAX = 24;
export const MIX_KEEP = 18;

/** The rail's choices: a collection, or one of the personal lists. */
export type RailId = CollectionId | "favourites" | "recent" | "mix" | "mine";

export interface PhotoMedia {
  phase: "loading" | "finding" | "ready" | "error";
  /** 0..1 while finding faces. */
  progress: number;
  error: string;
  errorHint: string;
  /** Blob URLs of the staged copy at ≤ 1600 px (the Stage) and ≤ 512 px (thumbnails). */
  previewUrl: string;
  thumbUrl: string;
  /** parts.png ("" until the faces are found). */
  partsUrl: string;
  w: number;
  h: number;
  /** The photo's date, for a frame's {date}. */
  date: string;
  faces: FaceData | null;
  /** Bumps whenever the faces change (thumbnail cache keys). */
  facesVersion: number;
  /** The face models aren't installed. */
  needsModels: boolean;
}

export const NEW_MEDIA: PhotoMedia = {
  phase: "loading", progress: 0, error: "", errorHint: "", previewUrl: "", thumbUrl: "", partsUrl: "", w: 0, h: 0, date: "",
  faces: null, facesVersion: 0, needsModels: false,
};

/** A saved look (Mine), parsed. */
export interface MineLook {
  id: string;
  name: string;
  look: GlamLook;
  createdMs: number;
}

/** What a started job is, so its result can be shown. */
export interface Started {
  jobId: string;
  label: string;
}

interface GlamState {
  photos: string[];
  selected: string;
  docs: Record<string, PhotoDoc>;
  history: Record<string, History>;
  media: Record<string, PhotoMedia>;
  rail: RailId;
  favourites: string[];
  recent: string[];
  mine: MineLook[];
  /** Mix's rolls, newest first (session only). */
  mixed: GlamLook[];
  mixWild: number;
  compare: boolean;
  /** The file format Save uses. */
  format: Format;
  /** Jobs this session started, newest first. */
  started: Started[];
  /** The last finished export the bar shows. */
  last: { path: string; outputId: string; jobId: string; label: string } | null;

  addPhotos: (paths: string[]) => void;
  removePhoto: (path: string) => void;
  select: (path: string) => void;
  clearPhotos: () => void;
  setRail: (rail: RailId) => void;
  setCompare: (on: boolean) => void;
  setFormat: (f: Format) => void;

  /** Replace a photo's document, keeping undo (a key coalesces rapid changes, e.g. a slider drag). */
  commit: (path: string, next: PhotoDoc, key?: string) => void;
  chooseLook: (look: GlamLook) => void;
  stackLook: (look: GlamLook) => void;
  unstack: (index: number) => void;
  reorderStack: (from: number, to: number) => void;
  setAmount: (amount: number) => void;
  setPick: (pick: FacePick) => void;
  edit: (fn: (look: GlamLook) => GlamLook, key?: string) => void;
  reset: () => void;
  undo: () => void;
  redo: () => void;
  sameForAll: () => void;

  toggleFavourite: (id: string) => void;
  noteRecent: (id: string) => void;
  setMine: (mine: MineLook[]) => void;
  pushMix: (look: GlamLook) => void;
  setMixWild: (w: number) => void;
  restore: (v: { favourites?: string[]; recent?: string[]; rail?: RailId; mixWild?: number }) => void;

  setMedia: (path: string, m: Partial<PhotoMedia>) => void;
  patchMedia: (path: string, m: Partial<PhotoMedia>) => void;
  dropMedia: (path: string) => void;
  setFaces: (path: string, faces: FaceData | null) => void;
  setFaceMood: (path: string, face: number, mood: string, on: boolean | null) => void;

  addStarted: (s: Started) => void;
  setLast: (l: GlamState["last"]) => void;
}

let lastKey = "";
let lastAt = 0;
const COALESCE_MS = 700;

export const useGlam = create<GlamState>((set, get) => ({
  photos: [],
  selected: "",
  docs: {},
  history: {},
  media: {},
  rail: "natural",
  favourites: [],
  recent: [],
  mine: [],
  mixed: [],
  mixWild: 0.5,
  compare: false,
  format: "same",
  started: [],
  last: null,

  addPhotos: (paths) =>
    set((s) => {
      const fresh = paths.filter((p, i) => p && !s.photos.includes(p) && paths.indexOf(p) === i);
      if (fresh.length === 0) return s;
      // Each photo keeps its own look until the user says "Same look for all".
      const docs = { ...s.docs };
      for (const p of fresh) docs[p] = emptyDoc(seedFor(p));
      return { photos: [...s.photos, ...fresh], docs, selected: fresh[0] as string };
    }),
  removePhoto: (path) =>
    set((s) => {
      const photos = s.photos.filter((p) => p !== path);
      const docs = { ...s.docs };
      const history = { ...s.history };
      const media = { ...s.media };
      delete docs[path];
      delete history[path];
      delete media[path];
      const selected = s.selected === path ? (photos[Math.min(s.photos.indexOf(path), photos.length - 1)] ?? "") : s.selected;
      return { photos, docs, history, media, selected };
    }),
  select: (path) => set((s) => (s.photos.includes(path) ? { selected: path } : s)),
  clearPhotos: () => set({ photos: [], selected: "", docs: {}, history: {}, media: {} }),
  setRail: (rail) => set({ rail }),
  setFormat: (format) => set({ format }),
  setCompare: (compare) => set((s) => (s.compare === compare ? s : { compare })),

  commit: (path, next, key) =>
    set((s) => {
      const prev = s.docs[path];
      if (!prev || prev === next) return s;
      const now = Date.now();
      const same = !!key && key === lastKey && now - lastAt < COALESCE_MS;
      lastKey = key ?? "";
      lastAt = now;
      const h = s.history[path] ?? NO_HISTORY;
      return { docs: { ...s.docs, [path]: next }, history: { ...s.history, [path]: same ? { ...h, future: [] } : pushHistory(h, prev) } };
    }),
  chooseLook: (look) => {
    const { selected, docs } = get();
    const d = docs[selected];
    if (!d) return;
    get().commit(selected, applyLook(d, look));
    if (look.collection !== "mine" || get().mine.some((m) => m.id === look.id)) get().noteRecent(look.id);
  },
  stackLook: (look) => {
    const { selected, docs } = get();
    const d = docs[selected];
    if (!d) return;
    get().commit(selected, d.stack.length === 0 ? applyLook(d, look) : addToStack(d, look));
  },
  unstack: (index) => {
    const { selected, docs } = get();
    const d = docs[selected];
    if (d) get().commit(selected, removeFromStack(d, index));
  },
  reorderStack: (from, to) => {
    const { selected, docs } = get();
    const d = docs[selected];
    if (d) get().commit(selected, moveInStack(d, from, to));
  },
  setAmount: (amount) => {
    const { selected, docs } = get();
    const d = docs[selected];
    if (d) get().commit(selected, withAmount(d, amount), "amount");
  },
  setPick: (pick) => {
    const { selected, docs } = get();
    const d = docs[selected];
    if (d) get().commit(selected, withPick(d, pick));
  },
  edit: (fn, key) => {
    const { selected, docs } = get();
    const d = docs[selected];
    if (d) get().commit(selected, tweak(d, fn), key);
  },
  reset: () => {
    const { selected, docs } = get();
    const d = docs[selected];
    if (d) get().commit(selected, resetEdit(d));
  },
  undo: () =>
    set((s) => {
      const d = s.docs[s.selected];
      const r = d ? undoHistory(s.history[s.selected] ?? NO_HISTORY, d) : null;
      if (!r) return s;
      lastKey = "";
      return { docs: { ...s.docs, [s.selected]: r.doc }, history: { ...s.history, [s.selected]: r.history } };
    }),
  redo: () =>
    set((s) => {
      const d = s.docs[s.selected];
      const r = d ? redoHistory(s.history[s.selected] ?? NO_HISTORY, d) : null;
      if (!r) return s;
      lastKey = "";
      return { docs: { ...s.docs, [s.selected]: r.doc }, history: { ...s.history, [s.selected]: r.history } };
    }),
  sameForAll: () => {
    const { selected, docs, photos } = get();
    const from = docs[selected];
    if (!from) return;
    for (const p of photos) {
      const d = docs[p];
      if (p !== selected && d) get().commit(p, sameLookAs(from, d));
    }
  },

  toggleFavourite: (id) => set((s) => ({ favourites: s.favourites.includes(id) ? s.favourites.filter((f) => f !== id) : [id, ...s.favourites] })),
  noteRecent: (id) => set((s) => ({ recent: [id, ...s.recent.filter((r) => r !== id)].slice(0, RECENT_MAX) })),
  setMine: (mine) => set({ mine }),
  pushMix: (look) => set((s) => ({ mixed: [look, ...s.mixed].slice(0, MIX_KEEP) })),
  setMixWild: (mixWild) => set({ mixWild }),
  restore: (v) =>
    set((s) => ({
      favourites: v.favourites ?? s.favourites,
      recent: v.recent ?? s.recent,
      rail: v.rail ?? s.rail,
      mixWild: v.mixWild ?? s.mixWild,
    })),

  setMedia: (path, m) => set((s) => ({ media: { ...s.media, [path]: { ...NEW_MEDIA, ...m } } })),
  patchMedia: (path, m) =>
    set((s) => {
      const cur = s.media[path];
      return cur ? { media: { ...s.media, [path]: { ...cur, ...m } } } : s;
    }),
  dropMedia: (path) =>
    set((s) => {
      const media = { ...s.media };
      delete media[path];
      return { media };
    }),
  setFaces: (path, faces) =>
    set((s) => {
      const cur = s.media[path];
      if (!cur) return s;
      return { media: { ...s.media, [path]: { ...cur, phase: "ready", progress: 1, faces, facesVersion: cur.facesVersion + 1 } } };
    }),
  setFaceMood: (path, face, mood, on) =>
    set((s) => {
      const cur = s.media[path];
      if (!cur?.faces) return s;
      const faces = cur.faces.faces.map((f, i) => {
        if (i !== face) return f;
        const moods = { ...f.moods } as Partial<Record<Mood, boolean>>;
        if (on === null) delete moods[mood as Mood];
        else moods[mood as Mood] = on;
        return { ...f, moods };
      });
      return { media: { ...s.media, [path]: { ...cur, faces: { ...cur.faces, faces }, facesVersion: cur.facesVersion + 1 } } };
    }),

  addStarted: (st) => set((s) => ({ started: [st, ...s.started].slice(0, 40) })),
  setLast: (last) => set({ last }),
}));

export function resetGlam(): void {
  lastKey = "";
  lastAt = 0;
  useGlam.setState(
    {
      photos: [], selected: "", docs: {}, history: {}, media: {}, rail: "natural", favourites: [], recent: [], mine: [], mixed: [],
      mixWild: 0.5, compare: false, format: "same", started: [], last: null,
    },
  );
}

export const baseName = (p: string): string => p.split(/[\\/]+/).filter(Boolean).pop() ?? p;

/** A look by id: a built-in, or one of Mine. */
export function lookById(id: string, mine: readonly MineLook[] = useGlam.getState().mine): GlamLook | undefined {
  return builtInLook(id) ?? mine.find((m) => m.id === id)?.look;
}

export { topLook };
