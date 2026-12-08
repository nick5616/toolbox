/** Playful frames: heart vignette, Y2K window, chrome bubble, sticker border, knit, pixel, sparkle border (SPEC §5.5). */
import { UI_FONT, alpha, circ, heart, hashStr, rng, rrect, shade, sparkle4, trace } from "../kit";
import { make, ring } from "./classic";

export const heartVignette = make("heart-vignette", "Heart vignette", "Cute", ["#ffc4dc", "#ff8fb8"], [0.04, 0.04, 0.04, 0.04], (ctx, w, h, c) => {
  const s = Math.min(w, h);
  const cx = w / 2, cy = h * 0.5;
  // heart-shaped window (even-odd over the full canvas)
  const hw = Math.min(w, h * 1.1) * 0.5;
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  trace(ctx, heart(cx, cy + hw * 0.02, hw * 0.88), false);
  const g = ctx.createRadialGradient(cx, cy, hw * 0.5, cx, cy, Math.max(w, h) * 0.75);
  g.addColorStop(0, c[0] as string);
  g.addColorStop(1, shade(c[1] as string, 0.1));
  ctx.fillStyle = g;
  ctx.fill("evenodd");
  // glowing edge of the heart
  ctx.save();
  ctx.shadowColor = alpha("#ffffff", 0.95);
  ctx.shadowBlur = s * 0.03;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = s * 0.012;
  trace(ctx, heart(cx, cy + hw * 0.02, hw * 0.88));
  ctx.stroke();
  ctx.restore();
  // little hearts and sparkles in the pink
  const r = rng(hashStr("heart-vignette"));
  for (let i = 0; i < 26; i++) {
    const x = r() * w, y = r() * h;
    const hd = Math.hypot((x - cx) / hw, (y - cy) / hw);
    if (hd < 1.06) continue;
    ctx.fillStyle = alpha(i % 3 ? "#ffffff" : (c[1] as string), 0.7 + r() * 0.25);
    trace(ctx, i % 2 ? heart(x, y, s * (0.012 + r() * 0.014)) : sparkle4(x, y, s * (0.014 + r() * 0.016)));
    ctx.fill();
  }
});

