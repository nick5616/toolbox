/**
 * The Color Grader's store (Phase 21 SPEC §E1). One picture or video is open
 * at a time out of a batch list; the look (a `GradeRecipe`), Wildness and the
 * rest of the document live here so the panels (which take no props) and the
 * popped-out preview read the same state. The synchronous actions are bridged
 * to replica windows; everything that calls a service lives in `actions.ts`
 * and only ever runs in the window that hosts the store.
 */
import { create } from "zustand";
import type { GradeMapState, EditSourceState } from "@/lib/api";
import { GRADE_OP_KINDS, type GradeOp, type GradeOpKind, type GradeParam, type GradeRecipe, type Region } from "@/grade/types";
import { colorPiece, emptySpots, MAX_POINTS, MAX_SPOTS, MAX_PIECES, newSpot, objectPiece, type Spot, type SpotPiece, type SpotSet } from "@/grade/spots";
import { surprise, chaosSeed } from "./chaos";
import { addOp, clamp01, emptyRecipe, moveOp, patchOp, patchParam, removeOp, rename } from "./recipe";

export const MODULE_ID = "grade";

export const IMAGE_EXTS = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".tif", ".tiff", ".heic", ".heif", ".bmp"];
export const VIDEO_EXTS = [".mp4", ".m4v", ".mov", ".mkv", ".webm", ".avi", ".ts", ".mts", ".m2ts", ".wmv", ".flv", ".3gp", ".ogv", ".mpg", ".mpeg"];
export const ALL_EXTS = [...IMAGE_EXTS, ...VIDEO_EXTS];

export type InputKind = "image" | "video";
export type GalleryTab = "film" | "bold" | "bonkers" | "mine";
export type OutputFormat = "same" | "jpg" | "png" | "webp";

export function kindOfPath(path: string): InputKind {
  const i = path.lastIndexOf(".");
  const ext = i >= 0 ? path.slice(i).toLowerCase() : "";
  return VIDEO_EXTS.includes(ext) ? "video" : "image";
}

export const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p;

export interface Suggestion {
  name: string;
  why: string;
  recipe: GradeRecipe;
}

export type Busy = "idle" | "busy" | "error";

export type SpotTool = "object" | "color";

/** A short random id ([A-Za-z0-9]{6}) for selections and pieces. */
export function shortId(): string {
  const abc = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}

/** Names for new selections, in order. */
const SPOT_NAMES = ["Selection 1", "Selection 2", "Selection 3"];

export interface BeatState {
  on: boolean;
  /** "" = the video's own audio. */
  song: string;
}

export interface GradeState {
  // ---- inputs ----
  inputs: string[];
  selected: string;
  /** What the open input is (from `EditStudioService.Sources`, once probed). */
  src: EditSourceState | null;
  /** /media URLs by path (a prepared preview picture or stream and its index). */
  urls: Record<string, string>;
  /** The prepare job of the open video. */
  prepareJob: string;
  // ---- the look ----
  recipe: GradeRecipe;
  /** The built-in look's id the recipe came from ("" = custom or saved). */
  lookId: string;
  wild: number;
  // ---- maps ----
  maps: GradeMapState | null;
  mapView: "" | "depth" | "subject" | "people";
  // ---- compare / transport ----
  compare: boolean;
  comparePos: number;
  timeMs: number;
  playing: boolean;
  // ---- gallery ----
  tab: GalleryTab;
  mine: GradeRecipe[];
  suggestions: Suggestion[];
  suggestionsFor: string;
  // ---- vibe, read, chaos ----
  vibeText: string;
  vibe: { phase: Busy; error: string; results: GradeRecipe[] };
  read: { phase: Busy; error: string };
  chaosSeed: number;
  locked: string[];
  // ---- steal ----
  steal: { phase: Busy; error: string; ref: string };
  // ---- export ----
  format: OutputFormat;
  beat: BeatState;
  exporting: boolean;
  // ---- Selective Color (pictures) ----
  /** The open picture's selections (spotsPath = the picture they belong to). */
  spots: SpotSet;
  spotsPath: string;
  /** Bumped by every edit of the selections' pieces or edges (the host saves and redraws them). */
  spotsRev: number;
  spotActive: number;
  selecting: boolean;
  spotTool: SpotTool;
  spotTol: number;
  spotConnected: boolean;
  /** The selections job is running. */
  spotsBusy: boolean;
  spotsError: string;
  /** The component object selection needs ("" = installed). */
  selectMissing: string;

