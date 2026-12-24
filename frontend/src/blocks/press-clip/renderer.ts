/** A clip's frames: the art under, the type over. Pure in (spec, time). */
import { createArt, LINEAR, type ArtState } from "./art";
import { createPainter, FAMILY, type Pen } from "./draw";
import { layoutOf, type Layout } from "./layout";
import { barAt, groundAt, levelAt, liftAt, ripplesAt, slipAt } from "./motion";
import type { ClipSpec } from "./types";

/** The plates start wide of each other and are pulled into register. */
const INTRO_SEC = 0.7;

export function artAt(spec: ClipSpec, at: Layout, t: number): ArtState {
  const s = Math.min(spec.width, spec.height) / 1080;
  const bar = barAt(spec, t);
  const linear = LINEAR.has(spec.press.layout);
  const lift = liftAt(spec, t);
  const bass = levelAt(spec.bass, t);
  const ground = groundAt(spec, t);
  const along = t / spec.seconds;
  // the figure turns under the screens like a record, and breathes with the bass
  const spin = linear ? Math.sin(bar * (Math.PI / 16)) * 0.04 : bar * ((Math.PI * 2) / 32);
  const unit = at.unit * (1 + 0.022 * bass + 0.075 * lift + 0.03 * along);
  const loose = Math.max(0, 1 - t / INTRO_SEC) ** 3;
  return {
    spin,
    pan: linear ? [(along - 0.5) * 0.3, 0] : [0, 0],
    unit,
    off: slipAt(spec, t).map(([x, y], i): [number, number] => [(x + (i - 0.5) * 70 * loose) * s, (y + (i % 2 ? 40 : -26) * loose) * s]),
    presence: spec.plates.map((p) => 0.5 + 0.55 * levelAt(p.level, t)),
    swell: 0.03 + 0.17 * bass + 0.08 * lift,
    lift,
    sweep: bar / 4,
    plate: ground.plate,
    under: ground.under,
    wipe: ground.wipe,
    ripples: ripplesAt(spec, t),
    groundZoom: 0.94 - 0.1 * along - 0.02 * bass,
    shift: [Math.sin(bar * 0.21) * 0.02, Math.cos(bar * 0.17) * 0.02],
  };
}

export interface ClipRenderer {
  /** Draws the frame at `t` seconds over the whole canvas. */
  frame(t: number): void;
  dispose(): void;
}

export function createClipRenderer(spec: ClipSpec, canvas: HTMLCanvasElement | OffscreenCanvas): ClipRenderer {
  canvas.width = spec.width;
  canvas.height = spec.height;
  const g = canvas.getContext("2d") as Pen | null;
  if (!g) throw new Error("This computer can't draw the print");
  const at = layoutOf(spec);
  const art = createArt(spec, at);
  const painter = createPainter(spec, at);
  return {
    frame(t) {
      art.draw(artAt(spec, at, t));
      g.drawImage(art.canvas, 0, 0);
      painter.paint(g, t);
    },
    dispose: () => art.dispose(),
  };
}

/** The type the frames are set in, loaded into a window's or a worker's fonts. */
export async function loadClipFont(fonts: FontFaceSet, url: string): Promise<void> {
  const f = new FontFace(FAMILY, `url("${url}")`, { weight: "100 900" });
  fonts.add(f);
  await f.load();
}
