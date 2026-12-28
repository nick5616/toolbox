/** One stem's lane across the print: its head, its blocks, and an invitation where it is empty. */
import { factor, inkHex, kindOf, roleLabel, trackIndex, type Row } from "../model";
import { useOverprint } from "../session";
import { duplicateLane, uidFor } from "../edit";
import { labelOf, useLabel } from "@/lib/trackLabels";
import { useBed, type Item } from "./bedState";
import { loudAt, type Heard } from "./loud";
import { sectionItems } from "./sectionMenu";
import { useMemo } from "react";
import { useCovers } from "@/lib/covers";
import { coverOf } from "./usePressPrint";
import { Rack } from "./Rack";
import { chorusIn } from "./choruses";
import { Block } from "./Block";
import { LaneHead } from "./LaneHead";
import s from "./Bed.module.css";

export interface LaneProps {
  row: Row;
  held: boolean;
  /** What the colours are read from. */
  heard: Heard;
  /** The song's own choruses, [bar, bars]. */
  choruses?: readonly (readonly [number, number])[] | undefined;
  /** Bars in sight: nothing outside them is drawn. */
  from: number;
  to: number;
  rack: boolean;
  setRack(open: boolean): void;
  /** Asks the engine; no span = the whole print. */
  ask(source: string, how: "fill" | "shuffle", from?: number, bars?: number): void;
  /** Opens Take out / Mix in for a stretch, at the pointer. */
  offer(source: string, from: number, bars: number, at: { clientX: number; clientY: number }): void;
  /** The next drag on this lane is the stretch for something else. */
  askSpan(source: string): void;
  setInk(track: string, ink: string, key?: string): void;
}

