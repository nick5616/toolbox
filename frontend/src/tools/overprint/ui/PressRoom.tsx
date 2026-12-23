/**
 * The press bed. Left, the sheet itself. Right, what's on it: every separation
 * is a layer laid across the print's time, and under them the whole of the one
 * you're holding, to cut a stretch from and lay down.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { SectionStrip } from "./SectionStrip";
import { Icon } from "@/components";
import { useJobs } from "@/state/jobs";
import { clock, energyAt, factor, inkHex, ownBarAt, pressPrintOf, rowsOf, roleLabel, trackIndex, type Block, type Print, type Row, type Study } from "../model";
import { openPrint, useOverprint, type Session } from "../session";
import { Blueprint } from "./Blueprint";
import { PressControls } from "./PressControls";
import { printOn } from "./press";
import s from "./Overprint.module.css";

export function PressRoom({ session }: { session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const print = openPrint(doc);
  const listening = useOverprint((x) => x.listening.length > 0);

  if (!print) {
    return (
      <div className={`${s.paper} ${s.blank}`}>
        <h2 className={s.wood}>{listening ? "Inking up" : "Nothing on the bed"}</h2>
        <p>{listening ? "The first print is pulled as soon as the songs have been heard." : "Pull a print from the songs on the sheet, or take one down from the wall."}</p>
        <button type="button" className={`${s.key} ${s.primary}`} disabled={listening || !doc.groups.length} onClick={() => void session.pull()}>
          Pull a print
        </button>
      </div>
    );
  }
  return <Bed key={print.id} print={print} session={session} />;
}

function Bed({ print, session }: { print: Print; session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const studies = useOverprint((x) => x.studies);
  const press = useOverprint((x) => x.press);
  const playing = useOverprint((x) => x.playing);
  const cueing = useOverprint((x) => x.cueing);
  const solo = useOverprint((x) => x.solo);
  const selection = useOverprint((x) => x.selection);
  const blueprint = useOverprint((x) => x.blueprint);
  const warping = useOverprint((x) => x.warping);
  const busy = useOverprint((x) => x.wallBusy);
  const jobs = useJobs((j) => j.byId);
  const [at, setAt] = useState(0); // where the next stretch goes, in print bars

  const rows = useMemo(() => rowsOf(doc, print), [doc, print]);
  const pp = useMemo(() => pressPrintOf(doc, print, studies), [doc, print, studies]);
  const barSec = 240 / (print.bpm || 120);
  const seconds = print.bars * barSec;
  const inking = warping.length ? Math.max(0.04, warping.reduce((a, id) => a + (jobs[id]?.progress ?? 0), 0) / warping.length) : undefined;
  const broken = useMemo(() => new Set((press?.breaks ?? []).flatMap((b) => b.blocks ?? [])), [press]);

  const held = rows.find((r) => r.trackId === selection?.trackId) ?? rows.find((r) => r.blocks.length) ?? rows[0];
  useEffect(() => {
    if (!held || selection?.trackId === held.trackId) return;
    const first = held.blocks[0];
    const group = doc.groups.find((g) => g.id === held.groupId);
    const f = factor(group?.grid.bpm ?? 0, print.bpm);
    useOverprint.setState({ selection: { trackId: held.trackId, from: first ? Math.max(0, Math.round(first.offset / f)) : 0, bars: 8 } });
  }, [held, selection, doc, print.bpm]);

  // the sheet and the playheads follow the sound, without re-rendering the room
  const sheet = useRef<HTMLCanvasElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const head = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    let drawn = "";
    const tick = () => {
      const c = sheet.current;
      const on = useOverprint.getState().playing;
      const sec = on ? session.now() : at * barSec;
      if (c && pp.groups.length) {
        const width = Math.max(240, Math.min(960, Math.round((c.clientWidth || 360) * (window.devicePixelRatio || 1))));
        const playhead = on ? Math.round((sec / seconds) * 720) / 720 : undefined;
        const key = `${width}/${playhead}/${inking?.toFixed(2)}`;
        if (key !== drawn) {
          drawn = key;
          printOn(c, pp, width, { playhead, progress: inking });
        }
      }
      if (time.current) time.current.textContent = `${clock(sec)} / ${clock(seconds)}`;
      if (head.current) head.current.style.left = `${Math.min(100, (100 * sec) / seconds)}%`;
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [session, pp, at, barSec, seconds, inking]);

  const goTo = (bar: number) => {
    const b = Math.max(0, Math.min(print.bars - 1, bar));
    setAt(b);
    session.seek(b * barSec);
  };
  const playheadBar = () => (useOverprint.getState().playing ? Math.round(session.now() / barSec) : at);

  const columns = `${(400 / print.bars).toFixed(4)}%`;

  return (
    <div className={s.press}>
      <div className={s.sheetSide}>
        <input className={s.printName} aria-label="Print name" title={print.name} value={print.name} onChange={(e) => session.replacePrint({ ...print, name: e.target.value })} />
        <div className={s.sheetBox}>
          <canvas ref={sheet} role="img" aria-label={`The print: ${print.reason}`} />
        </div>
        <div className={s.transport}>
          <button
            type="button"
            className={`${s.key} ${s.primary}`}
            data-tip="Play or stop (Space)"
            onClick={() => (playing || cueing ? session.stop() : void session.play(at * barSec))}
          >
            {cueing && !playing ? "Loading…" : playing ? "Stop" : "Play"}
          </button>
          <span ref={time} className={s.time} />
          <button type="button" className={s.key} style={{ marginLeft: "auto" }} disabled={!!busy} data-tip={print.locked.length ? "Makes the rest again. What's locked stays exactly as it is." : "Lock layers or blocks, then make the rest again"} onClick={() => void session.reprint()}>
            {busy === "reprint" ? "Inking…" : print.locked.length ? "Reprint the rest" : "Reprint"}
          </button>
          <button type="button" className={s.key} data-tip="Another version from the same songs" onClick={() => void session.pull()}>
            Pull another
          </button>
        </div>
        <PressControls print={print} session={session} />
        <p className={s.reason}>
          {print.reason}
          {press?.breaks.length ? ` ${press.breaks[0]!.message}${press.breaks.length > 1 ? ` (and ${press.breaks.length - 1} more)` : ""}` : ""}
          {press?.notes.length ? ` ${press.notes[0]}` : ""}
        </p>
      </div>

      <div className={s.bedSide}>
        {blueprint ? (
          <>
            <div className={s.row} style={{ justifyContent: "flex-start" }}>
              <button type="button" className={`${s.key} ${s.small}`} data-tip="Back to the press bed (B)" onClick={() => useOverprint.setState({ blueprint: false })}>
                The bed
              </button>
            </div>
            <Blueprint doc={doc} print={print} session={session} />
          </>
        ) : (
          <div className={`${s.paper} ${s.bed}`} role="group" aria-label="Separations on the press bed">
            <span id="op-block-keys" hidden>
              Arrows move, shift and arrows resize, delete removes, L locks.
            </span>
            <div className={`${s.line} ${s.ruler}`}>
              <div className={s.label} style={{ boxShadow: "none" }}>
                <button type="button" className={`${s.key} ${s.small}`} data-tip="Blocks by number (B)" onClick={() => useOverprint.setState({ blueprint: true })}>
                  Blueprint
                </button>
              </div>
              <div
                className={s.lane}
                role="slider"
                tabIndex={0}
                aria-label="Position"
                aria-valuemin={1}
                aria-valuemax={print.bars}
                aria-valuenow={at + 1}
                aria-valuetext={`bar ${at + 1}`}
                style={{ ["--four" as string]: columns }}
                onPointerDown={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  goTo(Math.floor(((e.clientX - r.left) / r.width) * print.bars));
                }}
                onKeyDown={(e) => {
                  const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                  if (!d) return;
                  e.preventDefault();
                  goTo(playheadBar() + d * (e.shiftKey ? 8 : 1));
                }}
              >
                {print.sections.map((sec) => (
                  <span key={sec.id} className={s.section} style={{ left: `${(100 * sec.bar) / print.bars}%`, width: `${(100 * sec.bars) / print.bars}%` }}>
                    {sec.name}
                  </span>
                ))}
              </div>
            </div>
            <SectionStrip print={print} session={session} />
            <div
              className={s.layers}
              onPointerDown={(e) => {
                // anywhere that isn't a block or a button seeks
                const lane = (e.target as HTMLElement).closest(`.${s.lane}`);
                if (!lane || e.target !== lane) return;
                const r = lane.getBoundingClientRect();
                goTo(Math.floor(((e.clientX - r.left) / r.width) * print.bars));
              }}
            >
              {rows.map((r) => (
                <Layer key={r.trackId} row={r} print={print} session={session} study={studies.get(r.trackId)} held={held?.trackId === r.trackId} solo={solo.includes(r.trackId)} broken={broken} columns={columns} />
              ))}
              <Loose print={print} sounds={new Set(doc.sounds.map((x) => x.id))} columns={columns} />
              <div style={{ position: "absolute", top: 0, bottom: 0, right: 0, pointerEvents: "none" }} className={s.heads}>
                <div ref={head} className={s.playhead} />
              </div>
            </div>
          </div>
        )}
        {!blueprint && held && <Stone row={held} session={session} study={studies.get(held.trackId)} onLay={() => session.layStretch(playheadBar())} at={at} />}
      </div>
    </div>
  );
}

/** The one-shots and loose sounds on the print, as ticks; their numbers are on the blueprint. */
function Loose({ print, sounds, columns }: { print: Print; sounds: ReadonlySet<string>; columns: string }) {
  const hits = print.blocks.filter((b) => sounds.has(b.source));
  if (!hits.length) return null;
  return (
    <div className={s.line} style={{ ["--ink" as string]: "var(--op-on-paper)", ["--four" as string]: columns }}>
      <div className={s.label}>
        <span className={s.who}>
          <b>Pattern &amp; loose</b>
          <small>{hits.length} hits</small>
        </span>
      </div>
      <div className={s.lane} role="img" aria-label={`${hits.length} one-shots and loose sounds`}>
        {hits.map((b) => (
          <span key={b.id} className={s.tick} data-muted={b.muted} style={{ left: `${(100 * b.bar) / print.bars}%`, width: `max(1.5px, ${(100 * b.bars) / print.bars}% - 1px)` }} />
        ))}
      </div>
    </div>
  );
}

