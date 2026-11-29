/**
 * The frame cache (SPEC §4.3, §5.2): the compressed `.ink` bytes of every frame
 * layer stay in memory (a 999-frame Pocket flipbook is a few MB); decoded
 * bitmaps live in an LRU bounded by a byte budget (w × h per bitmap, 384 MB).
 *
 * - Loads are batched: every `get` in one tick becomes one `backend.inks` call.
 * - A frame layer with no `.ink` reads as an empty bitmap.
 * - Dirty bitmaps are pinned (they are the only copy of the user's strokes) and
 *   never evicted; the saver clears the flag, with a version check so a stroke
 *   made while saving stays dirty.
 *
 * `InkStoreExt` adds what the saver, history and playback need on top of the
 * frozen `InkStore`.
 */
import type { InkBackend, InkStore } from "../api";
import { decodeInk, encodeInk } from "../ink/codec";
import type { InkBitmap, LayerId } from "../types";
import { LAYER_ORDER } from "../types";
import { fromBase64 } from "./base64";

/** 384 MB, counting width × height bytes per decoded bitmap (SPEC §4.3). */
export const DECODED_BUDGET_BYTES = 384 * 1024 * 1024;

export interface InkStoreExt extends InkStore {
  /** Keys "<frame>/<layer>" that have unsaved changes. */
  dirtyKeys(): string[];
  /** The current decoded bitmap of a dirty key and its change counter (null if it isn't decoded). */
  snapshot(key: string): { bmp: InkBitmap; version: number } | null;
  /** The saver calls this after storing `packed` (null = file deleted) for `version`; clears dirty only if nothing changed since. */
  markSaved(key: string, version: number, packed: Uint8Array | null): void;
  /** Forgets a dirty flag without saving (the frame left the document). */
  discard(key: string): void;
  /** Decodes a batch ahead of need (playback). Resolves when all are decoded. */
  prefetch(frames: readonly string[], layers?: readonly LayerId[]): Promise<void>;
  /** Replaces a frame layer's bitmap (a new blank frame, a paste, an undo) and marks it dirty. */
  put(frame: string, layer: LayerId, bmp: InkBitmap): void;
  /** Compressed bytes of the given frame layers (key "<frame>/<layer>"), omitting empty ones: for `FrameSnapshot.inks`. */
  pack(frame: string, layers: readonly LayerId[]): Promise<Record<string, Uint8Array>>;
  /** Brings packed inks back (undoing a frame delete): decoded, marked dirty so they are saved again. */
  restore(inks: Record<string, Uint8Array>): Promise<void>;
  /** Decoded bytes currently held (for tests and the stats overlay). */
  decodedBytes(): number;
  readonly width: number;
  readonly height: number;
}

export interface InkStoreOptions {
  budgetBytes?: number;
}

const key = (frame: string, layer: LayerId): string => `${frame}/${layer}`;

function isBlank(b: InkBitmap): boolean {
  for (let i = 0; i < b.data.length; i++) if (b.data[i] !== 0) return false;
  return true;
}

