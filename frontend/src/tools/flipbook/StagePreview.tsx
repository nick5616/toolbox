/**
 * The Stage (part `flipbook.stage`): the exact composite of a frame, playing
 * with sound. It takes no props and reads only `useFlipbook`. On the host it
 * shares the session's ink cache; as a replica (the popped-out window) it
 * loads inks and photos itself and never saves.
 *
 * Playback runs in the player (`engine.createPlayer`): the Desk keeps showing
 * the current frame while the Stage plays. A frame that isn't decoded yet keeps
 * the previous picture (never a blank).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useAppWindow } from "@/desktop/window/context";
import type { InkStore } from "@/flipbook/api";
import { frameStartsMs } from "@/flipbook/timing";
import { useShortcut } from "@/lib/shortcuts";
import { buildFrame, buildFrameNow, warm, type ComposeCtx } from "./compose";
import { holdsOf, parseViewMuted } from "./doc";
import { engine } from "./engine";
import { isStageReplica } from "./replica";
import { backend, getSession } from "./session";
import { useCompositorCanvas, Screen } from "./screen";
import { createSoundSource } from "./soundSource";
import { useFlipbook } from "./store";
import "./ui/tokens.css";
import styles from "./FlipbookView.module.css";
import screen from "./screen.module.css";

/** Frames decoded ahead of the playhead. */
const AHEAD = 30;
/** A replica refetches a frame's inks this long after its revision changed (the host's autosave is 1.5 s). */
const REPLICA_RELOAD_MS = 2200;

/** The ink cache the Stage draws from: the host's own, or a private one in a replica. */
function useStageStore(id: string, w: number, h: number, replica: boolean): InkStore | null {
  const own = useMemo(() => (replica && id ? engine.createInkStore(id, w, h, backend) : null), [replica, id, w, h]);
  const docRev = useFlipbook((s) => s.docRev);
  // The host's session is created right after the store opens, so read it again when the document changes.
  void docRev;
  return replica ? own : (getSession()?.store ?? null);
}

function clock(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
}

export function StagePreview() {
  // Out of sight (minimised, asleep, covered): playback goes on, the drawing doesn't (Phase 28 §4.8).
  const win = useAppWindow();
  const visible = win ? win.visible : true;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const id = useFlipbook((s) => s.id);
  const doc = useFlipbook((s) => s.doc);
  const frameIndex = useFlipbook((s) => s.frameIndex);
  const playing = useFlipbook((s) => s.playing);
  const playFrom = useFlipbook((s) => s.playFrom);
  const replica = isStageReplica();
  const w = doc?.width ?? 0;
  const h = doc?.height ?? 0;
  const store = useStageStore(id, w, h, replica);
  const { canvasRef, comp, ready } = useCompositorCanvas(w, h, doc?.paper ?? "#ffffff", doc?.inks ?? []);
  const [shown, setShown] = useState(frameIndex);
  const photos = useRef(new Map<string, ImageBitmap | null>());
  const seen = useRef(new Map<string, number>());
  const [reloaded, setReloaded] = useState(0);

  // A replica refetches a frame whose revision moved (after the host has saved it).
  useEffect(() => {
    if (!replica || !doc || !store) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const f of doc.frames) {
      const prev = seen.current.get(f.id);
      seen.current.set(f.id, f.rev);
      if (prev !== undefined && prev !== f.rev) {
        timers.push(
          setTimeout(() => {
            store.drop(f.id);
            setReloaded((n) => n + 1);
          }, REPLICA_RELOAD_MS),
        );
      }
    }
    return () => timers.forEach(clearTimeout);
  }, [replica, doc, store]);

  // Still picture: the current frame, drawn whole.
  useEffect(() => {
    if (playing || !doc || !store || !visible) return;
    let cancelled = false;
    const ctx: ComposeCtx = { projectId: id, doc, store };
    void buildFrame(ctx, frameIndex).then((f) => {
      if (!cancelled && f) comp.current?.drawFrame("stage", f);
    });
    return () => {
      cancelled = true;
    };
  }, [playing, doc, store, frameIndex, id, comp, ready, reloaded, visible]);

  // Playback.
  const playerRef = useRef<ReturnType<typeof engine.createPlayer> | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  useEffect(() => {
    const d = docRef.current;
    if (!playing || !d || !store) return;
    const player = engine.createPlayer(d, createSoundSource(id));
    player.setMuted(parseViewMuted(d.view), false);
    playerRef.current = player;
    let last = -1;
    const off = player.onFrame((i) => {
      const cur = docRef.current;
      if (!cur) return;
      const ctx: ComposeCtx = { projectId: id, doc: cur, store };
      const f = visibleRef.current ? buildFrameNow(ctx, i, photos.current) : null;
      if (f) comp.current?.drawFrame("stage", f);
      if (i !== last) {
        last = i;
        setShown(i);
        for (let k = 0; k <= AHEAD; k++) void warm(ctx, (i + k) % Math.max(1, cur.frames.length), photos.current);
      }
      if (!player.playing) useFlipbook.getState().setPlaying(false);
    });
    player.play(playFrom);
    return () => {
      off();
      playerRef.current = null;
      player.dispose();
    };
  }, [playing, playFrom, store, id, comp]);

  // A document change while playing (holds, speed, cues) re-reads without stopping.
  useEffect(() => {
    if (doc) playerRef.current?.update(doc);
  }, [doc]);

  useEffect(() => {
    if (!playing) setShown(frameIndex);
  }, [playing, frameIndex]);

  // The popped-out window: Space plays and stops (the host runs it), F11 is full screen.
  const [overlay, setOverlay] = useState(true);
  useEffect(() => {
    if (!replica) return;
    setOverlay(true);
    const t = setTimeout(() => setOverlay(false), 2000);
    return () => clearTimeout(t);
  }, [replica, shown, playing]);
  useShortcut(" ", () => useFlipbook.getState().setPlaying(!useFlipbook.getState().playing), { when: replica });
  useShortcut("F11", () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined), { when: replica });

  if (!doc) return <div data-design="flipbook" className={styles.stage} />;
  const holds = holdsOf(doc);
  const timeMs = frameStartsMs(holds, doc.fps)[shown] ?? 0;
  const label = playing ? "Stage, playing" : `Stage, frame ${shown + 1}`;
  return (
    <div data-design="flipbook" className={styles.stage} data-testid="stage" onMouseMove={replica ? () => setOverlay(true) : undefined}>
      <Screen w={w} h={h} className={styles.stageArea}>
        {() => <canvas ref={canvasRef} width={w} height={h} className={screen.canvas} role="img" aria-label={label} />}
      </Screen>
      {replica ? (
        <div className={`${styles.stageOverlay} ${overlay ? styles.stageOverlayOn : ""}`} aria-hidden={!overlay}>
          <span>
            {shown + 1} / {doc.frames.length}
          </span>
          <span>{clock(timeMs)}</span>
          <span>{doc.fps} fps</span>
        </div>
      ) : null}
    </div>
  );
}