  // ---- actions (bridged) ----
  addInputs(paths: string[]): void;
  removeInput(path: string): void;
  clearInputs(): void;
  select(path: string): void;
  setSource(src: EditSourceState | null): void;
  addUrls(urls: Record<string, string>): void;
  setPrepareJob(id: string): void;
  setRecipe(recipe: GradeRecipe, lookId?: string): void;
  setWild(w: number): void;
  setMaps(m: GradeMapState | null): void;
  setMapView(v: GradeState["mapView"]): void;
  setCompare(on: boolean): void;
  setComparePos(p: number): void;
  setTime(ms: number): void;
  setPlaying(on: boolean): void;
  setTab(t: GalleryTab): void;
  setMine(list: GradeRecipe[]): void;
  setSuggestions(items: Suggestion[], forPath: string): void;
  setVibeText(t: string): void;
  setVibe(v: Partial<GradeState["vibe"]>): void;
  setRead(v: Partial<GradeState["read"]>): void;
  setChaosSeed(n: number): void;
  setSteal(v: Partial<GradeState["steal"]>): void;
  setFormat(f: OutputFormat): void;
  setBeat(b: Partial<BeatState>): void;
  setExporting(on: boolean): void;
  // selections
  setSpots(set: SpotSet, path: string): void;
  setSpotsState(v: { busy?: boolean; error?: string; selectMissing?: string }): void;
  addSpot(): void;
  removeSpot(index: number): void;
  patchSpot(index: number, patch: Partial<Omit<Spot, "id" | "pieces">>): void;
  setSpotActive(index: number): void;
  setSelecting(on: boolean): void;
  setSpotTool(t: SpotTool): void;
  setSpotTol(tol: number): void;
  setSpotConnected(on: boolean): void;
  /** A click on the picture while selecting (x, y: 0..1, y down). Shift grows the last object piece, Alt takes away. */
  spotClick(x: number, y: number, mods: { shift: boolean; alt: boolean }): void;
  removePiece(index: number, pieceId: string): void;
  undoPiece(): void;
  // recipe edits
  renameLook(name: string): void;
  addOp(kind: GradeOpKind): void;
  removeOp(id: string): void;
  moveOp(from: number, to: number): void;
  toggleOp(id: string, on: boolean): void;
  setAmount(id: string, amount: number): void;
  setRegion(id: string, region: Region): void;
  setParam(id: string, key: string, value: GradeParam): void;
  setChaosFlag(id: string, chaos: boolean): void;
  setAnim(id: string, anim: GradeOp["anim"] | null): void;
  addOpFromRecipe(op: GradeOp): void;
  toggleLock(id: string): void;
  surprise(seed?: number, video?: boolean): void;
  again(video?: boolean): void;
}

const NO_STRINGS: string[] = [];

function initial() {
  return {
    inputs: NO_STRINGS,
    selected: "",
    src: null,
    urls: {},
    prepareJob: "",
    recipe: emptyRecipe(),
    lookId: "",
    wild: 0.5,
    maps: null,
    mapView: "" as const,
    compare: false,
    comparePos: 0.5,
    timeMs: 0,
    playing: false,
    tab: "film" as GalleryTab,
    mine: [] as GradeRecipe[],
    suggestions: [] as Suggestion[],
    suggestionsFor: "",
    vibeText: "",
    vibe: { phase: "idle" as Busy, error: "", results: [] as GradeRecipe[] },
    read: { phase: "idle" as Busy, error: "" },
    chaosSeed: 4821,
    locked: NO_STRINGS,
    steal: { phase: "idle" as Busy, error: "", ref: "" },
    format: "same" as OutputFormat,
    beat: { on: false, song: "" },
    exporting: false,
    spots: emptySpots(),
    spotsPath: "",
    spotsRev: 0,
    spotActive: 0,
    selecting: false,
    spotTool: "object" as SpotTool,
    spotTol: 0.25,
    spotConnected: true,
    spotsBusy: false,
    spotsError: "",
    selectMissing: "",
  };
}

/** Resets everything that belongs to one open input (its maps, source, time). */
function perInput() {
  return {
    src: null,
    prepareJob: "",
    maps: null,
    mapView: "" as const,
    timeMs: 0,
    playing: false,
    steal: { phase: "idle" as Busy, error: "", ref: "" },
    spots: emptySpots(),
    spotsPath: "",
    spotActive: 0,
    selecting: false,
    spotsBusy: false,
    spotsError: "",
  };
}

