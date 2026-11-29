/**
 * The saver (SPEC §5.2): batches dirty inks (≤ 8 MiB per `saveInks` call), then
 * saves the document. A failure keeps everything in memory, sets the status to
 * "retrying" and tries again every 10 s. Autosave is `schedule`: 1.5 s after
 * the last call.
 *
 * How the caller learns the new revisions: `flush` mutates the `doc` it is
 * given in place, as each batch is stored: it bumps `rev` of every frame whose
 * ink was saved (once per flush) and keeps `inked` equal to the layers that
 * have a file (an all-clear layer is deleted and leaves `inked`). So pass the
 * saver a mutable copy of the document, save that copy, and take the bumped
 * `rev`/`inked` from `onSaved` (or from the copy after `flush` resolves). The
 * document is written after the inks, so it never names a rev whose ink isn't
 * stored yet.
 */
import type { InkBackend, InkStore, Saver, SaveStatus } from "../api";
import { encodeInk } from "../ink/codec";
import { LAYER_ORDER, type FlipDoc, type LayerId } from "../types";
import { toBase64 } from "./base64";
import type { InkStoreExt } from "./cache";

export const SAVE_BATCH_BYTES = 8 * 1024 * 1024;
export const AUTOSAVE_MS = 1500;
export const RETRY_MS = 10_000;

/** What changed in the document because inks were saved: frame ID → new rev and inked layers. */
export type SavedRevs = Record<string, { rev: number; inked: LayerId[] }>;

export interface SaverExt extends Saver {
  /** Called after each batch of inks is stored, with the frames that changed. */
  onSaved(fn: (revs: SavedRevs) => void): () => void;
  /** True while unsaved inks exist or a flush is running or scheduled. */
  pending(): boolean;
  /** Cancels timers (does not flush). */
  dispose(): void;
}

export interface SaverOptions {
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (h: unknown) => void;
  debounceMs?: number;
  retryMs?: number;
  batchBytes?: number;
}

interface Item {
  k: string;
  frame: string;
  layer: LayerId;
  version: number;
  raw: Uint8Array | null;
  b64: string;
}

function isExt(s: unknown): s is InkStoreExt {
  return typeof (s as InkStoreExt).dirtyKeys === "function";
}

export function createSaver(projectId: string, storeIn: InkStore, backend: InkBackend, opts: SaverOptions = {}): SaverExt {
  if (!isExt(storeIn)) throw new Error("createSaver needs the store from createInkStore");
  const store: InkStoreExt = storeIn;
  const setT = opts.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearT = opts.clearTimeout ?? ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
  const debounceMs = opts.debounceMs ?? AUTOSAVE_MS;
  const retryMs = opts.retryMs ?? RETRY_MS;
  const batchBytes = opts.batchBytes ?? SAVE_BATCH_BYTES;

  let status: SaveStatus = "saved";
  const statusSubs = new Set<(s: SaveStatus) => void>();
  const savedSubs = new Set<(r: SavedRevs) => void>();
  let lastDoc: FlipDoc | null = null;
  let lastName = "";
  let debounce: unknown = null;
  let retry: unknown = null;
  let tail: Promise<void> = Promise.resolve();
  let running = 0;

  function setStatus(s: SaveStatus): void {
    if (s === status) return;
    status = s;
    for (const fn of statusSubs) fn(s);
  }
  function cancelTimers(): void {
    if (debounce !== null) clearT(debounce);
    if (retry !== null) clearT(retry);
    debounce = null;
    retry = null;
  }

  async function collect(doc: FlipDoc): Promise<Item[]> {
    const have = new Set(doc.frames.map((f) => f.id));
    const items: Item[] = [];
    for (const k of store.dirtyKeys()) {
      const at = k.lastIndexOf("/");
      const frame = k.slice(0, at);
      const layer = k.slice(at + 1) as LayerId;
      const snap = store.snapshot(k);
      if (!snap) continue;
      if (!have.has(frame)) {
        store.discard(k);
        continue;
      }
      let blank = true;
      for (let i = 0; i < snap.bmp.data.length; i++) {
        if (snap.bmp.data[i] !== 0) {
          blank = false;
          break;
        }
      }
      if (blank) {
        items.push({ k, frame, layer, version: snap.version, raw: null, b64: "" });
      } else {
        const raw = await encodeInk(snap.bmp);
        items.push({ k, frame, layer, version: snap.version, raw, b64: toBase64(raw) });
      }
    }
    return items;
  }

  async function run(doc: FlipDoc, name: string): Promise<void> {
    setStatus("saving");
    const items = await collect(doc);
    const bumped = new Set<string>();
    let batch: Item[] = [];
    let size = 0;
    const store1 = async (): Promise<void> => {
      if (batch.length === 0) return;
      const payload: Record<string, string> = {};
      for (const it of batch) payload[it.k] = it.b64;
      await backend.saveInks(projectId, payload);
      const revs: SavedRevs = {};
      for (const it of batch) {
        store.markSaved(it.k, it.version, it.raw);
        const f = doc.frames.find((x) => x.id === it.frame);
        if (!f) continue;
        const set = new Set(f.inked);
        if (it.raw) set.add(it.layer);
        else set.delete(it.layer);
        f.inked = LAYER_ORDER.filter((l) => set.has(l));
        if (!bumped.has(f.id)) {
          bumped.add(f.id);
          f.rev += 1;
        }
        revs[f.id] = { rev: f.rev, inked: [...f.inked] };
      }
      batch = [];
      size = 0;
      for (const fn of savedSubs) fn(revs);
    };
    for (const it of items) {
      if (batch.length > 0 && size + it.b64.length > batchBytes) await store1();
      batch.push(it);
      size += it.b64.length;
    }
    await store1();
    await backend.saveDoc(projectId, name, doc);
  }

  function flush(doc: FlipDoc, name: string): Promise<void> {
    lastDoc = doc;
    lastName = name;
    cancelTimers();
    running++;
    const job = tail.then(() => run(doc, name));
    tail = job.then(
      () => undefined,
      () => undefined,
    );
    return job.then(
      () => {
        running--;
        if (running === 0) {
          setStatus("saved");
          // Strokes made while saving stay dirty: autosave picks them up.
          if (store.dirtyKeys().length > 0 && lastDoc) schedule(lastDoc, lastName);
        }
      },
      (e: unknown) => {
        running--;
        setStatus("retrying");
        if (retry !== null) clearT(retry);
        retry = setT(() => {
          retry = null;
          if (lastDoc) flush(lastDoc, lastName).catch(() => undefined);
        }, retryMs);
        throw e;
      },
    );
  }

  function schedule(doc: FlipDoc, name: string): void {
    lastDoc = doc;
    lastName = name;
    if (debounce !== null) clearT(debounce);
    debounce = setT(() => {
      debounce = null;
      if (lastDoc) flush(lastDoc, lastName).catch(() => undefined);
    }, debounceMs);
  }

  return {
    flush,
    schedule,
    get status() {
      return status;
    },
    subscribe(fn) {
      statusSubs.add(fn);
      return () => {
        statusSubs.delete(fn);
      };
    },
    onSaved(fn) {
      savedSubs.add(fn);
      return () => {
        savedSubs.delete(fn);
      };
    },
    pending: () => running > 0 || debounce !== null || retry !== null || store.dirtyKeys().length > 0,
    dispose: cancelTimers,
  };
}
