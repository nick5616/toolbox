/** One song on the board: its sleeve is its slider, under it where it is in itself, beside it a slider for each of its tracks. */
import { Icon } from "@/components";
import { useCover } from "@/lib/covers";
import { useEffect, useRef, useState } from "react";
import { jamBoard, useJam, type Channel } from "../store";
import { mix, sectionsFor, useMix, useStopped } from "../mix/board";
import { KINDS, kindsOf, type Kind } from "../mix/slots";
import type { Stream } from "../mix/types";
import { useSlide } from "./slide";
import { Track } from "./Track";
import s from "./board.module.css";

function Parts({ stream, path }: { stream: Stream; path: string }) {
  const [now, setNow] = useState({ bar: 0, bars: 0 });
  const head = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const look = () => {
      const a = mix.streamAt(stream.id);
      const bar = 240 / useJam.getState().tempoBpm;
      if (head.current) head.current.style.transform = `translateX(${a.bars ? (a.sec / bar / a.bars) * 100 : 0}%)`;
      setNow((was) => (was.bar === a.bar && was.bars === a.bars ? was : { bar: a.bar, bars: a.bars }));
    };
    look();
    const t = window.setInterval(look, 200);
    return () => window.clearInterval(t);
  }, [stream.id]);
  const parts = sectionsFor(path, now.bars);
  return (
    <div className={s.parts} role="group" aria-label={`Parts of ${stream.name}`}>
      {parts.map((p) => (
        <button key={p.id} type="button" style={{ flexGrow: p.bars, "--energy": p.energy } as React.CSSProperties} data-now={(now.bar >= p.bar && now.bar < p.bar + p.bars) || undefined} aria-label={`Jump to ${p.name}, bar ${p.bar + 1}`} title={`${p.name}: ${p.bars} bars. Goes there on the next bar, in time`} onClick={() => mix.jumpStream(stream.id, p.bar)} />
      ))}
      <span ref={head} className={s.playhead} aria-hidden="true">
        <i />
      </span>
    </div>
  );
}

const SAID = {
  drives: ["Drives", "Its drums lead; the other songs follow them"],
  locked: ["In sync", "Kept on the beat of the drums that play, and its parts turn over with theirs. Press to let it go"],
  free: ["Sync", "Puts it on the beat of the drums that play, and keeps it there"],
  finding: ["Finding the beat", "It is heard as soon as it is in time"],
} as const;

function Sync({ stream }: { stream: Stream }) {
  const state = useMix((m) => m.sync[stream.id] ?? (stream.free ? "free" : "locked"));
  const [word, tip] = SAID[state];
  return (
    <button type="button" className={s.sync} data-state={state} aria-pressed={state !== "free"} aria-label={`${word}: ${stream.name}`} data-tip={tip} onClick={() => mix.setSync(stream.id, state === "free")}>
      <i aria-hidden="true" />
      <span>{word}</span>
    </button>
  );
}

export interface RowProps {
  stream: Stream;
  channels: Channel[];
  number: number;
  onMenu(e: { x: number; y: number }, what: { stream: Stream } | { channel: Channel; song: string }): void;
}

export function Row({ stream, channels, number, onMenu }: RowProps) {
  const cover = useCover(channels.map((c) => c.path));
  const leaving = useMix((m) => m.leaving.includes(stream.id));
  const finding = useMix((m) => m.sync[stream.id] === "finding");
  const stopped = useStopped(stream.id);
  const playing = useJam((j) => j.playing);
  const on = playing && !stopped;
  const hand = useSlide(`${stream.name}: how much of this song`, stream.fader, (v) => mix.setFader(stream.id, v));
  const alone = channels.length === 1;
  const of = new Map<Kind, Channel[]>(KINDS.map((k) => [k, []]));
  for (const c of channels) of.get(kindsOf(c.role, false)[0]!)!.push(c);
  const menu = (e: { x: number; y: number }, c: Channel) => onMenu(e, { channel: c, song: stream.name });
  return (
    <section className={s.row} aria-label={stream.name} data-leaving={leaving || undefined} data-finding={finding || undefined} data-stopped={stopped || undefined} style={{ "--song": stream.color, "--v": stream.fader, "--cover": cover ? `url("${cover}")` : "none" } as React.CSSProperties}>
      <div className={s.song}>
        <div
          {...hand}
          className={s.sleeve}
          data-song={number}
          data-cover={cover ? "" : undefined}
          onContextMenu={(e) => {
            e.preventDefault();
            onMenu({ x: e.clientX, y: e.clientY }, { stream });
          }}
        >
          <span className={s.art} aria-hidden="true" />
          <span className={s.shown} aria-hidden="true" />
          <span className={s.edge} aria-hidden="true" />
          <h3 title={stream.name}>{stream.name}</h3>
          {leaving && <em>leaving</em>}
        </div>
        <div className={s.under}>
          <button type="button" aria-label={on ? `Stop ${stream.name}` : `Play ${stream.name}`} data-tip={on ? "Stop this one" : "Play this one"} onClick={() => (playing ? mix.playStream(stream.id, !on) : void jamBoard().play())}>
            <Icon name={on ? "square" : "play"} size={12} />
          </button>
          <Sync stream={stream} />
          <Parts stream={stream} path={(channels.find((c) => c.role === "music") ?? channels[0])?.path ?? ""} />
          <button type="button" aria-label={`More for ${stream.name}`} onClick={(e) => onMenu({ x: e.clientX, y: e.clientY }, { stream })}>
            <Icon name="ellipsis" size={13} />
          </button>
          <button type="button" aria-label={`Take ${stream.name} off`} data-tip="Take this song off" onClick={() => mix.clearStreams([stream.id])}>
            <Icon name="x" size={12} />
          </button>
        </div>
      </div>
      {alone && kindsOf(channels[0]!.role, true).length > 1 ? (
        <div className={s.cell} data-all="">
          <Track c={channels[0]!} song={stream.name} whole onMenu={menu} />
        </div>
      ) : (
        KINDS.map((k) => (
          <div key={k} className={s.cell} data-many={of.get(k)!.length > 1 || undefined}>
            {of.get(k)!.map((c) => (
              <Track key={c.id} c={c} song={stream.name} whole={false} onMenu={menu} />
            ))}
          </div>
        ))
      )}
    </section>
  );
}
