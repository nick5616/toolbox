/**
 * The board: a slider for every song and for every track in it. The sliders
 * say what she wants to hear more of; who plays when, on which beat and how
 * loud is worked out as she goes (mix/slots.ts, mix/sync.ts).
 */
import { ContextMenu, type ContextItem } from "@/editor/timeline/ContextMenu";
import { ToolGlyph } from "@/components";
import { useWindowKey } from "@/lib/shortcuts";
import { useRef, useState } from "react";
import { useFrame } from "../decks/hooks";
import { Chain } from "../mix/Chain";
import { mix, useHands, useMembers, useMix } from "../mix/board";
import { Keys } from "../mix/Keys";
import { Master } from "../mix/Master";
import { Queue } from "../mix/Queue";
import { KINDS } from "../mix/slots";
import type { Stream } from "../mix/types";
import { jamBoard, useJam, type Channel } from "../store";
import { Places } from "./Places";
import { Row } from "./Row";
import { lights } from "./Track";
import m from "../mix/mix.module.css";
import s from "./board.module.css";

type Menu = { x: number; y: number; items: ContextItem[] };

/** How loud a track is, 0..1 over what matters, falling slower than it rises. */
const seen = new Map<string, number>();
function shine(): void {
  const engine = jamBoard().engine;
  const playing = engine?.state().playing;
  for (const [id, el] of lights) {
    const l = playing ? engine?.levels(id) : undefined;
    const now = l && l.rms > 1e-4 ? Math.max(0, Math.min(1, (20 * Math.log10(l.rms) + 46) / 38)) : 0;
    const was = seen.get(id) ?? 0;
    const v = now > was ? was + (now - was) * 0.6 : was * 0.9;
    if (Math.abs(v - was) < 0.004) continue;
    seen.set(id, v);
    el.style.opacity = v.toFixed(3);
  }
}

export function Board({ dropId, record, add }: { dropId: string; record: React.ReactNode; add: React.ReactNode }) {
  const streams = useMix((x) => x.streams);
  const channels = useJam((j) => j.channels);
  const busy = useJam((j) => j.busy);
  const ready = useJam((j) => j.ready);
  const strict = useMix((x) => x.strict);
  useMembers();
  const [menu, setMenu] = useState<Menu | null>(null);
  const [chain, setChain] = useState<{ target: string; title: string } | null>(null);
  const [keys, setKeys] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useFrame(shine);
  const of = new Map<string, Channel[]>();
  for (const c of channels) of.set(c.side, [...(of.get(c.side) ?? []), c]);
  const songs = streams.filter((x) => of.has(x.id));

  useWindowKey("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof HTMLElement && e.target.closest("input, select, textarea"))) return;
    const n = Number(e.key);
    if (n >= 1 && n <= 9) {
      const el = list.current?.querySelector<HTMLElement>(`[data-song="${n}"]`);
      if (!el) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Escape" && (chain || keys)) {
      e.preventDefault();
      if (chain) setChain(null);
      else setKeys(false);
    }
  });

  const songMenu = (x: Stream): ContextItem[] => {
    const beat = 60 / useJam.getState().tempoBpm;
    return [
      { id: "next", label: "Next part", icon: "skip-forward", onSelect: () => mix.nextPart(x.id, 1) },
      { id: "last", label: "Part before", icon: "skip-back", onSelect: () => mix.nextPart(x.id, -1) },
      { id: "later", label: "A beat later", separator: true, tip: "When its first beat was heard wrong. It stays like that", onSelect: () => mix.nudge(x.id, -beat) },
      { id: "sooner", label: "A beat sooner", onSelect: () => mix.nudge(x.id, beat) },
      { id: "bit-later", label: "A hair later (10 ms)", onSelect: () => mix.nudge(x.id, -0.01) },
      { id: "bit-sooner", label: "A hair sooner (10 ms)", onSelect: () => mix.nudge(x.id, 0.01) },
      { id: "plain", label: "As it was heard", disabled: Math.abs(x.nudge) < 1e-6, onSelect: () => mix.nudge(x.id, -x.nudge) },
      { id: "fx", label: "Its effects", icon: "sliders-horizontal", separator: true, onSelect: () => setChain({ target: x.id, title: x.name }) },
      { id: "off", label: "Take it off", icon: "x", onSelect: () => mix.clearStreams([x.id]) },
    ];
  };
  const trackMenu = (c: Channel, song: string): ContextItem[] => {
    const held = useHands.getState().held.includes(c.id);
    const v = useJam.getState().values;
    const muted = (v[`${c.id}/mute`] ?? 0) >= 0.5;
    const solo = (v[`${c.id}/solo`] ?? 0) >= 0.5;
    return [
      { id: "hold", label: held ? "Let it take turns again" : "Keep it in", icon: held ? "lock-open" : "lock", tip: "It plays whatever the limits say", onSelect: () => (held ? mix.release(c.id) : mix.hold(c.id)) },
      { id: "solo", label: solo ? "Not alone any more" : "Hear it alone", onSelect: () => jamBoard().toggle(c.id, "solo") },
      { id: "mute", label: muted ? "Unmute" : "Mute", onSelect: () => jamBoard().toggle(c.id, "mute") },
      { id: "fx", label: "Its effects", icon: "sliders-horizontal", separator: true, onSelect: () => setChain({ target: c.id, title: `${c.name} · ${song}` }) },
      { id: "own", label: "A row of its own", onSelect: () => mix.moveChannel(c.id, "new") },
      { id: "off", label: "Take this track off", icon: "x", onSelect: () => void jamBoard().removeChannel(c.id) },
    ];
  };

  return (
    <div className={m.mixer}>
      <div className={`${m.body} on-dark`}>
        <div className={s.board} data-strict={strict || undefined}>
          {songs.length ? (
            <>
              <header className={s.heads}>
                <Places kind="all" />
                {KINDS.map((k) => (
                  <Places key={k} kind={k} />
                ))}
              </header>
              <div ref={list} className={s.rows}>
                {songs.map((x, i) => (
                  <Row key={x.id} stream={x} channels={of.get(x.id)!} number={i + 1} onMenu={(e, what) => setMenu({ ...e, items: "stream" in what ? songMenu(what.stream) : trackMenu(what.channel, what.song) })} />
                ))}
                <div className={s.more}>{busy ? <span role="status">{busy}…</span> : add}</div>
              </div>
            </>
          ) : (
            <div className={s.nothing}>
              <ToolGlyph id="jam" size={120} />
              <p role="status">{busy || !ready ? "One moment…" : "Drop songs here. Every one gets a slider, and so does every track in it."}</p>
              {ready && !busy && <div>{add}</div>}
            </div>
          )}
          {chain && <Chain target={chain.target} title={chain.title} onClose={() => setChain(null)} />}
          {keys && !chain && <Keys stemsOf={of} onClose={() => setKeys(false)} />}
        </div>
        <Queue dropId={dropId} />
      </div>
      <Master record={record} strict="Sliders are only volumes" said={strict ? "Everything you slide up plays" : "Slide up what you want more of. The rest makes room, in time"} keys={keys && !chain} onKeys={() => (setChain(null), setKeys(!!chain || !keys))} />
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
