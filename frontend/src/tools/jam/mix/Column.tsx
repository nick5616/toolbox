/** One stream: its creature and name, its fader in the water, its song's map, and its stems when open. */
import { Icon } from "@/components";
import { useCover } from "@/lib/covers";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { jamBoard, useJam, type Channel } from "../store";
import { mix, sectionsFor, setStemLevel, useHeld, useMix, useStemLevel, useStopped } from "./board";
import { at, useFader } from "./hand";
import type { Stream } from "./types";
import { vessels, type Vessel } from "./water";
import s from "./mix.module.css";

/** Hands an element to the water to fill. */
export function useVessel(key: string, v: Omit<Vessel, "el">, changed: () => void) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!el) return;
    vessels.set(key, { ...v, el });
    changed();
    return () => {
      vessels.delete(key);
      changed();
    };
  }, [el, key, v.color, v.stream, v.kind, v.channel, changed]);
  return setEl;
}

/** One element for both the hand and the water; the same function every render. */
const useBoth = (mine: React.MutableRefObject<HTMLDivElement | null>, water: (el: HTMLDivElement | null) => void) =>
  useCallback(
    (el: HTMLDivElement | null) => {
      mine.current = el;
      water(el);
    },
    [mine, water],
  );

const NONE: never[] = [];

export const ROLE = (role: string): { color: string; word: string; path: string } =>
  role.includes("vocal")
    ? { color: "#ff5d62", word: "Vocals", path: "M8 2a2.4 2.4 0 0 1 2.4 2.4v3a2.4 2.4 0 0 1-4.8 0v-3A2.4 2.4 0 0 1 8 2M4 7.5a4 4 0 0 0 8 0M8 11.5V14" }
    : role === "drums"
      ? { color: "#e9ecff", word: "Drums", path: "M2.5 7c0-1.4 2.5-2.5 5.5-2.5s5.500 1.100 5.500 2.500S11 9.500 8 9.500 2.500 8.400 2.500 7M2.500 7v4c0 1.400 2.500 2.500 5.500 2.500s5.500-1.100 5.500-2.500V7M4 2l3 3M12 2 9 5" }
      : role === "bass"
        ? { color: "#4ea1ff", word: "Bass", path: "M2 8c1.500-5 3-5 4.500 0s3 5 4.500 0 2-3.500 3-1" }
        : { color: "#ffc24e", word: "Music", path: "M6 12.500a2 1.600 0 1 1-4 0 2 1.600 0 0 1 4 0V3.500l8-1.500v9a2 1.600 0 1 1-4 0 2 1.600 0 0 1 4 0" };

/** The few words on the water: whom it gives way to. The title has the whole sentence. */
const short = (why: string) => {
  const who = why.match(/· (.+?)(?:'s)?$/)?.[1] ?? why.match(/^makes room for (.+)$/)?.[1];
  return who ? `for ${who.replace(/^.+ [–-] /, "")}` : "evens out";
};

/** The mark of where she left it, over water that has sunk below: touch it to take that one back. */
function Ghost({ target, value, heard, why, name, onTake }: { target: string; value: number; heard: number; why: string; name: string; onTake(): void }) {
  const held = useHeld(target);
  const sunk = !held && value - heard > 0.02;
  return (
    <>
      {sunk && (
        <>
          <button
            type="button"
            className={s.ghost}
            style={{ bottom: at(value) }}
            data-ghost="1"
            aria-label={`Take ${name} back`}
            title={`${why}. Click to take it back`}
            onClick={(e) => {
              // the keyboard's way; a pointer is the fader's to read (tap or drag)
              if (e.detail === 0) onTake();
            }}
          />
          {heard > 0.04 && (
            <span className={s.why} style={{ bottom: at(heard) }} title={why}>
              {short(why)}
            </span>
          )}
        </>
      )}
      {held && (
        <button
          type="button"
          className={s.held}
          title="Held by you. Click to let it make room again"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            mix.release(target);
          }}
        >
          yours ✕
        </button>
      )}
      <span className={s.handle} data-sunk={sunk || undefined} style={{ bottom: at(value) }} />
    </>
  );
}

export function Glyph({ role }: { role: string }) {
  const r = ROLE(role);
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-label={r.word} role="img" fill="none" stroke={r.color} strokeWidth="1.500" strokeLinecap="round" strokeLinejoin="round">
      <path d={r.path} />
    </svg>
  );
}

