/**
 * Stand-in player, compositor factory and thumbnails (F1/F2 ship the real
 * ones). The player is a plain interval without sound; the compositor is the
 * Wave 0 CPU one.
 */
import type { CreateCompositor, CreatePlayer, Player, RenderThumbs } from "@/flipbook/api";
import { compositeFrame, createCpuCompositor, scaleNearest } from "@/flipbook/composite/cpu";
import { frameAtMs, frameStartsMs, totalMs } from "@/flipbook/timing";
import type { ComposeFrame, FlipDoc } from "@/flipbook/types";

export const createCompositor: CreateCompositor = (canvas, width, height) => ({
  compositor: createCpuCompositor({ width, height, stage: canvas, desk: canvas }),
  gl: false,
});

export const createPlayer: CreatePlayer = (initial): Player => {
  let doc: FlipDoc = initial;
  let muted = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let t0 = 0;
  let from = 0;
  let playing = false;
  const listeners = new Set<(i: number) => void>();
  const holds = () => doc.frames.map((f) => f.hold);
  const emit = (i: number) => {
    for (const f of listeners) f(i);
  };
  const tick = () => {
    const h = holds();
    const startMs = frameStartsMs(h, doc.fps)[from] ?? 0;
    const total = totalMs(h, doc.fps);
    let ms = startMs + (performance.now() - t0);
    if (ms >= total) {
      if (doc.loop && total > 0) ms %= total;
      else {
        stop();
        emit(Math.max(0, h.length - 1));
        return;
      }
    }
    emit(frameAtMs(h, doc.fps, ms));
  };
  const stop = () => {
    playing = false;
    clearInterval(timer);
  };
  void muted;
  return {
    play(f) {
      stop();
      from = f;
      t0 = performance.now();
      playing = true;
      timer = setInterval(tick, 16);
      emit(f);
    },
    stop,
    seek(f) {
      from = f;
      t0 = performance.now();
      emit(f);
    },
    get playing() {
      return playing;
    },
    onFrame(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    update(d) {
      doc = d;
    },
    setMuted(_lanes, all) {
      muted = all;
    },
    dispose() {
      stop();
      listeners.clear();
    },
  };
};

/** Renders a frame to a JPEG data URL at `width` (browser canvas only; "" elsewhere). */
function jpeg(px: Uint8ClampedArray, w: number, h: number): string {
  try {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return "";
    ctx.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
    return c.toDataURL("image/jpeg", 0.85);
  } catch {
    return "";
  }
}

export const renderThumbs: RenderThumbs = async (doc, store, photo) => {
  const compose = async (index: number): Promise<ComposeFrame | null> => {
    const fr = doc.frames[index];
    if (!fr) return null;
    const layers = [];
    for (const l of doc.layers) {
      layers.push({ id: l.id, hidden: l.hidden, bitmap: fr.inked.includes(l.id) ? await store.get(fr.id, l.id) : null });
    }
    const p = fr.photo ? await photo(fr.photo) : null;
    return { id: fr.id, rev: fr.rev, paper: fr.paper || doc.paper, photo: p, guide: null, guideOpacity: 0, layers };
  };
  const render = async (index: number, width: number): Promise<string> => {
    const f = await compose(index);
    if (!f) return "";
    const px = compositeFrame(doc.width, doc.height, doc.inks, f, doc.paper);
    const th = Math.max(1, Math.round((doc.height * width) / doc.width));
    return jpeg(scaleNearest(px, doc.width, doc.height, width, th), width, th);
  };
  const coverIdx = Math.max(0, doc.frames.findIndex((f) => f.id === doc.cover));
  const thumb = await render(coverIdx, Math.min(512, doc.width));
  // The reel sprite: up to 16 frames, 160 px wide each, in one row.
  const n = Math.min(16, doc.frames.length);
  const th = Math.max(1, Math.round((doc.height * 160) / doc.width));
  let reel = "";
  try {
    const c = document.createElement("canvas");
    c.width = 160 * n;
    c.height = th;
    const ctx = c.getContext("2d");
    if (ctx) {
      for (let i = 0; i < n; i++) {
        const idx = n === doc.frames.length ? i : Math.floor((i * doc.frames.length) / n);
        const f = await compose(idx);
        if (!f) continue;
        const px = scaleNearest(compositeFrame(doc.width, doc.height, doc.inks, f, doc.paper), doc.width, doc.height, 160, th);
        ctx.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, 160, th), i * 160, 0);
      }
      reel = c.toDataURL("image/jpeg", 0.8);
    }
  } catch {
    reel = "";
  }
  return { thumb, reel };
};