export const y2kWindow = make("y2k-window", "Y2K window", "Cute", ["#7cc8ff", "#e9e6f7", "#ff6fcf"], [0.1, 0.03, 0.03, 0.03], (ctx, w, h, c, text) => {
  const s = Math.min(w, h);
  const bar = s * 0.075, edge = s * 0.03, top = bar + edge * 0.6;
  ctx.fillStyle = c[1] as string;
  ring(ctx, w, h, top + 0, edge, edge, edge);
  ctx.fill("evenodd");
  // bevel
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.fillRect(0, 0, w, s * 0.004);
  ctx.fillRect(0, 0, s * 0.004, h);
  ctx.fillStyle = "rgba(90,80,120,0.5)";
  ctx.fillRect(0, h - s * 0.004, w, s * 0.004);
  ctx.fillRect(w - s * 0.004, 0, s * 0.004, h);
  // title bar
  const tg = ctx.createLinearGradient(0, edge * 0.3, 0, edge * 0.3 + bar);
  tg.addColorStop(0, shade(c[0] as string, 0.45));
  tg.addColorStop(0.5, c[0] as string);
  tg.addColorStop(1, shade(c[0] as string, -0.12));
  ctx.fillStyle = tg;
  ctx.beginPath();
  trace(ctx, rrect(edge * 0.4, edge * 0.3, w - edge * 0.8, bar, bar * 0.2));
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.fillRect(edge * 0.6, edge * 0.3 + 2, w - edge * 1.2, bar * 0.35);
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = "rgba(40,30,90,0.5)";
  ctx.shadowBlur = 2;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${bar * 0.5}px ${UI_FONT}`;
  ctx.fillText(text || "glam.exe", edge * 1.4 + bar, edge * 0.3 + bar / 2);
  ctx.shadowColor = "transparent";
  // little star icon
  ctx.fillStyle = "#fff6a8";
  trace(ctx, sparkle4(edge * 0.4 + bar * 0.55, edge * 0.3 + bar / 2, bar * 0.34, 0.3));
  ctx.fill();
  // window buttons
  const bs = bar * 0.62;
  ["#d9d4f2", "#d9d4f2", c[2] as string].forEach((col, i) => {
    const x = w - edge * 0.9 - (3 - i) * (bs + bar * 0.12);
    const y = edge * 0.3 + (bar - bs) / 2;
    ctx.fillStyle = col;
    ctx.beginPath();
    trace(ctx, rrect(x, y, bs, bs, bs * 0.22));
    ctx.fill();
    ctx.strokeStyle = "rgba(60,50,110,0.55)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = i === 2 ? "#ffffff" : "#5a4f8a";
    ctx.lineWidth = Math.max(1.5, bs * 0.1);
    ctx.beginPath();
    if (i === 0) {
      ctx.moveTo(x + bs * 0.28, y + bs * 0.7);
      ctx.lineTo(x + bs * 0.72, y + bs * 0.7);
    } else if (i === 1) {
      ctx.strokeRect(x + bs * 0.28, y + bs * 0.28, bs * 0.44, bs * 0.44);
    } else {
      ctx.moveTo(x + bs * 0.3, y + bs * 0.3);
      ctx.lineTo(x + bs * 0.7, y + bs * 0.7);
      ctx.moveTo(x + bs * 0.7, y + bs * 0.3);
      ctx.lineTo(x + bs * 0.3, y + bs * 0.7);
    }
    ctx.stroke();
  });
  // inset shadow around the photo
  ctx.strokeStyle = "rgba(90,80,120,0.55)";
  ctx.lineWidth = s * 0.004;
  ctx.strokeRect(edge, top, w - edge * 2, h - top - edge);
});

export const chromeBubble = make("chrome-bubble", "Chrome bubble", "Cute", ["#f3f1ff", "#b6a8ff"], [0.06, 0.06, 0.06, 0.06], (ctx, w, h, c) => {
  const s = Math.min(w, h);
  const t = s * 0.06;
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.3, c[1] as string);
  g.addColorStop(0.5, shade(c[1] as string, -0.3));
  g.addColorStop(0.7, c[0] as string);
  g.addColorStop(1, shade(c[1] as string, -0.15));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  trace(ctx, rrect(t, t, w - t * 2, h - t * 2, t * 1.6), false);
  ctx.fill("evenodd");
  // specular streaks
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.lineWidth = t * 0.16;
  ctx.beginPath();
  trace(ctx, rrect(t * 0.32, t * 0.32, w - t * 0.64, h - t * 0.64, t * 2));
  ctx.stroke();
  ctx.strokeStyle = "rgba(60,40,120,0.35)";
  ctx.lineWidth = t * 0.1;
  ctx.beginPath();
  trace(ctx, rrect(t * 0.9, t * 0.9, w - t * 1.8, h - t * 1.8, t * 1.3));
  ctx.stroke();
  // bubbles at the corners
  for (const [x, y, r] of [[t * 0.9, t * 0.9, t * 0.8], [w - t * 0.9, t * 0.9, t * 0.55], [t * 0.9, h - t * 0.9, t * 0.55], [w - t * 0.9, h - t * 0.9, t * 0.8]] as const) {
    const bg = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
    bg.addColorStop(0, "rgba(255,255,255,0.95)");
    bg.addColorStop(0.5, alpha(c[1] as string, 0.55));
    bg.addColorStop(1, alpha("#7a68d8", 0.85));
    ctx.fillStyle = bg;
    ctx.beginPath();
    trace(ctx, circ(x, y, r));
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.beginPath();
    ctx.ellipse(x - r * 0.3, y - r * 0.36, r * 0.28, r * 0.15, -0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#ffffff";
  for (const [x, y, r] of [[w * 0.5, t * 0.5, t * 0.22], [w * 0.28, h - t * 0.5, t * 0.16], [w * 0.74, h - t * 0.5, t * 0.2]] as const) {
    trace(ctx, sparkle4(x, y, r * 2, 0.22));
    ctx.fill();
  }
});

/**
 * The sticker border's art is the BACKGROUND: an opaque pastel pattern the pass lets show wherever the person
 * isn't (it adds the white die-cut outline itself from the parts map). Without a parts map the pass falls back to
 * a rounded photo card on this background.
 */
export const stickerBorder = make("sticker-border", "Sticker border", "Cute", ["#ffd1e8", "#cfe8ff", "#ffffff"], [0, 0, 0, 0], (ctx, w, h, c) => {
  const s = Math.min(w, h);
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, c[0] as string);
  g.addColorStop(1, c[1] as string);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const r = rng(hashStr("sticker-border"));
  const step = s * 0.09;
  for (let y = 0, row = 0; y < h + step; y += step * 0.86, row++) {
    for (let x = (row % 2) * step * 0.5; x < w + step; x += step) {
      const k = r();
      ctx.fillStyle = alpha(c[2] as string, 0.55);
      if (k < 0.6) {
        trace(ctx, circ(x, y, step * 0.1));
      } else if (k < 0.82) {
        trace(ctx, heart(x, y, step * 0.15));
      } else {
        trace(ctx, sparkle4(x, y, step * 0.2, 0.22));
      }
      ctx.fill();
    }
  }
});

export const knit = make("knit", "Knit border", "Cute", ["#ff8fa8", "#fff3e8"], [0.075, 0.075, 0.075, 0.075], (ctx, w, h, c) => {
  const s = Math.min(w, h);
  const t = s * 0.075;
  ctx.fillStyle = c[0] as string;
  ring(ctx, w, h, t, t, t, t);
  ctx.fill("evenodd");
  ctx.save();
  ring(ctx, w, h, t, t, t, t);
  ctx.clip("evenodd");
  const sw = t / 3.2; // stitch width
  // V stitches in two yarns: rows of Vs, with a snowflake-ish band in the middle of the border
  for (let y = -sw; y < h + sw; y += sw * 1.25) {
    for (let x = -sw; x < w + sw; x += sw) {
      const band = (Math.min(x, w - x, y, h - y) / t) % 1;
      const light = band > 0.38 && band < 0.62 && (Math.floor(x / sw) + Math.floor(y / (sw * 1.25))) % 2 === 0;
      const col = light ? (c[1] as string) : (c[0] as string);
      ctx.strokeStyle = shade(col, -0.2);
      ctx.lineWidth = sw * 0.34;
      ctx.beginPath();
      ctx.moveTo(x + sw * 0.1, y);
      ctx.lineTo(x + sw * 0.5, y + sw * 0.95);
      ctx.lineTo(x + sw * 0.9, y);
      ctx.stroke();
      ctx.strokeStyle = shade(col, 0.2);
      ctx.lineWidth = sw * 0.14;
      ctx.beginPath();
      ctx.moveTo(x + sw * 0.1, y + 0.5);
      ctx.lineTo(x + sw * 0.5, y + sw * 0.95);
      ctx.lineTo(x + sw * 0.9, y + 0.5);
      ctx.stroke();
    }
  }
  ctx.restore();
  // ribbed shadow where the knit meets the photo
  ctx.strokeStyle = "rgba(60,20,40,0.35)";
  ctx.lineWidth = s * 0.006;
  ctx.strokeRect(t, t, w - t * 2, h - t * 2);
});

export const pixel = make("pixel", "Pixel border", "Cute", ["#ff6fb5", "#7cd7ff", "#ffe66b"], [0.07, 0.07, 0.07, 0.07], (ctx, w, h, c) => {
  const s = Math.min(w, h);
  const px = Math.max(2, Math.round(s * 0.016));
  const t = px * 4;
  const fill = (x: number, y: number, col: string) => {
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(x), Math.round(y), px, px);
  };
  // a two-colour chequered strip of 4 pixels depth along each edge
  for (let x = 0; x < w; x += px) {
    for (let k = 0; k < 4; k++) {
      const col = k === 3 ? (c[2] as string) : (Math.floor(x / px) + k) % 2 ? (c[0] as string) : (c[1] as string);
      fill(x, k * px, col);
      fill(x, h - (k + 1) * px, col);
    }
  }
  for (let y = 4 * px; y < h - 4 * px; y += px) {
    for (let k = 0; k < 4; k++) {
      const col = k === 3 ? (c[2] as string) : (Math.floor(y / px) + k) % 2 ? (c[0] as string) : (c[1] as string);
      fill(k * px, y, col);
      fill(w - (k + 1) * px, y, col);
    }
  }
  // 8-bit hearts at the corners (a 7 × 6 bitmap)
  const bmp = ["0110110", "1111111", "1111111", "0111110", "0011100", "0001000"];
  const corner = (ox: number, oy: number, col: string) => {
    bmp.forEach((row, j) => row.split("").forEach((ch, i) => ch === "1" && fill(ox + i * px, oy + j * px, i < 2 && j < 2 ? "#ffffff" : col)));
  };
  corner(t + px, t + px, "#ff4f6d");
  corner(w - t - px * 8, t + px, "#ff4f6d");
  corner(t + px, h - t - px * 7, "#ff4f6d");
  corner(w - t - px * 8, h - t - px * 7, "#ff4f6d");
});

export const sparkleBorder = make("sparkle-border", "Sparkle border", "Cute", ["#ffd1f0", "#c6e6ff"], [0.06, 0.06, 0.06, 0.06], (ctx, w, h, c) => {
  const s = Math.min(w, h);
  const t = s * 0.06;
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, alpha(c[0] as string, 0.88));
  g.addColorStop(0.5, alpha("#ffffff", 0.82));
  g.addColorStop(1, alpha(c[1] as string, 0.88));
  ctx.fillStyle = g;
  ring(ctx, w, h, t, t, t, t, t * 0.9);
  ctx.fill("evenodd");
  ctx.strokeStyle = "rgba(255,255,255,0.95)";
  ctx.lineWidth = s * 0.005;
  ctx.beginPath();
  trace(ctx, rrect(t, t, w - t * 2, h - t * 2, t * 0.9));
  ctx.stroke();
  const r = rng(hashStr("sparkle-border"));
  for (let i = 0; i < 60; i++) {
    const side = Math.floor(r() * 4);
    const along = r();
    const off = r() * t * 0.9;
    const x = side === 0 ? along * w : side === 1 ? w - off : side === 2 ? along * w : off;
    const y = side === 0 ? off : side === 1 ? along * h : side === 2 ? h - off : along * h;
    ctx.fillStyle = i % 3 ? "#ffffff" : shade(c[0] as string, -0.15);
    trace(ctx, sparkle4(x, y, s * (0.008 + r() * 0.02), 0.2));
    ctx.fill();
  }
  ctx.save();
  ctx.shadowColor = "#ffffff";
  ctx.shadowBlur = s * 0.02;
  ctx.fillStyle = "#ffffff";
  for (const [x, y] of [[t * 0.6, t * 0.6], [w - t * 0.6, t * 0.6], [t * 0.6, h - t * 0.6], [w - t * 0.6, h - t * 0.6]] as const) {
    trace(ctx, sparkle4(x, y, s * 0.04, 0.2));
    ctx.fill();
  }
  ctx.restore();
});
