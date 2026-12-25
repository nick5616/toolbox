/** One track's slider: how much of it she wants, how loud it is now, and why it isn't heard when it isn't. */
import { useEffect, useRef, useState } from "react";
import { jamBoard, useJam, type Channel } from "../store";
import { mix, useHeld, useMix } from "../mix/board";
import { ROLE } from "../mix/Column";
import { faderOf } from "../mix/rule";
import { useSlide } from "./slide";
import s from "./board.module.css";

/** Where a track's own level is "as recorded": the top of its slider. */
const FULL = 0.8;

/** Every meter on the board, moved by one loop (Board.tsx). */
export const lights = new Map<string, HTMLElement>();

function Rests({ id }: { id: string }) {
  const [bars, setBars] = useState(() => jamBoard().backIn(id));
  useEffect(() => {
    const t = window.setInterval(() => setBars(jamBoard().backIn(id)), 400);
    return () => window.clearInterval(t);
  }, [id]);
  return <>{bars > 0 ? `back in ${bars} ${bars === 1 ? "bar" : "bars"}` : bars < 0 ? "silent" : "comes in"}</>;
}

export function Track({ c, song, whole, onMenu }: { c: Channel; song: string; whole: boolean; onMenu(e: { x: number; y: number }, c: Channel): void }) {
  const want = useJam((j) => Math.min(1, faderOf(j.pending[`${c.id}/gain`] ?? j.values[`${c.id}/gain`] ?? c.gainDb) / FULL));
  const muted = useJam((j) => (j.pending[`${c.id}/mute`] ?? j.values[`${c.id}/mute`] ?? 0) >= 0.5);
  const solo = useJam((j) => (j.values[`${c.id}/solo`] ?? 0) >= 0.5);
  const fx = useMix((m) => m.chains[c.id]?.length ?? 0);
  const place = useMix((m) => m.places[c.id] ?? "off");
  const why = useMix((m) => m.pulls[c.id]?.why ?? "");
  const playing = useJam((j) => j.playing);
  const finding = useMix((m) => m.sync[c.side] === "finding");
  const held = useHeld(c.id);
  const role = ROLE(c.role);
  const light = useRef<HTMLSpanElement>(null);
  const hand = useSlide(`${c.name} of ${song}`, muted ? 0 : want, (v) => {
    if (muted && v > 0) jamBoard().set(c.id, "mute", 0, { at: null });
    mix.setWant(c.id, v);
  });
  useEffect(() => {
    const el = light.current;
    if (!el) return;
    lights.set(c.id, el);
    return () => void lights.delete(c.id);
  }, [c.id]);
  const state = c.missing ? "missing" : muted ? "off" : place;
  return (
    <div
      {...hand}
      className={s.track}
      data-state={playing ? state : state === "off" ? "off" : "still"}
      data-whole={whole || undefined}
      data-held={held || undefined}
      style={{ "--hue": role.color, "--v": muted ? 0 : want } as React.CSSProperties}
      title={why && state === "waits" ? `${c.name} ${why}` : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu({ x: e.clientX, y: e.clientY }, c);
      }}
    >
      <span className={s.fill} aria-hidden="true">
        <span ref={light} className={s.light} />
      </span>
      <span className={s.edge} aria-hidden="true" />
      <span className={s.words}>
        <b>{whole ? "Whole song" : c.name}</b>
        <em>
          {c.missing ? "file not found" : muted ? "muted" : !playing || finding || state === "off" ? "" : state === "waits" ? "waits its turn" : state === "rests" ? <Rests id={c.id} /> : held ? "stays in" : ""}
          {solo ? " solo" : ""}
          {fx ? ` fx${fx}` : ""}
        </em>
      </span>
    </div>
  );
}