export function Lane({ row, held, heard, choruses, from, to, rack, setRack, ask, offer, askSpan, setInk }: LaneProps) {
  const bed = useBed();
  const { session, print, doc } = bed;
  const placed = trackIndex(doc).get(row.trackId);
  const f = factor(placed?.group.grid.bpm ?? 0, print.bpm);
  const solo = useOverprint((x) => x.solo.includes(row.trackId));
  const thinking = useOverprint((x) => x.thinking === `lane:${row.trackId}`);
  const press = useOverprint((x) => x.press);
  const mix = print.mix.find((m) => m.source === row.trackId);
  const path = placed?.track.path ?? "";
  const name = useLabel(path, roleLabel(row.role));
  const colour = inkHex(row.ink);
  // the clips of a song are windows on one picture, which runs on behind all its lanes
  const cover = useCovers((x) => (placed ? coverOf(placed.group, x.by) : ""));
  const nth = Math.max(0, placed?.group.tracks.findIndex((t) => t.id === row.trackId) ?? 0);
  const locked = print.locked.includes(row.trackId);
  const voice = row.role === "lead-vocal" || row.role === "backing-vocal";
  const groove = mix?.groove ?? "";
  const swings = print.swing > 0.005 && (groove === "swing" || (groove === "" && !voice));
  const twists = useOverprint((x) => x.menu?.twists);
  const sauces = useOverprint((x) => x.menu?.sauces);
  const genius = useOverprint((x) => x.menu?.genius);
  const twistName = (id: string) => twists?.find((t) => t.id === id)?.name ?? sauces?.find((k) => `sauce-${k.id}` === id)?.name ?? genius?.find((k) => `br-${k.id}` === id)?.name ?? id;
  const marks = press?.marks.filter((m) => m.source === row.trackId && m.twist !== "swing") ?? [];

  const gain = useMemo(() => (bar: number) => loudAt(heard, row.trackId, bar), [heard, row.trackId]);
  const seen = (bar: number, bars: number) => bar < to && bar + bars > from;
  const effects = mix?.effects ?? [];
  const playing = row.blocks.reduce((n, b) => n + b.bars, 0);
  const presence = mix?.presence ?? Math.min(1, playing / Math.max(1, print.bars));

  const hold = () => {
    const sel = useOverprint.getState().selection;
    useOverprint.setState({ selection: { trackId: row.trackId, from: sel?.trackId === row.trackId ? sel.from : 0, bars: sel?.bars ?? 8 } });
  };

  const items = (): Item[] => {
    const others = doc.groups.flatMap((g) => g.tracks.filter((t) => t.id !== row.trackId && t.role !== "full-mix").map((t) => ({ label: `${labelOf(t.path, roleLabel(t.role))} · ${g.name}`, run: () => session.editPrint((p) => duplicateLane(p, row.trackId, t.id, uidFor(p))) })));
    return [
      { label: row.blocks.length ? "Mix in more…" : "Mix in…", run: () => offer(row.trackId, 0, print.bars, { clientX: -1, clientY: -1 }) },
      { label: "Take it all out", disabled: !row.blocks.length, run: () => void session.takeOut(row.trackId) },
      { label: "Effects for this track", checked: rack, run: () => setRack(!rack) },
      { label: "Shuffle this track", disabled: !row.blocks.length, run: () => ask(row.trackId, "shuffle") },
      { label: "Something else here…", disabled: !row.blocks.length, run: () => askSpan(row.trackId) },
      { label: "Export just this track", disabled: !row.blocks.length, run: () => void session.exportLanes([row.trackId], `${row.group} - ${name}`) },
      { label: "Duplicate to…", disabled: !row.blocks.length || !others.length, sub: others },
      { label: "Lock: reprinting keeps it", checked: locked, run: () => session.toggleLock(row.trackId) },
      ...([["", voice ? "Swing: leave the voice straight" : "Swing: follow the print"], ["swing", "Swing: always"], ["straight", "Swing: straight"]] as const).map(([id, label]) => ({ label, checked: groove === id, run: () => session.setMix(row.trackId, { groove: id }) })),
      { label: "Clear the track", disabled: !row.blocks.length, run: () => session.editPrint((p) => ({ ...p, blocks: p.blocks.filter((b) => b.source !== row.trackId) })) },
      { label: "Colour", sub: [{ label: "Colour", colour: { now: colour, pick: (ink: string, key?: string) => setInk(row.trackId, ink, key) } }] },
    ];
  };

  const slice = (print.swingGrid || 16) === 8 ? 1 / 8 : 1 / 16;

  /** The section under a bar, or the empty gap around it. */
  const stretchAt = (bar: number): [number, number] => {
    const sec = print.sections.find((x) => bar >= x.bar && bar < x.bar + x.bars);
    let a = sec?.bar ?? Math.floor(bar / 8) * 8;
    let z = sec ? sec.bar + sec.bars : a + 8;
    for (const b of row.blocks) {
      if (b.bar + b.bars <= bar) a = Math.max(a, b.bar + b.bars);
      if (b.bar > bar) z = Math.min(z, b.bar);
    }
    return [a, Math.max(1, z - a)];
  };
  const barOf = (e: { clientX: number; currentTarget: Element }) => (e.clientX - e.currentTarget.getBoundingClientRect().left) / bed.px;

  return (
    <>
    <div className={s.row} data-held={held} style={{ ["--ink" as string]: colour }}>
      <LaneHead
        name={name}
        path={path}
        own={roleLabel(row.role)}
        detail={row.group}
        colour={colour}
        db={mix?.gainDb ?? 0}
        muted={row.muted}
        solo={solo}
        held={held}
        canMute={row.blocks.length > 0}
        presence={presence}
        onPresence={(v) => void session.setPresence(row.trackId, v)}
        effects={effects.filter((x) => !x.off).length}
        onEffects={() => setRack(!rack)}
        pickColour={(ink, key) => setInk(row.trackId, ink, key)}
        onHold={hold}
        onMute={() => session.mute(row.trackId, !row.muted)}
        onSolo={() => session.toggleSolo(row.trackId)}
        onLevel={(db) => session.setMix(row.trackId, { gainDb: db })}
        items={items}
      />
      <div
        className={s.track}
        data-lane={row.trackId}
        data-empty={!row.blocks.length}
        data-locked={locked}
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget) return;
          hold();
          bed.sweep(e, row.trackId);
        }}
        onPointerMove={(e) => {
          if (e.target === e.currentTarget) bed.hover((e.clientX - e.currentTarget.getBoundingClientRect().left) / bed.px, "");
        }}
        onClick={(e) => {
          // a press that didn't travel: the choice for what's under the pointer
          if (e.target !== e.currentTarget) return;
          const bar = barOf(e);
          if (bar >= 0 && bar < print.bars) offer(row.trackId, ...stretchAt(bar), e);
        }}
        onContextMenu={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          const bar = barOf(e);
          const sec = print.sections.find((x) => bar >= x.bar && bar < x.bar + x.bars);
          const at = { clientX: e.clientX, clientY: e.clientY };
          bed.menu(
            { x: e.clientX, y: e.clientY },
            () => [
              { label: "Mix in here…", run: () => offer(row.trackId, ...stretchAt(bar), at) },
              ...(sec ? [{ label: `Section: ${sec.name}`, sub: sectionItems(session, print, sec, bed.playFrom) }] : []),
              ...items(),
            ],
            name,
          );
        }}
      >
        {swings &&
          bed.px * slice > 5 &&
          Array.from({ length: Math.max(0, Math.min(1600, Math.ceil((Math.min(to, print.bars) - Math.max(0, from)) / slice / 2))) }, (_, j) => {
            const i = j + Math.floor(Math.max(0, from) / slice / 2);
            return <span key={i} className={s.groove} style={{ left: ((i * 2 + 1) * slice + (print.swing * slice) / 3) * bed.px }} />;
          })}
        {swings && bed.px * slice <= 5 && <span className={s.swingLine} aria-hidden style={{ backgroundSize: `${bed.px * 4}px 5px`, backgroundPositionX: `0, ${bed.px * (2 + print.swing * (2 / 3))}px` }} />}
        {swings && bed.px * slice <= 5 && <span className={s.swingTag}>swung {Math.round(print.swing * 100)}%</span>}
        {row.blocks
          .filter((b) => seen(b.bar, b.bars))
          .map((b) => (
            <Block key={b.id} b={b} f={f} ink={colour} kind={kindOf(row.role)} gain={gain} name={`${name}, ${row.group}`} locked={locked || print.locked.includes(b.id)} broken={press?.breaks.some((x) => x.blocks?.includes(b.id)) ?? false} lines={bed.lines(row.trackId)} words={bed.words(row.trackId)} home={bed.home(b.id)} cover={cover} nth={nth} />
          ))}
        {choruses &&
          row.blocks
            .filter((b) => seen(b.bar, b.bars) && !b.reverse && !b.loop)
            .flatMap((b) =>
              chorusIn(b, f, choruses).map(([a, z]) => (
                <span key={`${b.id}/${a}`} className={s.chorus} title="This is the song’s chorus" style={{ left: a * bed.px, width: (z - a) * bed.px }}>
                  {(z - a) * bed.px > 34 && "★ chorus"}
                </span>
              )),
            )}
        {(press?.quiet ?? [])
          .filter((m) => m.source === row.trackId && seen(m.bar, m.bars))
          .map((m, i) => (
            <span key={`q${i}`} className={s.quiet} style={{ left: m.bar * bed.px, width: Math.max(3, m.bars * bed.px) }}>
              {m.bars * bed.px > 70 && <span>{m.twist ? `Quiet: ${twistName(m.twist)}` : "Quiet here"}</span>}
            </span>
          ))}
        {marks
          .filter((m) => seen(m.bar, m.bars))
          .map((m, i) => (
            <span key={i} className={s.mark} style={{ left: m.bar * bed.px, width: Math.max(4, m.bars * bed.px) }}>
              {m.bars * bed.px > 110 && <span>{twistName(m.twist)}</span>}
            </span>
          ))}
        {!row.blocks.length && (
          <button type="button" className={s.invite} disabled={thinking} onClick={(e) => offer(row.trackId, 0, print.bars, e)}>
            {thinking ? "Listening…" : "Mix in"}
          </button>
        )}
      </div>
    </div>
    {rack && <Rack source={row.trackId} name={name} colour={colour} />}
    </>
  );
}
