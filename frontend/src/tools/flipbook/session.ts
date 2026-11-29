/**
 * The open flipbook's engine session on the host (frame cache, saver, history)
 * and the backend adapter over `FlipbookService`. Module state, not React
 * state: the Desk, the Stage and the reel share one cache.
 */
import type { History, InkBackend, InkStore, Saver } from "@/flipbook/api";
import type { FlipDoc } from "@/flipbook/types";
import { FlipbookService } from "@/lib/api";
import { engine } from "./engine";

export const backend: InkBackend = {
  async inks(projectId, keys) {
    const got = await FlipbookService.Inks(projectId, keys);
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(got ?? {})) if (v) out[k] = v;
    return out;
  },
  saveInks: (projectId, inks) => FlipbookService.SaveInks(projectId, inks),
  saveDoc: (projectId, name, doc) => FlipbookService.SaveDoc(projectId, name, doc),
};

export interface Session {
  id: string;
  store: InkStore;
  saver: Saver;
  history: History;
  unsubscribeSaver: () => void;
  /** Epoch ms of the last thumbnail render. */
  thumbsAt: number;
  thumbsDirty: boolean;
}

let current: Session | null = null;

export function getSession(): Session | null {
  return current;
}

export function openSession(id: string, doc: FlipDoc, onStatus: (s: ReturnType<typeof engine.createSaver>["status"]) => void): Session {
  closeSession();
  const store = engine.createInkStore(id, doc.width, doc.height, backend);
  const saver = engine.createSaver(id, store, backend);
  const unsubscribeSaver = saver.subscribe(onStatus);
  current = { id, store, saver, history: engine.createHistory({ maxSteps: 200, maxBytes: 256 * 1024 * 1024 }), unsubscribeSaver, thumbsAt: 0, thumbsDirty: false };
  return current;
}

export function closeSession(): void {
  if (!current) return;
  current.unsubscribeSaver();
  current = null;
}
