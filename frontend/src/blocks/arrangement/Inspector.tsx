/** Numbers for the selection: everything the drawing shows, typed exactly. */
import * as React from "react";
import {
  DIAL_BLOOM, MOVE_NAMES, OFF_DIAL, PART_ORDER, PROMISES, STAGE_NAMES, GAIN_MAX, GAIN_MIN, MIN_BARS,
  addPoint, newMove, idsOf, isLocked, partOf, removePoint, setLoop, setSpeed, slip, toggleOnPurpose, trimEnd, valueAt,
  type Block, type CurvePoint, type Source,
} from "./model";
import { formatLength, formatPosition, parseLength, parseNumber, parsePosition } from "./fmt";
import { partLabel, type LineMode } from "./geometry";

export interface FieldProps {
  label: string;
  /** null: the selected blocks differ. */
  value: number | null;
  format: (v: number) => string;
  parse: (text: string) => number | null;
  /** One press of ↑ or ↓ (Shift: a quarter of it). */
  step: number;
  onCommit: (v: number) => void;
  disabled?: boolean;
  width?: number;
  tip?: string;
}

/** A typed number: Enter or leaving the field commits, Escape puts it back. */
export function NumberField({ label, value, format, parse, step, onCommit, disabled, width = 6, tip }: FieldProps) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const shown = draft ?? (value === null ? "" : format(value));
  const commit = () => {
    if (draft === null) return;
    const v = parse(draft);
    setDraft(null);
    if (v !== null && (value === null || Math.abs(v - value) > 1e-9)) onCommit(v);
  };
  return (
    <label className="bp-field" data-tip={tip}>
      <span>{label}</span>
      <input
        type="text"
        inputMode="decimal"
        size={width}
        value={shown}
        placeholder={value === null ? "mixed" : undefined}
        disabled={disabled}
        aria-invalid={draft !== null && draft.trim() !== "" && parse(draft) === null}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          else if (e.key === "Escape") setDraft(null);
          else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && value !== null) {
            e.preventDefault();
            setDraft(null);
            onCommit(value + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? step / 4 : step));
          } else return;
          e.stopPropagation();
        }}
      />
    </label>
  );
}

export function common<T>(blocks: readonly Block[], get: (b: Block) => T): T | null {
  if (!blocks.length) return null;
  const first = get(blocks[0]!);
  return blocks.every((b) => Object.is(get(b), first)) ? first : null;
}

export interface InspectorProps {
  selected: readonly Block[];
  all: readonly Block[];
  sources: ReadonlyMap<string, Source>;
  mode: LineMode;
  locked: ReadonlySet<string>;
  readOnly?: boolean;
  names?: Record<string, string>;
  stagesOf?: (sourceId: string) => readonly string[] | undefined;
  oneShotBars: (source: string) => number;
  /** Applies `fn` to every selected block that isn't locked. */
  edit: (fn: (b: Block) => Block) => void;
  onLock?: (ids: string[], locked: boolean) => void;
}

