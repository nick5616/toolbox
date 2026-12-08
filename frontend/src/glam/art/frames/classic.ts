/** Photo-print style frames: polaroid, film strip, scrapbook, postcard, date stamp, trading card, magazine (SPEC §5.5). */
import { UI_FONT, alpha, circ, hashStr, mixHex, pick, rng, rrect, shade, star, trace } from "../kit";
import type { ArtContext, FrameArt } from "../types";

export type Inset = [number, number, number, number];
export type Fn = (ctx: ArtContext, w: number, h: number, c: string[], text: string) => void;

export function make(id: string, label: string, group: string, defaults: string[], inset: Inset, draw: Fn): FrameArt {
  return {
    id, label, group, slots: defaults.length, defaults, inset,
    draw(ctx, w, h, colors, text) {
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      draw(ctx, w, h, defaults.map((d, i) => pick(colors, i, d)), text);
      ctx.restore();
    },
  };
}

/** Fills the ring between the outer rect and the inner rect (even-odd). */
export function ring(ctx: ArtContext, w: number, h: number, t: number, r: number, b: number, l: number, radius = 0): void {
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  if (radius > 0) {
    trace(ctx, rrect(l, t, w - l - r, h - t - b, radius), false);
  } else {
    ctx.rect(l, t, w - l - r, h - t - b);
  }
}

/** Draws `text` centred at (x, y), shrinking the font so it fits `maxW`. */
export function fitText(ctx: ArtContext, text: string, x: number, y: number, maxW: number, size: number, weight = 600, family = UI_FONT, style = ""): void {
  let s = size;
  ctx.font = `${style} ${weight} ${s}px ${family}`.trim();
  const m = ctx.measureText(text).width;
  if (m > maxW && m > 0) {
    s = Math.max(6, (s * maxW) / m);
    ctx.font = `${style} ${weight} ${s}px ${family}`.trim();
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
}

/** A soft shadow cast inside a window edge (so the photo looks set into the frame). */
function insetShadow(ctx: ArtContext, x: number, y: number, w: number, h: number, depth: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const g = ctx.createLinearGradient(0, y, 0, y + depth);
  g.addColorStop(0, "rgba(40,20,50,0.22)");
  g.addColorStop(1, "rgba(40,20,50,0)");
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, depth);
  const g2 = ctx.createLinearGradient(x, 0, x + depth, 0);
  g2.addColorStop(0, "rgba(40,20,50,0.18)");
  g2.addColorStop(1, "rgba(40,20,50,0)");
  ctx.fillStyle = g2;
  ctx.fillRect(x, y, depth, h);
  ctx.restore();
}

/** Paper grain: seeded specks over a rectangle. */
function grain(ctx: ArtContext, x: number, y: number, w: number, h: number, seed: number, n: number, a = 0.05): void {
  const r = rng(seed);
  ctx.save();
  ctx.fillStyle = `rgba(80,50,40,${a})`;
  for (let i = 0; i < n; i++) ctx.fillRect(x + r() * w, y + r() * h, 1 + r() * 1.5, 1 + r() * 1.5);
  ctx.restore();
}

export const polaroid = make("polaroid", "Instant photo", "Classic", ["#fbfaf7"], [0.05, 0.05, 0.2, 0.05], (ctx, w, h, c, text) => {
  const s = Math.min(w, h);
  const [t, r, b, l] = [0.05 * s, 0.05 * s, 0.2 * s, 0.05 * s];
  ctx.save();
  ctx.shadowColor = "rgba(60,30,60,0.28)";
  ctx.shadowBlur = s * 0.02;
  ctx.fillStyle = c[0] as string;
  ring(ctx, w, h, t, r, b, l);
  ctx.fill("evenodd");
  ctx.restore();
  ctx.fillStyle = c[0] as string;
  ring(ctx, w, h, t, r, b, l);
  ctx.fill("evenodd");
  grain(ctx, 0, h - b, w, b, 11, 200);
  insetShadow(ctx, l, t, w - l - r, h - t - b, s * 0.012);
  if (text) {
    ctx.fillStyle = "#4a4452";
    fitText(ctx, text, w / 2, h - b / 2, w - l - r - s * 0.04, b * 0.34, 500, UI_FONT, "italic");
  }
});

