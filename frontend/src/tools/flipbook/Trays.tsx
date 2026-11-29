/**
 * The Desk's trays (SPEC §3.2): the tools on the left, and ink, size, tone and
 * layer on the right. At 960 × 600 the right tray compacts to four buttons and
 * the pickers become popovers. The accent is the current ink: the selected
 * tool glows in it (`--fb-current`).
 */
import { useRef, useState, type CSSProperties } from "react";
import { PATTERN_IDS, PATTERN_ROWS } from "@/flipbook/ink/patterns";
import type { PatternId, ToolId } from "@/flipbook/types";
import { cx } from "@/components/cx";
import { setInkColor, setShown, setView } from "./actions";
import { TIP_SIZES } from "./doc";
import { useFlipbook } from "./store";
import { Button, Popover, Slider, Swatch, Tray, TraySeparator, type ButtonProps } from "./ui";
import styles from "./trays.module.css";

interface ToolDef {
  id: ToolId;
  glyph?: ButtonProps["glyph"];
  icon?: string;
  name: string;
  key: string;
}
export const TOOLS: readonly ToolDef[] = [
  { id: "pen", glyph: "pen", name: "Pen", key: "P" },
  { id: "eraser", glyph: "eraser", name: "Eraser", key: "E" },
  { id: "line", glyph: "line", name: "Line (Shift snaps to 15°)", key: "L" },
  { id: "fill", glyph: "bucket", name: "Fill", key: "G" },
  { id: "select", glyph: "lasso", name: "Select", key: "S" },
  { id: "stamp", glyph: "stamp", name: "Stamp", key: "T" },
  { id: "eyedropper", glyph: "eyedropper", name: "Eyedropper (or hold Alt)", key: "I" },
  { id: "hand", glyph: "hand", name: "Hand: pan (or hold H)", key: "H" },
];

const currentStyle = (color: string) => ({ "--fb-current": color }) as CSSProperties;

export function ToolTray() {
  const tool = useFlipbook((s) => s.view.tool);
  const mode = useFlipbook((s) => s.selectMode);
  const light = useFlipbook((s) => s.lightTable);
  const color = useFlipbook((s) => s.doc?.inks[s.view.ink - 1] ?? "#2a2a2e");
  const patch = useFlipbook.getState().patch;
  return (
    <Tray label="Tools" vertical className={styles.tools}>
      <div style={currentStyle(color)} className={styles.col}>
        {TOOLS.map((t) => (
          <Button
            key={t.id}
            {...(t.glyph ? { glyph: t.glyph } : {})}
            tip={t.name}
            kbd={t.key}
            pressed={tool === t.id}
            onClick={() => setView({ tool: t.id })}
          />
        ))}
        {tool === "select" ? (
          <>
            <TraySeparator />
            <Button glyph="rect-select" tip="Select a rectangle" pressed={mode === "rect"} onClick={() => patch({ selectMode: "rect" })} />
            <Button glyph="lasso" tip="Select with a lasso" pressed={mode === "lasso"} onClick={() => patch({ selectMode: "lasso" })} />
          </>
        ) : null}
        <TraySeparator />
        <Button glyph="light-table" tip="Light table: show the previous frame at full strength (hold Q)" kbd="Q" pressed={light} onClick={() => patch({ lightTable: !light })} />
      </div>
    </Tray>
  );
}

export function PatternChip({ id, size = 22 }: { id: PatternId; size?: number }) {
  const rows = PATTERN_ROWS[id];
  const cells: { x: number; y: number }[] = [];
  rows.forEach((bits, y) => {
    for (let x = 0; x < 8; x++) if (bits & (1 << x)) cells.push({ x, y });
  });
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" aria-hidden="true" shapeRendering="crispEdges">
      {cells.map((c) => (
        <rect key={`${c.x},${c.y}`} x={c.x} y={c.y} width="1" height="1" fill="currentColor" />
      ))}
    </svg>
  );
}

