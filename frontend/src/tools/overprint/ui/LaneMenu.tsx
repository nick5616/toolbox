/** A menu that opens where you clicked: words, ticks, a colour. */
import { useWindowKey } from "@/lib/shortcuts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { INKS } from "@/blocks/looks/press";
import type { Item } from "./bedState";
import s from "./Bed.module.css";

export function LaneMenu({ at, items, title, root, onClose }: { at: { x: number; y: number }; items: Item[]; title?: string; root: HTMLElement; onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: -9999, top: 0 });
  const [open, setOpen] = useState("");
  useLayoutEffect(() => {
    const r = root.getBoundingClientRect();
    const m = box.current!.getBoundingClientRect();
    setPos({ left: Math.max(6, Math.min(at.x - r.left, r.width - m.width - 6)), top: Math.max(6, Math.min(at.y - r.top, r.height - m.height - 6)) });
  }, [at, root, open]);
  useEffect(() => {
    const out = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", out, true);
    return () => window.removeEventListener("pointerdown", out, true);
  }, [onClose]);
  useWindowKey("keydown", (e) => {
    if (e.key === "Escape") onClose();
  });

  const row = (it: Item) =>
    it.colour ? (
      <div key="colour" className={s.inks} role="group" aria-label="Colour">
        {INKS.slice(0, 8).map((ink) => (
          <button key={ink.hex} type="button" style={{ background: ink.hex }} aria-label={ink.name} aria-pressed={it.colour!.now === ink.hex} title={ink.name} onClick={() => it.colour!.pick(ink.hex)} />
        ))}
        <label title="Any colour">
          <input type="color" aria-label="Any colour" value={it.colour.now} onChange={(e) => it.colour!.pick(e.target.value, "ink")} />
        </label>
        <button type="button" className={s.asSong} onClick={() => it.colour!.pick("")}>
          The song’s colour
        </button>
      </div>
    ) : it.text ? (
      <input
        key={it.label}
        className={s.textItem}
        aria-label={it.label}
        defaultValue={it.text.now}
        maxLength={60}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            it.text!.set(e.currentTarget.value.trim());
            onClose();
          } else if (e.key === "Escape") onClose();
        }}
        onBlur={(e) => e.currentTarget.value.trim() !== it.text!.now && it.text!.set(e.currentTarget.value.trim())}
      />
    ) : it.slide ? (
      <label key={it.label} className={s.slide}>
        <span>{it.label}</span>
        <input type="range" min={it.slide.min} max={it.slide.max} step={it.slide.step} value={it.slide.now} aria-valuetext={it.slide.said(it.slide.now)} onChange={(e) => it.slide!.set(Number(e.target.value))} />
        <b>{it.slide.said(it.slide.now)}</b>
      </label>
    ) : (
      <div key={it.label}>
        <div className={s.item}>
          <button
            type="button"
            role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={it.checked}
            aria-expanded={it.sub ? open === it.label : undefined}
            disabled={it.disabled}
            onClick={() => {
              if (it.sub) return setOpen(open === it.label ? "" : it.label);
              it.run?.();
              if (!it.stay) onClose();
            }}
          >
            {it.checked !== undefined && <i aria-hidden>{it.checked ? "✓" : ""}</i>}
            <span>{it.label}</span>
            {it.sub && <em aria-hidden>▸</em>}
          </button>
          {it.play && (
            <button type="button" className={s.itemPlay} aria-label={`Hear ${it.label}`} title="Hear it" onClick={it.play}>
              ▶
            </button>
          )}
        </div>
        {it.sub && open === it.label && <div className={s.sub}>{it.sub.map(row)}</div>}
      </div>
    );

  return createPortal(
    <div ref={box} className={s.menu} role="menu" aria-label={title} style={pos} onContextMenu={(e) => e.preventDefault()}>
      {title && <h4>{title}</h4>}
      {items.map(row)}
    </div>,
    root,
  );
}