/** A lane's energy as one filled outline, `n` quarter bars wide. */
function outline(value: (i: number) => number, n: number): string {
  const top: string[] = [];
  const bottom: string[] = [];
  for (let i = 0; i < n; i++) {
    const h = Math.max(0.02, value(i)) / 2;
    top.push(`L${i} ${(0.5 - h).toFixed(3)}L${i + 0.85} ${(0.5 - h).toFixed(3)}`);
    bottom.unshift(`L${i + 0.85} ${(0.5 + h).toFixed(3)}L${i} ${(0.5 + h).toFixed(3)}`);
  }
  return `M0 .5${top.join("")}${bottom.join("")}Z`;
}

interface LayerProps {
  row: Row;
  print: Print;
  session: Session;
  study: Study | undefined;
  held: boolean;
  solo: boolean;
  broken: Set<string>;
  columns: string;
}

function Layer({ row, print, session, study, held, solo, broken, columns }: LayerProps) {
  const doc = useOverprint((x) => x.history.present);
  const placed = trackIndex(doc).get(row.trackId);
  const f = factor(placed?.group.grid.bpm ?? 0, print.bpm);
  const hold = (from?: number, bars?: number) => {
    const sel = useOverprint.getState().selection;
    useOverprint.setState({ selection: { trackId: row.trackId, from: from ?? (sel?.trackId === row.trackId ? sel.from : 0), bars: bars ?? sel?.bars ?? 8 } });
  };
  const name = `${roleLabel(row.role)}, ${row.group}`;
  return (
    <div className={s.line} data-on={held} style={{ ["--ink" as string]: inkHex(row.ink), ["--four" as string]: columns }}>
      <div className={s.label}>
        <button type="button" className={s.who} aria-pressed={held} aria-label={`Hold ${name}`} onClick={() => hold()}>
          <b>{roleLabel(row.role)}</b>
          <small title={row.group}>{row.group.split(" – ").pop()}</small>
        </button>
        <button type="button" className={`${s.key} ${s.small}`} aria-pressed={row.muted} aria-label={`Mute ${name}`} disabled={!row.blocks.length} onClick={() => session.mute(row.trackId, !row.muted)}>
          M
        </button>
        <button type="button" className={`${s.key} ${s.small}`} aria-pressed={solo} aria-label={`Solo ${name}`} onClick={() => session.toggleSolo(row.trackId)}>
          S
        </button>
        <button type="button" className={`${s.key} ${s.small}`} aria-pressed={print.locked.includes(row.trackId)} aria-label={`Lock ${name}`} data-tip="Lock the layer: reprinting and breeding keep it as it is" disabled={!row.blocks.length && !print.locked.includes(row.trackId)} onClick={() => session.toggleLock(row.trackId)}>
          <Icon name={print.locked.includes(row.trackId) ? "lock" : "lock-open"} size={11} />
        </button>
      </div>
      <div className={s.lane}>
        {row.blocks.map((b) => (
          <Piece key={b.id} locked={print.locked.includes(b.id) || print.locked.includes(row.trackId)} block={b} print={print} session={session} study={study} f={f} name={name} broken={broken.has(b.id)} onHold={() => hold(Math.max(0, Math.round(b.offset / f)), Math.max(1, Math.round(b.bars / f)))} />
        ))}
      </div>
    </div>
  );
}

