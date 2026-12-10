/**
 * The obelisk's background (SPEC §8.1 Texture): a faint procedural noise and concentric "rune rings", drawn
 * once to a canvas by our own code (no images) and dimmed under the content. It redraws only when the size
 * changes, never animates, and always draws the same picture for the same size (a seeded generator).
 */
import { useEffect, useRef } from "react";
import styles from "./foundry.module.css";

/** A small seeded generator (mulberry32): the field is a function of its size. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The rings and rune ticks as drawing commands, so the layout is testable without a canvas. */
export interface RuneRing {
  r: number;
  ticks: number;
  tickLen: number;
  phase: number;
  dash: number;
}

export function runeRings(w: number, h: number): RuneRing[] {
  const rnd = rng(w * 7919 + h);
  const max = Math.hypot(w, h) * 0.62;
  const rings: RuneRing[] = [];
  for (let r = 70; r < max; r += 46 + rnd() * 52) {
    rings.push({ r, ticks: 12 + Math.floor(rnd() * 36), tickLen: 3 + rnd() * 7, phase: rnd() * Math.PI * 2, dash: rnd() < 0.35 ? 3 + Math.floor(rnd() * 10) : 0 });
  }
  return rings;
}

function draw(canvas: HTMLCanvasElement, w: number, h: number, dpr: number, ink: string): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.width = Math.max(1, Math.floor(w * dpr));
  canvas.height = Math.max(1, Math.floor(h * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const rnd = rng(w * 31 + h * 17 + 5);
  // Noise: a few thousand faint specks.
  ctx.fillStyle = ink;
  const specks = Math.min(5000, Math.floor((w * h) / 260));
  for (let i = 0; i < specks; i++) {
    ctx.globalAlpha = 0.04 + rnd() * 0.08;
    ctx.fillRect(rnd() * w, rnd() * h, 1, 1);
  }
  // Rings: centred low and to the right, like something enormous seen from one corner.
  const cx = w * 0.62;
  const cy = h * 0.58;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1;
  for (const ring of runeRings(w, h)) {
    ctx.globalAlpha = 0.1;
    ctx.setLineDash(ring.dash ? [ring.dash, ring.dash * 1.6] : []);
    ctx.beginPath();
    ctx.arc(cx, cy, ring.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.14;
    ctx.beginPath();
    for (let i = 0; i < ring.ticks; i++) {
      const a = ring.phase + (i / ring.ticks) * Math.PI * 2;
      const len = ring.tickLen * (i % 5 === 0 ? 1.8 : 1);
      ctx.moveTo(cx + Math.cos(a) * ring.r, cy + Math.sin(a) * ring.r);
      ctx.lineTo(cx + Math.cos(a) * (ring.r + len), cy + Math.sin(a) * (ring.r + len));
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

export function RuneField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const host = canvas?.parentElement;
    if (!canvas || !host) return;
    let last = "";
    const paint = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w < 2 || h < 2) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const key = `${w}x${h}@${dpr}`;
      if (key === last) return;
      last = key;
      const ink = getComputedStyle(canvas).getPropertyValue("--fd-rune").trim() || "#888";
      try {
        draw(canvas, w, h, dpr, ink);
      } catch {
        /* no 2d canvas (tests): the field is decoration */
      }
    };
    paint();
    if (typeof ResizeObserver === "undefined") return;
    let timer = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(paint, 120);
    });
    ro.observe(host);
    return () => {
      window.clearTimeout(timer);
      ro.disconnect();
    };
  }, []);
  return <canvas ref={ref} className={styles.rune} aria-hidden="true" data-testid="rune-field" />;
}
