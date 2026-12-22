/** The effects in order, sound flowing left to right: select, sleep, reorder (drag or Alt+arrows), take out. */
import { useState } from "react";
import { effect } from "@/blocks/cabinet/registry";
import { Icon } from "@/components";
import type { Slot } from "../plan";
import { EffectObject } from "./objects";
import s from "./RackStrip.module.css";

export interface RackStripProps {
  slots: Slot[];
  active: string;
  onSelect(id: string): void;
  onBypass(id: string): void;
  onRemove(id: string): void;
  onMove(id: string, to: number): void;
}

export function RackStrip({ slots, active, onSelect, onBypass, onRemove, onMove }: RackStripProps) {
  const [drag, setDrag] = useState("");
  return (
    <ol className={s.strip} aria-label="Effects in order">
      {slots.map((slot, i) => {
        const def = effect(slot.effect);
        const name = def?.name ?? slot.effect;
        return (
          <li
            key={slot.id}
            className={s.item}
            data-active={slot.id === active}
            data-off={slot.off}
            draggable={slots.length > 1}
            onDragStart={(e) => {
              setDrag(slot.id);
              e.dataTransfer.setData("text/cabinet-slot", slot.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragEnd={() => setDrag("")}
            onDragOver={(e) => {
              if (drag) e.preventDefault();
            }}
            onDrop={(e) => {
              if (!drag) return;
              e.preventDefault();
              e.stopPropagation();
              onMove(drag, i);
              setDrag("");
            }}
          >
            <Icon name="chevron-right" size={12} />
            <button
              type="button"
              className={s.pick}
              aria-current={slot.id === active}
              aria-label={`${name}, ${i + 1} of ${slots.length}${slot.off ? ", asleep" : ""}`}
              data-tip={slots.length > 1 ? "Drag, or Alt with arrows, to reorder. Delete takes it out." : def?.line}
              onClick={() => onSelect(slot.id)}
              onKeyDown={(e) => {
                const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
                if (e.altKey && step) {
                  e.preventDefault();
                  e.stopPropagation();
                  onMove(slot.id, i + step);
                } else if (e.key === "Delete" || e.key === "Backspace") {
                  e.preventDefault();
                  onRemove(slot.id);
                }
              }}
            >
              <span className={s.mini}>
                <EffectObject id={slot.effect} />
              </span>
              <span className={s.name}>{name}</span>
            </button>
            <button type="button" className={s.small} aria-pressed={!slot.off} aria-label={slot.off ? `Wake ${name}` : `Put ${name} to sleep`} data-tip={slot.off ? "Wake it" : "Put it to sleep"} onClick={() => onBypass(slot.id)}>
              <Icon name="power" size={12} />
            </button>
            {slots.length > 1 && (
              <button type="button" className={s.small} aria-label={`Take ${name} out`} data-tip="Take it out" onClick={() => onRemove(slot.id)}>
                <Icon name="x" size={12} />
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}
