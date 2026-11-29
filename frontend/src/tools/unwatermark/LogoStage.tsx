import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Button, IconButton, Slider, Spinner } from "@/components";
import { useElementSize } from "@/lib/useElementSize";
import { BRUSH_DEFAULT, BRUSH_MAX, BRUSH_MIN, StrokeHistory, drawStrokes, maskIsEmpty, type MaskStroke, type Pt } from "./mask";
import styles from "./LogoStage.module.css";

export type StageTool = "view" | "box" | "paint";

export interface StageBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LogoStageProps {
  /** The picture (a data URL). */
  src: string;
  alt: string;
  /** The picture's pixel size, for the logo box (the coordinate space of `box`). */
  space: { w: number; h: number };
  /** Where the logo is (in `space` pixels). */
  box?: StageBox | null;
  tool: StageTool;
  loading?: boolean;
  /** A box was drawn, as fractions of the picture (x0, y0, x1, y1). */
  onBox: (x0: number, y0: number, x1: number, y1: number) => void;
  /** "Use this mask" in paint mode. */
  onMask: (strokes: readonly MaskStroke[]) => void;
  onCancelPaint: () => void;
  /** Floating content over the picture (the logo card). */
  children?: ReactNode;
}

const CANVAS_W = 1200;

/** The sample picture large, with the logo's box; draws a box or paints a mask over it on request. */
export function LogoStage({ src, alt, space, box, tool, loading, onBox, onMask, onCancelPaint, children }: LogoStageProps) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(scroller);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const aspect = nat ? nat.w / nat.h : space.w > 0 && space.h > 0 ? space.w / space.h : 4 / 3;
  const fitW = size.width > 0 && size.height > 0 ? Math.min(size.width - 2, (size.height - 2) * aspect) : undefined;

  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [rubber, setRubber] = useState<StageBox | null>(null);
  const start = useRef<Pt | null>(null);

  const history = useMemo(() => new StrokeHistory(), []);
  const [, bump] = useState(0);
  const [brush, setBrush] = useState(BRUSH_DEFAULT);
  const current = useRef<MaskStroke | null>(null);

  const at = (e: { clientX: number; clientY: number }): Pt => {
    const r = frame.current?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return { x: 0, y: 0 };
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };

  const redraw = () => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    drawStrokes(ctx, current.current ? [...history.strokes, current.current] : history.strokes, c.width, c.height, "rgba(255, 70, 70, 0.55)");
  };
  useEffect(redraw);

  // A new picture starts with a clean mask.
  useEffect(() => {
    history.clear();
    bump((n) => n + 1);
  }, [src, history]);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (tool === "view") return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = at(e);
    if (tool === "box") start.current = p;
    else current.current = { size: brush, points: [p] };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const p = at(e);
    if (tool === "box" && start.current) {
      const s = start.current;
      setRubber({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
    } else if (tool === "paint" && current.current) {
      current.current = { ...current.current, points: [...current.current.points, p] };
      redraw();
    }
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const p = at(e);
    if (tool === "box" && start.current) {
      const s = start.current;
      start.current = null;
      setRubber(null);
      if (Math.abs(p.x - s.x) > 0.01 && Math.abs(p.y - s.y) > 0.01) onBox(s.x, s.y, p.x, p.y);
    } else if (tool === "paint" && current.current) {
      history.push(current.current);
      current.current = null;
      bump((n) => n + 1);
    }
  };

  const showBox = box && space.w > 0 && space.h > 0 && tool !== "paint";
  const pct = (v: number) => `${v * 100}%`;
  const cursor = tool === "view" ? undefined : "crosshair";

  return (
    <div className={styles.root} data-testid="logo-stage">
      <div className={styles.scroll} ref={setScroller}>
        <div
          ref={frame}
          className={styles.frame}
          style={{ width: fitW, aspectRatio: String(aspect), cursor }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
        >
          <img
            className={styles.img}
            src={src}
            alt={alt}
            draggable={false}
            onLoad={(e) => {
              const i = e.currentTarget;
              if (i.naturalWidth > 0) setNat({ w: i.naturalWidth, h: i.naturalHeight });
            }}
          />
          {showBox && <div className={styles.logoBox} data-testid="logo-box" style={{ left: pct(box.x / space.w), top: pct(box.y / space.h), width: pct(box.w / space.w), height: pct(box.h / space.h) }} />}
          {rubber && <div className={styles.rubber} style={{ left: pct(rubber.x), top: pct(rubber.y), width: pct(rubber.w), height: pct(rubber.h) }} />}
          <canvas ref={canvas} className={styles.paint} width={CANVAS_W} height={Math.max(1, Math.round(CANVAS_W / aspect))} hidden={tool !== "paint"} />
        </div>
      </div>
      {loading && <Spinner className={styles.busy} />}
      {tool === "paint" && (
        <div className={styles.tools} role="toolbar" aria-label="Paint over the logo">
          <span className={styles.toolLabel}>Brush</span>
          <Slider aria-label="Brush size" value={brush} min={BRUSH_MIN} max={BRUSH_MAX} step={0.002} onChange={setBrush} format={(v) => `${Math.round(v * 1000) / 10}%`} />
          <IconButton size="sm" icon="undo-2" label="Undo stroke" data-tip="Undo the last stroke" disabled={!history.canUndo} onClick={() => { history.undo(); bump((n) => n + 1); }} />
          <Button size="sm" variant="ghost" disabled={!history.canUndo} onClick={() => { history.clear(); bump((n) => n + 1); }}>
            Clear
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancelPaint}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" disabled={maskIsEmpty(history.strokes)} data-tip="Learn the logo from what you painted" onClick={() => onMask(history.strokes)}>
            Use this mask
          </Button>
        </div>
      )}
      {tool === "box" && <p className={styles.hint}>Drag a rectangle around the logo.</p>}
      {children}
    </div>
  );
}
