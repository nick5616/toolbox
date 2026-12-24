/**
 * What's next: ready-made ways to carry the print on. A card plays in its place
 * without touching the print; open, it says who plays and which part of each
 * song, all of it changeable; "Lay it down" prints it.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { TrackName } from "@/blocks/track-name";
import { useLabels } from "@/lib/trackLabels";
import { useWindowKey } from "@/lib/shortcuts";
import { firstLine } from "../words";
import { useWords } from "./useWords";
import { barMs, factor, roleLabel, trackHex, trackIndex, type Doc, type Print } from "../model";
import { closeNext, hearOption, layDown, loadNext, openNext, useNext, type Next, type NextOption } from "../next";
import { useOverprint, type Session } from "../session";
import { peaks, type Peaks } from "./FineWave";
import { hear, hush, useHearing } from "../hear";
import s from "./WhatsNext.module.css";

type Row = NonNullable<Next["rows"]>[number];

/** A track as the panel shows it. */
interface Face {
  path: string;
  own: string;
  colour: string;
  /** Seconds into its file of a place counted in print bars. */
  secOf(bar: number): number;
}

function faces(doc: Doc, print: Print): Map<string, Face> {
  const out = new Map<string, Face>();
  for (const [id, p] of trackIndex(doc)) {
    const f = factor(p.group.grid.bpm, print.bpm);
    out.set(id, { path: p.track.path, own: roleLabel(p.track.role), colour: trackHex(p.group, p.track), secOf: (bar) => (barMs(p.group.grid, bar / f) + p.track.offsetMs) / 1000 });
  }
  for (const x of doc.sounds) {
    const f = factor(x.grid.bpm, print.bpm);
    out.set(x.id, { path: x.path, own: x.path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ""), colour: "#6b6475", secOf: (bar) => barMs(x.grid, bar / f) / 1000 });
  }
  return out;
}

const LENGTHS = [4, 8, 16, 32];

