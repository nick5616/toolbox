/**
 * Stand-in frame cache, saver and history (F1 ships the real ones in
 * `flipbook/frames/` and `flipbook/history.ts`). Same contracts as api.ts.
 */
import type { CreateHistory, CreateInkStore, CreateSaver, History, InkBackend, InkStore, PatchFor, SaveStatus, Saver } from "@/flipbook/api";
import { decodeInk, encodeInk } from "@/flipbook/ink/codec";
import type { FlipDoc, HistoryOp, InkBitmap, LayerId } from "@/flipbook/types";

const key = (frame: string, layer: LayerId) => `${frame}/${layer}`;

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

class MemoryInkStore implements InkStore {
  private readonly cache = new Map<string, InkBitmap>();
  readonly dirty = new Set<string>();
  constructor(
    private readonly projectId: string,
    private readonly w: number,
    private readonly h: number,
    private readonly backend: InkBackend,
  ) {}

  private empty(): InkBitmap {
    return { w: this.w, h: this.h, data: new Uint8Array(this.w * this.h) };
  }

  async get(frame: string, layer: LayerId): Promise<InkBitmap> {
    const k = key(frame, layer);
    const hit = this.cache.get(k);
    if (hit) return hit;
    let bmp = this.empty();
    try {
      const got = await this.backend.inks(this.projectId, [k]);
      const enc = got[k];
      if (enc) bmp = await decodeInk(unb64(enc));
    } catch {
      /* a layer that can't be read loads empty */
    }
    const raced = this.cache.get(k);
    if (raced) return raced;
    this.cache.set(k, bmp);
    return bmp;
  }
  peek(frame: string, layer: LayerId): InkBitmap | null {
    return this.cache.get(key(frame, layer)) ?? null;
  }
  markDirty(frame: string, layer: LayerId): void {
    this.dirty.add(key(frame, layer));
  }
  drop(frame: string): void {
    for (const l of ["a", "b", "c"] as const) {
      this.cache.delete(key(frame, l));
      this.dirty.delete(key(frame, l));
    }
  }
  async copy(from: string, to: string, layers: readonly LayerId[] = ["a", "b", "c"]): Promise<void> {
    for (const l of layers) {
      const src = await this.get(from, l);
      this.cache.set(key(to, l), { w: src.w, h: src.h, data: src.data.slice() });
      this.dirty.add(key(to, l));
    }
  }
}

export const createInkStore: CreateInkStore = (projectId, w, h, backend) => new MemoryInkStore(projectId, w, h, backend);

export const createSaver: CreateSaver = (projectId, store, backend): Saver => {
  const mem = store as MemoryInkStore;
  let status: SaveStatus = "saved";
  const subs = new Set<(s: SaveStatus) => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { doc: FlipDoc; name: string } | null = null;
  const set = (s: SaveStatus) => {
    if (s === status) return;
    status = s;
    for (const f of subs) f(s);
  };
  const flush = async (doc: FlipDoc, name: string): Promise<void> => {
    clearTimeout(timer);
    pending = null;
    set("saving");
    try {
      const keys = [...mem.dirty];
      const inks: Record<string, string> = {};
      for (const k of keys) {
        const [frame, layer] = k.split("/") as [string, LayerId];
        const bmp = mem.peek(frame, layer);
        if (bmp) inks[k] = b64(await encodeInk(bmp));
      }
      if (keys.length) await backend.saveInks(projectId, inks);
      for (const k of keys) mem.dirty.delete(k);
      await backend.saveDoc(projectId, name, doc);
      set("saved");
    } catch (e) {
      set("retrying");
      timer = setTimeout(() => void flush(doc, name).catch(() => undefined), 10_000);
      throw e;
    }
  };
  return {
    flush,
    schedule(doc, name) {
      pending = { doc, name };
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (pending) void flush(pending.doc, pending.name).catch(() => undefined);
      }, 1500);
    },
    get status() {
      return status;
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
};

class StackHistory implements History {
  private undos: HistoryOp[] = [];
  private redos: HistoryOp[] = [];
  constructor(private readonly max: number) {}
  push(op: HistoryOp): void {
    this.undos.push(op);
    if (this.undos.length > this.max) this.undos.shift();
    this.redos = [];
  }
  undo(): HistoryOp | null {
    const op = this.undos.pop() ?? null;
    if (op) this.redos.push(op);
    return op;
  }
  redo(): HistoryOp | null {
    const op = this.redos.pop() ?? null;
    if (op) this.undos.push(op);
    return op;
  }
  canUndo(): boolean {
    return this.undos.length > 0;
  }
  canRedo(): boolean {
    return this.redos.length > 0;
  }
  clear(): void {
    this.undos = [];
    this.redos = [];
  }
}

export const createHistory: CreateHistory = (opts) => new StackHistory(opts?.maxSteps ?? 200);

export const patchFor: PatchFor = (frame, layer, rect, before, after) => ({ frame, layer, x: rect.x, y: rect.y, w: rect.w, h: rect.h, before, after });