export const filmStrip = make("film-strip", "Film strip", "Classic", ["#1d1a22", "#f6efe6", "#ffb347"], [0.1, 0.03, 0.1, 0.03], (ctx, w, h, c, text) => {
  const s = Math.min(w, h);
  const band = s * 0.1, side = s * 0.03;
  ctx.fillStyle = c[0] as string;
  ring(ctx, w, h, band, side, band, side);
  ctx.fill("evenodd");
  const holeW = band * 0.42, holeH = band * 0.5, gap = holeW * 1.9;
  ctx.fillStyle = c[1] as string;
  for (const y of [band * 0.5 - holeH / 2, h - band * 0.5 - holeH / 2]) {
    for (let x = gap * 0.5; x < w; x += gap) {
      ctx.beginPath();
      trace(ctx, rrect(x, y, holeW, holeH, holeW * 0.28));
      ctx.fill();
    }
  }
  ctx.fillStyle = c[2] as string;
  const fs = Math.max(6, Math.round(band * 0.15));
  ctx.font = `700 ${fs}px ${UI_FONT}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const ty = band * 0.86;
  ctx.beginPath();
  ctx.moveTo(side + band * 0.2, ty - fs * 0.4);
  ctx.lineTo(side + band * 0.2 + fs * 0.7, ty);
  ctx.lineTo(side + band * 0.2, ty + fs * 0.4);
  ctx.fill();
  ctx.fillText(text || "GLAM 400", side + band * 0.2 + fs * 1.1, ty);
  ctx.textAlign = "right";
  ctx.fillText("12A", w - side - band * 0.2, h - ty);
  ctx.fillText("12", w - side - band * 0.2, ty);
});

export const scrapbook = make("scrapbook", "Scrapbook", "Classic", ["#fff3e4", "#ff9fc4", "#8fd6e8"], [0.06, 0.06, 0.1, 0.06], (ctx, w, h, c, text) => {
  const s = Math.min(w, h);
  const t = s * 0.06, bt = s * 0.1;
  const r = rng(hashStr("scrapbook"));
  // torn paper edge: a wobbly inner window edge
  ctx.fillStyle = c[0] as string;
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  const step = s * 0.02;
  const pts: Array<[number, number]> = [];
  for (let x = t; x <= w - t; x += step) pts.push([x, t + (r() - 0.5) * step * 0.8]);
  for (let y = t; y <= h - bt; y += step) pts.push([w - t + (r() - 0.5) * step * 0.8, y]);
  for (let x = w - t; x >= t; x -= step) pts.push([x, h - bt + (r() - 0.5) * step * 0.8]);
  for (let y = h - bt; y >= t; y -= step) pts.push([t + (r() - 0.5) * step * 0.8, y]);
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.closePath();
  ctx.fill("evenodd");
  grain(ctx, 0, 0, w, h, 5, 500, 0.04);
  // washi tape
  const tape = (x: number, y: number, rot: number, col: string, stripe: boolean) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    const tw = s * 0.2, th = s * 0.055;
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = col;
    ctx.fillRect(-tw / 2, -th / 2, tw, th);
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    if (stripe) for (let i = -tw / 2; i < tw / 2; i += th * 0.55) ctx.fillRect(i, -th / 2, th * 0.22, th);
    else for (let i = -tw / 2 + th * 0.4; i < tw / 2; i += th * 0.8) {
      ctx.beginPath();
      ctx.arc(i, 0, th * 0.16, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };
  tape(s * 0.07, s * 0.07, -0.7, c[1] as string, true);
  tape(w - s * 0.07, s * 0.07, 0.7, c[2] as string, false);
  tape(w - s * 0.07, h - bt + s * 0.01, -0.6, c[1] as string, false);
  // doodles
  ctx.fillStyle = alpha(c[1] as string, 0.95);
  trace(ctx, star(s * 0.07, h - bt * 0.5, s * 0.03, s * 0.014, 5, -90, s * 0.005));
  ctx.fill();
  ctx.fillStyle = alpha(c[2] as string, 0.95);
  trace(ctx, circ(s * 0.14, h - bt * 0.5, s * 0.012));
  ctx.fill();
  if (text) {
    ctx.save();
    ctx.translate(w / 2, h - bt * 0.5);
    ctx.rotate(-0.025);
    ctx.fillStyle = shade(c[1] as string, -0.45);
    fitText(ctx, text, 0, 0, w - s * 0.4, bt * 0.5, 700, UI_FONT, "italic");
    ctx.restore();
  }
});

export const postcard = make("postcard", "Postcard", "Classic", ["#fff7ea", "#ff7a7a", "#6fa8ff"], [0.06, 0.06, 0.12, 0.06], (ctx, w, h, c, text) => {
  const s = Math.min(w, h);
  const t = s * 0.06, bt = s * 0.12;
  ctx.fillStyle = c[0] as string;
  ring(ctx, w, h, t, t, bt, t);
  ctx.fill("evenodd");
  grain(ctx, 0, 0, w, h, 9, 300, 0.05);
  // airmail stripes on the outer edge of the paper
  ctx.save();
  const g = s * 0.022;
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.rect(g, g, w - g * 2, h - g * 2);
  ctx.clip("evenodd");
  ctx.lineWidth = g * 0.8;
  ctx.lineCap = "butt";
  for (let i = -h, k = 0; i < w + h; i += g * 1.1, k++) {
    ctx.strokeStyle = (k % 2 ? c[1] : c[2]) as string;
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + h, h);
    ctx.stroke();
  }
  ctx.restore();
  // stripe border: thin double line just outside the photo
  ctx.strokeStyle = alpha(c[1] as string, 0.7);
  ctx.lineWidth = s * 0.006;
  ctx.setLineDash([s * 0.02, s * 0.012]);
  ctx.strokeRect(t * 0.45, t * 0.45, w - t * 0.9, h - t * 0.45 - bt * 0.35);
  ctx.setLineDash([]);
  // stamp
  const sx = w - t * 2.4, sy = t * 0.6, sz = s * 0.11;
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(0.06);
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = "rgba(0,0,0,0.2)";
  ctx.shadowBlur = s * 0.01;
  ctx.fillRect(0, 0, sz * 0.85, sz);
  ctx.shadowColor = "transparent";
  ctx.fillStyle = c[2] as string;
  ctx.fillRect(sz * 0.08, sz * 0.08, sz * 0.69, sz * 0.84);
  ctx.fillStyle = "#ffffff";
  trace(ctx, star(sz * 0.425, sz * 0.5, sz * 0.26, sz * 0.12, 5, -90, sz * 0.03));
  ctx.fill();
  ctx.restore();
  // postmark rings
  ctx.strokeStyle = alpha("#3a3a52", 0.5);
  ctx.lineWidth = s * 0.004;
  for (const k of [0, 1]) {
    ctx.beginPath();
    ctx.arc(sx - sz * 0.35, sy + sz * 0.5, sz * (0.46 - k * 0.1), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = "#4a4452";
  fitText(ctx, text || "Greetings!", w / 2, h - bt * 0.5, w - t * 3, bt * 0.5, 600, UI_FONT, "italic");
});

export const dateStamp = make("date-stamp", "Date stamp", "Classic", ["#ff9a2e"], [0, 0, 0, 0], (ctx, w, h, c, text) => {
  if (!text) return;
  const s = Math.min(w, h);
  const size = s * 0.05;
  ctx.font = `700 ${size}px ui-monospace, "Geist Mono Variable", "Consolas", monospace`;
  ctx.textAlign = "right";
  ctx.textBaseline = "bottom";
  const x = w - s * 0.04, y = h - s * 0.035;
  ctx.shadowColor = alpha(c[0] as string, 0.9);
  ctx.shadowBlur = size * 0.7;
  ctx.fillStyle = alpha(c[0] as string, 0.95);
  ctx.fillText(text, x, y);
  ctx.shadowBlur = size * 0.2;
  ctx.fillStyle = mixHex(c[0] as string, "#fff0c8", 0.35);
  ctx.fillText(text, x, y);
});

export const tradingCard = make("trading-card", "Trading card", "Classic", ["#ffd75e", "#fff7e1", "#ff6fa8"], [0.1, 0.07, 0.22, 0.07], (ctx, w, h, c, text) => {
  const s = Math.min(w, h);
  const bw = s * 0.07, top = s * 0.1, bot = s * 0.22;
  const rad = s * 0.05;
  // card body: rounded outer, corners transparent
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, shade(c[0] as string, 0.25));
  g.addColorStop(0.5, c[0] as string);
  g.addColorStop(1, shade(c[0] as string, -0.1));
  ctx.beginPath();
  trace(ctx, rrect(0, 0, w, h, rad));
  trace(ctx, rrect(bw, top, w - bw * 2, h - top - bot, rad * 0.3), false);
  ctx.fillStyle = g;
  ctx.fill("evenodd");
  // holo stripes
  ctx.save();
  ctx.clip("evenodd");
  for (let i = -h; i < w + h; i += s * 0.07) {
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + s * 0.03, 0);
    ctx.lineTo(i + s * 0.03 - h * 0.5, h);
    ctx.lineTo(i - h * 0.5, h);
    ctx.fill();
  }
  ctx.restore();
  // name plate
  ctx.fillStyle = c[1] as string;
  ctx.beginPath();
  trace(ctx, rrect(bw, s * 0.02, w - bw * 2, top - s * 0.035, s * 0.02));
  ctx.fill();
  ctx.fillStyle = "#4a3a52";
  fitText(ctx, text || "Cutie", w / 2, s * 0.02 + (top - s * 0.035) / 2, w - bw * 3.5, s * 0.05, 800);
  ctx.textAlign = "right";
  ctx.fillStyle = c[2] as string;
  ctx.font = `800 ${s * 0.04}px ${UI_FONT}`;
  ctx.fillText("HP 100", w - bw * 1.3, s * 0.02 + (top - s * 0.035) / 2);
  // stat box
  const by = h - bot + s * 0.025;
  ctx.fillStyle = alpha(c[1] as string, 0.95);
  ctx.beginPath();
  trace(ctx, rrect(bw, by, w - bw * 2, bot - s * 0.06, s * 0.02));
  ctx.fill();
  ctx.fillStyle = "#5a4a62";
  ctx.textAlign = "left";
  ctx.font = `700 ${s * 0.036}px ${UI_FONT}`;
  ctx.fillText("Sparkle Smile", bw * 1.6, by + (bot - s * 0.06) * 0.3);
  ctx.textAlign = "right";
  ctx.fillText("30", w - bw * 1.6, by + (bot - s * 0.06) * 0.3);
  ctx.textAlign = "left";
  ctx.font = `500 ${s * 0.026}px ${UI_FONT}`;
  ctx.fillStyle = "#7a6a82";
  ctx.fillText("Makes everyone feel a little brighter.", bw * 1.6, by + (bot - s * 0.06) * 0.68);
  ctx.fillStyle = c[2] as string;
  trace(ctx, star(w - bw * 2.2, by + (bot - s * 0.06) * 0.76, s * 0.022, s * 0.01, 5, -90, s * 0.003));
  ctx.fill();
  insetShadow(ctx, bw, top, w - bw * 2, h - top - bot, s * 0.01);
});

export const magazine = make("magazine", "Magazine cover", "Classic", ["#ffffff", "#ff4f8b", "#ffe66b"], [0, 0, 0, 0], (ctx, w, h, c, text) => {
  const s = Math.min(w, h);
  // masthead
  ctx.save();
  const mg = ctx.createLinearGradient(0, 0, 0, s * 0.3);
  mg.addColorStop(0, "rgba(30,10,40,0.28)");
  mg.addColorStop(1, "rgba(30,10,40,0)");
  ctx.fillStyle = mg;
  ctx.fillRect(0, 0, w, s * 0.3);
  const bg = ctx.createLinearGradient(0, h - s * 0.4, 0, h);
  bg.addColorStop(0, "rgba(30,10,40,0)");
  bg.addColorStop(1, "rgba(30,10,40,0.45)");
  ctx.fillStyle = bg;
  ctx.fillRect(0, h - s * 0.4, w, s * 0.4);
  ctx.restore();
  ctx.fillStyle = c[0] as string;
  ctx.shadowColor = "rgba(40,10,50,0.35)";
  ctx.shadowBlur = s * 0.01;
  fitText(ctx, "GLAM", w / 2, s * 0.1, w * 0.86, s * 0.2, 900);
  ctx.shadowColor = "transparent";
  ctx.font = `700 ${s * 0.022}px ${UI_FONT}`;
  ctx.textAlign = "left";
  ctx.fillStyle = c[1] as string;
  ctx.fillText("THE CUTE ISSUE", w * 0.07, s * 0.2);
  ctx.textAlign = "right";
  ctx.fillStyle = c[0] as string;
  ctx.fillText("NO. 01", w * 0.93, s * 0.2);
  // cover lines on the left
  ctx.textAlign = "left";
  const lines = ["SPARKLE SEASON", "10 ways to glow", "Soft looks, big smiles"];
  lines.forEach((l, i) => {
    ctx.fillStyle = i === 0 ? (c[2] as string) : (c[0] as string);
    ctx.font = `${i === 0 ? 800 : 600} ${s * (i === 0 ? 0.03 : 0.024)}px ${UI_FONT}`;
    ctx.fillText(l, w * 0.06, s * 0.3 + i * s * 0.05);
  });
  // headline
  ctx.save();
  ctx.fillStyle = c[0] as string;
  ctx.textAlign = "left";
  ctx.shadowColor = "rgba(40,10,50,0.5)";
  ctx.shadowBlur = s * 0.012;
  ctx.font = `900 ${s * 0.07}px ${UI_FONT}`;
  const head = text || "Looking cute";
  let size = s * 0.07;
  ctx.font = `900 ${size}px ${UI_FONT}`;
  const mw = ctx.measureText(head).width;
  if (mw > w * 0.8) {
    size = (size * w * 0.8) / mw;
    ctx.font = `900 ${size}px ${UI_FONT}`;
  }
  ctx.fillText(head, w * 0.06, h - s * 0.13);
  ctx.restore();
  ctx.fillStyle = c[1] as string;
  ctx.fillRect(w * 0.06, h - s * 0.085, w * 0.12, s * 0.008);
  // barcode
  const r = rng(hashStr("barcode"));
  const bx = w - s * 0.2, by = h - s * 0.1;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(bx, by, s * 0.14, s * 0.07);
  ctx.fillStyle = "#2a2230";
  for (let x = bx + s * 0.008; x < bx + s * 0.13; x += s * 0.005) ctx.fillRect(x, by + s * 0.006, s * 0.0025 * (1 + Math.floor(r() * 2)), s * 0.058);
});