function Stem({ c, stream, changed, onDrag, onChain }: { c: Channel; stream: Stream; changed(): void; onDrag(c: Channel, e: React.PointerEvent): void; onChain(target: string, title: string): void }) {
  const value = useStemLevel(c.id);
  const pull = useMix((m) => m.pulls[c.id]);
  const muted = useJam((j) => (j.values[`${c.id}/mute`] ?? 0) >= 0.5);
  const solo = useJam((j) => (j.values[`${c.id}/solo`] ?? 0) >= 0.5);
  const fx = useMix((m) => m.chains[c.id]?.length ?? 0);
  const r = ROLE(c.role);
  const box = useVessel(`stem:${c.id}`, { kind: "stem", stream: stream.id, channel: c.id, color: r.color }, changed);
  const hand = useFader(`${c.name} of ${stream.name}`, value, (v) => setStemLevel(c.id, v), () => mix.hold(c.id));
  const ref = useBoth(hand.ref, box);
  const heard = pull ? Math.max(0, value * 10 ** (pull.db / 40)) : value;
  return (
    <div className={s.stem} style={{ "--hue": r.color } as React.CSSProperties} data-muted={muted || undefined}>
      <button type="button" className={s.grip} aria-label={`Move ${c.name} to another stream`} title="Drag to another stream, or to the empty place" onPointerDown={(e) => onDrag(c, e)}>
        <Glyph role={c.role} />
        <span>{c.name}</span>
      </button>
      <div
        {...hand}
        ref={ref}
        className={s.stemFader}
        data-tip-off=""
      >
        <Ghost target={c.id} value={value} heard={heard} why={pull?.why ?? ""} name={c.name} onTake={() => mix.hold(c.id)} />
      </div>
      <div className={s.ms}>
        <button type="button" aria-pressed={muted} aria-label={`Mute ${c.name}`} onClick={() => jamMute(c.id, "mute")}>
          M
        </button>
        <button type="button" aria-pressed={solo} aria-label={`Solo ${c.name}`} onClick={() => jamMute(c.id, "solo")}>
          S
        </button>
        <button type="button" data-fx={fx || undefined} aria-label={`Effects on ${c.name}`} onClick={() => onChain(c.id, `${c.name} · ${stream.name}`)}>
          fx{fx || ""}
        </button>
      </div>
    </div>
  );
}

const jamMute = (id: string, what: "mute" | "solo") => jamBoard().toggle(id, what);

/** Where the song is: its sections to jump to, and the playhead. */
function SongMap({ stream, path }: { stream: Stream; path: string }) {
  const [now, setNow] = useState({ bar: 0, bars: 0, part: "" });
  const head = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const look = () => {
      const a = mix.streamAt(stream.id);
      if (head.current) head.current.style.transform = `translateX(${a.bars ? (a.bar / a.bars) * 100 : 0}%)`;
      setNow((was) => (was.bar === a.bar && was.bars === a.bars && was.part === a.part ? was : { bar: a.bar, bars: a.bars, part: a.part }));
    };
    look();
    const t = window.setInterval(look, 250);
    return () => window.clearInterval(t);
  }, [stream.id]);
  const parts = sectionsFor(path, now.bars);
  const next = parts.find((p) => p.bar > now.bar) ?? parts[0];
  return (
    <>
      <div className={s.part}>
        <b>{now.part}</b>
        <span>{now.bars ? `bar ${now.bar + 1}/${now.bars}` : ""}</span>
      </div>
      <div className={s.map} role="group" aria-label={`Parts of ${stream.name}`}>
        {parts.map((p) => (
          <button
            key={p.id}
            type="button"
            style={{ flexGrow: p.bars, "--energy": p.energy } as React.CSSProperties}
            data-now={(now.bar >= p.bar && now.bar < p.bar + p.bars) || undefined}
            aria-label={`Jump to ${p.name}, bar ${p.bar + 1}`}
            title={`${p.name}, bar ${p.bar + 1}`}
            onClick={() => mix.jumpStream(stream.id, p.bar)}
          />
        ))}
        <span ref={head} className={s.playhead} aria-hidden="true">
          <i />
        </span>
      </div>
      <Transport stream={stream} next={next} />
    </>
  );
}

function Transport({ stream, next }: { stream: Stream; next?: { bar: number; name: string } }) {
  const stopped = useStopped(stream.id);
  const playing = useJam((j) => j.playing);
  const on = playing && !stopped;
  return (
    <div className={s.transport}>
      <button type="button" aria-label={on ? `Stop ${stream.name}` : `Play ${stream.name}`} title={on ? "Stop this one" : "Play this one"} onClick={() => mix.playStream(stream.id, !on)}>
        <Icon name={on ? "square" : "play"} size={13} />
      </button>
      <button type="button" className={s.next} disabled={!next} title={next ? `Jump to ${next.name}, bar ${next.bar + 1}` : ""} onClick={() => next && mix.jumpStream(stream.id, next.bar)}>
        Next part
      </button>
    </div>
  );
}

