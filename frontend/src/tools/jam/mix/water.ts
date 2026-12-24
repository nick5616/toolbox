/**
 * The mixer's one picture: dark water, light from inside. Every fader is a
 * vessel of it, filled to where its stream is heard, with the live level rising
 * through it; the light that leaves a sinking vessel flows into the rising one.
 * One canvas, one loop; the boxes are measured when they change, never per frame.
 */
import { frames } from "@/desktop/window/frames";
import { jamBoard, useJam } from "../store";
import { dbOf } from "./rule";
import { mixState, stemLevel, streamOf, useHands } from "./board";
import { paintSleeve, sleeves, type Sleeve } from "./sleeves";

export interface Vessel {
  el: HTMLElement;
  /** A stream's fader, one stem of it, or a stream's living face. */
  kind: "stream" | "stem" | "face";
  stream: string;
  channel?: string;
  color: string;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Drawn extends Box {
  f: number;
  h_: number;
  level: number;
  peak: number;
}

interface Mote {
  from: string;
  t: number;
  speed: number;
  off: number;
  color: string;
}

export const vessels = new Map<string, Vessel>();
export const perf = { frames: [] as number[], work: [] as number[] };

/** Where 0..1 stands inside a vessel, leaving room for the handle. */
export const PAD = 12;

const TAU = Math.PI * 2;
const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** -48 dB to +3 dB, as the decks' meters read. */
const meter = (g: number) => (g > 1e-4 ? clamp((20 * Math.log10(g) + 48) / 51) : 0);

const sprites = new Map<string, { glow: HTMLCanvasElement; water: HTMLCanvasElement }>();
function sprite(color: string) {
  let s = sprites.get(color);
  if (s) return s;
  const glow = document.createElement("canvas");
  glow.width = glow.height = 64;
  const g = glow.getContext("2d")!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, `${color}ff`);
  r.addColorStop(0.35, `${color}66`);
  r.addColorStop(1, `${color}00`);
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const water = document.createElement("canvas");
  water.width = 2;
  water.height = 128;
  const w = water.getContext("2d")!;
  const l = w.createLinearGradient(0, 0, 0, 128);
  l.addColorStop(0, `${color}d0`);
  l.addColorStop(0.18, `${color}6a`);
  l.addColorStop(0.75, `${color}2c`);
  l.addColorStop(1, `${color}58`);
  w.fillStyle = l;
  w.fillRect(0, 0, 2, 128);
  s = { glow, water };
  sprites.set(color, s);
  return s;
}

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};

export interface Water {
  /** The boxes moved: measure them again. */
  measure(): void;
  stop(): void;
}

