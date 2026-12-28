/** The head of a lane: its colour, its name, its level, mute, solo and the rest behind ⋯. */
import { useState } from "react";
import { TrackName } from "@/blocks/track-name";
import { useBed, type Item } from "./bedState";
import s from "./Bed.module.css";

export interface HeadProps {
  name: string;
  /** The file, and its name when nobody gave it one: it can be renamed here. */
  path?: string;
  own?: string;
  detail: string;
  colour: string;
  db: number;
  muted: boolean;
  solo: boolean;
  held: boolean;
  canMute: boolean;
  /** How much of the print it shows up in, 0..1 (left out: a loose sound). */
  presence?: number;
  onPresence?(v: number): void;
  effects?: number;
  onEffects?(): void;
  pickColour?: (ink: string, key?: string) => void;
  onHold(): void;
  onMute(): void;
  onSolo(): void;
  onLevel(db: number): void;
  items(): Item[];
}

export function LaneHead(p: HeadProps) {
  const bed = useBed();
  const [renaming, setRenaming] = useState(false);
  // one change when she lets go, not one for every notch
  const [dragging, setDragging] = useState<number | null>(null);
  const shows = Math.round((dragging ?? p.presence ?? 0) * 100);
  const let_go = () => {
    if (dragging !== null) p.onPresence?.(dragging);
    setDragging(null);
  };
  const items = (): Item[] => (p.path ? [{ label: "Rename", run: () => setRenaming(true) }, ...p.items()] : p.items());
  const at = (e: { currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: r.left, y: r.bottom + 2 };
  };
  return (
    <div
      className={s.head}
      data-held={p.held}
      onContextMenu={(e) => {
        e.preventDefault();
        bed.menu({ x: e.clientX, y: e.clientY }, items, p.name);
      }}
    >
      <div className={s.headTop}>
        {p.pickColour ? (
          <button type="button" className={s.swatch} style={{ background: p.colour }} aria-label={`Colour of ${p.name}, ${p.detail}`} title="Colour: the lane and the art" onClick={(e) => bed.menu(at(e), () => [{ label: "Colour", colour: { now: p.colour, pick: p.pickColour! } }], p.name)} />
        ) : (
          <span className={s.swatch} style={{ background: p.colour }} />
        )}
        {renaming && p.path ? (
          <TrackName className={s.who} path={p.path} own={p.own ?? p.name} editing onDone={() => setRenaming(false)} />
        ) : (
          <button type="button" className={s.who} aria-label={`Hold ${p.name}, ${p.detail}`} title={`${p.name}: ${p.detail}${p.path ? ". Double-click to rename" : ""}`} onClick={p.onHold} onDoubleClick={() => p.path && setRenaming(true)}>
            {p.name}
          </button>
        )}
        {p.onEffects && (
          <button type="button" className={s.fx} data-on={!!p.effects} aria-label={`Effects for ${p.name}, ${p.detail}`} title="This track’s own effects" onClick={p.onEffects}>
            fx{p.effects ? p.effects : ""}
          </button>
        )}
        <button type="button" className={s.tog} aria-pressed={p.muted} aria-label={`Mute ${p.name}, ${p.detail}`} title="Mute" disabled={!p.canMute} onClick={p.onMute}>
          M
        </button>
        <button type="button" className={s.tog} aria-pressed={p.solo} aria-label={`Solo ${p.name}, ${p.detail}`} title="Solo" onClick={p.onSolo}>
          S
        </button>
        <button type="button" className={s.more} aria-label={`More for ${p.name}, ${p.detail}`} aria-haspopup="menu" onClick={(e) => bed.menu(at(e), items, p.name)}>
          ⋯
        </button>
      </div>
      <div className={s.faders}>
        {p.onPresence && (
          <label className={s.shows} title="How much it shows up in the print">
            <input type="range" aria-label={`How much ${p.name}, ${p.detail} shows up`} min={0} max={100} step={5} value={shows} style={{ ["--v" as string]: `${shows}%` }} onChange={(e) => setDragging(Number(e.target.value) / 100)} onPointerUp={let_go} onKeyUp={let_go} onBlur={let_go} />
            <span>{shows}%</span>
          </label>
        )}
        <label className={s.level} data-level data-changed={p.db !== 0} title="Level. Double-click for 0 dB">
          <input type="range" aria-label={`Level of ${p.name}, ${p.detail}`} min={-24} max={12} step={0.5} value={p.db} onChange={(e) => p.onLevel(Number(e.target.value))} onDoubleClick={() => p.onLevel(0)} />
          <span>{p.db > 0 ? `+${p.db}` : p.db} dB</span>
        </label>
      </div>
    </div>
  );
}