const PATTERN_NAMES: Record<PatternId, string> = {
  solid: "Solid",
  tone12: "Light tone",
  tone25: "Tone 25%",
  tone50: "Tone 50%",
  tone75: "Dark tone",
  hlines: "Horizontal lines",
  vlines: "Vertical lines",
  diag: "Diagonal lines",
  diag2: "Diagonal lines the other way",
  dots: "Dots",
  grid: "Grid",
  brick: "Brick",
};

/** The ink slots: 8, or 16 with "More inks". A click picks, a double-click changes the colour. */
export function InkGrid({ small }: { small?: boolean }) {
  const inks = useFlipbook((s) => s.doc?.inks ?? []);
  const shown = useFlipbook((s) => s.doc?.shown ?? 8);
  const current = useFlipbook((s) => s.view.ink);
  const picker = useRef<HTMLInputElement>(null);
  const editing = useRef(0);
  const edit = (index: number) => {
    editing.current = index;
    const el = picker.current;
    if (!el) return;
    el.value = inks[index - 1] ?? "#000000";
    el.click();
  };
  return (
    <div className={styles.inks} role="group" aria-label="Inks">
      {inks.slice(0, shown).map((c, i) => (
        <Swatch
          key={i}
          color={c}
          small={small}
          tip={`Ink ${i + 1} (${c}). Click to use it, double-click to change its colour on every frame`}
          selected={current === i + 1}
          onClick={() => setView({ ink: i + 1 })}
          onEdit={() => edit(i + 1)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && current === i + 1) {
              e.preventDefault();
              edit(i + 1);
            }
          }}
        />
      ))}
      <input
        ref={picker}
        type="color"
        className={styles.hiddenColor}
        aria-label="Ink colour"
        tabIndex={-1}
        onChange={(e) => setInkColor(editing.current, e.target.value)}
      />
    </div>
  );
}

export function SizePicker() {
  const tip = useFlipbook((s) => s.view.tip);
  return (
    <div className={styles.sizes} role="group" aria-label="Pen size">
      {TIP_SIZES.map((s) => (
        <Button key={s} tip={`${s} px`} pressed={tip.size === s} onClick={() => setView({ tip: { ...tip, size: s } })} className={styles.sizeBtn}>
          <span
            className={cx(styles.dotPreview, tip.shape === "square" && styles.squareDot)}
            style={{ width: Math.min(s, 20), height: Math.min(s, 20) }}
            aria-hidden="true"
          />
          <span className={styles.srOnly}>{s} px</span>
        </Button>
      ))}
    </div>
  );
}

