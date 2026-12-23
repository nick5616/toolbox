/**
 * The three trays under the stage, each its own material: Decks is machined
 * metal, Bend is glass lit from inside, the Deep End is the deep. They fold
 * away, or fill the window. Decks and Bend are drop-ins (../decks, ../bend).
 */
import type { ComponentType } from "react";
import { IconButton } from "@/components";
import { Strips } from "../session/Strips";
import Deep from "./Deep";
import s from "./stage.module.css";

type Slot = Record<string, { default: ComponentType }>;
// Read at once: their controls must be registered before the mixer is built.
const decks = import.meta.glob<{ default: ComponentType }>("../decks/index.tsx", { eager: true }) as Slot;
const bend = import.meta.glob<{ default: ComponentType }>("../bend/index.tsx", { eager: true }) as Slot;

export type TrayId = "decks" | "bend" | "deep";
export const TRAYS: { id: TrayId; label: string; tip: string }[] = [
  { id: "decks", label: "Decks", tip: "Faders, EQ, loops, crossfader" },
  { id: "bend", label: "Bend", tip: "Things only possible because the song is in pieces" },
  { id: "deep", label: "The Deep End", tip: "Stranger things to stand on the stage" },
];

const Decks = decks["../decks/index.tsx"]?.default ?? Strips;
const Bend = bend["../bend/index.tsx"]?.default;

export function TrayTabs({ open, onOpen }: { open: TrayId | null; onOpen: (id: TrayId | null) => void }) {
  return (
    <div className={s.tabs} role="tablist" aria-label="Trays">
      {TRAYS.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={open === t.id} aria-controls={`jam-tray-${t.id}`} className={s.tab} data-tray={t.id} data-tip={open === t.id ? "Fold it away" : t.tip} onClick={() => onOpen(open === t.id ? null : t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Tray({ open, full, onFull, onFold }: { open: TrayId | null; full: boolean; onFull: (full: boolean) => void; onFold: () => void }) {
  if (!open) return null;
  return (
    <div className={s.tray} data-tray={open} data-full={full || undefined} role="tabpanel" id={`jam-tray-${open}`} aria-label={TRAYS.find((t) => t.id === open)!.label}>
      <div className={s.trayTools}>
        <IconButton icon={full ? "minimize-2" : "maximize-2"} size="sm" label={full ? "Back to the stage" : "Fill the window with this tray"} onClick={() => onFull(!full)} />
        <IconButton icon="chevron-down" size="sm" label="Fold the tray away" onClick={onFold} />
      </div>
      <div className={s.trayBody}>
        {open === "decks" && <Decks />}
        {open === "bend" && (Bend ? <Bend /> : <p className={s.quiet}>The glass is still being blown.</p>)}
        {open === "deep" && <Deep />}
      </div>
    </div>
  );
}