export function Inspector({ selected, all, sources, mode, locked, readOnly, names, stagesOf, oneShotBars, edit, onLock }: InspectorProps) {
  const frozen = readOnly || selected.every((b) => isLocked(b, locked));
  const src = (b: Block) => sources.get(b.source);
  const one = selected.length === 1 ? selected[0]! : null;
  const earliest = Math.min(...selected.map((b) => b.bar));
  const bars = common(selected, (b) => b.bars);
  const loop = common(selected, (b) => b.loop);
  const bloom = common(selected, (b) => ((b.bloom ?? []).every((p) => p.v === (b.bloom?.[0]?.v ?? DIAL_BLOOM)) ? (b.bloom?.[0]?.v ?? DIAL_BLOOM) : NaN));
  const part = common(selected, (b) => partOf(b, src(b)));
  const speed = common(selected, (b) => (b.speed > 0 ? b.speed : 1));
  const stage = common(selected, (b) => String(b.stage ?? ""));
  const grown = one ? stagesOf?.(one.source) : undefined;
  const isLock = selected.every((b) => isLocked(b, locked));
  const toggle = (label: string, on: boolean | null, set: (v: boolean) => void, tip: string, disabled = frozen) => (
    <button type="button" className="bp-btn" aria-pressed={on === null ? "mixed" : on} disabled={disabled} data-tip={tip} onClick={() => set(on !== true)}>
      {label}
    </button>
  );

  const points = (kind: LineMode, b: Block) => {
    const list: CurvePoint[] = (kind === "level" ? b.gain : b.bloom) ?? [];
    const key = kind === "level" ? "gain" : "bloom";
    const set = (next: CurvePoint[]) => edit((x) => ({ ...x, [key]: next }));
    const limit = (v: number) => (kind === "level" ? Math.min(GAIN_MAX, Math.max(GAIN_MIN, v)) : Math.min(4, Math.max(0, v)));
    return (
      <div className="bp-group" role="group" aria-label={kind === "level" ? "Level points" : "Bloom points"}>
        <span className="bp-cap">{kind === "level" ? "Level points" : "Bloom points"}</span>
        {list.map((p, i) => (
          <span className="bp-row" key={i}>
            <NumberField label="At" value={p.at} format={formatLength} parse={parseLength} step={0.25} disabled={frozen} width={5}
              onCommit={(at) => set(addPoint(removePoint(list, i), Math.min(b.bars, Math.max(0, at)), p.v))} />
            <NumberField label={kind === "level" ? "dB" : "Stage"} value={p.v} format={(v) => String(Math.round(v * 100) / 100)} parse={parseNumber} step={kind === "level" ? 1 : 0.5} disabled={frozen} width={4}
              onCommit={(v) => set(list.map((q, k) => (k === i ? { ...q, v: limit(v) } : q)))} />
            <button type="button" className="bp-btn" aria-label={`Remove point ${i + 1}`} disabled={frozen} onClick={() => set(removePoint(list, i))}>×</button>
          </span>
        ))}
        <button type="button" className="bp-btn" disabled={frozen} onClick={() => {
          const at = list.length ? Math.min(b.bars, list[list.length - 1]!.at + Math.max(MIN_BARS, b.bars / 4)) : 0;
          set(addPoint(list, at, kind === "level" ? valueAt(list, at, 0) : valueAt(list, at, DIAL_BLOOM)));
        }}>Add point</button>
      </div>
    );
  };

  return (
    <div className="bp-inspector" role="group" aria-label={one ? "Selected block" : `${selected.length} selected blocks`}>
      <div className="bp-group">
        <span className="bp-cap">{one ? (names?.[one.source] ?? src(one)?.name ?? "Missing sound") : `${selected.length} blocks`}</span>
        <NumberField label={one ? "Start" : "First"} value={earliest} format={formatPosition} parse={parsePosition} step={0.25} disabled={frozen} tip="Bar.beat.sixteenth"
          onCommit={(v) => edit((b) => ({ ...b, bar: Math.max(0, b.bar + v - earliest) }))} />
        <NumberField label="Length" value={bars} format={formatLength} parse={parseLength} step={0.25} disabled={frozen} tip="Bars.beats.sixteenths"
          onCommit={(v) => edit((b) => trimEnd(b, src(b), b.bar + Math.max(MIN_BARS, v), oneShotBars(b.source)))} />
        <NumberField label="From" value={common(selected, (b) => b.offset)} format={formatLength} parse={parseLength} step={0.25} disabled={frozen} tip="Where reading starts in the sound"
          onCommit={(v) => edit((b) => slip(b, src(b), (b.reverse ? 1 : -1) * ((v - b.offset) / (b.speed > 0 ? b.speed : 1))))} />
        {toggle("Loop", loop, (v) => edit((b) => setLoop(b, src(b), v)), "Repeat the sound to fill the block (L)")}
        {loop === true && (
          <NumberField label="Loop length" value={common(selected, (b) => b.loopBars)} format={(v) => (v > 0 ? formatLength(v) : "whole")}
            parse={(t) => (/^\s*whole\s*$/i.test(t) ? 0 : parseLength(t))} step={1} disabled={frozen} tip="0 = to the end of the sound"
            onCommit={(v) => edit((b) => setLoop(b, src(b), true, Math.max(0, v)))} />
        )}
      </div>
      <div className="bp-group">
        <NumberField label="Level dB" value={common(selected, (b) => b.gainDb)} format={(v) => String(Math.round(v * 100) / 100)} parse={parseNumber} step={1} disabled={frozen} width={4}
          onCommit={(v) => edit((b) => ({ ...b, gainDb: Math.min(GAIN_MAX, Math.max(-60, v)) }))} />
        <NumberField label="Fade in" value={common(selected, (b) => b.fadeIn)} format={formatLength} parse={parseLength} step={0.25} disabled={frozen} width={4}
          onCommit={(v) => edit((b) => ({ ...b, fadeIn: Math.min(b.bars, Math.max(0, v)) }))} />
        <NumberField label="Fade out" value={common(selected, (b) => b.fadeOut)} format={formatLength} parse={parseLength} step={0.25} disabled={frozen} width={4}
          onCommit={(v) => edit((b) => ({ ...b, fadeOut: Math.min(b.bars, Math.max(0, v)) }))} />
        <NumberField label="Semitones" value={common(selected, (b) => b.shift)} format={(v) => String(Math.round(v * 100) / 100)} parse={parseNumber} step={1} disabled={frozen} width={3}
          onCommit={(v) => edit((b) => ({ ...b, shift: Math.min(12, Math.max(-12, v)) }))} />
        <label className="bp-field">
          <span>Speed</span>
          <select value={speed ?? ""} disabled={frozen} onChange={(e) => edit((b) => setSpeed(b, src(b), Number(e.target.value), oneShotBars(b.source)))}>
            {speed === null && <option value="">mixed</option>}
            <option value="0.5">Half</option>
            <option value="1">As made</option>
            <option value="2">Double</option>
          </select>
        </label>
        {toggle("Reverse", common(selected, (b) => b.reverse), (v) => edit((b) => ({ ...b, reverse: v })), "Play backwards (R)")}
        {toggle("Mute", common(selected, (b) => b.muted), (v) => edit((b) => ({ ...b, muted: v })), "Silence the block (M)")}
        {onLock && toggle("Lock", isLock, (v) => onLock(selected.map((b) => b.id), v), "Nothing moves or changes a locked block (K)", !!readOnly)}
      </div>
      <div className="bp-group">
        <label className="bp-field">
          <span>Part</span>
          <select value={part ?? ""} disabled={frozen} onChange={(e) => edit((b) => ({ ...b, lane: e.target.value }))}>
            {part === null && <option value="">mixed</option>}
            {[...new Set([...PART_ORDER, ...(part ? [part] : [])])].map((p) => (
              <option key={p} value={p}>{partLabel(p, names)}</option>
            ))}
          </select>
        </label>
        <label className="bp-field">
          <span>Stage</span>
          <select value={stage ?? "mixed"} disabled={frozen} onChange={(e) => edit((b) => ({ ...b, stage: e.target.value as Block["stage"] }))}>
            {stage === null && <option value="mixed">mixed</option>}
            <option value="">On the dial</option>
            {OFF_DIAL.map((s) => (
              <option key={s} value={s}>{names?.[s] ?? partLabel(s)}{grown && !grown.includes(s) ? " (not grown)" : ""}</option>
            ))}
          </select>
        </label>
        {stage === "" && (
          <NumberField label="Bloom" value={bloom === null || Number.isNaN(bloom) ? null : bloom} width={4}
            format={(v) => `${Math.round(v * 100) / 100} ${STAGE_NAMES[Math.round(v)] ?? ""}`} parse={(t) => {
              const i = (STAGE_NAMES as readonly string[]).indexOf(t.trim().toLowerCase());
              return i >= 0 ? i : parseNumber(t.replace(/[a-z]+\s*$/i, ""));
            }} step={0.5} disabled={frozen} tip="0 seed, 1 sprout, 2 bud, 3 bloom (as made), 4 overgrown"
            onCommit={(v) => edit((b) => {
              const d = Math.min(4, Math.max(0, v));
              return { ...b, bloom: d === DIAL_BLOOM ? [] : [{ at: 0, v: d }] };
            })} />
        )}
      </div>
      {one && points(mode, one)}
      {one && (
        <div className="bp-group" role="group" aria-label="Moves and effects">
          <span className="bp-cap">Moves</span>
          {(one.moves ?? []).map((m) => {
            const set = (patch: Partial<typeof m>) => edit((b) => ({ ...b, moves: (b.moves ?? []).map((q) => (q.id === m.id ? { ...q, ...patch } : q)) }));
            const name = MOVE_NAMES[m.kind] ?? m.kind;
            return (
              <span className="bp-row" key={m.id}>
                <b>{name}</b>
                <NumberField label="At" value={m.at} format={formatLength} parse={parseLength} step={0.25} disabled={frozen} width={4} onCommit={(at) => set({ at: Math.min(one.bars, Math.max(0, at)) })} />
                <NumberField label="Bars" value={m.bars} format={(v) => (v > 0 ? formatLength(v) : "to end")} parse={(t) => (/end/i.test(t) ? 0 : parseLength(t))} step={0.25} disabled={frozen} width={5} onCommit={(v) => set({ bars: Math.max(0, v) })} />
                <NumberField label="Amount %" value={Math.round(m.amount * 100)} format={String} parse={parseNumber} step={10} disabled={frozen} width={3} onCommit={(v) => set({ amount: Math.min(1, Math.max(0, v / 100)) })} />
                <button type="button" className="bp-btn" aria-label={`Remove ${name}`} disabled={frozen} onClick={() => edit((b) => ({ ...b, moves: (b.moves ?? []).filter((q) => q.id !== m.id) }))}>×</button>
              </span>
            );
          })}
          <select aria-label="Add a move" value="" disabled={frozen} onChange={(e) => {
            const kind = e.target.value;
            edit((b) => ({ ...b, moves: [...(b.moves ?? []), newMove(b, kind, idsOf(all))] }));
          }}>
            <option value="">Add a move…</option>
            {Object.entries(MOVE_NAMES).filter(([k]) => k !== "saved").map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          {(one.effects ?? []).map((f) => {
            const set = (patch: Partial<typeof f>) => edit((b) => ({ ...b, effects: (b.effects ?? []).map((q) => (q.id === f.id ? { ...q, ...patch } : q)) }));
            const name = names?.[f.effect] ?? partLabel(f.effect);
            return (
              <span className="bp-row" key={f.id}>
                <b>{name}</b>
                <NumberField label="At" value={f.at} format={formatLength} parse={parseLength} step={0.25} disabled={frozen} width={4} onCommit={(at) => set({ at: Math.min(one.bars, Math.max(0, at)) })} />
                <NumberField label="Bars" value={f.bars} format={(v) => (v > 0 ? formatLength(v) : "to end")} parse={(t) => (/end/i.test(t) ? 0 : parseLength(t))} step={0.25} disabled={frozen} width={5} onCommit={(v) => set({ bars: Math.max(0, v) })} />
                <button type="button" className="bp-btn" aria-label={`Remove ${name}`} disabled={frozen} onClick={() => edit((b) => ({ ...b, effects: (b.effects ?? []).filter((q) => q.id !== f.id) }))}>×</button>
              </span>
            );
          })}
        </div>
      )}
      <details className="bp-group bp-purpose">
        <summary>On purpose{common(selected, (b) => b.onPurpose?.length ?? 0) ? ` (${selected[0]?.onPurpose?.length})` : ""}</summary>
        <div>
          {[["*", "Every promise"] as [string, string], ...PROMISES].map(([id, label]) => {
            const on = common(selected, (b) => !!(b.onPurpose as string[] | null)?.includes(id));
            return (
              <label key={id} className="bp-check">
                <input type="checkbox" checked={on === true} disabled={frozen} ref={(el) => { if (el) el.indeterminate = on === null; }}
                  onChange={(e) => edit((b) => toggleOnPurpose(b, id, e.target.checked))} />
                {label}
              </label>
            );
          })}
        </div>
      </details>
    </div>
  );
}