const clampTol = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.25);

/** The set with selection `index` replaced by `f(spot)` (unchanged when there is none). */
function withSpot(set: SpotSet, index: number, f: (s: Spot) => Spot): SpotSet {
  const s = set.spots[index];
  if (!s) return set;
  const spots = set.spots.slice();
  spots[index] = f(s);
  return { ...set, spots };
}

/** Whether a patch changes what the map is made of (edges, "only its own colour"). */
const GEOMETRY_KEYS = new Set(["soft", "limit"]);

const clampTime = (n: number): number => (Number.isFinite(n) ? Math.max(0, n) : 0);

export const useGrade = create<GradeState>((set, get) => {
  const edit = (f: (r: GradeRecipe) => GradeRecipe) => set((s) => ({ recipe: f(s.recipe), lookId: "" }));
  return {
    ...initial(),

    addInputs: (paths) =>
      set((s) => {
        const fresh = [...new Set(paths)].filter((p) => !s.inputs.includes(p));
        if (fresh.length === 0) return s;
        const inputs = [...s.inputs, ...fresh];
        return s.selected ? { inputs } : { inputs, selected: fresh[0] ?? "", ...perInput() };
      }),
    removeInput: (path) =>
      set((s) => {
        const inputs = s.inputs.filter((p) => p !== path);
        if (s.selected !== path) return { inputs };
        return { inputs, selected: inputs[0] ?? "", ...perInput() };
      }),
    clearInputs: () => set({ inputs: NO_STRINGS, selected: "", ...perInput() }),
    select: (path) => set((s) => (s.selected === path || !s.inputs.includes(path) ? s : { selected: path, ...perInput() })),
    setSource: (src) => set({ src }),
    addUrls: (urls) => set((s) => ({ urls: { ...s.urls, ...urls } })),
    setPrepareJob: (id) => set({ prepareJob: id }),
    setRecipe: (recipe, lookId = "") => set({ recipe, lookId }),
    setWild: (w) => set({ wild: clamp01(w) }),
    setMaps: (maps) => set({ maps }),
    setMapView: (mapView) => set({ mapView }),
    setCompare: (compare) => set({ compare }),
    setComparePos: (p) => set({ comparePos: clamp01(p) }),
    setTime: (ms) => set({ timeMs: clampTime(ms) }),
    setPlaying: (playing) => set({ playing }),
    setTab: (tab) => set({ tab }),
    setMine: (mine) => set({ mine }),
    setSuggestions: (suggestions, suggestionsFor) => set({ suggestions, suggestionsFor }),
    setVibeText: (vibeText) => set({ vibeText }),
    setVibe: (v) => set((s) => ({ vibe: { ...s.vibe, ...v } })),
    setRead: (v) => set((s) => ({ read: { ...s.read, ...v } })),
    setChaosSeed: (n) => set({ chaosSeed: chaosSeed(n) }),
    setSteal: (v) => set((s) => ({ steal: { ...s.steal, ...v } })),
    setFormat: (format) => set({ format }),
    setBeat: (b) => set((s) => ({ beat: { ...s.beat, ...b } })),
    setExporting: (exporting) => set({ exporting }),

    setSpots: (spots, spotsPath) =>
      set((s) => ({ spots, spotsPath, spotActive: Math.min(s.spotActive, Math.max(0, spots.spots.length - 1)) })),
    setSpotsState: (v) =>
      set((s) => ({
        spotsBusy: v.busy ?? s.spotsBusy,
        spotsError: v.error ?? s.spotsError,
        selectMissing: v.selectMissing ?? s.selectMissing,
        spotTool: v.selectMissing ? "color" : s.spotTool,
      })),
    addSpot: () =>
      set((s) => {
        if (!s.selected || s.spots.spots.length >= MAX_SPOTS) return s;
        const taken = new Set(s.spots.spots.map((x) => x.name));
        const name = SPOT_NAMES.find((n) => !taken.has(n)) ?? `Selection ${s.spots.spots.length + 1}`;
        const spots = { ...s.spots, spots: [...s.spots.spots, newSpot(shortId(), name)] };
        return { spots, spotsPath: s.selected, spotActive: spots.spots.length - 1, selecting: true, compare: false, spotsRev: s.spotsRev + 1 };
      }),
    removeSpot: (index) =>
      set((s) => {
        if (!s.spots.spots[index]) return s;
        const spots = { ...s.spots, spots: s.spots.spots.filter((_, i) => i !== index), overlays: s.spots.overlays.filter((_, i) => i !== index) };
        return { spots, spotActive: Math.max(0, Math.min(s.spotActive, spots.spots.length - 1)), selecting: s.selecting && spots.spots.length > 0, spotsRev: s.spotsRev + 1 };
      }),
    patchSpot: (index, patch) =>
      set((s) => {
        const spots = withSpot(s.spots, index, (x) => ({ ...x, ...patch }));
        if (spots === s.spots) return s;
        const geometry = Object.keys(patch).some((k) => GEOMETRY_KEYS.has(k));
        return { spots, spotsRev: s.spotsRev + (geometry ? 1 : 0) };
      }),
    setSpotActive: (index) => set((s) => (s.spots.spots[index] ? { spotActive: index } : s)),
    setSelecting: (selecting) => set((s) => (selecting && !s.spots.spots[s.spotActive] ? s : { selecting, compare: selecting ? false : s.compare })),
    setSpotTool: (spotTool) => set((s) => (spotTool === "object" && s.selectMissing ? s : { spotTool })),
    setSpotTol: (tol) => set({ spotTol: clampTol(tol) }),
    setSpotConnected: (spotConnected) => set({ spotConnected }),
    spotClick: (x, y, mods) =>
      set((s) => {
        const spot = s.spots.spots[s.spotActive];
        if (!spot || !s.selecting) return s;
        const px = Math.max(0, Math.min(1, x));
        const py = Math.max(0, Math.min(1, y));
        let pieces: SpotPiece[];
        if (s.spotTool === "object") {
          const last = spot.pieces[spot.pieces.length - 1];
          if ((mods.shift || mods.alt) && last?.kind === "object" && last.points.length < MAX_POINTS) {
            const points = [...last.points, { x: px, y: py, pos: !mods.alt }];
            pieces = [...spot.pieces.slice(0, -1), { ...last, points, mask: "", crop: [] }];
          } else if (mods.alt) {
            return s; // nothing to take away from yet
          } else {
            pieces = [...spot.pieces, objectPiece(shortId(), [{ x: px, y: py, pos: true }])];
          }
        } else {
          pieces = [...spot.pieces, colorPiece(shortId(), px, py, s.spotTol, s.spotConnected, mods.alt)];
        }
        if (pieces.length > MAX_PIECES) return s;
        return { spots: withSpot(s.spots, s.spotActive, (x2) => ({ ...x2, pieces })), spotsRev: s.spotsRev + 1, spotsError: "" };
      }),
    removePiece: (index, pieceId) =>
      set((s) => {
        const spots = withSpot(s.spots, index, (x) => ({ ...x, pieces: x.pieces.filter((p) => p.id !== pieceId) }));
        return spots === s.spots ? s : { spots, spotsRev: s.spotsRev + 1 };
      }),
    undoPiece: () =>
      set((s) => {
        const spot = s.spots.spots[s.spotActive];
        const last = spot?.pieces[spot.pieces.length - 1];
        if (!spot || !last) return s;
        // An object piece with extra clicks loses its last click first.
        const pieces =
          last.kind === "object" && last.points.length > 1
            ? [...spot.pieces.slice(0, -1), { ...last, points: last.points.slice(0, -1), mask: "", crop: [] }]
            : spot.pieces.slice(0, -1);
        return { spots: withSpot(s.spots, s.spotActive, (x) => ({ ...x, pieces })), spotsRev: s.spotsRev + 1 };
      }),

    renameLook: (name) => edit((r) => rename(r, name)),
    addOp: (kind) => {
      if (!(GRADE_OP_KINDS as readonly string[]).includes(kind)) return;
      edit((r) => addOp(r, kind));
    },
    removeOp: (id) => {
      edit((r) => removeOp(r, id));
      set((s) => ({ locked: s.locked.filter((l) => l !== id) }));
    },
    moveOp: (from, to) => edit((r) => moveOp(r, from, to)),
    toggleOp: (id, on) => edit((r) => patchOp(r, id, { on })),
    setAmount: (id, amount) => edit((r) => patchOp(r, id, { amount: clamp01(amount) })),
    setRegion: (id, region) => edit((r) => patchOp(r, id, { region })),
    setParam: (id, key, value) => edit((r) => patchParam(r, id, key, value)),
    setChaosFlag: (id, chaos) => edit((r) => patchOp(r, id, chaos ? { chaos: true } : { chaos: undefined })),
    setAnim: (id, anim) => edit((r) => patchOp(r, id, anim ? { anim } : { anim: undefined })),
    addOpFromRecipe: (op) =>
      edit((r) => {
        if (r.ops.length >= 16) return r;
        const taken = new Set(r.ops.map((o) => o.id));
        const id = taken.has(op.id) ? `${op.id.slice(0, 5)}${taken.size % 10}` : op.id;
        return { ...r, ops: [...r.ops, { ...op, id }] };
      }),
    toggleLock: (id) => set((s) => ({ locked: s.locked.includes(id) ? s.locked.filter((l) => l !== id) : [...s.locked, id] })),
    surprise: (seed, video) => {
      const s = get();
      const n = chaosSeed(seed ?? s.chaosSeed);
      const keep = s.recipe.ops.filter((o) => s.locked.includes(o.id));
      const r = surprise({ seed: n, wild: s.wild, locked: keep, video: video ?? s.src?.info.kind === "video" });
      set({ recipe: r, lookId: "", chaosSeed: n, locked: s.locked.filter((id) => r.ops.some((o) => o.id === id)) });
    },
    again: (video) => get().surprise(chaosSeed(get().chaosSeed + 1), video),
  };
});

