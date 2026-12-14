import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { type LabelItem, pickLabels } from "@/atlas/labels";
import { attachInteraction } from "@/atlas/interaction";
import { startLayout, type LayoutRun } from "@/atlas/layoutClient";
import { timelineLayout } from "@/atlas/layout";
import type { AtlasModel } from "@/atlas/model";
import { AtlasRenderer } from "@/atlas/renderer";
import { cx } from "@/components";
import { prefersReducedMotion, readLightLevel, readPalette } from "./palette";
import styles from "./atlas.module.css";

export type AtlasMode = "all" | "around" | "timeline";

export interface AtlasCanvasApi {
  /** Frames these nodes (everything when omitted). */
  frame(nodes?: number[]): void;
}

export interface AtlasCanvasProps {
  model: AtlasModel;
  mode: AtlasMode;
  /** Timeline: the week's start (Unix ms). */
  weekStart: number;
  /** False while the window isn't visible: nothing is drawn. */
  active: boolean;
  selected: number;
  marks: number[];
  path: number[];
  /** Node indices with work in progress (Ember). */
  running: number[];
  onSelect(i: number): void;
  onOpen(i: number): void;
  onBackground(): void;
  /** Layout progress, 0..1; 1 = settled. */
  onSettle(fraction: number): void;
  /** WebGL2 isn't available. */
  onUnsupported(message: string): void;
}

/** The canvas, its renderer, the layout worker and the few labels drawn over it. */
export const AtlasCanvas = forwardRef<AtlasCanvasApi, AtlasCanvasProps>(function AtlasCanvas(p, ref) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<AtlasRenderer | null>(null);
  const [labels, setLabels] = useState<LabelItem[]>([]);
  const hover = useRef(-1);
  const props = useRef(p);
  props.current = p;
  const fitted = useRef(false);
  const moved = useRef(false);

  const refreshLabels = useCallback(() => {
    const r = renderer.current;
    if (!r) return;
    const { w, h } = r.size;
    const cur = props.current;
    setLabels(
      pickLabels({ model: cur.model, project: (i) => r.project(i), width: w, height: h, selected: cur.selected, hover: hover.current, marks: cur.marks, path: cur.path, zoom: r.camera.zoom }),
    );
  }, []);

  useImperativeHandle(ref, () => ({
    frame(nodes) {
      const r = renderer.current;
      if (!r) return;
      r.flyTo(r.framing(nodes && nodes.length > 0 ? nodes : undefined));
    },
  }));

  // The renderer lives as long as the canvas.
  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    if (!el || !box) return;
    let r: AtlasRenderer;
    try {
      r = new AtlasRenderer(el, readPalette(box));
    } catch (e) {
      props.current.onUnsupported(e instanceof Error ? e.message : "WebGL2 isn't available");
      return;
    }
    renderer.current = r;
    r.setLight(readLightLevel());
    r.setMotion(!prefersReducedMotion());
    let raf = 0;
    r.onFrame = () => {
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          refreshLabels();
        });
    };
    const size = () => r.resize(box.clientWidth, box.clientHeight, window.devicePixelRatio || 1);
    size();
    const ro = new ResizeObserver(size);
    ro.observe(box);
    const off = attachInteraction(el, r, {
      onSelect: (i) => props.current.onSelect(i),
      onOpen: (i) => props.current.onOpen(i),
      onBackground: () => props.current.onBackground(),
      onHover: (i) => {
        hover.current = i;
        refreshLabels();
      },
      onCamera: () => {
        moved.current = true;
        refreshLabels();
      },
    });
    // The theme and Light setting live on <html>.
    const mo = new MutationObserver(() => {
      r.setPalette(readPalette(box));
      r.setLight(readLightLevel());
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-light"] });
    const rm = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    const onRm = () => r.setMotion(!prefersReducedMotion());
    rm?.addEventListener("change", onRm);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      rm?.removeEventListener("change", onRm);
      mo.disconnect();
      off();
      ro.disconnect();
      r.dispose();
      renderer.current = null;
    };
  }, [refreshLabels]);

  // A new graph: place it, then let the layout settle it.
  const { model, mode, weekStart } = p;
  useEffect(() => {
    const r = renderer.current;
    if (!r) return;
    fitted.current = false;
    moved.current = false;
    let run: LayoutRun | null = null;
    if (mode === "timeline") {
      const pos = timelineLayout(model, weekStart);
      r.setModel(model, pos);
      r.setCamera(r.framing());
      fitted.current = true;
      props.current.onSettle(1);
      refreshLabels();
      return;
    }
    r.setModel(model, new Float32Array(model.n * 2));
    props.current.onSettle(model.n === 0 ? 1 : 0);
    if (model.n === 0) {
      refreshLabels();
      return;
    }
    run = startLayout(model, {
      seed: 1,
      onProgress(pos, fraction) {
        r.setPositions(pos);
        // The first picture frames the graph; later pictures only follow it until the user moves.
        if (!fitted.current || (!moved.current && fraction >= 1)) {
          r.setCamera(r.framing(model.center >= 0 ? neighbourhood(model, model.center) : undefined));
          fitted.current = true;
        }
        props.current.onSettle(fraction);
        refreshLabels();
      },
    });
    return () => run?.cancel();
  }, [model, mode, weekStart, refreshLabels]);

  useEffect(() => {
    renderer.current?.select(p.selected);
    refreshLabels();
  }, [p.selected, model, refreshLabels]);
  useEffect(() => {
    renderer.current?.setMarks(p.marks);
    refreshLabels();
  }, [p.marks, model, refreshLabels]);
  useEffect(() => {
    renderer.current?.setPath(p.path);
    refreshLabels();
  }, [p.path, model, refreshLabels]);
  useEffect(() => {
    renderer.current?.setRunning(p.running);
  }, [p.running, model]);
  useEffect(() => {
    renderer.current?.setActive(p.active);
  }, [p.active]);

  const tone = useMemo(() => styles, []);
  return (
    <div ref={wrap} className={styles.canvasWrap}>
      <canvas ref={canvas} className={styles.canvas} tabIndex={0} aria-label="Atlas: your notes, projects, files and tools as a constellation" />
      <div className={styles.labels} aria-hidden="true">
        {labels.map((l) => (
          <span key={l.i} className={cx(tone.label, tone[`label_${l.tone}`])} style={{ transform: `translate(${Math.round(l.x + 8)}px, ${Math.round(l.y - 8)}px)` }}>
            {l.text}
          </span>
        ))}
      </div>
    </div>
  );
});

/** The centre of an Around view and its neighbours (what its first frame shows). */
function neighbourhood(m: AtlasModel, c: number): number[] {
  const out = [c];
  for (let k = m.adjStart[c]!; k < m.adjStart[c + 1]!; k++) out.push(m.adj[k]!);
  return out;
}