export interface ColumnProps {
  stream: Stream;
  channels: Channel[];
  number: number;
  chosen: boolean;
  open: boolean;
  onChoose(): void;
  onOpen(): void;
  onChain(target: string, title: string): void;
  onDrag(c: Channel, e: React.PointerEvent): void;
  changed(): void;
}

export function Column({ stream, channels, number, chosen, open, onChoose, onOpen, onChain, onDrag, changed }: ColumnProps) {
  const heard = useMix((m) => m.heard[stream.id]) ?? stream.fader;
  const why = useMix((m) => {
    // the strongest pull on any of its stems says why
    let worst: { db: number; why: string } | null = null;
    for (const c of channels) {
      const p = m.pulls[c.id];
      if (p && (!worst || p.db < worst.db)) worst = p;
    }
    return worst?.why ?? "";
  });
  const fx = useMix((m) => m.chains[stream.id] ?? NONE);
  const leaving = useMix((m) => m.leaving.includes(stream.id));
  const [naming, setNaming] = useState(false);
  const cover = useCover(channels.map((c) => c.path));
  const face = useVessel(`face:${stream.id}`, { kind: "face", stream: stream.id, color: stream.color }, changed);
  const box = useVessel(`stream:${stream.id}`, { kind: "stream", stream: stream.id, color: stream.color }, changed);
  const hand = useFader(`${stream.name} fader`, stream.fader, (v) => {
    onChoose();
    mix.setFader(stream.id, v);
  }, () => mix.hold(stream.id));
  const ref = useBoth(hand.ref, box);
  const rename = (name: string) => {
    setNaming(false);
    if (name.trim() && name.trim() !== stream.name) mix.renameStream(stream.id, name.trim());
  };
  return (
    <section className={s.column} data-open={open || undefined} data-chosen={chosen || undefined} data-leaving={leaving || undefined} data-cover={cover ? "" : undefined} data-drop={stream.id} style={{ "--hue": stream.color, "--stems": open ? channels.length : 0 } as React.CSSProperties} aria-label={stream.name} onPointerDown={onChoose}>
      <div className={s.main}>
        <header className={s.head}>
          <div ref={face} className={s.face}>
            {number <= 9 && <span className={s.num}>{number}</span>}
            {channels.length > 0 && (
              <button type="button" className={s.off} aria-label={`Take ${stream.name} off the stage`} title="Take this song off" onPointerDown={(e) => e.stopPropagation()} onClick={() => mix.clearStreams([stream.id])}>
                <Icon name="x" size={12} />
              </button>
            )}
          </div>
          {naming ? (
            <input
              className={s.rename}
              autoFocus
              defaultValue={stream.name}
              aria-label={`New name for ${stream.name}`}
              onFocus={(e) => e.target.select()}
              onBlur={(e) => rename(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setNaming(false);
              }}
            />
          ) : (
            <h3 title={`${stream.name}. Double-click to rename`} onDoubleClick={() => setNaming(true)}>
              {stream.name}
            </h3>
          )}
        </header>
        <div
          {...hand}
          ref={ref}
          className={s.fader}
          data-tip-off=""
        >
          {leaving ? (
            <span className={s.why} style={{ bottom: at(Math.max(0.05, heard)) }} title="It goes when it is silent. Move its fader to keep it">
              leaving
            </span>
          ) : (
            <Ghost target={stream.id} value={stream.fader} heard={heard} why={why} name={stream.name} onTake={() => mix.hold(stream.id)} />
          )}
          {!channels.length && <p className={s.hollow}>Drag a stem here</p>}
        </div>
        {channels.length > 0 ? (
          <SongMap stream={stream} path={(channels.find((c) => c.role === "music") ?? channels[0]!).path} />
        ) : (
          <button type="button" className={s.drop} onClick={() => mix.removeStream(stream.id)}>
            Remove stream
          </button>
        )}
        <div className={s.foot}>
          <button type="button" aria-expanded={open} onClick={onOpen} disabled={!channels.length} aria-label={`${open ? "Close" : "Open"} the stems of ${stream.name}`}>
            {channels.map((c) => (
              <Glyph key={c.id} role={c.role} />
            ))}
            <Icon name={open ? "chevron-left" : "chevron-right"} size={12} />
          </button>
          <button type="button" data-fx={fx.length || undefined} aria-label={`Effects on ${stream.name}`} title="Its own effects" onClick={() => onChain(stream.id, stream.name)}>
            fx{fx.length || ""}
          </button>
        </div>
      </div>
      {open && (
        <div className={s.stems}>
          {channels.map((c) => (
            <Stem key={c.id} c={c} stream={stream} changed={changed} onDrag={onDrag} onChain={onChain} />
          ))}
        </div>
      )}
    </section>
  );
}
