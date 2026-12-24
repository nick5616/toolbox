/**
 * What goes over the art: the margins' marks, the names, the proof bar and the
 * sung words set like wood type. Canvas 2D, a pure function of the time.
 */
import { hash, smoothstep } from "@/blocks/looks/common/rand";
import { setLine, type Box, type Layout, type Row } from "./layout";
import { announceAt, lineAt, LINE_HOLD, NAME_SEC, sectionIndex, slipAt } from "./motion";
import type { ClipLine, ClipSpec } from "./types";

export const FAMILY = "Clip Type";
/** Condensed, as wood type is. */
export const SQUEEZE = 0.84;

export type Pen = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

const PAPER = "#f6f2e7";
const DARK = "#1d1927";

const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb: number[]) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
export const mix = (a: string, b: string, t: number): string => {
  const y = rgbOf(b);
  return toHex(rgbOf(a).map((v, i) => v + (y[i]! - v) * t));
};

const face = (size: number, weight = 900) => `${weight} ${size}px "${FAMILY}", sans-serif`;

/** Text as wide type: drawn at x, baseline y, squeezed. */
function type(g: Pen, text: string, x: number, y: number) {
  g.save();
  g.translate(x, y);
  g.scale(SQUEEZE, 1);
  g.fillText(text, 0, 0);
  g.restore();
}

const widthOf = (g: Pen, text: string) => g.measureText(text).width * SQUEEZE;

