/** One stem's lane across the print: its head, its blocks, and an invitation where it is empty. */
import { factor, inkHex, roleLabel, trackIndex, type Row } from "../model";
import { useOverprint } from "../session";
import { duplicateLane, uidFor } from "../edit";
import { labelOf, useLabel } from "@/lib/trackLabels";
import { barsText, useBed, type Item } from "./bed";
import { Block } from "./Block";
import { LaneHead } from "./LaneHead";
import s from "./Bed.module.css";

/** A stretch being asked about, or one the engine has just answered. */
export interface Offer {
  source: string;
  from: number;
  bars: number;
  /** What the lane held before, when something was just brought in or shuffled. */
  before?: Row["blocks"];
}

export interface LaneProps {
  row: Row;
  held: boolean;
  offer: Offer | null;
  /** Asks the engine; no span = the whole print. */
  ask(source: string, how: "fill" | "shuffle", from?: number, bars?: number): void;
  takeOut(o: Offer): void;
  /** The next drag on this lane is the stretch for something else. */
  askSpan(source: string): void;
  setInk(track: string, ink: string, key?: string): void;
}

export function Lane({ row, held, offer, ask, takeOut, askSpan, setInk }: LaneProps) {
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
  const locked = print.locked.includes(row.trackId);
  const voice = row.role === "lead-vocal" || row.role === "backing-vocal";
  const groove = mix?.groove ?? "";
  const swings = print.swing > 0.005 && (groove === "swing" || (groove === "" && !voice));
  const twists = useOverprint((x) => x.menu?.twists);
  const twistName = (id: string) => twists?.find((t) => t.id === id)?.name ?? id;
  const marks = press?.marks.filter((m) => m.source === row.trackId && m.twist !== "swing") ?? [];

  const hold = () => {
    const sel = useOverprint.getState().selection;
    useOverprint.setState({ selection: { trackId: row.trackId, from: sel?.trackId === row.trackId ? sel.from : 0, bars: sel?.bars ?? 8 } });
  };

  const items = (): Item[] => {
    const others = doc.groups.flatMap((g) => g.tracks.filter((t) => t.id !== row.trackId && t.role !== "full-mix").map((t) => ({ label: `${labelOf(t.path, roleLabel(t.role))} · ${g.name}`, run: () => session.editPrint((p) => duplicateLane(p, row.trackId, t.id, uidFor(p))) })));
    return [
      { label: "Shuffle this track", disabled: !row.blocks.length, run: () => ask(row.trackId, "shuffle") },
      { label: row.blocks.length ? "Something else here…" : "Bring it in", run: () => (row.blocks.length ? askSpan(row.trackId) : ask(row.trackId, "fill")) },
      { label: "Export just this track", disabled: !row.blocks.length, run: () => void session.exportLanes([row.trackId], `${row.group} - ${name}`) },
      { label: "Duplicate to…", disabled: !row.blocks.length || !others.length, sub: others },
      { label: "Lock: reprinting keeps it", checked: locked, run: () => session.toggleLock(row.trackId) },
      ...([["", voice ? "Swing: leave the voice straight" : "Swing: follow the print"], ["swing", "Swing: always"], ["straight", "Swing: straight"]] as const).map(([id, label]) => ({ label, checked: groove === id, run: () => session.setMix(row.trackId, { groove: id }) })),
      { label: "Clear the track", disabled: !row.blocks.length, run: () => session.editPrint((p) => ({ ...p, blocks: p.blocks.filter((b) => b.source !== row.trackId) })) },
      { label: "Colour", sub: [{ label: "Colour", colour: { now: colour, pick: (ink: string, key?: string) => setInk(row.trackId, ink, key) } }] },
    ];
  };

  const mine = offer?.source === row.trackId ? offer : null;
  const slice = (print.swingGrid || 16) === 8 ? 1 / 8 : 1 / 16;

  return (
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
        onContextMenu={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          const bar = (e.clientX - e.currentTarget.getBoundingClientRect().left) / bed.px;
          const sec = print.sections.find((x) => bar >= x.bar && bar < x.bar + x.bars);
          bed.menu({ x: e.clientX, y: e.clientY }, () => [...(sec ? [{ label: `${row.blocks.length ? "Something else" : "Bring it in"} for ${sec.name}`, run: () => ask(row.trackId, row.blocks.length ? "shuffle" : "fill", sec.bar, sec.bars) }] : []), ...items()], name);
        }}
      >
        {swings &&
          bed.px * slice > 5 &&
          Array.from({ length: Math.min(1600, Math.floor(print.bars / slice / 2)) }, (_, i) => <span key={i} className={s.groove} style={{ left: ((i * 2 + 1) * slice + (print.swing * slice) / 3) * bed.px }} />)}
        {swings && bed.px * slice <= 5 && <span className={s.swingLine} aria-hidden style={{ backgroundSize: `${bed.px * 4}px 5px`, backgroundPositionX: `0, ${bed.px * (2 + print.swing * (2 / 3))}px` }} />}
        {swings && bed.px * slice <= 5 && <span className={s.swingTag}>swung {Math.round(print.swing * 100)}%</span>}
        {row.blocks.map((b) => (
          <Block key={b.id} b={b} f={f} ink={colour} name={`${name}, ${row.group}`} locked={locked || print.locked.includes(b.id)} broken={press?.breaks.some((x) => x.blocks?.includes(b.id)) ?? false} lines={bed.lines(row.trackId)} />
        ))}
        {(press?.quiet ?? [])
          .filter((m) => m.source === row.trackId)
          .map((m, i) => (
            <span key={`q${i}`} className={s.quiet} style={{ left: m.bar * bed.px, width: Math.max(3, m.bars * bed.px) }}>
              {m.bars * bed.px > 70 && <span>{m.twist ? `Quiet: ${twistName(m.twist)}` : "Quiet here"}</span>}
            </span>
          ))}
        {marks.map((m, i) => (
          <span key={i} className={s.mark} style={{ left: m.bar * bed.px, width: Math.max(4, m.bars * bed.px) }}>
            {m.bars * bed.px > 110 && <span>{twistName(m.twist)}</span>}
          </span>
        ))}
        {!row.blocks.length && !mine && (
          <button type="button" className={s.invite} disabled={thinking} onClick={() => ask(row.trackId, "fill")}>
            {thinking ? "Listening…" : "Bring it in"}
          </button>
        )}
        {mine && (
          <>
            <span className={s.span} style={{ left: mine.from * bed.px, width: mine.bars * bed.px }} />
            <span className={s.offer} style={{ left: Math.max(0, mine.from) * bed.px + 4 }}>
              {mine.before ? (
                <>
                  <button type="button" disabled={thinking} onClick={() => ask(row.trackId, "shuffle", mine.from, mine.bars)}>
                    {thinking ? "Listening…" : "Something else"}
                  </button>
                  <button type="button" onClick={() => takeOut(mine)}>
                    Take it out
                  </button>
                </>
              ) : (
                <button type="button" disabled={thinking} onClick={() => ask(row.trackId, row.blocks.some((b) => b.bar < mine.from + mine.bars && b.bar + b.bars > mine.from) ? "shuffle" : "fill", mine.from, mine.bars)}>
                  {thinking ? "Listening…" : `${row.blocks.some((b) => b.bar < mine.from + mine.bars && b.bar + b.bars > mine.from) ? "Something else" : "Bring it in"} · ${barsText(mine.from, mine.bars)}`}
                </button>
              )}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
