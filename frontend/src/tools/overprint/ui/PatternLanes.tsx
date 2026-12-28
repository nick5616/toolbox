/** The one-shots and loose sounds as lanes of hits: click to add one, click one to take it off, drag to move it. */
import { useState } from "react";
import { baseName, emptyBlock, type Block, type Sound } from "../model";
import { MIN, removeBlocks, stepOf, uidFor } from "../edit";
import { useOverprint } from "../session";
import { useLabel } from "@/lib/trackLabels";
import { position, useBed, type Item } from "./bedState";
import { LaneHead } from "./LaneHead";
import s from "./Bed.module.css";

const INK = "var(--op-on-paper)";

export function PatternLanes() {
  const bed = useBed();
  const [open, setOpen] = useState(true);
  const sounds = bed.doc.sounds;
  if (!sounds.length) return null;
  const hits = bed.print.blocks.filter((b) => sounds.some((x) => x.id === b.source)).length;
  return (
    <>
      <div className={s.songHead}>
        <button type="button" className={s.fold} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "▾" : "▸"} Pattern &amp; loose <small>{hits} hits</small>
        </button>
      </div>
      {open && sounds.map((x) => <HitLane key={x.id} sound={x} sounds={sounds} />)}
    </>
  );
}

/** "Kick", "Kick 2"; a sound that isn't a drum hit goes by its file. */
function soundName(sound: Sound, all: readonly Sound[]): string {
  if (!sound.hit) return baseName(sound.path).replace(/\.[^.]+$/, "").split(" - ").pop()!;
  const same = all.filter((x) => x.hit === sound.hit);
  const n = same.findIndex((x) => x.id === sound.id) + 1;
  return `${sound.hit[0]!.toUpperCase()}${sound.hit.slice(1)}${same.length > 1 ? ` ${n}` : ""}`;
}

function HitLane({ sound, sounds }: { sound: Sound; sounds: readonly Sound[] }) {
  const bed = useBed();
  const { session, print } = bed;
  const solo = useOverprint((x) => x.solo.includes(sound.id));
  const [drag, setDrag] = useState<{ id: string; x: number; by: number } | null>(null);
  const mine = print.blocks.filter((b) => b.source === sound.id);
  const own = soundName(sound, sounds);
  const name = useLabel(sound.path, own);
  const mix = print.mix.find((m) => m.source === sound.id);
  const step = stepOf(bed.snap) || MIN;
  const length = mine[0]?.bars ?? (sound.bars > 0 ? sound.bars : 0.25);
  const items = (): Item[] => [
    { label: "Export just this track", disabled: !mine.length, run: () => void session.exportLanes([sound.id], name) },
    { label: "Lock: reprinting keeps it", checked: print.locked.includes(sound.id), run: () => session.toggleLock(sound.id) },
    { label: "Swing: follow the print", checked: !mix?.groove, run: () => session.setMix(sound.id, { groove: "" }) },
    { label: "Swing: straight", checked: mix?.groove === "straight", run: () => session.setMix(sound.id, { groove: "straight" }) },
    { label: "Clear the track", disabled: !mine.length, run: () => session.editPrint((p) => removeBlocks(p, mine.map((b) => b.id))) },
  ];
  const add = (bar: number) => {
    const at = Math.max(0, Math.floor(bar / step + 1e-6) * step);
    session.editPrint((p) => ({ ...p, bars: Math.max(p.bars, Math.ceil(at + length)), blocks: [...p.blocks, emptyBlock(uidFor(p)(), sound.id, at, length, 0)] }));
  };
  const up = (b: Block) => {
    if (!drag) return;
    if (!drag.by) session.removeBlock(b.id);
    else session.editPrint((p) => ({ ...p, blocks: p.blocks.map((x) => (x.id === b.id ? { ...x, bar: Math.max(0, x.bar + drag.by) } : x)) }));
    setDrag(null);
  };
  return (
    <div className={`${s.row} ${s.hitRow}`} style={{ ["--ink" as string]: INK }}>
      <LaneHead
        name={name}
        path={sound.path}
        own={own}
        detail={sound.hit || sound.kind}
        colour={INK}
        db={mix?.gainDb ?? 0}
        muted={mine.length > 0 && mine.every((b) => b.muted)}
        solo={solo}
        held={false}
        canMute={mine.length > 0}
        onHold={() => {}}
        onMute={() => session.mute(sound.id, !mine.every((b) => b.muted))}
        onSolo={() => session.toggleSolo(sound.id)}
        onLevel={(db) => session.setMix(sound.id, { gainDb: db })}
        items={items}
      />
      <div
        className={s.track}
        data-hits
        aria-label={`${name}: ${mine.length} hits. Click to add one`}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget && e.button === 0) add((e.clientX - e.currentTarget.getBoundingClientRect().left) / bed.px);
        }}
      >
        {mine.map((b) => (
          <button
            key={b.id}
            type="button"
            className={s.hit}
            data-muted={b.muted}
            aria-label={`${name} at ${position(b.bar)}: take it off`}
            title={`${position(b.bar)}. Click to take it off, drag to move`}
            style={{ left: (b.bar + (drag?.id === b.id ? drag.by : 0)) * bed.px, width: Math.max(4, b.bars * bed.px - 1) }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag({ id: b.id, x: e.clientX, by: 0 });
            }}
            onPointerMove={(e) => {
              if (drag?.id !== b.id) return;
              const by = Math.abs(e.clientX - drag.x) < 4 ? 0 : Math.round((e.clientX - drag.x) / bed.px / step) * step;
              if (by !== drag.by) setDrag({ ...drag, by });
            }}
            onPointerUp={() => up(b)}
            onKeyDown={(e) => {
              if (e.key === "Delete" || e.key === "Backspace" || e.key === "Enter") session.removeBlock(b.id);
            }}
          />
        ))}
      </div>
    </div>
  );
}
