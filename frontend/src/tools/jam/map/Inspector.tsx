/** The chosen moves: said as a sentence, and everything you can do to them. */
import { useEffect, useState } from "react";
import { copyMove, cutTime, moveTo, resize, retarget, restore, reverse, shorten, smooth, snapMs, type Snap, holdAt } from "@/blocks/performance/path";
import { moveName, sentence } from "@/blocks/performance/sentences";
import { RECIPES, swap } from "@/blocks/performance/swap";
import type { Describe, Move, TempoPoint, Version } from "@/blocks/performance/types";
import { Button, Select } from "@/components";
import { placeOf } from "../controls";
import { addCut, changeMoves, sorted } from "./edits";
import s from "./map.module.css";

export interface InspectorProps {
  moves: Move[];
  describe: Describe;
  tempo: readonly TempoPoint[];
  snap: Snap;
  playheadMs: number;
  edit: (change: (v: Version) => Version) => void;
  select: (ids: string[]) => void;
  onSave: (name: string) => void;
}

function NumberField({ label, value, step, unit, onCommit }: { label: string; value: number; step: number; unit: string; onCommit: (v: number) => void }) {
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  useEffect(() => setTyping(false), [value]);
  const shown = typing ? text : String(Number(value.toFixed(step < 1 ? 2 : 0)));
  const commit = () => {
    if (!typing) return;
    setTyping(false);
    const n = Number(text.replace(",", "."));
    if (text.trim() && Number.isFinite(n)) onCommit(n);
  };
  return (
    <label className={s.field}>
      <span>{label}</span>
      <input
        type="number"
        step={step}
        value={shown}
        onChange={(e) => {
          setText(e.target.value);
          setTyping(true);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          // Enter is done with the field, so the keys (undo, arrows) are the map's again.
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setTyping(false);
        }}
      />
      <span className={s.unit}>{unit}</span>
    </label>
  );
}

