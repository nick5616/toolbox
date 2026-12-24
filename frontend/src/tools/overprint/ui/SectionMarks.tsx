/** The ruler: bar numbers, and each section with its menu and a "+" where something can be added. */
import { openNext, renameSection, useNext } from "../next";
import { kindOfSection, tintOf } from "./loud";
import { sectionItems } from "./sectionMenu";
import type { Print, Section } from "../model";
import type { Session } from "../session";
import type { Item } from "./bed";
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
        {sections.slice(0, -1).map((sec) => (
          <button key={sec.id} type="button" className={s.plus} style={{ left: (sec.bar + sec.bars) * px }} aria-label={`Add a section after ${sec.name}`} title={`Add a section after ${sec.name}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => openNext(session, sec.id)}>
            +
          </button>
        ))}
        <button type="button" className={s.plus} data-end style={{ left: end * px + 13 }} aria-label="What's next: add to the end" title="What’s next: add to the end" onPointerDown={(e) => e.stopPropagation()} onClick={() => openNext(session)}>
          +
        </button>
      </div>
    </div>
  );
}
