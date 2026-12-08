/**
 * Tweak's small controls (SPEC §7.2): a labelled row, swatches (palette plus a picker), art pickers drawn in the
 * current colours, and a field-driven form so each layer's section is a table of fields, not a screen of JSX.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, Select, Slider, Switch } from "@/components";
import type { ArtContext, ArtItem } from "@/glam/art/types";
import styles from "./glam.module.css";

export const PALETTE = [
  "#ff6fa8", "#ff9fc5", "#e8506f", "#c2185b", "#ff8a65", "#ffcc80", "#fff176", "#a5d6a7", "#4fcfa4", "#80deea", "#90caf9", "#b39ddb", "#ce93d8", "#6d4c41", "#212121",
] as const;

export const human = (s: string): string => {
  const t = s.replace(/-/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export function Row({ label, children, tip }: { label: string; children: ReactNode; tip?: string }) {
  return (
    <div className={styles.row} data-tip={tip}>
      <span className={styles.rowLabel}>{label}</span>
      <div style={{ minWidth: 0 }}>{children}</div>
    </div>
  );
}

/** A colour: a palette of candy swatches and the system picker. `optional` adds "None". */
export function Swatches({ value, onChange, label, optional }: { value: string | undefined; onChange: (v: string | undefined) => void; label: string; optional?: boolean }) {
  return (
    <div className={styles.swatches} role="group" aria-label={label}>
      {PALETTE.map((c) => (
        <button key={c} type="button" className={`${styles.swatch} ${value === c ? styles.swatchOn : ""}`} style={{ background: c }} aria-label={`${label} ${c}`} aria-pressed={value === c} onClick={() => onChange(c)} />
      ))}
      <input type="color" className={styles.colorInput} aria-label={`${label}: pick any colour`} value={value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#ff6fa8"} onChange={(e) => onChange(e.target.value.toLowerCase())} data-tip="Pick any colour" />
      {optional && (
        <button type="button" className={styles.chip} style={{ height: 22 }} aria-pressed={value === undefined} onClick={() => onChange(undefined)}>
          None
        </button>
      )}
    </div>
  );
}

/** One colour input per slot of an art item (the look keeps the colours it was given, else the art's defaults). */
export function SlotColors({ slots, value, defaults, onChange, label }: { slots: number; value: readonly string[] | undefined; defaults: readonly string[]; onChange: (v: string[]) => void; label: string }) {
  if (slots <= 0) return <span className={styles.hint}>This one has no colours to change.</span>;
  const cur = Array.from({ length: slots }, (_, i) => value?.[i] ?? defaults[i] ?? "#ff6fa8");
  return (
    <div className={styles.swatches} role="group" aria-label={label}>
      {cur.map((c, i) => (
        <input key={i} type="color" className={styles.colorInput} aria-label={`${label} ${i + 1}`} value={c} onChange={(e) => onChange(cur.map((x, j) => (j === i ? e.target.value.toLowerCase() : x)))} />
      ))}
    </div>
  );
}

type ArtDraw = (ctx: ArtContext, w: number, h: number) => void;

/** A small canvas an art item draws itself on (nothing when the browser can't draw here). */
export function ArtThumb({ draw, w = 40, h = 40, sig }: { draw: ArtDraw; w?: number; h?: number; sig: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    c.width = w * 2;
    c.height = h * 2;
    ctx.clearRect(0, 0, c.width, c.height);
    try {
      draw(ctx as unknown as ArtContext, c.width, c.height);
    } catch {
      // A piece of art that can't draw shows as an empty tile.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, w, h]);
  return <canvas ref={ref} width={w * 2} height={h * 2} style={{ width: w, height: h }} aria-hidden />;
}

/** A grid of art tiles. Each tile is a button with the art's name. */
export function ArtGrid<T extends ArtItem>({ items, value, onPick, drawOf, label, wide }: { items: readonly T[]; value?: string; onPick: (item: T) => void; drawOf: (item: T) => ArtDraw; label: string; wide?: boolean }) {
  const groups = Array.from(new Set(items.map((i) => i.group)));
  return (
    <div className={styles.artGrid} role="listbox" aria-label={label}>
      {groups.flatMap((g) => [
        <span key={`g-${g}`} className={styles.subHead} style={{ gridColumn: "1 / -1" }}>
          {g}
        </span>,
        ...items
          .filter((i) => i.group === g)
          .map((item) => (
            <button key={item.id} type="button" role="option" aria-selected={value === item.id} className={`${styles.artItem} ${value === item.id ? styles.artItemOn : ""}`} aria-label={item.label} data-tip={item.label} onClick={() => onPick(item)}>
              <ArtThumb draw={drawOf(item)} sig={`${item.id}|${item.defaults.join(",")}`} w={wide ? 48 : 40} h={wide ? 36 : 40} />
              <span className={styles.artLabel}>{item.label}</span>
            </button>
          )),
      ])}
    </div>
  );
}

// ---- the field-driven form ----

export interface FieldDef {
  k: string;
  label: string;
  t: "color" | "select" | "num" | "bool";
  options?: readonly string[];
  min?: number;
  max?: number;
  step?: number;
  /** A number shown as a percentage (the stored 0..1 or −1..1 value × 100). */
  pct?: boolean;
  /** A colour that may be left out. */
  optional?: boolean;
  tip?: string;
}

export type Fields = Record<string, unknown>;

/** Renders a layer's fields; `onChange` gets the whole next value and the field's key (slider drags coalesce on it). */
export function FieldsForm({ fields, value, onChange, scope }: { fields: readonly FieldDef[]; value: Fields; onChange: (next: Fields, key: string) => void; scope: string }) {
  const set = (k: string, v: unknown) => {
    const next: Fields = { ...value };
    if (v === undefined) delete next[k];
    else next[k] = v;
    onChange(next, `${scope}.${k}`);
  };
  return (
    <>
      {fields.map((f) => {
        const v = value[f.k];
        if (f.t === "color") return (
          <Row key={f.k} label={f.label} tip={f.tip}>
            <Swatches value={typeof v === "string" ? v : undefined} onChange={(c) => set(f.k, c)} label={f.label} optional={f.optional} />
          </Row>
        );
        if (f.t === "select") return (
          <Row key={f.k} label={f.label} tip={f.tip}>
            <Select size="sm" aria-label={f.label} value={typeof v === "string" ? v : (f.options?.[0] ?? "")} onChange={(x) => set(f.k, x)} options={(f.options ?? []).map((o) => ({ value: o, label: human(o) }))} />
          </Row>
        );
        if (f.t === "bool") return (
          <Row key={f.k} label={f.label} tip={f.tip}>
            <Switch aria-label={f.label} checked={v === true} onChange={(b) => set(f.k, b)} />
          </Row>
        );
        const min = f.min ?? 0;
        const max = f.max ?? 1;
        const num = typeof v === "number" ? v : 0;
        const k = f.pct ? 100 : 1;
        return (
          <Row key={f.k} label={f.label} tip={f.tip}>
            <Slider
              aria-label={f.label}
              value={Math.round(num * k * 100) / 100}
              min={min * k}
              max={max * k}
              step={f.pct ? 1 : (f.step ?? 0.05)}
              onChange={(x) => set(f.k, x / k)}
              format={(x) => (f.pct ? `${Math.round(x)}` : String(Math.round(x * 100) / 100))}
            />
          </Row>
        );
      })}
    </>
  );
}

/** A collapsible Tweak section with an optional on/off switch. */
export function Section({ title, summary, on, onToggle, children, defaultOpen = false, id }: { title: string; summary?: string; on?: boolean; onToggle?: (on: boolean) => void; children: ReactNode; defaultOpen?: boolean; id: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const body = open && (onToggle === undefined || on !== false);
  return (
    <section className={styles.section} aria-label={title} data-section={id}>
      <div className={styles.sectionHead}>
        <button type="button" className={styles.sectionTitle} aria-expanded={body} onClick={() => setOpen((o) => !o)}>
          <Icon name={body ? "chevron-down" : "chevron-right"} size={14} />
          {title}
          {summary ? <span className={styles.sectionSummary}>{summary}</span> : null}
        </button>
        {onToggle && (
          <Switch
            aria-label={`${title} on or off`}
            checked={!!on}
            onChange={(b) => {
              onToggle(b);
              if (b) setOpen(true);
            }}
          />
        )}
      </div>
      {body && <div className={styles.sectionBody}>{children}</div>}
    </section>
  );
}
