/**
 * The light drawn over the picture: a thread from each vessel to the organ it
 * feeds, and along the foot of the stage the take so far, a line of light that
 * grows with every second recorded, with a spark wherever you touched.
 */
import type { BodyMesh, BodyStem, RGB } from "@/blocks/looks/body";
import type { Engine } from "@/blocks/live-audio";

const css = (c: RGB, a: number) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;

export function drawThreads(g: CanvasRenderingContext2D, box: DOMRect, mesh: BodyMesh, stems: BodyStem[], pods: Map<string, HTMLElement>, colors: Map<string, string>, focus: string, time: number): void {
  g.lineCap = "round";
  for (const stem of stems) {
    const pod = pods.get(stem.id);
    const organ = mesh.organs.find((o) => o.stem === stem.id);
    if (!pod || !organ) continue;
    const r = pod.getBoundingClientRect();
    const left = r.left + r.width / 2 < box.left + box.width / 2;
    const x0 = (left ? r.right : r.left) - box.left;
    const y0 = r.top - box.top + r.height / 2;
    const bright = focus === stem.id ? 0.75 : focus ? 0.05 : 0.07 + stem.level * 0.2;
    const mid = (x0 + organ.x) / 2;
    const color = colors.get(stem.id) ?? "#cfd6ff";
    g.strokeStyle = color;
    g.globalAlpha = bright;
    g.lineWidth = focus === stem.id ? 1.6 : 1;
    g.beginPath();
    g.moveTo(x0, y0);
    g.bezierCurveTo(mid, y0, mid, organ.y, organ.x, organ.y);
    g.stroke();
    // a bead of sound on its way in
    const t = (time * 0.55 + Number(stem.id.slice(1)) * 0.17) % 1;
    const u = 1 - t;
    const bx = u * u * u * x0 + 3 * u * u * t * mid + 3 * u * t * t * mid + t * t * t * organ.x;
    const by = u * u * u * y0 + 3 * u * u * t * y0 + 3 * u * t * t * organ.y + t * t * t * organ.y;
    g.globalAlpha = Math.min(1, bright * 2 + stem.hit * 0.5);
    g.fillStyle = color;
    g.beginPath();
    g.arc(bx, by, 1.6 + stem.level * 2, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
}

const SPAN_MIN_SEC = 40;

export class Trail {
  private take = "";
  private started = 0;
  private levels: number[] = [];
  private touches: { t: number; y: number }[] = [];
  private off: (() => void) | null = null;
  private lastTouch = 0;

  frame(g: CanvasRenderingContext2D, w: number, h: number, engine: Engine | null, take: string, playing: boolean, color: RGB): void {
    const now = performance.now() / 1000;
    if (take !== this.take) {
      this.take = take;
      this.started = now;
      this.levels = [];
      this.touches = [];
      this.off?.();
      this.off = null;
      if (take && engine) {
        this.off = engine.onLog((e) => {
          const t = performance.now() / 1000 - this.started;
          if (e.control === "play" || t - this.lastTouch < 0.12) return;
          this.lastTouch = t;
          this.touches.push({ t, y: (e.control.length % 5) / 5 });
          if (this.touches.length > 600) this.touches.shift();
        });
      }
    }
    if (!take) return;
    const elapsed = now - this.started;
    const slot = Math.floor(elapsed * 4);
    const level = playing ? (engine?.levels("master").rms ?? 0) : 0;
    while (this.levels.length <= slot) this.levels.push(level);
    this.levels[slot] = Math.max(this.levels[slot]!, level);
    const span = Math.max(SPAN_MIN_SEC, elapsed * 1.08);
    const x0 = 16;
    const width = w - 32;
    const base = h - 10;
    const xOf = (sec: number) => x0 + (sec / span) * width;
    g.lineJoin = "round";
    g.globalCompositeOperation = "lighter";
    for (const [alpha, thick] of [
      [0.12, 6],
      [0.75, 1.3],
    ] as const) {
      g.strokeStyle = css(color, alpha);
      g.lineWidth = thick;
      g.beginPath();
      const step = Math.max(1, Math.floor(this.levels.length / (width / 2)));
      for (let i = 0; i < this.levels.length; i += step) {
        const x = xOf(i / 4);
        const y = base - Math.min(1, this.levels[i]! * 2.6) * 16;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    for (const t of this.touches) {
      g.fillStyle = css([1, 0.95, 0.85], 0.75);
      g.fillRect(xOf(t.t) - 1, base - 20 - t.y * 6, 2, 2);
    }
    const head = xOf(elapsed);
    const glow = g.createRadialGradient(head, base - 4, 0, head, base - 4, 14);
    glow.addColorStop(0, css([1, 0.96, 0.9], 0.95));
    glow.addColorStop(1, css(color, 0));
    g.fillStyle = glow;
    g.fillRect(head - 14, base - 18, 28, 28);
    g.globalCompositeOperation = "source-over";
  }
}