export function startWater(canvas: HTMLCanvasElement, still: () => boolean, seen: { readonly current: boolean }): Water {
  const c = canvas.getContext("2d", { alpha: false })!;
  const boxes = new Map<string, Drawn>();
  const motes: Mote[] = [];
  const deep = document.createElement("canvas");
  let W = 0;
  let H = 0;
  let dpr = 1;
  let dirty = true;
  let last = 0;
  let spawn = 0;
  let worn: Sleeve[] = [];
  let painted = "";
  const marks = new WeakMap<ImageBitmap, number>();
  let mark = 0;

  const background = () => {
    deep.width = canvas.width;
    deep.height = canvas.height;
    const g = deep.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const l = g.createLinearGradient(0, 0, 0, H);
    l.addColorStop(0, "#15112a");
    l.addColorStop(0.55, "#0a0916");
    l.addColorStop(1, "#040308");
    g.fillStyle = l;
    g.fillRect(0, 0, W, H);
    // light falling from the surface
    g.globalCompositeOperation = "lighter";
    for (let i = 0; i < 7; i++) {
      const x = W * hash(`ray${i}`);
      const w = 30 + 90 * hash(`w${i}`);
      const r = g.createLinearGradient(0, 0, 0, H * 0.9);
      r.addColorStop(0, "rgba(130,120,200,0.07)");
      r.addColorStop(1, "rgba(130,120,200,0)");
      g.fillStyle = r;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + w * 0.5, 0);
      g.lineTo(x + w * 1.6, H);
      g.lineTo(x + w * 0.2, H);
      g.fill();
    }
    g.globalCompositeOperation = "source-over";
    for (const s of worn) paintSleeve(g, s, dpr);
  };

  const measure = () => {
    dirty = false;
    const root = canvas.getBoundingClientRect();
    const d = Math.min(1.25, window.devicePixelRatio || 1);
    const resized = Math.round(root.width) !== W || Math.round(root.height) !== H || d !== dpr;
    if (resized) {
      W = Math.round(root.width);
      H = Math.round(root.height);
      dpr = d;
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
    }
    // each column wears its song's cover, painted again only when one moved or arrived
    let now = "";
    worn = [];
    for (const v of vessels.values()) {
      const picture = v.kind === "face" ? sleeves.get(v.stream) : undefined;
      const column = picture && v.el.closest("section");
      if (!picture || !column) continue;
      const r = column.getBoundingClientRect();
      const face = v.el.getBoundingClientRect();
      const s = { x: Math.round(r.left - root.left), y: Math.round(r.top - root.top), w: Math.round(r.width), h: Math.round(r.height), name: Math.round(face.bottom - r.top), picture };
      if (s.x > W || s.x + s.w < 0) continue;
      worn.push(s);
      if (!marks.has(picture)) marks.set(picture, ++mark);
      now += `${s.x},${s.y},${s.w},${s.h},${s.name},${marks.get(picture)};`;
    }
    if (resized || now !== painted) {
      painted = now;
      background();
    }
    for (const key of [...boxes.keys()]) if (!vessels.has(key)) boxes.delete(key);
    for (const [key, v] of vessels) {
      const r = v.el.getBoundingClientRect();
      const was = boxes.get(key);
      boxes.set(key, { x: r.left - root.left, y: r.top - root.top, w: r.width, h: r.height, f: was?.f ?? -1, h_: was?.h_ ?? -1, level: was?.level ?? 0, peak: was?.peak ?? 0 });
    }
  };

  const tube = (b: Box, r: number) => {
    c.beginPath();
    c.roundRect(b.x, b.y, b.w, b.h, r);
  };
  const yOf = (b: Box, v: number) => b.y + b.h - PAD - v * (b.h - PAD * 2);

  const wave = (b: Box, y: number, amp: number, phase: number) => {
    c.beginPath();
    const n = 14;
    for (let i = 0; i <= n; i++) {
      const x = b.x + (b.w * i) / n;
      const yy = y + Math.sin(phase + i * 0.9) * amp + Math.sin(phase * 1.7 - i * 0.45) * amp * 0.6;
      if (i) c.lineTo(x, yy);
      else c.moveTo(x, yy);
    }
  };

  const vessel = (v: Vessel, b: Drawn, t: number, calm: boolean, lift: boolean) => {
    const s = sprite(v.color);
    const r = Math.min(b.w / 2, v.kind === "stem" ? 14 : 30);
    c.save();
    tube(b, r);
    c.fillStyle = "rgba(5,4,12,0.55)";
    c.fill();
    c.clip();
    const top = yOf(b, b.h_);
    const amp = calm ? 0 : 0.6 + b.level * (v.kind === "stem" ? 3 : 6);
    const phase = (calm ? 0 : t / 380) + hash(v.stream + (v.channel ?? "")) * 9;
    if (b.h_ > 0.005) {
      wave(b, top, amp, phase);
      c.lineTo(b.x + b.w, b.y + b.h + 2);
      c.lineTo(b.x, b.y + b.h + 2);
      c.closePath();
      c.save();
      c.clip();
      c.drawImage(s.water, b.x, top - amp * 2, b.w, b.y + b.h - top + amp * 2 + 2);
      c.restore();
      // the live level, as light rising inside the water
      c.globalCompositeOperation = "lighter";
      const lit = Math.min(b.level, 1);
      if (lit > 0.01) {
        const ly = b.y + b.h - lit * (b.h - PAD);
        c.globalAlpha = 0.34;
        c.drawImage(s.glow, b.x - b.w * 0.25, ly - b.w * 0.3, b.w * 1.5, (b.y + b.h - ly) * 2 + b.w * 0.6);
        c.globalAlpha = 0.95;
        c.fillStyle = v.color;
        const cw = Math.max(3, b.w * 0.1);
        c.fillRect(b.x + b.w / 2 - cw / 2, ly, cw, b.y + b.h - ly);
        c.drawImage(s.glow, b.x + b.w / 2 - b.w * 0.45, ly - b.w * 0.45, b.w * 0.9, b.w * 0.9);
        c.globalAlpha = 0.7;
        c.fillStyle = v.color;
        const py = b.y + b.h - Math.min(b.peak, 1) * (b.h - PAD);
        c.fillRect(b.x + b.w * 0.41, py, b.w * 0.18, 1.5);
      }
      c.globalAlpha = 1;
      wave(b, top, amp, phase);
      c.strokeStyle = v.color;
      c.lineWidth = 2;
      c.stroke();
      c.globalCompositeOperation = "source-over";
    }
    // the ghost: what she left that isn't heard just now
    if (b.f - b.h_ > 0.02) {
      const y = yOf(b, b.f);
      c.globalAlpha = 0.13;
      c.fillStyle = v.color;
      c.fillRect(b.x, y, b.w, top - y);
      c.globalAlpha = 0.6;
      c.strokeStyle = v.color;
      c.lineWidth = 1;
      c.setLineDash([2, 5]);
      for (let x = b.x + 6; x < b.x + b.w; x += b.w / 5) {
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x, top);
        c.stroke();
      }
      c.setLineDash([]);
      c.globalAlpha = 1;
    }
    c.restore();
    tube(b, r);
    c.strokeStyle = v.color;
    c.globalAlpha = lift ? 0.9 : 0.28;
    c.lineWidth = lift ? 2 : 1;
    c.stroke();
    c.globalAlpha = 1;
  };

  /** A small creature for a stream: a lobe for each of its stems, breathing with its level. */
  const face = (v: Vessel, b: Box, parts: Array<{ color: string; level: number }>, t: number, calm: boolean) => {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const R = Math.min(b.w, b.h) * 0.3;
    const seed = hash(v.stream + parts.length);
    const total = parts.reduce((n, p) => n + p.level, 0) / Math.max(1, parts.length);
    c.globalCompositeOperation = "lighter";
    c.globalAlpha = 0.3 + total * 0.6;
    c.drawImage(sprite(v.color).glow, cx - R * 2.6, cy - R * 2.6, R * 5.2, R * 5.2);
    c.globalAlpha = 1;
    const spin = (calm ? 0 : t / 4200) + seed * TAU;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!;
      const a = spin + (i / parts.length) * TAU;
      const len = R * (1.1 + p.level * 1.1);
      const sway = calm ? 0 : Math.sin(t / 420 + i * 2.1 + seed * 7) * (0.18 + p.level * 0.5);
      const ex = cx + Math.cos(a + sway) * len * 1.25;
      const ey = cy + Math.sin(a + sway) * len;
      c.strokeStyle = p.color;
      c.lineCap = "round";
      c.lineWidth = 2 + p.level * 3;
      c.globalAlpha = 0.75;
      c.beginPath();
      c.moveTo(cx, cy);
      c.quadraticCurveTo(cx + Math.cos(a - sway) * len * 0.8, cy + Math.sin(a - sway) * len * 0.8, ex, ey);
      c.stroke();
      c.globalAlpha = 0.5 + p.level * 0.5;
      const d = 6 + p.level * 14;
      c.drawImage(sprite(p.color).glow, ex - d / 2, ey - d / 2, d, d);
    }
    c.globalAlpha = 0.9;
    c.fillStyle = v.color;
    c.beginPath();
    const lobes = 3 + Math.floor(seed * 4);
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * TAU;
      const k = R * 0.62 * (1 + 0.16 * Math.sin(a * lobes + spin * 3) + total * 0.45);
      if (i) c.lineTo(cx + Math.cos(a) * k, cy + Math.sin(a) * k);
      else c.moveTo(cx + Math.cos(a) * k, cy + Math.sin(a) * k);
    }
    c.fill();
    c.fillStyle = "#fff";
    c.globalAlpha = 0.55 + total * 0.45;
    c.beginPath();
    c.arc(cx, cy, R * 0.18, 0, TAU);
    c.fill();
    c.globalAlpha = 1;
    c.globalCompositeOperation = "source-over";
  };

  const frame = (t: number) => {
    const calm = still();
    if (calm && t - last < 120) return;
    const dt = Math.min(0.05, (t - last) / 1000 || 0.016);
    if (last && !calm) {
      perf.frames.push(t - last);
      if (perf.frames.length > 600) perf.frames.shift();
    }
    last = t;
    const t0 = performance.now();
    if (dirty) measure();
    const m = mixState();
    const engine = jamBoard().engine;
    const playing = !!engine?.state().playing;
    const channels = useJam.getState().channels;
    const riser = useHands.getState().riser;
    const ease = calm ? 1 : Math.min(1, dt * 11);

    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(deep, 0, 0);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);

    // each stem's level once, then the streams' from theirs
    const levels = new Map<string, { rms: number; peak: number }>();
    const parts = new Map<string, Array<{ color: string; level: number; rms: number; peak: number }>>();
    for (const ch of channels) {
      const l = playing ? engine?.levels(ch.id) : undefined;
      const one = { rms: l?.rms ?? 0, peak: l?.peak ?? 0 };
      levels.set(ch.id, one);
      const stream = streamOf(ch);
      let list = parts.get(stream);
      if (!list) parts.set(stream, (list = []));
      const role = ch.role.includes("vocal") ? "#ff5d62" : ch.role === "drums" ? "#e9ecff" : ch.role === "bass" ? "#4ea1ff" : "#ffc24e";
      list.push({ color: role, level: meter(one.rms * Math.SQRT2), rms: one.rms, peak: one.peak });
    }

    const byStream = new Map<string, Drawn>();
    for (const [key, v] of vessels) {
      const b = boxes.get(key);
      if (!b || b.x > W || b.x + b.w < 0) continue;
      if (v.kind === "face") {
        face(v, b, parts.get(v.stream) ?? [], t, calm);
        continue;
      }
      let f = 0;
      let h = 0;
      let rms = 0;
      let peak = 0;
      if (v.kind === "stream") {
        const s = m.streams.find((x) => x.id === v.stream);
        if (!s) continue;
        f = s.fader;
        h = m.heard[s.id] ?? f;
        let sum = 0;
        for (const p of parts.get(v.stream) ?? []) {
          sum += p.rms * p.rms;
          peak = Math.max(peak, p.peak);
        }
        rms = Math.sqrt(sum);
        byStream.set(v.stream, b);
      } else {
        const id = v.channel!;
        f = stemLevel(id);
        const pull = m.pulls[id]?.db ?? 0;
        h = pull < -0.4 ? clamp(0.8 * 10 ** ((dbOf(f) + pull) / 40)) : f;
        rms = levels.get(id)?.rms ?? 0;
        peak = levels.get(id)?.peak ?? 0;
      }
      b.f = f;
      b.h_ = b.h_ < 0 ? h : b.h_ + (h - b.h_) * ease;
      const lvl = meter(rms * Math.SQRT2);
      b.level = lvl > b.level ? lvl : b.level + (lvl - b.level) * Math.min(1, dt * 9);
      b.peak = Math.max(meter(peak), b.peak - dt * 0.35);
      vessel(v, b, t, calm, v.kind === "stream" && v.stream === riser);
    }

    // making room: what sinks flows into what rose
    const to = byStream.get(riser);
    const up = m.streams.find((x) => x.id === riser);
    if (to && up && !m.strict) {
      const end = { x: to.x + to.w / 2, y: yOf(to, to.h_) };
      spawn += dt;
      const path = (b: Drawn) => {
        const x = b.x + b.w / 2;
        const y = yOf(b, b.h_);
        return { x, y, mx: (x + end.x) / 2, my: Math.min(y, end.y) - 40 - Math.abs(x - end.x) * 0.16 };
      };
      c.globalCompositeOperation = "lighter";
      const born = spawn > 0.07;
      if (born) spawn = 0;
      for (const s of m.streams) {
        const b = byStream.get(s.id);
        const lost = b && s.id !== riser ? s.fader - (m.heard[s.id] ?? s.fader) : 0;
        if (!b || lost <= 0.02) continue;
        const p = path(b);
        c.strokeStyle = s.color;
        for (const [width, alpha] of [[2 + lost * 46, 0.07], [1 + lost * 9, 0.34]] as const) {
          c.lineWidth = width;
          c.globalAlpha = alpha * Math.min(1, lost * 4);
          c.beginPath();
          c.moveTo(p.x, p.y);
          c.quadraticCurveTo(p.mx, p.my, end.x, end.y);
          c.stroke();
        }
        if (born && !calm && motes.length < 130 && Math.random() < 0.3 + lost * 2) motes.push({ from: s.id, t: 0, speed: 0.6 + Math.random() * 0.7, off: (Math.random() - 0.5) * b.w * 0.6, color: s.color });
      }
      for (let i = motes.length - 1; i >= 0; i--) {
        const n = motes[i]!;
        const b = byStream.get(n.from);
        n.t += dt * n.speed;
        if (!b || n.t >= 1 || calm) {
          motes.splice(i, 1);
          continue;
        }
        const p = path(b);
        const u = 1 - n.t;
        const x = u * u * (p.x + n.off) + 2 * u * n.t * p.mx + n.t * n.t * end.x;
        const y = u * u * p.y + 2 * u * n.t * p.my + n.t * n.t * end.y;
        const d = 7 + Math.sin(n.t * Math.PI) * 13;
        c.globalAlpha = Math.sin(n.t * Math.PI) * 0.95;
        c.drawImage(sprite(n.color).glow, x - d / 2, y - d / 2, d, d);
      }
      c.globalAlpha = 1;
      c.globalCompositeOperation = "source-over";
    } else motes.length = 0;
    perf.work.push(performance.now() - t0);
    if (perf.work.length > 600) perf.work.shift();
  };
  let touched = 0;
  const touch = () => void (touched = performance.now());
  window.addEventListener("pointermove", touch, { passive: true });
  const stop = frames(frame, seen, () => !useJam.getState().playing && performance.now() - touched > 1500);
  return {
    measure: () => {
      dirty = true;
    },
    stop: () => {
      stop();
      window.removeEventListener("pointermove", touch);
    },
  };
}
