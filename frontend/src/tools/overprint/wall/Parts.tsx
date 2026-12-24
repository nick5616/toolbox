/**
 * What the songs have to offer: every verse, chorus and break of every stem, to
 * hear and to say how much you like. New prints are built around what you love
 * and keep off what you can't stand.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { OverprintService } from "@/lib/api";
import { useCovers } from "@/lib/covers";
import type { SongParts } from "@bindings/modules/overprint/models";
import { hear, hush, useHearing } from "../hear";
import { inkHex, type Doc, type Group } from "../model";
import { useOverprint, type Session } from "../session";
import { firstLine, linesOf } from "../words";
import { coverOf } from "../ui/usePressPrint";
import s from "./Parts.module.css";

type Part = NonNullable<NonNullable<NonNullable<SongParts["tracks"]>[number]["parts"]>[number]>;
type Like = NonNullable<Doc["likes"]>[number];

const PART = { voice: "Voice", music: "Music", bass: "Bass", drums: "Drums" } as const;
const NEVER = -0.85;
export const feeling = (v: number) => (v <= NEVER ? "never" : v < -0.35 ? "not much" : v < -0.05 ? "less" : v <= 0.05 ? "" : v < 0.4 ? "nice" : v < 0.85 ? "love it" : "all of it");
const likeOf = (likes: readonly Like[], track: string, p: Part) => likes.find((x) => x.track === track && Math.abs(x.bar - p.bar) < 0.6 && Math.abs(x.bars - p.bars) < 0.6)?.v ?? 0;

export function PartsPanel({ session, onClose, onPrint, printing }: { session: Session; onClose(): void; onPrint(): void; printing: boolean }) {
  const doc = useOverprint((x) => x.history.present);
  const sung = useOverprint((x) => x.sungWords);
  const by = useCovers((x) => x.by);
  const root = useRef<HTMLDivElement>(null);
  const [songs, setSongs] = useState<SongParts[] | null>(null);
  const files = doc.groups.map((g) => `${g.id}:${g.grid.bpm}:${g.tracks.map((t) => t.id).join()}`).join("|");
  useEffect(() => {
    root.current?.focus();
    return () => hush();
  }, []);
  useEffect(() => {
    let live = true;
    void Promise.resolve(OverprintService.Parts(useOverprint.getState().history.present as never)).then(
      (got) => live && setSongs(got ?? []),
      () => live && setSongs([]),
    );
    return () => {
      live = false;
    };
  }, [files]);
  const likes = doc.likes ?? [];
  const rated = likes.length;

  return (
    <div
      ref={root}
      className={s.panel}
      role="dialog"
      aria-label="The parts of your songs"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <header className={s.head}>
        <h2>What’s in your songs</h2>
        <p>{rated ? `${rated} rated. New prints lean on what you love and leave out every “never”.` : "Press one to hear it. Slide how much you like it, and new prints are built around that."}</p>
        {rated > 0 && (
          <button type="button" className={s.key} onClick={() => session.setLikes([])}>
            Forget them all
          </button>
        )}
        <button type="button" className={`${s.key} ${s.print}`} disabled={printing} onClick={onPrint}>
          {printing ? "Inking…" : "Print nine from this"}
        </button>
        <button type="button" className={s.key} onClick={onClose}>
          Back to the wall
        </button>
      </header>
      <div className={s.songs}>
        {songs === null && <p className={s.note}>Looking through them…</p>}
        {songs?.length === 0 && <p className={s.note}>Nothing has been listened to yet. This fills up as the songs are heard.</p>}
        {songs?.map((x) => {
          const g = doc.groups.find((y) => y.id === x.group);
          return g ? <Song key={x.group} parts={x} group={g} cover={coverOf(g, by)} likes={likes} sung={sung} session={session} /> : null;
        })}
      </div>
    </div>
  );
}

function Song({ parts, group, cover, likes, sung, session }: { parts: SongParts; group: Group; cover: string | undefined; likes: readonly Like[]; sung: Record<string, readonly { text: string; startMs: number; endMs: number }[]>; session: Session }) {
  return (
    <section className={s.song} style={{ ["--ink" as string]: inkHex(group.ink) }} aria-label={group.name}>
      <h3>
        {cover ? <img src={cover} alt="" /> : <i aria-hidden />}
        {group.name}
        <small>
          {Math.round(group.grid.bpm)} BPM{group.key ? ` · ${group.key}` : ""}
        </small>
      </h3>
      {(parts.tracks ?? []).map((t) => {
        const track = group.tracks.find((y) => y.id === t.track);
        const list = t.parts ?? [];
        if (!track) return null;
        const all = list.reduce((a, p) => a + likeOf(likes, t.track, p), 0) / Math.max(1, list.length);
        const what = PART[t.part as keyof typeof PART] ?? t.part;
        return (
          <div key={t.track} className={s.track} role="group" aria-label={`${what} of ${group.name}`}>
            <div className={s.name}>
              <b>{what}</b>
              <Slide v={all} label={`All the ${what.toLowerCase()} of ${group.name}`} onSet={(v) => session.like(list.map((p) => ({ track: t.track, bar: p.bar, bars: p.bars, v })), `like:${t.track}`)} />
            </div>
            <div className={s.tiles}>
              {list.map((p) => (
                <Tile key={p.bar} part={p} path={track.path} what={`${p.name}, ${what.toLowerCase()} of ${group.name}`} line={t.part === "voice" ? lineIn(group, track, p, sung[track.path]) : ""} v={likeOf(likes, t.track, p)} onSet={(v) => session.like([{ track: t.track, bar: p.bar, bars: p.bars, v }], `like:${t.track}:${p.bar}`)} />
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

const lineIn = (g: Group, t: Group["tracks"][number], p: Part, words: readonly { text: string; startMs: number; endMs: number }[] | undefined) => (words?.length ? firstLine(linesOf(words, g.grid, t.offsetMs), p.bar, p.bars) : "");

function Tile({ part, path, what, line, v, onSet }: { part: Part; path: string; what: string; line: string; v: number; onSet(v: number): void }) {
  const key = `${path}@part${part.bar}`;
  const on = useHearing((x) => x.key === key);
  const loading = useHearing((x) => x.key === key && x.loading);
  const wave = part.wave ?? [];
  const shape = useMemo(() => {
    const y = (h: number) => 14 - Math.max(0.6, h * 13);
    return `M0 14 ${wave.map((h, i) => `L${i * 5 + 1} ${y(h).toFixed(1)} L${i * 5 + 4} ${y(h).toFixed(1)}`).join(" ")} L120 14 ${[...wave].reverse().map((h, i) => `L${120 - i * 5 - 1} ${(28 - y(h)).toFixed(1)} L${120 - i * 5 - 4} ${(28 - y(h)).toFixed(1)}`).join(" ")} Z`;
  }, [wave]);
  return (
    <div className={s.tile} data-kind={part.kind} data-on={on} data-never={v <= NEVER} style={{ ["--like" as string]: Math.max(0, v), ["--not" as string]: Math.max(0, -v), width: Math.max(104, Math.min(230, 44 + part.bars * 11)) } as CSSProperties}>
      <button type="button" className={s.hear} aria-pressed={on} aria-label={`${on ? "Stop" : "Hear"} ${what}`} title={line ? `“${line}”` : what} onClick={() => void hear(key, path, part.from, part.sec)}>
        <span className={s.what}>
          <b>{part.name}</b>
          <small>{loading ? "…" : on ? "■" : `${Math.round(part.bars)} bars`}</small>
        </span>
        <svg viewBox="0 0 120 28" preserveAspectRatio="none" aria-hidden>
          <path d={shape} />
        </svg>
        {line && <em>{line}</em>}
        {on && !loading && <i className={s.runner} style={{ animationDuration: `${part.sec}s` }} aria-hidden />}
      </button>
      <Slide v={v} label={`How much you like ${what}`} onSet={onSet} />
    </div>
  );
}

/** From never, through whatever, to love. It rests in the middle. */
function Slide({ v, label, onSet }: { v: number; label: string; onSet(v: number): void }) {
  return (
    <label className={s.slide} style={{ ["--at" as string]: `${50 + v * 50}%`, ["--a" as string]: `${Math.min(50, 50 + v * 50)}%`, ["--z" as string]: `${Math.max(50, 50 + v * 50)}%` } as CSSProperties} data-side={v < -0.05 ? "not" : v > 0.05 ? "yes" : ""}>
      <input type="range" min={-1} max={1} step={0.1} value={Math.round(v * 10) / 10} aria-label={label} aria-valuetext={feeling(v) || "whatever"} onDoubleClick={() => onSet(0)} onChange={(e) => onSet(Math.abs(Number(e.target.value)) < 0.11 ? 0 : Number(e.target.value))} />
      <span aria-hidden>{feeling(v)}</span>
    </label>
  );
}