export function Inspector({ moves, describe, tempo, snap, playheadMs, edit, select, onSave }: InspectorProps) {
  const [naming, setNaming] = useState<string | null>(null);
  const one = moves.length === 1 ? moves[0]! : null;
  const ids = new Set(moves.map((m) => m.id));
  useEffect(() => setNaming(null), [one?.id, moves.length]);

  if (!moves.length) {
    return (
      <div className={s.inspector}>
        <p className={s.hint} role="status">
          Choose a line of light to change it. Drag to move it, drag its ends to stretch it.
        </p>
      </div>
    );
  }
  const change = (fn: (m: Move) => Move) => edit((v) => changeMoves({ ...v, moves: v.moves }, ids, fn));
  const info = describe(moves[0]!.target, moves[0]!.control);
  const knob = moves.every((m) => describe(m.target, m.control).kind === "knob");
  const timed = moves.some((m) => m.durationMs > 0);
  const start = Math.min(...moves.map((m) => m.startMs));
  const text = one ? sentence(one, info, tempo) : `${moves.length} moves, from ${(start / 1000).toFixed(2)} s`;
  const beatMs = 60000 / ([...tempo].reverse().find((t) => t.ms <= start && t.bpm > 0)?.bpm ?? 120);
  const recipes = RECIPES.filter((r) => r.targets.includes(placeOf(moves[0]!.target)));
  const off = moves.every((m) => m.off);
  const snapTo = snap === "off" ? "beat" : snap;

  const pct = (n: number) => Math.round(n * 1000) / 10;

  return (
    <div className={s.inspector}>
      <p className={s.sentence} role="status" aria-live="polite">
        <span className={s.swatch} style={{ background: info.color }} aria-hidden="true" />
        {text}
      </p>
      <div className={s.fields}>
        <NumberField
          label="Starts"
          unit="s"
          step={0.01}
          value={start / 1000}
          onCommit={(v) => change((m) => moveTo(m, m.startMs + (v * 1000 - start)))}
        />
        {one && one.durationMs >= 0 && describe(one.target, one.control).kind !== "jump" && describe(one.target, one.control).kind !== "step" && (
          <NumberField label="Lasts" unit="s" step={0.01} value={one.durationMs / 1000} onCommit={(v) => change((m) => resize(m, v * 1000))} />
        )}
        {one && info.kind === "knob" && (
          <>
            <NumberField label="From" unit="%" step={1} value={pct(one.from)} onCommit={(v) => change((m) => retarget(m, v / 100, m.to))} />
            <NumberField label="To" unit="%" step={1} value={pct(one.to)} onCommit={(v) => change((m) => retarget(m, m.from, v / 100))} />
          </>
        )}
        {one && info.label === "loop" && <NumberField label="Loop" unit="%" step={1} value={pct(one.to)} onCommit={(v) => change((m) => holdAt(m, v / 100))} />}
      </div>
      <div className={s.actions}>
        <Button size="sm" variant="secondary" onClick={() => change((m) => moveTo(m, snapMs(tempo, m.startMs, snapTo)))}>
          Snap
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            const added = moves.map((m) => copyMove(m, m.startMs - start + playheadMs));
            edit((v) => ({ ...v, moves: sorted([...v.moves, ...added]) }));
            select(added.map((m) => m.id));
          }}
          data-tip="Copies to the playhead (C)"
        >
          Copy
        </Button>
        <Button size="sm" variant="secondary" disabled={!knob} onClick={() => change(reverse)}>
          Reverse
        </Button>
        <Button size="sm" variant="secondary" disabled={!knob || !timed} onClick={() => change(smooth)}>
          Smooth
        </Button>
        <Button size="sm" variant="secondary" disabled={!knob} onClick={() => change(restore)} data-tip="Back to exactly what your hand did">
          Raw feel
        </Button>
        <Button size="sm" variant="secondary" aria-pressed={off} onClick={() => change((m) => ({ ...m, off: !off }))}>
          {off ? "Turn on" : "Turn off"}
        </Button>
        <Button size="sm" variant="secondary" disabled={!timed} onClick={() => change((m) => shorten(m))} data-tip="The gesture gets twice as fast. Nothing else moves.">
          Shorten the move
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={!one || one.durationMs <= 20}
          onClick={() => {
            if (!one) return;
            const r = cutTime(one);
            edit((v) => addCut(changeMoves(v, ids, () => r.move), r.cut));
          }}
          data-tip="Twice as fast, and that music is taken out: everything after moves earlier"
        >
          Cut the time
        </Button>
        <Select
          size="sm"
          aria-label="Swap for another transition"
          value=""
          onChange={(id) => {
            const recipe = RECIPES.find((r) => r.id === id);
            if (!recipe) return;
            let added: string[] = [];
            edit((v) => {
              const r = swap(v.moves, [...ids], recipe, beatMs, (t, c) => describe(t, c).neutral);
              added = r.added;
              return { ...v, moves: r.moves };
            });
            select(added);
          }}
          options={[{ value: "", label: "Swap for…" }, ...recipes.map((r) => ({ value: r.id, label: r.label }))]}
        />
        {naming === null ? (
          <Button size="sm" variant="secondary" onClick={() => setNaming(moveName(info))} data-tip="Keep it in your library, for Horizon and Overprint too">
            Save move
          </Button>
        ) : (
          <form
            className={s.naming}
            onSubmit={(e) => {
              e.preventDefault();
              onSave(naming);
              setNaming(null);
            }}
          >
            <input autoFocus onFocus={(e) => e.target.select()} aria-label="Name of the move" value={naming} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setNaming(null)} />
            <Button size="sm" variant="primary" type="submit">
              Save
            </Button>
          </form>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            edit((v) => ({ ...v, moves: v.moves.filter((m) => !ids.has(m.id)) }));
            select([]);
          }}
        >
          Remove
        </Button>
      </div>
    </div>
  );
}