function Piece({ block: b, print, session, study, f, name, broken, onHold, locked }: { locked: boolean; block: Block; print: Print; session: Session; study: Study | undefined; f: number; name: string; broken: boolean; onHold(): void }) {
  const [drag, setDrag] = useState<{ kind: "move" | "size"; x: number; bars: number; perBar: number; delta: number } | null>(null);
  const bar = b.bar + (drag?.kind === "move" ? drag.delta : 0);
  const bars = Math.max(1, b.bars + (drag?.kind === "size" ? drag.delta : 0));
  const n = Math.max(1, Math.round(bars * 4));
  const d = useMemo(() => outline((i) => energyAt(study, ownBarAt({ ...b, bars }, b.bar + i / 4, f, study?.bars ?? 0)), n), [study, b, bars, f, n]);

  const start = (e: ReactPointerEvent<HTMLButtonElement>, kind: "move" | "size") => {
    e.stopPropagation();
    const lane = e.currentTarget.closest(`.${s.lane}`);
    if (!lane) return;
    onHold();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ kind, x: e.clientX, bars: b.bars, perBar: lane.clientWidth / print.bars, delta: 0 });
  };
  const move = (e: ReactPointerEvent) => {
    if (!drag) return;
    const raw = (e.clientX - drag.x) / drag.perBar;
    const delta = e.altKey ? Math.round(raw * 4) / 4 : Math.round(raw);
    if (delta !== drag.delta) setDrag({ ...drag, delta });
  };
  const end = () => {
    if (drag?.delta) {
      if (drag.kind === "move") session.moveBlock(b.id, b.bar + drag.delta);
      else session.resizeBlock(b.id, b.bars + drag.delta);
    }
    setDrag(null);
  };
  const keys = (e: ReactKeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step) {
      if (e.shiftKey) session.resizeBlock(b.id, b.bars + step, `size:${b.id}`);
      else session.moveBlock(b.id, b.bar + step, `move:${b.id}`);
    } else if (e.key === "Delete" || e.key === "Backspace") session.removeBlock(b.id);
    else if (e.key.toLowerCase() === "l") session.toggleLock(b.id);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <button
      type="button"
      className={s.block}
      data-muted={b.muted}
      data-broken={broken}
      data-locked={locked}
      onDoubleClick={() => session.toggleLock(b.id)}
      style={{ left: `${(100 * bar) / print.bars}%`, width: `calc(${(100 * bars) / print.bars}% - 1px)` }}
      aria-label={`${name}: bar ${Math.floor(b.bar) + 1}, ${Math.round(b.bars * 4) / 4} bars${b.muted ? ", muted" : ""}${broken ? ", breaks a promise" : ""}${locked ? ", locked" : ""}`}
      aria-describedby="op-block-keys"
      data-tip={`Bar ${Math.floor(b.bar) + 1}, ${Math.round(b.bars * 4) / 4} bars${locked ? ", locked" : ""} (L or double-click locks)`}
      onFocus={onHold}
      onKeyDown={keys}
      onPointerDown={(e) => start(e, "move")}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={() => setDrag(null)}
    >
      <svg viewBox={`0 0 ${n} 1`} preserveAspectRatio="none" aria-hidden>
        <path d={d} />
      </svg>
      <span
        className={s.handle}
        aria-hidden
        onPointerDown={(e) => start(e as unknown as ReactPointerEvent<HTMLButtonElement>, "size")}
      />
    </button>
  );
}