export function WhatsNext({ print, session }: { print: Print; session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const { ask, data, option, laid, busy, problem } = useNext();
  const previewing = useOverprint((x) => !!x.previewing);
  const cueing = useOverprint((x) => x.cueing);
  const names = useLabels((x) => x.by);
  const words = useWords(doc, print.bpm);
  /** What an option's voice sings first ("" = nobody sings, or it hasn't been read yet). */
  const line = (o: NextOption) => (o.picks ?? []).map((p) => firstLine(words.get(p.source) ?? [], p.offset, o.bars)).find(Boolean) ?? "";
  const track = useMemo(() => faces(doc, print), [doc, print]);
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    if (ask) void loadNext(session);
  }, [session, ask, print.blocks, print.sections, print.bpm, names]);
  // leaving the room leaves the preview
  useEffect(() => () => session.endPreview(), [session]);
  useWindowKey(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || (e.target as HTMLElement).tagName === "INPUT") return;
      if (previewing) session.endPreview();
      else closeNext(session);
    },
    { when: !!ask },
  );
  useEffect(() => {
    box.current?.querySelector("[data-open='true']")?.scrollIntoView({ block: "nearest" });
  }, [option?.id]);
  if (!ask) return null;

  const rows = data?.rows ?? [];
  const grow = !!ask.continue;
  const section = print.sections.find((x) => x.id === data?.section);
  const barAt = Math.round(data?.at ?? 0) + 1;

  const chip = (source: string) => {
    const f = track.get(source);
    if (!f) return null;
    const song = rows.find((r) => r.source === source)?.song ?? "";
    return (
      <span key={source} className={s.chip} style={{ ["--ink" as string]: f.colour }} title={`${names[f.path] ?? f.own}${song ? `, ${song}` : ""}`}>
        {names[f.path] ?? f.own}
      </span>
    );
  };

  const change = (next: NextOption) => void hearOption(session, next, false);

  return (
    <aside ref={box} className={s.panel} aria-label="What's next">
      <header className={s.head}>
        <h3>What’s next</h3>
        <button type="button" className={s.close} aria-label="Close What's next" title="Close (Esc)" onClick={() => closeNext(session)}>
          ✕
        </button>
      </header>
      {section && (
        <div className={s.where} role="radiogroup" aria-label="Where it goes">
          <button type="button" role="radio" aria-checked={!grow} onClick={() => openNext(session, section.id, false)}>
            New part after {section.name}
          </button>
          <button type="button" role="radio" aria-checked={grow} onClick={() => openNext(session, section.id, true)}>
            Make {section.name} longer
          </button>
        </div>
      )}
      {laid && (
        <p className={s.laid} role="status">
          <span>✓ {laid}</span>
          <button type="button" onClick={() => session.undo()}>
            Undo
          </button>
        </p>
      )}
      {data && <p className={s.hint}>{option ? `Going round from bar ${Math.max(1, barAt - 2)}. Your print hasn’t changed.` : `Click one to hear it at bar ${barAt}. Nothing changes until you lay it down.`}</p>}
      {problem && <p className={s.hint}>{problem}</p>}
      {!data && !problem && <p className={s.hint}>Looking through your songs…</p>}

      <ul className={s.cards}>
        {(data?.options ?? []).map((o) => {
          const open = option?.id === o.id;
          const now = open ? option : o;
          const sung = line(now);
          return (
            <li key={o.id} className={s.card} data-open={open}>
              <button type="button" className={s.pick} aria-pressed={open} onClick={() => (open && previewing ? session.endPreview() : void hearOption(session, now, true))}>
                <span className={s.go} aria-hidden>
                  {open && previewing ? "■" : "▶"}
                </span>
                <span className={s.words}>
                  {sung && <q className={s.sung}>{sung}</q>}
                  <b>{o.name}</b>
                  <small>{o.line}</small>
                </span>
                <em>{now.bars} bars</em>
                <span className={s.chips}>{(now.picks ?? []).map((p) => chip(p.source))}</span>
              </button>
              {open && (
                <div className={s.edit}>
                  <div className={s.lengths} role="radiogroup" aria-label="How long">
                    <span>Length</span>
                    {LENGTHS.map((n) => (
                      <button key={n} type="button" role="radio" aria-checked={now.bars === n} onClick={() => change({ ...now, bars: n })}>
                        {n}
                      </button>
                    ))}
                    <span>bars</span>
                  </div>
                  <Rows rows={rows} option={now} track={track} change={change} />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {option && (
        <footer className={s.foot}>
          <button type="button" className={s.lay} disabled={busy || !option.picks?.length} onClick={() => void layDown(session)}>
            Lay it down
          </button>
          <button type="button" className={s.quiet} onClick={() => (previewing ? session.endPreview() : void hearOption(session, option, true))}>
            {cueing ? "Loading…" : previewing ? "Stop preview" : "Hear it again"}
          </button>
          {!option.picks?.length && <span className={s.hint}>Tick at least one track.</span>}
        </footer>
      )}
    </aside>
  );
}

function Rows({ rows, option, track, change }: { rows: Row[]; option: NextOption; track: Map<string, Face>; change(o: NextOption): void }) {
  const picks = option.picks ?? [];
  // one song's stems that play the same part move together, unless she says
  const [apart, setApart] = useState<string[]>([]);
  const songs = [...new Set(rows.map((r) => r.song))];
  const move = (r: Row, to: number) => {
    const was = picks.find((p) => p.source === r.source)!;
    const along = (source: string) => source === r.source || (!apart.includes(r.song) && rows.find((x) => x.source === source)?.group === r.group && !!r.group);
    change({ ...option, picks: picks.map((p) => (along(p.source) && Math.abs(p.offset - was.offset) < 0.6 ? { ...p, offset: to } : p)) });
  };
  const set = (r: Row, offset: number | null) => {
    const rest = picks.filter((p) => p.source !== r.source);
    const was = picks.find((p) => p.source === r.source);
    const mine = offset === null ? null : { source: r.source, offset, gainDb: was?.gainDb ?? r.gainDb };
    change({ ...option, picks: mine ? (was ? picks.map((p) => (p === was ? mine : p)) : [...rest, mine]) : rest });
  };
  return (
    <>
      {songs.map((song) => (
        <section key={song} className={s.song} aria-label={song}>
          <div className={s.songHead}>
            <h4 title={song}>{song}</h4>
            {rows.filter((r) => r.song === song && picks.some((p) => p.source === r.source)).length > 1 && (
              <label title="Picking a part for one of these moves the others playing the same part">
                <input type="checkbox" checked={!apart.includes(song)} onChange={(e) => setApart(e.target.checked ? apart.filter((x) => x !== song) : [...apart, song])} />
                move together
              </label>
            )}
          </div>
          {rows
            .filter((r) => r.song === song)
            .map((r) => {
              const f = track.get(r.source);
              const mine = picks.find((p) => p.source === r.source);
              if (!f) return null;
              // a stem that joins comes in where its song already is in this option
              const beside = picks.find((p) => rows.find((x) => x.source === p.source)?.group === r.group);
              return (
                <div key={r.source} className={s.stem} data-on={!!mine} style={{ ["--ink" as string]: f.colour }}>
                  <label className={s.tick}>
                    <input type="checkbox" checked={!!mine} aria-label={`Play ${f.own}, ${song}`} onChange={() => set(r, mine ? null : (beside?.offset ?? r.next))} />
                    <i aria-hidden />
                  </label>
                  <TrackName className={s.name} path={f.path} own={f.own} />
                  {mine && <Part row={r} face={f} from={mine.offset} bars={option.bars} pick={(x) => move(r, x)} />}
                </div>
              );
            })}
        </section>
      ))}
    </>
  );
}

const KIND: Record<string, string> = { intro: "intro", verse: "verse", chorus: "chorus", break: "break", outro: "end" };

/** Which part of its song a track plays: the whole song, a window to drag, and quick picks. */
function Part({ row, face, from, bars, pick }: { row: Row; face: Face; from: number; bars: number; pick(from: number): void }) {
  const [wave, setWave] = useState<Peaks | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const key = `next:${row.source}`;
  const hearing = useHearing((x) => x.key === key);
  const length = Math.max(1, row.length);
  const at = drag ?? from;
  const span = Math.min(bars, length - at);

  useEffect(() => {
    let on = true;
    peaks(face.path).then((w) => on && setWave(w), () => undefined);
    return () => void (on = false);
  }, [face.path]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !wave) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round((c.clientWidth || 260) * dpr);
    c.height = Math.round((c.clientHeight || 34) * dpr);
    const g = c.getContext("2d")!;
    const style = getComputedStyle(c);
    const sample = (bar: number) => Math.max(0, Math.round(face.secOf(bar) * wave.rate));
    for (let x = 0; x < c.width; x++) {
      const bar = (x / c.width) * length;
      let v = 0;
      for (let k = sample(bar), end = Math.max(k + 1, sample(bar + length / c.width)); k < end; k++) v = Math.max(v, wave.data[k] ?? 0);
      const inside = bar >= at && bar < at + bars;
      g.fillStyle = inside ? face.colour : style.color;
      g.globalAlpha = inside ? 1 : 0.3;
      const tall = Math.max(1, (v / 255) ** 0.7 * c.height * 0.72);
      g.fillRect(x, (c.height - tall) * 0.72, 1, tall);
    }
    g.globalAlpha = 1;
    g.fillStyle = style.color;
    g.font = `700 ${8.5 * dpr}px ${style.fontFamily}`;
    let end = 0;
    for (const sec of row.sects ?? []) {
      const x = (sec.bar / length) * c.width;
      g.globalAlpha = 0.45;
      g.fillRect(x, 0, dpr, c.height);
      g.globalAlpha = 0.85;
      const word = KIND[sec.kind] ?? "";
      if (x >= end && g.measureText(word).width + 3 * dpr < (sec.bars / length) * c.width) {
        g.fillText(word, x + 3 * dpr, 8.5 * dpr);
        end = x + g.measureText(word).width;
      }
    }
    // choruses are marked even where the word doesn't fit
    g.fillStyle = face.colour;
    g.globalAlpha = 1;
    for (const sec of row.sects ?? []) if (sec.kind === "chorus") g.fillRect((sec.bar / length) * c.width + dpr, c.height - 6 * dpr, (sec.bars / length) * c.width - 2 * dpr, 3 * dpr);
    g.fillStyle = style.color;
    g.globalAlpha = 0.7;
    for (const [a, z] of row.lines ?? []) g.fillRect((a! / length) * c.width, c.height - 2 * dpr, Math.max(dpr, ((z! - a!) / length) * c.width), 2 * dpr);
  }, [wave, at, bars, length, face, row]);

  /** Where a press at x puts the window: its middle there, on a bar, pulled to a section's start. */
  const placed = (e: ReactPointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    const want = ((e.clientX - r.left) / r.width) * length - bars / 2;
    const near = (row.sects ?? []).find((x) => Math.abs(x.bar - want) < Math.max(1.5, length / 60));
    return Math.max(0, Math.min(Math.floor(length) - 1, near ? near.bar : Math.round(want)));
  };
  const on = (x: number) => Math.abs(x - from) < 0.6;
  // pressing a lit "Chorus" again goes to the next one
  const nextOf = (list: number[]) => list[(list.findIndex(on) + 1) % list.length]!;
  const quick: [string, number[]][] = [
    ["Next lines", [row.next]],
    ["Same again", row.same >= 0 ? [row.same] : []],
    ["Chorus", row.chorus ?? []],
    ["Verse", row.verse ?? []],
  ];

  return (
    <div className={s.part}>
      <div className={s.waveRow}>
        <button
          type="button"
          className={s.hear}
          aria-pressed={hearing}
          aria-label={hearing ? "Stop" : "Hear this part on its own"}
          title="Hear this part on its own"
          onClick={() => (hearing ? hush() : void hear(key, face.path, face.secOf(from), face.secOf(from + span) - face.secOf(from)))}
        >
          {hearing ? "■" : "▶"}
        </button>
        <canvas
          ref={canvas}
          className={s.wave}
          role="slider"
          tabIndex={0}
          aria-label="Which part of the song"
          aria-valuemin={1}
          aria-valuemax={Math.floor(length)}
          aria-valuenow={Math.round(at) + 1}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag(placed(e));
          }}
          onPointerMove={(e) => drag !== null && setDrag(placed(e))}
          onPointerUp={(e) => {
            setDrag(null);
            pick(placed(e));
          }}
          onKeyDown={(e) => {
            const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
            if (!by) return;
            e.preventDefault();
            pick(Math.max(0, Math.min(Math.floor(length) - 1, Math.round(from) + by)));
          }}
        />
      </div>
      <div className={s.quick}>
        {quick.map(([label, list]) => (
          <button key={label} type="button" disabled={!list.length} aria-pressed={list.some(on)} onClick={() => pick(nextOf(list))}>
            {label}
          </button>
        ))}
        <span>bar {Math.round(at) + 1}</span>
      </div>
    </div>
  );
}
