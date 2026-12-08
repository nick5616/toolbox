/**
 * The rail of collections (SPEC §7.2): Favourites, Recent, the collections, Mix and Mine as round candy buttons.
 * It never scrolls: what doesn't fit goes into a "More collections" popover.
 */
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components";
import { useElementSize } from "@/lib/useElementSize";
import { rollMix } from "../actions";
import { RAIL_ITEMS, type RailItem } from "../railItems";
import { useGlam, type RailId } from "../store";
import styles from "./glam.module.css";

const ITEM = 40;
const GAP = 4;
const PINNED: RailId[] = ["favourites", "recent", "mix", "mine"];

/** How many collection buttons fit; null when the height isn't known (show everything). */
export function visibleCollections(height: number, total: number): number | null {
  if (height <= 0) return null;
  const slots = Math.floor((height + GAP) / (ITEM + GAP));
  if (slots >= total + PINNED.length) return null;
  return Math.max(0, slots - PINNED.length - 1);
}

export function Rail() {
  const rail = useGlam((s) => s.rail);
  const setRail = useGlam((s) => s.setRail);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const { height } = useElementSize(el);
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement | null>(null);

  const collections = RAIL_ITEMS.filter((r) => !PINNED.includes(r.id));
  const fit = visibleCollections(height > 0 ? height - 16 : 0, collections.length);
  const shown = fit === null ? collections : collections.slice(0, fit);
  const hidden = fit === null ? [] : collections.slice(fit);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      if (!popRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const pick = (item: RailItem) => {
    setOpen(false);
    setRail(item.id);
    if (item.id === "mix" && useGlam.getState().mixed.length === 0) rollMix(false);
  };
  const btn = (item: RailItem) => (
    <button
      key={item.id}
      type="button"
      className={`${styles.railBtn} ${rail === item.id ? styles.railBtnOn : ""}`}
      aria-label={item.label}
      aria-pressed={rail === item.id}
      data-tip={`${item.label}: ${item.blurb}`}
      data-rail={item.id}
      onClick={() => pick(item)}
    >
      <Icon name={item.icon} size={18} />
    </button>
  );
  const byId = (id: RailId) => RAIL_ITEMS.find((r) => r.id === id) as RailItem;
  const hiddenOn = hidden.some((h) => h.id === rail);

  return (
    <nav className={styles.rail} ref={setEl} aria-label="Looks">
      {btn(byId("favourites"))}
      {btn(byId("recent"))}
      {shown.map(btn)}
      {hidden.length > 0 && (
        <div className={styles.popWrap} ref={popRef}>
          <button
            type="button"
            className={`${styles.railBtn} ${hiddenOn ? styles.railBtnOn : ""}`}
            aria-label="More collections"
            aria-haspopup="menu"
            aria-expanded={open}
            data-tip="More collections"
            onClick={() => setOpen((o) => !o)}
          >
            <Icon name="ellipsis" size={18} />
          </button>
          {open && (
            <div className={styles.pop} role="menu" aria-label="More collections">
              {hidden.map((h) => (
                <button key={h.id} type="button" role="menuitem" className={`${styles.popItem} ${rail === h.id ? styles.popItemOn : ""}`} onClick={() => pick(h)}>
                  <Icon name={h.icon} size={16} />
                  {h.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <span className={styles.railSpacer} />
      {btn(byId("mix"))}
      {btn(byId("mine"))}
    </nav>
  );
}
