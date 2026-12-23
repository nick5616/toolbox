/** Key and tempo, typed or picked. */
import { NumberField } from "./Inspector";
import { KEYS, formatBpm, normaliseKey, parseNumber } from "./fmt";
import "./blueprint.css";

export const TEMPO_MIN = 40;
export const TEMPO_MAX = 300;

export function TempoField({ value, onChange, label = "Tempo" }: { value: number; onChange?: (bpm: number) => void; label?: string }) {
  return (
    <span className="bp-ink bp-tempo">
      <NumberField label={label} value={value} format={formatBpm} parse={parseNumber} step={1} width={6} disabled={!onChange}
        tip="Beats a minute. Arrows step by 1, with Shift by 0.25."
        onCommit={(v) => onChange?.(Math.round(Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, v)) * 100) / 100)} />
    </span>
  );
}

export function KeyPicker({ value, onChange, label = "Key" }: { value: string; onChange?: (key: string) => void; label?: string }) {
  const known = normaliseKey(value);
  return (
    <label className="bp-ink bp-field bp-keypick">
      <span>{label}</span>
      <select value={known} disabled={!onChange} onChange={(e) => onChange?.(e.target.value)}>
        <option value="">None</option>
        {KEYS.map((k) => (
          <option key={k.value} value={k.value}>{k.label}</option>
        ))}
      </select>
    </label>
  );
}
