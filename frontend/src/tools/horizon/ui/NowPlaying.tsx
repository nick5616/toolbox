/** What is heard right now: each sound, how loud, which part of its song; mute and solo it here. */
import { useEffect, useRef } from "react";
import { Button } from "@/components";
import { pigmentOf } from "@/blocks/looks/ink";
import { TrackName } from "@/blocks/track-name";
import { blocksOf, setResting, type Block, type Part } from "../model";
import type { Session } from "../session";
import { useHorizon } from "../store";
import s from "./now.module.css";

const time = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

function Level({ session, id }: { session: Session; id: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const t = window.setInterval(() => {
      const db = 20 * Math.log10(session.levels(id) + 1e-6);
      if (ref.current) ref.current.style.width = `${useHorizon.getState().playing ? Math.max(0, Math.min(100, (db + 48) * 2.4)) : 0}%`;
    }, 90);
    return () => window.clearInterval(t);
  }, [session, id]);
  return (
    <span className={s.meter} aria-hidden="true">
      <i ref={ref} />
    </span>
  );
}

export function NowPlaying({ session }: { session: Session }) {
  const doc = useHorizon((x) => x.doc);
  const bar = useHorizon((x) => x.bar);
  const playing = useHorizon((x) => x.playing);
  const looping = useHorizon((x) => x.looping);
  const solo = useHorizon((x) => x.solo);
  const forking = useHorizon((x) => x.forking);
  if (!doc.parts.length) return null;
  const heard = session.heardDoc;
  const blocks = blocksOf(heard);
  const here: Array<{ p: Part; b: Block }> = [];
  for (const p of heard.parts) {
    const b = blocks.find((x) => x.source === p.id && x.bar <= bar + 0.01 && x.bar + x.bars > bar + 0.01);
    if (b) here.push({ p, b });
  }
  const st = useHorizon.getState;
  const sounding = here.filter((x) => !x.b.muted && (!solo.length || solo.includes(x.p.id)));
  const why = !here.length ? "Nothing is placed here." : !sounding.length ? "Everything here is muted." : "";
  return (
    <div className={s.now} role="group" aria-label="Now playing" onPointerDown={(e) => e.stopPropagation()}>
      <strong className={s.title}>{forking && session.hearing ? "Trying" : !playing ? (session.pendingPlay ? "Loading" : "Stopped") : looping ? "Going round the end" : "Now playing"}</strong>
      {why && <span className={s.why}>{why}</span>}
      {here.map(({ p, b }) => {
        const on = !b.muted && (!solo.length || solo.includes(p.id));
        const inSong = p.bars > 0 ? (b.offset + bar - b.bar) % p.bars : 0;
        return (
          <span key={p.id} className={s.chip} data-off={!on || undefined} style={{ "--hue": `rgb(${pigmentOf(p.color).mid.map((v) => Math.round(v <= 1 ? v * 255 : v)).join(" ")})` } as React.CSSProperties}>
            <i className={s.dot} />
            <span className={s.words}>
              <TrackName path={p.path} own={p.name} className={s.name} />
              <small>{p.bars >= 17 ? `at ${time((inSong * 240) / heard.tempoBpm)} of the song` : "loop"}</small>
            </span>
            <Level session={session} id={p.id} />
            <button type="button" className={s.ms} aria-pressed={b.muted} aria-label={`Mute ${p.name}`} data-tip={b.muted ? "Unmute" : "Mute"} onClick={() => st().edit((d) => setResting(d, p.id, !b.muted))}>
              M
            </button>
            <button type="button" className={s.ms} aria-pressed={solo.includes(p.id)} aria-label={`Solo ${p.name}`} data-tip="Hear only this" onClick={() => st().set({ solo: solo.includes(p.id) ? solo.filter((x) => x !== p.id) : [...solo, p.id] })}>
              S
            </button>
          </span>
        );
      })}
      {!playing && (
        <Button size="sm" variant="ghost" icon="play" onClick={() => void session.play()}>
          Play
        </Button>
      )}
    </div>
  );
}
