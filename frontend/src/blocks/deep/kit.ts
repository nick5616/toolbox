/** Paint and motion the Deep End's pictures share: seeded irregularity, grain, light, soft bodies, springs. */

export const TAU = Math.PI * 2;
export const clamp = (v: number, a = 0, b = 1): number => (v < a ? a : v > b ? b : v);
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

export function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** #rrggbb with an alpha. */
export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${clamp(a).toFixed(3)})`;
}
/** Towards white (k > 0) or black (k < 0). */
export function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const to = k > 0 ? 255 : 0;
  const t = Math.abs(k);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(mix(v, to, t)));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** A picture made once per size. */
export function layer(): (w: number, h: number, dpr: number, paint: (c: CanvasRenderingContext2D) => void) => HTMLCanvasElement {
  let canvas: HTMLCanvasElement | null = null;
  let key = "";
  return (w, h, dpr, paint) => {
    const k = `${w}x${h}@${dpr}`;
    if (!canvas || k !== key) {
      key = k;
      canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      const c = canvas.getContext("2d");
      if (c) {
        c.scale(dpr, dpr);
        paint(c);
      }
    }
    return canvas;
  };
}

/** Fine grain over a painted surface: what stops flat fills looking like a diagram. */
export function grain(c: CanvasRenderingContext2D, w: number, h: number, seed: number, amount = 0.08, size = 1.4): void {
  const r = rng(seed);
  const n = Math.min(14000, Math.round((w * h) / 18));
  for (let i = 0; i < n; i++) {
    c.fillStyle = r() < 0.5 ? `rgba(0,0,0,${amount * r() * 2})` : `rgba(255,245,230,${amount * r()})`;
    c.fillRect(r() * w, r() * h, size * (0.5 + r()), size * (0.5 + r()));
  }
}

/** Long wandering strokes: wood, cloth, brushed metal. */
export function fibres(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number, colour: string, count: number, width = 1): void {
  const r = rng(seed);
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  c.lineWidth = width;
  for (let i = 0; i < count; i++) {
    const yy = y + r() * h;
    c.strokeStyle = alpha(colour, 0.05 + r() * 0.2);
    c.beginPath();
    c.moveTo(x, yy);
    const bend = (r() - 0.5) * 14;
    c.bezierCurveTo(x + w * 0.3, yy + bend, x + w * 0.65, yy - bend * 0.7, x + w, yy + (r() - 0.5) * 8);
    c.stroke();
  }
  c.restore();
}

export function glow(c: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string, a = 1): void {
  if (r <= 0 || a <= 0) return;
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, alpha(colour, a));
  g.addColorStop(0.45, alpha(colour, a * 0.35));
  g.addColorStop(1, alpha(colour, 0));
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}

export function vignette(c: CanvasRenderingContext2D, w: number, h: number, a = 0.55): void {
  const g = c.createRadialGradient(w / 2, h * 0.46, Math.min(w, h) * 0.25, w / 2, h / 2, Math.hypot(w, h) * 0.6);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, `rgba(0,0,0,${a})`);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}

/** A soft lumpy outline: nobody in here is a circle. */
export function blob(c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, seed: number, lump = 0.08, t = 0): void {
  const r = rng(seed);
  const a = r() * TAU;
  const b = r() * TAU;
  const n = 40;
  c.beginPath();
  for (let i = 0; i <= n; i++) {
    const q = (i / n) * TAU;
    const k = 1 + lump * (Math.sin(3 * q + a + t) * 0.6 + Math.sin(5 * q + b - t * 1.3) * 0.4);
    const px = x + Math.cos(q) * rx * k;
    const py = y + Math.sin(q) * ry * k;
    if (i === 0) c.moveTo(px, py);
    else c.lineTo(px, py);
  }
  c.closePath();
}

/** Short hairs around an outline, for felt, fur and moss. */
export function fuzz(c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, seed: number, colour: string, length: number, count: number): void {
  const r = rng(seed);
  c.strokeStyle = colour;
  c.lineWidth = 0.8;
  c.beginPath();
  for (let i = 0; i < count; i++) {
    const q = r() * TAU;
    const d = 0.9 + r() * 0.12;
    const px = x + Math.cos(q) * rx * d;
    const py = y + Math.sin(q) * ry * d;
    const l = length * (0.4 + r());
    c.moveTo(px, py);
    c.lineTo(px + Math.cos(q + (r() - 0.5)) * l, py + Math.sin(q + (r() - 0.5)) * l);
  }
  c.stroke();
}

/** A wet or glassy eye that looks at something. */
export function eye(c: CanvasRenderingContext2D, x: number, y: number, r: number, lookX: number, lookY: number, lid: number, iris = "#2a1c12", white = "#efe8da", skin = "#000000"): void {
  c.save();
  c.beginPath();
  c.ellipse(x, y, r, r * 0.92, 0, 0, TAU);
  c.fillStyle = white;
  c.fill();
  c.clip();
  const d = Math.hypot(lookX - x, lookY - y) || 1;
  const ix = x + ((lookX - x) / d) * r * 0.36;
  const iy = y + ((lookY - y) / d) * r * 0.36;
  c.fillStyle = iris;
  c.beginPath();
  c.arc(ix, iy, r * 0.52, 0, TAU);
  c.fill();
  c.fillStyle = "#050302";
  c.beginPath();
  c.arc(ix, iy, r * 0.27, 0, TAU);
  c.fill();
  c.fillStyle = "rgba(255,255,255,0.9)";
  c.beginPath();
  c.arc(ix - r * 0.18, iy - r * 0.22, r * 0.13, 0, TAU);
  c.fill();
  const shadow = c.createLinearGradient(x, y - r, x, y + r);
  shadow.addColorStop(0, "rgba(0,0,0,0.4)");
  shadow.addColorStop(0.5, "rgba(0,0,0,0)");
  c.fillStyle = shadow;
  c.fillRect(x - r, y - r, r * 2, r * 2);
  if (lid > 0.01) {
    c.fillStyle = skin;
    c.fillRect(x - r, y - r, r * 2, r * 2 * clamp(lid));
  }
  c.restore();
}

export function rounded(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + k, y);
  c.arcTo(x + w, y, x + w, y + h, k);
  c.arcTo(x + w, y + h, x, y + h, k);
  c.arcTo(x, y + h, x, y, k);
  c.arcTo(x, y, x + w, y, k);
  c.closePath();
}

/** A shape with a top light and a shadowed foot. */
export function lit(c: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string): CanvasGradient {
  const g = c.createRadialGradient(x - r * 0.35, y - r * 0.5, r * 0.1, x, y, r * 1.15);
  g.addColorStop(0, shade(colour, 0.35));
  g.addColorStop(0.45, colour);
  g.addColorStop(1, shade(colour, -0.65));
  return g;
}

export function shadow(c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, a = 0.5): void {
  c.save();
  c.translate(x, y);
  c.scale(1, ry / rx);
  glow(c, 0, 0, rx, "#000000", a);
  c.restore();
}

/** Handwritten-looking caption inside a picture. */
export function words(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, colour: string, align: CanvasTextAlign = "center", font = "ui-serif, Georgia, serif", italic = true): void {
  c.font = `${italic ? "italic " : ""}${size}px ${font}`;
  c.textAlign = align;
  c.textBaseline = "middle";
  c.fillStyle = colour;
  c.fillText(text, x, y);
}

/** A value that follows with weight. */
export class Spring {
  v = 0;
  constructor(
    public x = 0,
    private readonly k = 170,
    private readonly damp = 18,
  ) {}
  step(to: number, dt: number): number {
    if (dt <= 0) {
      this.x = to;
      this.v = 0;
      return to;
    }
    const n = Math.ceil(dt / 0.008);
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((to - this.x) * this.k - this.v * this.damp) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

export const near = (x: number, y: number, px: number, py: number, r: number): boolean => (x - px) ** 2 + (y - py) ** 2 <= r * r;