/** Resets the store (tests, closing the tool). */
export function resetGrade(): void {
  useGrade.setState({ ...initial() });
}

/** The actions a replica forwards to the host: every argument is JSON. */
export const BRIDGED_ACTIONS = [
  "setRecipe",
  "setWild",
  "setCompare",
  "setComparePos",
  "setTime",
  "setPlaying",
  "setTab",
  "setMapView",
  "setVibeText",
  "setChaosSeed",
  "setFormat",
  "setBeat",
  "addSpot",
  "removeSpot",
  "patchSpot",
  "setSpotActive",
  "setSelecting",
  "setSpotTool",
  "setSpotTol",
  "setSpotConnected",
  "spotClick",
  "removePiece",
  "undoPiece",
  "renameLook",
  "addOp",
  "removeOp",
  "moveOp",
  "toggleOp",
  "setAmount",
  "setRegion",
  "setParam",
  "setChaosFlag",
  "setAnim",
  "toggleLock",
  "surprise",
  "again",
] as const satisfies readonly (keyof GradeState)[];

export type GradeBridgeValues = {
  inputs: string[];
  selected: string;
  src: EditSourceState | null;
  urls: Record<string, string>;
  recipe: GradeRecipe;
  lookId: string;
  wild: number;
  maps: GradeMapState | null;
  mapView: GradeState["mapView"];
  compare: boolean;
  comparePos: number;
  timeMs: number;
  playing: boolean;
  tab: GalleryTab;
  mine: GradeRecipe[];
  suggestions: Suggestion[];
  vibeText: string;
  chaosSeed: number;
  locked: string[];
  format: OutputFormat;
  beat: BeatState;
  spots: SpotSet;
  spotsPath: string;
  spotActive: number;
  selecting: boolean;
  spotTool: SpotTool;
  spotTol: number;
  spotConnected: boolean;
  spotsBusy: boolean;
  spotsError: string;
  selectMissing: string;
};

export function pickGradeValues(s: GradeState): GradeBridgeValues {
  return {
    inputs: s.inputs,
    selected: s.selected,
    src: s.src,
    urls: s.urls,
    recipe: s.recipe,
    lookId: s.lookId,
    wild: s.wild,
    maps: s.maps,
    mapView: s.mapView,
    compare: s.compare,
    comparePos: s.comparePos,
    timeMs: s.timeMs,
    playing: s.playing,
    tab: s.tab,
    mine: s.mine,
    suggestions: s.suggestions,
    vibeText: s.vibeText,
    chaosSeed: s.chaosSeed,
    locked: s.locked,
    format: s.format,
    beat: s.beat,
    spots: s.spots,
    spotsPath: s.spotsPath,
    spotActive: s.spotActive,
    selecting: s.selecting,
    spotTool: s.spotTool,
    spotTol: s.spotTol,
    spotConnected: s.spotConnected,
    spotsBusy: s.spotsBusy,
    spotsError: s.spotsError,
    selectMissing: s.selectMissing,
  };
}
