/** The cabinet itself: every effect in its niche, awake (lit, moving) or asleep. */
import { useRef, type KeyboardEvent } from "react";
import { EFFECTS } from "@/blocks/cabinet/registry";
import { Icon } from "@/components";
import type { Slot } from "../plan";
import { EffectObject } from "./objects";
import s from "./Shelf.module.css";

export function Shelf({ slots, active, playing, onChoose, onStack }: { slots: Slot[]; active: string; playing: boolean; onChoose(id: string): void; onStack(id: string): void }) {
  const grid = useRef<HTMLDivElement>(null);
  const activeEffect = slots.find((x) => x.id === active)?.effect;

  const keys = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" ? 2 : e.key === "ArrowUp" ? -2 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    grid.current?.querySelectorAll<HTMLButtonElement>("[data-niche]")[Math.max(0, Math.min(EFFECTS.length - 1, i + step))]?.focus();
  };

  return (
    <nav className={s.cabinet} aria-label="The cabinet">
      <h2 className={s.plate}>Cabinet</h2>
      <div className={s.grid} ref={grid} data-wide={EFFECTS.length < 4}>
        {EFFECTS.map((e, i) => {
          const mine = slots.filter((x) => x.effect === e.id);
          const awake = mine.some((x) => !x.off);
          return (
            <div key={e.id} className={s.niche} data-active={activeEffect === e.id} data-awake={awake}>
              <button
                type="button"
                data-niche
                className={s.open}
                aria-pressed={activeEffect === e.id}
                aria-label={`${e.name}: ${awake ? "awake" : "asleep"}. ${e.line}`}
                data-tip={e.line}
                data-alive={awake && playing}
                onClick={() => onChoose(e.id)}
                onKeyDown={(k) => keys(k, i)}
              >
                <span className={s.object}>
                  <EffectObject id={e.id} />
                </span>
                <span className={s.label}>{e.name}</span>
              </button>
              {!mine.length && (
                <button type="button" className={s.add} aria-label={`Stack ${e.name} after the others`} data-tip="Stack after the others" onClick={() => onStack(e.id)}>
                  <Icon name="plus" size={13} />
                </button>
              )}
              {!awake && (
                <span className={s.z} aria-hidden="true">
                  z
                </span>
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
