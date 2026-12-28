/** The ruler: bar numbers, and each section with its menu and a "+" where something can be added. */
import { openNext, renameSection, useNext } from "../next";
import { openSong } from "../nextSong";
import { kindOfSection, tintOf } from "./loud";
import { sectionItems } from "./sectionMenu";
import type { Print, Section } from "../model";
import type { Session } from "../session";
import type { Item } from "./bedState";
import s from "./Bed.module.css";

export interface RulerProps {
  print: Print;
  session: Session;
  px: number;
  at: number;
  every: number;
  goTo(bar: number): void;
  playFrom(bar: number): void;
  barUnder(clientX: number): number;
  menu(at: { x: number; y: number }, items: () => Item[], title?: string): void;
}

export function Ruler({ print, session, px, at, every, goTo, playFrom, barUnder, menu }: RulerProps) {
  const renaming = useNext((x) => x.renaming);
  const rename = (id: string) => useNext.setState({ renaming: id });
  const sections = [...print.sections].sort((a, b) => a.bar - b.bar);
  const end = sections.reduce((v, x) => Math.max(v, x.bar + x.bars), 0) || print.bars;

  /** What a line between two sections can do. */
  const between = (where: { x: number; y: number }, sec: Section) => {
    const next = sections[sections.indexOf(sec) + 1];
    menu(
      where,
      () => [
        ...(next
          ? [
              { label: "Smooth it", run: () => void session.smooth(sec.id, "") },
              {
                label: `Bring in early, from ${next.name}`,
                sub: (["music", "drums", "bass", "voice"] as const).flatMap((part) => (part === "voice" ? [{ label: "Its voice, just before", run: () => void session.smooth(sec.id, part) }] : [2, 4, 8].filter((n) => n <= sec.bars).map((n) => ({ label: `Its ${part}, ${n} bars early`, run: () => void session.smooth(sec.id, part, n) })))),
              },
              { label: `Let ${sec.name}’s music hang on into it`, sub: [2, 4, 8].filter((n) => n <= next.bars).map((n) => ({ label: `For ${n} bars`, run: () => void session.smooth(sec.id, "hang", n) })) },
              { label: "Add a transition", sub: [4, 8, 16].map((n) => ({ label: `${n} bars between them`, run: () => void session.blend(sec.id, false, n) })) },
              { label: `Turn into it inside ${sec.name}`, disabled: sec.bars < 2, sub: [2, 4, 8, 16].filter((n) => n < sec.bars).map((n) => ({ label: `Its last ${n} bars`, run: () => void session.blend(sec.id, true, n) })) },
            ]
          : []),
        ...(next ? [{ label: "Smooth every change on the print", run: () => void session.smooth("", "") }] : []),
        { label: next ? "Something new here…" : "What’s next…", run: () => (next ? openNext(session, sec.id) : openNext(session)) },
        { label: next ? "Start a new song here…" : "Start the next song…", run: () => openSong(next ? sec.id : "") },
      ],
      next ? `${sec.name} into ${next.name}` : "After the end",
    );
  };
  const open = (where: { x: number; y: number }, sec: Section) => menu(where, () => sectionItems(session, print, sec, playFrom), `${sec.name}, ${sec.bars} bars`);

  return (
    <div className={`${s.row} ${s.ruler}`}>
      <div className={s.seatName}>Bar</div>
      <div
        className={s.marks}
        role="slider"
        tabIndex={0}
        aria-label="Position"
        aria-valuemin={1}
        aria-valuemax={print.bars}
        aria-valuenow={at + 1}
        style={{ width: print.bars * px + 30 }}
        onPointerDown={(e) => goTo(Math.floor(barUnder(e.clientX)))}
        onDoubleClick={(e) => playFrom(Math.floor(barUnder(e.clientX)))}
        onKeyDown={(e) => {
          const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!d || (e.target as HTMLElement).tagName === "INPUT") return;
          e.preventDefault();
          e.stopPropagation();
          goTo(at + d * (e.shiftKey ? 8 : 1));
        }}
      >
        {sections.map((sec) => (
          <span
            key={sec.id}
            className={s.section}
            data-kind={kindOfSection(sec.name)}
            style={{ left: sec.bar * px, width: sec.bars * px, ["--tint" as string]: tintOf(sec.name) }}
            onContextMenu={(e) => {
              e.preventDefault();
              open({ x: e.clientX, y: e.clientY }, sec);
            }}
          >
            {renaming === sec.id ? (
              <input
                className={s.sectionName}
                autoFocus
                defaultValue={sec.name}
                maxLength={30}
                aria-label={`New name for ${sec.name}`}
                onFocus={(e) => e.currentTarget.select()}
                onPointerDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onBlur={(e) => {
                  renameSection(session, sec.id, e.currentTarget.value);
                  rename("");
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") e.currentTarget.blur();
                  else if (e.key === "Escape") rename("");
                }}
              />
            ) : (
              <button
                type="button"
                className={s.sectionKey}
                aria-haspopup="menu"
                title={`${sec.name}: continue, add after, duplicate, move, delete`}
                onPointerDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  rename(sec.id);
                }}
                onClick={(e) => open({ x: e.clientX, y: e.clientY }, sec)}
              >
                {sec.name}
                <i aria-hidden>⋯</i>
              </button>
            )}
          </span>
        ))}
        {Array.from({ length: Math.ceil(print.bars / every) }, (_, i) => (
          <i key={i} style={{ left: i * every * px }}>
            {i * every + 1}
          </i>
        ))}
        {sections.map((sec, i) => {
          const last = i === sections.length - 1;
          const what = last ? "After the end: what’s next, or the next song" : `Between ${sec.name} and ${sections[i + 1]!.name}: smooth it, or add something`;
          return (
            <button
              key={sec.id}
              type="button"
              className={s.plus}
              data-end={last || undefined}
              style={{ left: last ? end * px + 13 : (sec.bar + sec.bars) * px }}
              aria-haspopup="menu"
              aria-label={what}
              title={what}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => between({ x: e.clientX, y: e.clientY }, sec)}
            >
              +
            </button>
          );
        })}
      </div>
    </div>
  );
}