export function TipOptions() {
  const view = useFlipbook((s) => s.view);
  return (
    <div className={styles.opts}>
      <div className={styles.row} role="group" aria-label="Tip shape">
        <Button tip="Round tip" pressed={view.tip.shape === "round"} onClick={() => setView({ tip: { ...view.tip, shape: "round" } })}>
          Round
        </Button>
        <Button tip="Square tip" pressed={view.tip.shape === "square"} onClick={() => setView({ tip: { ...view.tip, shape: "square" } })}>
          Square
        </Button>
      </div>
      <Button
        tip="Pressure sizes: a pen's pressure scales the size between 1 px and the chosen size (a mouse always draws at full size)"
        pressed={view.tip.pressure}
        onClick={() => setView({ tip: { ...view.tip, pressure: !view.tip.pressure } })}
      >
        Pressure sizes
      </Button>
      <Slider label="Steady" value={view.steady} min={0} max={10} onChange={(v) => setView({ steady: v })} tip="Steady smooths a shaky hand (0 is off)" />
      {view.tool === "fill" ? (
        <div className={styles.row} role="group" aria-label="Fill sees">
          <Button tip="The fill stops at lines on any visible layer" pressed={view.fillSees === "all"} onClick={() => setView({ fillSees: "all" })}>
            All layers
          </Button>
          <Button tip="The fill only sees the layer you're on" pressed={view.fillSees === "layer"} onClick={() => setView({ fillSees: "layer" })}>
            This layer
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function TonePicker() {
  const tip = useFlipbook((s) => s.view.tip);
  return (
    <div className={styles.tones} role="group" aria-label="Tone pattern">
      {PATTERN_IDS.map((p) => (
        <Button key={p} tip={PATTERN_NAMES[p]} pressed={tip.pattern === p} onClick={() => setView({ tip: { ...tip, pattern: p } })} className={styles.toneBtn}>
          <PatternChip id={p} />
          <span className={styles.srOnly}>{PATTERN_NAMES[p]}</span>
        </Button>
      ))}
    </div>
  );
}

export function LayerPicker() {
  const layers = useFlipbook((s) => s.doc?.layers ?? []);
  const current = useFlipbook((s) => s.view.layer);
  return (
    <div className={styles.layers} role="radiogroup" aria-label="Draw on layer">
      {[...layers].reverse().map((l) => (
        <Button
          key={l.id}
          tip={`Draw on ${l.name}${l.locked ? " (locked)" : l.hidden ? " (hidden)" : ""}`}
          pressed={current === l.id}
          role="radio"
          aria-checked={current === l.id}
          dot={l.locked || l.hidden}
          onClick={() => setView({ layer: l.id })}
        >
          {l.name}
        </Button>
      ))}
    </div>
  );
}

type Pop = "" | "ink" | "size" | "tone" | "layer";

/** The right tray: everything inline, or four buttons with popovers when compact. */
export function InkTray({ compact }: { compact: boolean }) {
  const view = useFlipbook((s) => s.view);
  const color = useFlipbook((s) => s.doc?.inks[view.ink - 1] ?? "#2a2a2e");
  const shown = useFlipbook((s) => s.doc?.shown ?? 8);
  const layerName = useFlipbook((s) => s.doc?.layers.find((l) => l.id === s.view.layer)?.name ?? "");
  const [pop, setPop] = useState<Pop>("");
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const open = (p: Pop) => (e: React.MouseEvent<HTMLElement>) => {
    setAnchor(e.currentTarget);
    setPop((cur) => (cur === p ? "" : p));
  };
  const close = () => setPop("");
  const more = (
    <Button tip={shown === 16 ? "Show 8 inks" : "More inks: show all 16"} onClick={() => setShown(shown === 16 ? 8 : 16)}>
      {shown === 16 ? "Fewer inks" : "More inks"}
    </Button>
  );

  if (compact) {
    return (
      <Tray label="Ink, size, tone and layer" vertical className={styles.inkTray}>
        <div style={currentStyle(color)} className={styles.col}>
          <Button tip="Inks" decorative onClick={open("ink")} pressed={pop === "ink"}>
            <span className={styles.chip} style={{ background: color }} aria-hidden="true" />
          </Button>
          <Button tip={`Pen size (${view.tip.size} px), shape and steady`} decorative onClick={open("size")} pressed={pop === "size"}>
            {view.tip.size}
          </Button>
          <Button tip="Tone pattern" decorative onClick={open("tone")} pressed={pop === "tone"}>
            <PatternChip id={view.tip.pattern} size={18} />
          </Button>
          <Button tip={`Layer: ${layerName}`} icon="layers" onClick={open("layer")} pressed={pop === "layer"} />
        </div>
        <Popover open={pop === "ink"} title="Inks" anchor={anchor} onClose={close} width={200}>
          <InkGrid />
          {more}
        </Popover>
        <Popover open={pop === "size"} title="Pen size" anchor={anchor} onClose={close} width={240}>
          <SizePicker />
          <TipOptions />
        </Popover>
        <Popover open={pop === "tone"} title="Tone pattern" anchor={anchor} onClose={close} width={220}>
          <TonePicker />
        </Popover>
        <Popover open={pop === "layer"} title="Layer" anchor={anchor} onClose={close} width={200}>
          <LayerPicker />
        </Popover>
      </Tray>
    );
  }
  return (
    <Tray label="Ink, size, tone and layer" vertical className={styles.inkTray}>
      <div style={currentStyle(color)} className={styles.colWide}>
        <InkGrid />
        {more}
        <TraySeparator />
        <SizePicker />
        <TipOptions />
        <TraySeparator />
        <TonePicker />
        <TraySeparator />
        <LayerPicker />
      </div>
    </Tray>
  );
}