/** The whole of the separation you're holding: cut a stretch, keep it, set its level. */
function Stone({ row, session, study, onLay, at }: { row: Row; session: Session; study: Study | undefined; onLay(): void; at: number }) {
  const selection = useOverprint((x) => x.selection);
  const doc = useOverprint((x) => x.history.present);
  const playing = useOverprint((x) => x.playing);
  const total = Math.max(1, Math.ceil(study?.bars ?? 1));
  const from = Math.min(selection?.trackId === row.trackId ? selection.from : 0, total - 1);
  const bars = Math.max(1, Math.min(selection?.trackId === row.trackId ? selection.bars : 8, total - from));
  const track = trackIndex(doc).get(row.trackId)?.track;
  const kept = doc.keepsakes.filter((k) => k.track === row.trackId);
  const isKept = kept.some((k) => Math.abs(k.bar - from) < 0.5);
  const d = useMemo(() => outline((i) => study?.energy[i] ?? 0, total * 4), [study, total]);
  const anchor = useRef<number | null>(null);
  const select = (a: number, n: number) => useOverprint.setState({ selection: { trackId: row.trackId, from: Math.max(0, Math.min(total - 1, a)), bars: Math.max(1, Math.min(total, n)) } });
  const barUnder = (e: ReactPointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(total - 1, Math.floor(((e.clientX - r.left) / r.width) * total)));
  };
  return (
    <div className={`${s.paper} ${s.stone}`} style={{ ["--ink" as string]: inkHex(row.ink) }}>
      <div className={s.stoneHead}>
        <b>
          {row.group} · {roleLabel(row.role)}
        </b>
        <span className={s.dim}>
          bars {from + 1}–{from + bars} of {total}
        </span>
        <span className={s.level}>
          <label htmlFor="op-level" className={s.dim}>
            Level
          </label>
          <input id="op-level" type="range" min={-18} max={6} step={1} value={track?.gainDb ?? 0} onChange={(e) => session.editTrack(row.trackId, { gainDb: Number(e.target.value) }, `gain:${row.trackId}`)} />
          <span className={s.num}>{(track?.gainDb ?? 0) > 0 ? "+" : ""}{track?.gainDb ?? 0} dB</span>
        </span>
        <span style={{ marginLeft: "auto", display: "inline-flex", gap: 8 }}>
          <button
            type="button"
            className={s.key}
            aria-pressed={isKept}
            data-tip={`Keepsakes: fragments a print should hang on to (${doc.keepsakes.length} of 3)`}
            onClick={() => session.keep({ id: `k${Date.now().toString(36)}`, group: row.groupId, track: row.trackId, bar: from, bars, name: `${row.group} ${roleLabel(row.role)} bar ${from + 1}` })}
          >
            {isKept ? "Kept" : "Keep this"}
          </button>
          <button type="button" className={`${s.key} ${s.primary}`} onClick={onLay}>
            Lay down at {playing ? "the playhead" : `bar ${at + 1}`}
          </button>
        </span>
      </div>
      <div
        className={s.whole}
        tabIndex={0}
        role="group"
        aria-label={`The whole part. Chosen bars ${from + 1} to ${from + bars}. Arrows move the choice, shift and arrows change its length, Enter lays it down.`}
        onPointerDown={(e) => {
          anchor.current = barUnder(e);
          e.currentTarget.setPointerCapture(e.pointerId);
          select(anchor.current, anchor.current >= from && anchor.current < from + bars ? bars : 4);
        }}
        onPointerMove={(e) => {
          if (anchor.current === null) return;
          const b = barUnder(e);
          if (b !== anchor.current) select(Math.min(b, anchor.current), Math.abs(b - anchor.current) + 1);
        }}
        onPointerUp={() => (anchor.current = null)}
        onKeyDown={(e) => {
          const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (step) {
            if (e.shiftKey) select(from, bars + step);
            else select(from + step * (e.ctrlKey ? 4 : 1), bars);
          } else if (e.key === "Enter") onLay();
          else return;
          e.preventDefault();
        }}
      >
        <svg viewBox={`0 0 ${total * 4} 1`} preserveAspectRatio="none" aria-hidden>
          <path d={d} />
        </svg>
        {study?.sung.map(([a, b], i) => <span key={i} className={s.sung} style={{ left: `${(100 * a!) / total}%`, width: `${(100 * (b! - a!)) / total}%` }} />)}
        {kept.map((k) => (
          <span key={k.id} className={s.kept} style={{ left: `${(100 * k.bar) / total}%`, width: `${(100 * k.bars) / total}%` }} />
        ))}
        <div className={s.chosen} style={{ left: `${(100 * from) / total}%`, width: `${(100 * bars) / total}%` }} />
      </div>
    </div>
  );
}
