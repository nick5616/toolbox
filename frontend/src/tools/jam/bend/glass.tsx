/**
 * Bend's material: glass tiles with liquid in them, lit from inside. The canvas
 * helpers here only draw what they are given; every level and wave comes from
 * the sound.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { useFrame, useReduced } from "../decks/hooks";
import { jamBoard } from "../store";
import s from "./Bend.module.css";

export type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number, t: number, colour: (name: string) => string) => void;

/** A canvas filling its box, redrawn every frame at the screen's density. */
export function Canvas({ draw, className }: { draw: Draw; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useRef({ w: 0, h: 0 });
  const colours = useRef(new Map<string, string>());
  const reduced = useReduced();
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      size.current = { w: width, h: height };
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      colours.current.clear();
    });
    watch.observe(canvas);
    return () => watch.disconnect();
  }, []);
  useFrame((t) => {
    const canvas = ref.current;
    const { w, h } = size.current;
    if (!canvas || w < 2 || h < 2) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const k = canvas.width / w;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, w, h);
    draw(ctx, w, h, reduced ? 0 : t / 1000, (name) => {
      let c = colours.current.get(name);
      if (!c) colours.current.set(name, (c = getComputedStyle(canvas).getPropertyValue(name).trim() || "#9a8cff"));
      return c;
    });
  });
  return <canvas ref={ref} className={className ?? s.canvas} aria-hidden="true" />;
}

/** How loud a lane, side or the board is right now, 0..1 (0 when stopped). */
export function loudness(target: string): number {
  const engine = jamBoard().engine;
  if (!engine?.state().playing) return 0;
  return Math.min(1, engine.levels(target).rms * 3.2);
}

/** A hex colour with an alpha. */
export const fade = (colour: string, a: number): string => `${colour}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0")}`;

/**
 * Liquid to `level` of the box: the surface moves as much as `energy` says and
 * glows from below.
 */
export function liquid(ctx: CanvasRenderingContext2D, w: number, h: number, level: number, energy: number, colour: string, t: number): void {
  const top = h * (1 - Math.max(0, Math.min(1, level)));
  const amp = Math.min(energy * 7, h * 0.12);
  const surface = (x: number, k: number) => top + Math.sin(x * 0.035 + t * 2.3 + k) * amp * 0.65 + Math.sin(x * 0.011 - t * 1.4 + k * 2) * amp * 0.5;
  for (let k = 0; k < 2; k++) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w + 6; x += 6) ctx.lineTo(x, surface(x, k * 2.4) + k * 3);
    ctx.lineTo(w, h);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, top - amp, 0, h);
    g.addColorStop(0, fade(colour, 0.2 + energy * 0.3 - k * 0.08));
    g.addColorStop(1, fade(colour, 0.04));
    ctx.fillStyle = g;
    ctx.fill();
  }
  ctx.beginPath();
  for (let x = 0; x <= w + 6; x += 6) ctx.lineTo(x, surface(x, 0));
  ctx.strokeStyle = fade(colour, 0.5 + energy * 0.5);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  glow(ctx, w / 2, h + 4, w * 0.6, colour, 0.14 + energy * 0.4);
}

/** A soft light. */
export function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string, a: number): void {
  if (a <= 0.004 || r <= 0) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, fade(colour, a));
  g.addColorStop(0.45, fade(colour, a * 0.4));
  g.addColorStop(1, fade(colour, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

export interface TileProps {
  id: string;
  title: string;
  tip: string;
  hue: string;
  lit?: boolean;
  note?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}

/** One vessel: its name, what it does (on hover), its own small buttons. */
export function Tile({ id, title, tip, hue, lit, note, actions, children }: TileProps) {
  return (
    <section className={s.tile} data-tile={id} data-lit={lit || undefined} aria-label={title} style={{ "--hue": `var(${hue})` } as React.CSSProperties}>
      <header className={s.tileHead}>
        <h3 data-tip={tip}>{title}</h3>
        <span className={s.note}>{note}</span>
        <span className={s.actions}>{actions}</span>
      </header>
      <div className={s.tileBody}>{children}</div>
    </section>
  );
}
