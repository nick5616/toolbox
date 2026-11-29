import { SegmentedControl, Stepper, Switch } from "@/components";
import { SheetCaptionPlace, type SheetGrid } from "@/lib/api";
import { CAPTION_PLACES, GRID_LIMITS } from "./options";
import styles from "./GridEditor.module.css";

export interface GridEditorProps {
  value: SheetGrid;
  onChange: (next: SheetGrid) => void;
}

interface NumField {
  key: "rows" | "cols" | "top" | "right" | "bottom" | "left" | "gapX" | "gapY";
  label: string;
  tip: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

const FIELDS: NumField[] = [
  { key: "rows", label: "Rows", tip: "How many rows of pictures", min: GRID_LIMITS.rows[0], max: GRID_LIMITS.rows[1], step: 1 },
  { key: "cols", label: "Columns", tip: "How many pictures across", min: GRID_LIMITS.cols[0], max: GRID_LIMITS.cols[1], step: 1 },
  { key: "top", label: "Top margin", tip: "Space above the first row, % of the page's height", min: 0, max: GRID_LIMITS.margin[1], step: 0.5, unit: "%" },
  { key: "bottom", label: "Bottom margin", tip: "Space below the last row, % of the page's height", min: 0, max: GRID_LIMITS.margin[1], step: 0.5, unit: "%" },
  { key: "left", label: "Left margin", tip: "Space left of the first column, % of the page's width", min: 0, max: GRID_LIMITS.margin[1], step: 0.5, unit: "%" },
  { key: "right", label: "Right margin", tip: "Space right of the last column, % of the page's width", min: 0, max: GRID_LIMITS.margin[1], step: 0.5, unit: "%" },
  { key: "gapX", label: "Gap across", tip: "Space between columns, % of the page's width", min: 0, max: GRID_LIMITS.gap[1], step: 0.5, unit: "%" },
  { key: "gapY", label: "Gap down", tip: "Space between rows, % of the page's height", min: 0, max: GRID_LIMITS.gap[1], step: 0.5, unit: "%" },
];

/** Rows, columns, margins, gaps and the caption band; the preview draws the grid as it changes. */
export function GridEditor({ value, onChange }: GridEditorProps) {
  const set = (patch: Partial<SheetGrid>) => onChange({ ...value, ...patch });
  return (
    <div className={styles.root} role="group" aria-label="Grid">
      <div className={styles.fields}>
        {FIELDS.map((f) => (
          <div key={f.key} className={styles.field}>
            <span className={styles.label} data-tip={f.tip}>
              {f.label}
            </span>
            <Stepper
              aria-label={f.label}
              value={value[f.key]}
              min={f.min}
              max={f.max}
              step={f.step}
              {...(f.unit ? { unit: f.unit } : {})}
              onChange={(v) => set({ [f.key]: v } as Partial<SheetGrid>)}
            />
          </div>
        ))}
      </div>
      <div className={styles.caption}>
        <span className={styles.label} data-tip="Where each picture's caption is, so it isn't cut into the picture">
          Caption
        </span>
        <SegmentedControl
          aria-label="Caption place"
          size="sm"
          value={value.caption}
          onChange={(caption) => set({ caption })}
          options={CAPTION_PLACES.map((c) => ({ value: c.value, label: c.label }))}
        />
        {value.caption !== SheetCaptionPlace.CaptionNone && (
          <Stepper
            aria-label="Caption size"
            data-tip="Height of the caption band, % of a cell"
            value={value.captionSize}
            min={GRID_LIMITS.captionSize[0]}
            max={GRID_LIMITS.captionSize[1]}
            step={1}
            unit="%"
            onChange={(captionSize) => set({ captionSize })}
          />
        )}
        <Switch checked={value.exact} onChange={(exact) => set({ exact })} label="Exact grid" tip="Use these boxes as they are; don't fine-tune each edge to the picture" />
      </div>
    </div>
  );
}