export function createInkStore(projectId: string, width: number, height: number, backend: InkBackend, opts: InkStoreOptions = {}): InkStoreExt {
  const budget = opts.budgetBytes ?? DECODED_BUDGET_BYTES;
  /** Compressed bytes as last loaded or saved; absent = unknown or empty. */
  const packed = new Map<string, Uint8Array>();
  /** Keys known to have no file (loaded and empty). */
  const known = new Set<string>();
  /** Decoded bitmaps in LRU order (oldest first). */
  const decoded = new Map<string, InkBitmap>();
  const dirty = new Map<string, number>(); // key → version
  let version = 0;
  let bytes = 0;
  const loading = new Map<string, Promise<InkBitmap>>();
  let queue: Array<{ k: string; resolve: (b: InkBitmap) => void; reject: (e: unknown) => void }> = [];

  const blank = (): InkBitmap => ({ w: width, h: height, data: new Uint8Array(width * height) });

  function touch(k: string): void {
    const b = decoded.get(k);
    if (!b) return;
    decoded.delete(k);
    decoded.set(k, b);
  }

  function evict(): void {
    if (bytes <= budget) return;
    for (const [k, b] of decoded) {
      if (bytes <= budget) break;
      if (dirty.has(k) || loading.has(k)) continue;
      decoded.delete(k);
      bytes -= b.w * b.h;
    }
  }

  function setDecoded(k: string, b: InkBitmap): void {
    const old = decoded.get(k);
    if (old) bytes -= old.w * old.h;
    decoded.delete(k);
    decoded.set(k, b);
    bytes += b.w * b.h;
    evict();
  }

  async function decodeKey(k: string): Promise<InkBitmap> {
    const raw = packed.get(k);
    if (!raw) return blank();
    const b = await decodeInk(raw);
    if (b.w !== width || b.h !== height) throw new Error(`Ink ${k} is ${b.w} x ${b.h}, expected ${width} x ${height}`);
    return b;
  }

  async function runQueue(): Promise<void> {
    const batch = queue;
    queue = [];
    if (batch.length === 0) return;
    const need = batch.map((e) => e.k).filter((k) => !packed.has(k) && !known.has(k));
    let files: Record<string, string> = {};
    try {
      if (need.length > 0) files = await backend.inks(projectId, [...new Set(need)]);
    } catch (e) {
      for (const it of batch) it.reject(e);
      return;
    }
    for (const k of new Set(need)) {
      const s = files[k];
      if (s) packed.set(k, fromBase64(s));
      else known.add(k);
    }
    for (const it of batch) {
      decodeKey(it.k).then(it.resolve, it.reject);
    }
  }

  function get(frame: string, layer: LayerId): Promise<InkBitmap> {
    const k = key(frame, layer);
    const have = decoded.get(k);
    if (have) {
      touch(k);
      return Promise.resolve(have);
    }
    const inflight = loading.get(k);
    if (inflight) return inflight;
    const p = new Promise<InkBitmap>((resolve, reject) => {
      if (queue.length === 0) queueMicrotask(() => void runQueue());
      queue.push({ k, resolve, reject });
    }).then(
      (b) => {
        loading.delete(k);
        // A put() or stroke may have landed while loading: the decoded copy wins.
        const cur = decoded.get(k);
        if (cur) return cur;
        setDecoded(k, b);
        return b;
      },
      (e: unknown) => {
        loading.delete(k);
        throw e;
      },
    );
    loading.set(k, p);
    return p;
  }

  const store: InkStoreExt = {
    width,
    height,
    get,
    peek(frame, layer) {
      const k = key(frame, layer);
      const b = decoded.get(k);
      if (!b) return null;
      touch(k);
      return b;
    },
    markDirty(frame, layer) {
      dirty.set(key(frame, layer), ++version);
    },
    drop(frame) {
      const prefix = `${frame}/`;
      for (const k of [...decoded.keys()]) {
        if (!k.startsWith(prefix)) continue;
        const b = decoded.get(k) as InkBitmap;
        bytes -= b.w * b.h;
        decoded.delete(k);
      }
      for (const m of [packed, dirty] as Array<Map<string, unknown>>) for (const k of [...m.keys()]) if (k.startsWith(prefix)) m.delete(k);
      for (const k of [...known]) if (k.startsWith(prefix)) known.delete(k);
    },
    async copy(from, to, layers = LAYER_ORDER) {
      for (const l of layers) {
        const src = await get(from, l);
        if (isBlank(src)) continue;
        const k = key(to, l);
        setDecoded(k, { w: src.w, h: src.h, data: src.data.slice() });
        known.delete(k);
        store.markDirty(to, l);
      }
    },
    dirtyKeys: () => [...dirty.keys()],
    discard(k) {
      dirty.delete(k);
    },
    snapshot(k) {
      const b = decoded.get(k);
      const v = dirty.get(k);
      if (!b || v === undefined) return null;
      return { bmp: b, version: v };
    },
    markSaved(k, v, p) {
      if (p) {
        packed.set(k, p);
        known.delete(k);
      } else {
        packed.delete(k);
        known.add(k);
      }
      if (dirty.get(k) === v) dirty.delete(k);
      evict();
    },
    async prefetch(frames, layers = LAYER_ORDER) {
      const jobs: Array<Promise<InkBitmap>> = [];
      for (const f of frames) for (const l of layers) jobs.push(get(f, l));
      await Promise.all(jobs);
    },
    put(frame, layer, bmp) {
      const k = key(frame, layer);
      setDecoded(k, bmp);
      known.delete(k);
      store.markDirty(frame, layer);
    },
    async pack(frame, layers) {
      const out: Record<string, Uint8Array> = {};
      for (const l of layers) {
        const k = key(frame, l);
        const b = await get(frame, l);
        if (isBlank(b)) continue;
        // Dirty or never packed: encode what's decoded now; otherwise the stored bytes are exact.
        const have = packed.get(k);
        out[k] = dirty.has(k) || !have ? await encodeInk(b) : have;
      }
      return out;
    },
    async restore(inks) {
      for (const [k, raw] of Object.entries(inks)) {
        const b = await decodeInk(raw);
        if (b.w !== width || b.h !== height) throw new Error(`Ink ${k} is ${b.w} x ${b.h}, expected ${width} x ${height}`);
        packed.set(k, raw);
        known.delete(k);
        setDecoded(k, b);
        dirty.set(k, ++version);
      }
    },
    decodedBytes: () => bytes,
  };
  return store;
}