/** Cut to fit, with an ellipsis. */
function fitted(g: Pen, text: string, max: number): string {
  if (widthOf(g, text) <= max) return text;
  let t = text;
  while (t.length > 1 && widthOf(g, `${t}…`) > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** A strip of paper torn off a sheet: straight-ish top and bottom, ragged ends. */
function strip(g: Pen, box: Box, seed: number, s: number) {
  const n = 7;
  g.beginPath();
  g.moveTo(box.x, box.y + (hash(0, 1, seed) - 0.5) * 6 * s);
  for (let i = 1; i <= n; i++) g.lineTo(box.x + (box.w * i) / n, box.y + (hash(i, 1, seed) - 0.5) * 7 * s);
  for (let i = 1; i <= n; i++) g.lineTo(box.x + box.w + (hash(i, 2, seed) - 0.5) * 16 * s, box.y + (box.h * i) / n);
  for (let i = n - 1; i >= 0; i--) g.lineTo(box.x + (box.w * i) / n, box.y + box.h + (hash(i, 3, seed) - 0.5) * 7 * s);
  for (let i = n - 1; i >= 1; i--) g.lineTo(box.x + (hash(i, 4, seed) - 0.5) * 16 * s, box.y + (box.h * i) / n);
  g.closePath();
  g.fill();
}

export interface Painter {
  paint(g: Pen, t: number): void;
}

export function createPainter(spec: ClipSpec, at: Layout): Painter {
  const s = Math.min(spec.width, spec.height) / 1080;
  const night = spec.style === "night";
  const text = night ? "#f4efe2" : DARK;
  const inkOf = (plate: number) => spec.plates[plate]?.ink ?? DARK;
  /** The ink as it reads on the margin and behind type. */
  const glow = (hex: string) => {
    if (!night) return hex;
    const top = Math.max(...rgbOf(hex));
    return toHex(rgbOf(hex).map((v) => (v / top) * 240 + 10));
  };
  const sets = new Map<ClipLine, Row[]>();
  const layLine = (g: Pen, line: ClipLine): Row[] => {
    let set = sets.get(line);
    if (!set) {
      g.font = face(100);
      const measure = (w: string) => widthOf(g, w.toUpperCase()) / 100;
      const box = at.words;
      sets.set(line, (set = setLine(line.words.map((w) => w.text.toUpperCase()), { ...box, w: box.w - 40 * s }, at.most, measure)));
    }
    return set;
  };

  const header = (g: Pen, t: number) => {
    const h = at.header;
    const lead = spec.sections[sectionIndex(spec.sections, t)]?.song ?? "";
    // a wide frame has room for the songs beside the title; the others set them under it
    const beside = at.format === "wide";
    const big = { tall: 82, square: 56, wide: 58 }[at.format] * s;
    g.textBaseline = "alphabetic";
    g.textAlign = "left";
    // a long name is set smaller before it is cut
    const room = beside ? h.w * 0.46 : h.w;
    g.font = face(big);
    g.font = face(big * Math.max(0.62, Math.min(1, room / Math.max(1, widthOf(g, spec.name.toUpperCase())))));
    const title = fitted(g, spec.name.toUpperCase(), room);
    // two pulls of the title, a hair apart
    const slip = slipAt(spec, t)[1] ?? slipAt(spec, t)[0] ?? [0, 0];
    g.fillStyle = glow(inkOf(spec.plates.length > 1 ? 1 : 0));
    type(g, title, h.x + 3 * s + slip[0] * s * 0.4, h.y + big * 0.86 + 3 * s + slip[1] * s * 0.4);
    g.fillStyle = text;
    type(g, title, h.x, h.y + big * 0.86);
    const names = spec.songs.slice(0, 4);
    const size = { tall: 33, square: 27, wide: 25 }[at.format] * s;
    g.font = face(size, 700);
    const entry = (name: string, ink: string, x: number, y: number, max: number) => {
      const shown = fitted(g, name, max - size * 1.2);
      const on = name === lead;
      g.fillStyle = glow(ink);
      g.fillRect(x, y - size * 0.72, on ? size * 0.72 : size * 0.42, size * 0.72);
      g.fillStyle = text;
      g.globalAlpha = on ? 1 : 0.62;
      type(g, shown, x + size, y);
      g.globalAlpha = 1;
    };
    if (beside) {
      const col = h.w * 0.52;
      const each = names.length > 2 ? col / 2 : col;
      names.forEach((x, i) => entry(x.name, x.ink, h.x + h.w - col + (names.length > 2 ? i % 2 : 0) * each, h.y + size * 1.3 + (names.length > 2 ? Math.floor(i / 2) : i) * size * 1.55, each - 14 * s));
    } else {
      const col = h.w / 2;
      names.forEach((x, i) => entry(x.name, x.ink, h.x + (i % 2) * col, h.y + big + (Math.floor(i / 2) + 1) * size * 1.4 - 4 * s, col - 16 * s));
    }
  };

  /** A printer's proof bar: the sections in their songs' inks, filling as it plays. */
  const footer = (g: Pen, t: number) => {
    const f = at.footer;
    g.textBaseline = "middle";
    g.textAlign = "left";
    const size = (at.format === "tall" ? 30 : 24) * s;
    g.font = `italic 600 ${size}px Georgia, "Times New Roman", serif`;
    g.fillStyle = text;
    g.globalAlpha = 0.8;
    const room = g.measureText(spec.edition).width + 26 * s;
    g.textAlign = "right";
    g.fillText(spec.edition, f.x + f.w, f.y + f.h / 2);
    g.globalAlpha = 1;
    const w = f.w - room;
    const y = f.y + f.h / 2 - 9 * s;
    const xOf = (sec: number) => f.x + (w * Math.max(0, Math.min(spec.seconds, sec))) / spec.seconds;
    for (const part of spec.sections) {
      const a = xOf(part.from);
      const b = xOf(part.to) - 4 * s;
      if (b <= a) continue;
      const tall = part.lift ? 28 : 18;
      const top = y + (18 - tall) * 0.5 * s;
      g.fillStyle = glow(inkOf(part.plate));
      g.globalAlpha = 0.28;
      g.fillRect(a, top, b - a, tall * s);
      g.globalAlpha = 1;
      const done = Math.min(b, xOf(t)) - a;
      if (done > 0) g.fillRect(a, top, done, tall * s);
    }
    g.fillStyle = text;
    g.fillRect(xOf(t) - 2 * s, f.y + f.h / 2 - 24 * s, 4 * s, 48 * s);
  };

  /** Registration crosses, one pull per ink: they part on a hit and come back. */
  const crosses = (g: Pen, t: number) => {
    const slips = slipAt(spec, t);
    const a = at.art;
    g.save();
    g.lineWidth = 2 * s;
    g.globalCompositeOperation = night ? "screen" : "multiply";
    const inset = 17 * s;
    const spots: [number, number][] = [
      [a.x - inset, a.y + 40 * s],
      [a.x + a.w + inset, a.y + 40 * s],
      [a.x - inset, a.y + a.h - 40 * s],
      [a.x + a.w + inset, a.y + a.h - 40 * s],
    ];
    for (const [x, y] of spots) {
      spec.plates.forEach((p, i) => {
        const [dx, dy] = slips[i]!;
        const cx = x + dx * s;
        const cy = y + dy * s;
        g.strokeStyle = glow(p.ink);
        g.beginPath();
        g.arc(cx, cy, 7 * s, 0, Math.PI * 2);
        g.moveTo(cx - 13 * s, cy);
        g.lineTo(cx + 13 * s, cy);
        g.moveTo(cx, cy - 13 * s);
        g.lineTo(cx, cy + 13 * s);
        g.stroke();
      });
    }
    g.restore();
  };

  /** A song coming in: its name pasted across in its ink. */
  const announce = (g: Pen, t: number) => {
    const a = announceAt(spec, t);
    if (!a) return;
    const box = at.words;
    const names = a.name.split(/\s+[–-]\s+/);
    const title = (names[names.length - 1] ?? a.name).toUpperCase();
    g.font = face(100);
    const size = Math.min(at.most * 0.8, ((box.w - 70 * s) / Math.max(1, widthOf(g, title))) * 100);
    const small = Math.max(26 * s, size * 0.22);
    // the first is already up, so the poster frame is whole
    const come = a.first ? 1 : smoothstep(0, 0.28, a.age);
    const go = 1 - smoothstep(NAME_SEC - 0.3, NAME_SEC, a.age);
    g.save();
    const y = at.format === "tall" ? box.y + box.h * 0.66 : box.y + box.h * 0.62;
    g.translate(box.x + box.w / 2, y);
    g.rotate(-0.035);
    g.globalAlpha = go;
    g.font = face(size);
    const w = widthOf(g, title) + 60 * s;
    const h = size * 1.04;
    g.translate((1 - come) * -spec.width * 0.7, 0);
    g.fillStyle = glow(inkOf(a.plate));
    strip(g, { x: -w / 2, y: -h / 2, w, h }, 40 + a.plate, s);
    g.textBaseline = "alphabetic";
    g.textAlign = "left";
    g.fillStyle = PAPER;
    type(g, title, -w / 2 + 34 * s, size * 0.37);
    g.fillStyle = DARK;
    type(g, title, -w / 2 + 29 * s, size * 0.37 - 5 * s);
    if (names.length > 1) {
      g.font = face(small, 800);
      const who = fitted(g, names.slice(0, -1).join(" – ").toUpperCase(), box.w - 40 * s);
      const ww = widthOf(g, who) + 34 * s;
      g.fillStyle = PAPER;
      strip(g, { x: -w / 2 + 10 * s, y: -h / 2 - small * 1.4, w: ww, h: small * 1.45 }, 80, s);
      g.fillStyle = DARK;
      type(g, who, -w / 2 + 27 * s, -h / 2 - small * 0.32);
    }
    g.restore();
  };

  const words = (g: Pen, t: number) => {
    const line = lineAt(spec.lines, t);
    if (!line) return false;
    const rows = layLine(g, line);
    const box = at.words;
    const ink = glow(inkOf(line.plate));
    const second = glow(inkOf(spec.plates.length > 1 ? (line.plate + 1) % spec.plates.length : line.plate));
    const lift = spec.sections[sectionIndex(spec.sections, t)]?.lift ? 1.05 : 1;
    let current = -1;
    line.words.forEach((w, i) => {
      if (w.at <= t + 1e-6) current = i;
    });
    const leave = smoothstep(line.end + LINE_HOLD - 0.22, line.end + LINE_HOLD, t);
    g.save();
    g.textBaseline = "alphabetic";
    g.textAlign = "left";
    g.translate(box.x + box.w / 2, box.y + box.h / 2);
    g.scale(lift, lift);
    g.translate(-(box.x + box.w / 2), -(box.y + box.h / 2));
    g.globalAlpha = 1 - leave;
    rows.forEach((row, k) => {
      const shown = row.words.filter((w) => w.i <= current);
      if (!shown.length) return;
      const seed = Math.floor(line.at * 31) + k * 7;
      const h = row.size * 1.02;
      const left = box.x + (box.w - row.w) / 2 + (hash(k, 5, seed) - 0.5) * 30 * s;
      const last = shown[shown.length - 1]!;
      g.save();
      g.translate(left + row.w / 2, row.y + h / 2 + leave * 26 * s);
      g.rotate((k % 2 ? 1 : -1) * (0.012 + 0.016 * hash(k, 6, seed)));
      const x0 = -row.w / 2;
      const base = row.size * 0.365;
      if (!night) {
        const pad = Math.max(16 * s, row.size * 0.12);
        const wide = last.x + last.w + pad * 2;
        // the strip's shadow, then a second ink peeping out from under it
        g.fillStyle = "rgba(20,14,28,.3)";
        strip(g, { x: x0 - pad + 5 * s, y: -h / 2 + 10 * s, w: wide, h }, seed, s);
        g.fillStyle = second;
        strip(g, { x: x0 - pad - 7 * s, y: -h / 2 + 4 * s, w: wide, h }, seed, s);
        g.fillStyle = PAPER;
        strip(g, { x: x0 - pad, y: -h / 2, w: wide, h }, seed, s);
      }
      g.font = face(row.size);
      for (const w of shown) {
        const word = line.words[w.i]!;
        const now = w.i === current && t < word.end + 0.35;
        const age = t - word.at;
        const pop = 1 + 0.12 * Math.exp(-Math.max(0, age) / 0.06);
        g.save();
        g.translate(x0 + w.x + w.w / 2, 0);
        g.scale(pop, pop);
        const tx = -w.w / 2;
        if (night) {
          g.lineJoin = "round";
          g.save();
          g.translate(tx, base);
          g.scale(SQUEEZE, 1);
          g.strokeStyle = "rgba(12,9,20,.92)";
          g.lineWidth = Math.max(12 * s, row.size * 0.13) / SQUEEZE;
          g.strokeText(w.text, 0, 0);
          g.restore();
          g.fillStyle = now ? mix(second, "#ffffff", 0.1) : ink;
          type(g, w.text, tx + row.size * 0.045, base + row.size * 0.045);
          g.fillStyle = now ? ink : text;
          type(g, w.text, tx, base);
          if (now) {
            g.fillStyle = "#fffdf5";
            g.globalAlpha *= Math.exp(-Math.max(0, age) / 0.12);
            type(g, w.text, tx, base);
          }
        } else {
          if (now) {
            g.fillStyle = ink;
            strip(g, { x: tx - row.size * 0.05, y: -h * 0.43, w: w.w + row.size * 0.1, h: h * 0.86 }, seed + w.i, s * 0.6);
          }
          g.fillStyle = now ? PAPER : ink;
          type(g, w.text, tx + row.size * 0.028, base + row.size * 0.028);
          g.fillStyle = DARK;
          type(g, w.text, tx, base);
        }
        g.restore();
      }
      g.restore();
    });
    g.restore();
    return true;
  };

  return {
    paint(g, t) {
      g.save();
      g.globalCompositeOperation = "source-over";
      // the art window's frame, one hairline pulled twice
      g.strokeStyle = night ? "rgba(244,239,226,.35)" : "rgba(29,25,39,.45)";
      g.lineWidth = 2 * s;
      g.strokeRect(at.art.x, at.art.y, at.art.w, at.art.h);
      header(g, t);
      footer(g, t);
      crosses(g, t);
      if (!words(g, t)) announce(g, t);
      g.restore();
    },
  };
}
