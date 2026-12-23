/**
 * Skin Swap's picture: a tailor's cutting table by one lamp. In the middle
 * stands a figure of wire whose ribs are the body's own recent loudness. The
 * hides hang on a rail, one for every part, each printed with its own marks.
 * Drop a part on the figure to choose who wears; pull a hide onto it to dress
 * it; pull the hide off again to peel. Once dressed, the hide is stitched on in
 * patches that shuffle as the little pieces are taken from different places.
 */
import { alpha, blob, clamp, eye, fibres, glow, grain, layer, lit, mix, near, rng, rounded, shade, shadow, Spring, TAU, vignette, words } from "./kit";
import type { DeepFrame, DeepPart, MakeScene } from "./types";

const HIST = 26;

/** The marks on each hide: scales, stripes, dots, weave, depending on the part. */
function marks(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, part: DeepPart, seed: number): void {
  const r = rng(seed);
  c.save();
  c.clip();
  c.fillStyle = shade(part.color, -0.28);
  c.fillRect(x, y, w, h);
  c.strokeStyle = shade(part.color, 0.3);
  c.fillStyle = shade(part.color, 0.3);
  c.lineWidth = 1.2;
  if (part.role === "drums") {
    for (let yy = y; yy < y + h + 8; yy += 8)
      for (let xx = x + ((yy - y) % 16 ? 6 : 0); xx < x + w + 12; xx += 12) {
        c.beginPath();
        c.arc(xx, yy, 6, 0.1, Math.PI - 0.1);
        c.stroke();
      }
  } else if (part.role === "bass") {
    for (let i = -h; i < w + h; i += 13) {
      c.lineWidth = 3 + r() * 3;
      c.beginPath();
      c.moveTo(x + i, y);
      c.bezierCurveTo(x + i - h * 0.2, y + h * 0.3, x + i - h * 0.7, y + h * 0.6, x + i - h * 0.6, y + h);
      c.stroke();
    }
  } else if (part.role === "lead-vocal") {
    for (let i = 0; i < (w * h) / 130; i++) {
      c.beginPath();
      c.ellipse(x + r() * w, y + r() * h, 2 + r() * 3.5, 1.5 + r() * 2.5, r() * 3, 0, TAU);
      c.stroke();
    }
  } else {
    for (let i = 0; i < (w * h) / 40; i++) {
      const xx = x + r() * w;
      const yy = y + r() * h;
      c.beginPath();
      c.moveTo(xx, yy);
      c.lineTo(xx + 5, yy + (r() < 0.5 ? 5 : -5));
      c.stroke();
    }
  }
  c.restore();
}

export const skinScene: MakeScene = (host) => {
  const table = layer();
  let W = 1;
  let H = 1;
  let drag: { part: number; from: "rail" | "figure" | "stool"; x: number; y: number; x0: number; y0: number } | null = null;
  let chosen = 0;
  let keys = false;
  const ribs = new Float32Array(HIST);
  let since = 0;
  const swing = new Spring(0, 60, 5);

  const figure = () => ({ x: W * 0.5, y: H * 0.5, w: Math.min(W * 0.2, H * 0.3), h: H * 0.62 });
  const hide = (i: number, n: number) => ({ x: W * (0.73 + ((i % 2) * 0.13)), y: H * (0.17 + Math.floor(i / 2) * Math.min(0.24, 0.7 / Math.ceil(n / 2))), w: W * 0.11, h: Math.min(H * 0.19, (H * 0.6) / Math.ceil(n / 2)) });
  const stool = (i: number, n: number) => ({ x: W * (0.12 + (i % 2) * 0.12), y: H * (0.24 + Math.floor(i / 2) * Math.min(0.24, 0.7 / Math.ceil(n / 2))), r: Math.max(12, Math.min(W * 0.038, H * 0.075, (H * 0.3) / Math.ceil(n / 2))) });

  const paint = (c: CanvasRenderingContext2D) => {
    const g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#241a12");
    g.addColorStop(1, "#140e0a");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    fibres(c, 0, 0, W, H, 41, "#a8764a", 180, 1.3);
    // butcher paper, chalked
    c.save();
    c.translate(W / 2, H / 2);
    c.rotate(-0.015);
    c.fillStyle = "#c9b08a";
    shadow(c, 6, 12, W * 0.2, H * 0.46, 0.5);
    c.fillRect(-W * 0.17, -H * 0.46, W * 0.34, H * 0.93);
    c.strokeStyle = "rgba(255,250,235,0.55)";
    c.setLineDash([9, 6]);
    c.lineWidth = 1.4;
    const r = rng(host.seed + 2);
    for (let i = 0; i < 9; i++) {
      c.beginPath();
      c.moveTo((r() - 0.5) * W * 0.3, (r() - 0.5) * H * 0.85);
      c.quadraticCurveTo((r() - 0.5) * W * 0.3, (r() - 0.5) * H * 0.85, (r() - 0.5) * W * 0.3, (r() - 0.5) * H * 0.85);
      c.stroke();
    }
    c.setLineDash([]);
    c.restore();
    // shears
    c.save();
    c.translate(W * 0.28, H * 0.86);
    c.rotate(-0.4);
    c.strokeStyle = "#9aa0a8";
    c.lineWidth = 5;
    c.lineCap = "round";
    for (const d of [-1, 1]) {
      c.beginPath();
      c.moveTo(-8, d * 4);
      c.lineTo(W * 0.06, -d * 3);
      c.stroke();
      c.beginPath();
      c.ellipse(-18, d * 10, 11, 7, d * 0.5, 0, TAU);
      c.stroke();
    }
    c.restore();
    // the rail
    c.fillStyle = "#7a5a2e";
    rounded(c, W * 0.66, H * 0.06, W * 0.31, 6, 3);
    c.fill();
    grain(c, W, H, 23, 0.1);
    vignette(c, W, H, 0.7);
  };

  const hidePath = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number) => {
    const r = rng(seed);
    const j = () => (r() - 0.5) * w * 0.08;
    c.beginPath();
    c.moveTo(x - w * 0.3 + j(), y);
    c.quadraticCurveTo(x, y + h * 0.1, x + w * 0.3 + j(), y);
    c.lineTo(x + w * 0.52 + j(), y + h * 0.2);
    c.quadraticCurveTo(x + w * 0.28, y + h * 0.45, x + w * 0.46 + j(), y + h * 0.92);
    c.quadraticCurveTo(x + w * 0.2, y + h * 0.82, x + j(), y + h);
    c.quadraticCurveTo(x - w * 0.2, y + h * 0.82, x - w * 0.46 + j(), y + h * 0.93);
    c.quadraticCurveTo(x - w * 0.28, y + h * 0.45, x - w * 0.52 + j(), y + h * 0.2);
    c.closePath();
  };

  const bodyPath = (c: CanvasRenderingContext2D, fg: ReturnType<typeof figure>, loud: number) => {
    const { x, y, w, h } = fg;
    const top = y - h * 0.42;
    const half: Array<[number, number]> = [];
    for (let i = 0; i < HIST; i++) {
      const t = i / (HIST - 1);
      // a torso: shoulders, waist, hips
      const form = 0.34 + 0.2 * Math.exp(-((t - 0.14) ** 2) / 0.02) + 0.17 * Math.exp(-((t - 0.86) ** 2) / 0.04) - 0.04 * t;
      half.push([w * (form + ribs[i]! * 0.3 * (0.7 + loud * 0.3)), top + t * h * 0.66]);
    }
    c.beginPath();
    c.moveTo(x - w * 0.11, top - h * 0.04);
    for (const [dx, py] of half) c.lineTo(x - dx, py);
    for (let i = half.length - 1; i >= 0; i--) c.lineTo(x + half[i]![0], half[i]![1]);
    c.lineTo(x + w * 0.11, top - h * 0.04);
    c.closePath();
    return half;
  };

  const hit = (x: number, y: number, f: DeepFrame): { part: number; from: "rail" | "figure" | "stool" } | null => {
    const fg = figure();
    const n = f.parts.length;
    for (let i = 0; i < n; i++) {
      const s = stool(i, n);
      if (near(x, y, s.x, s.y, s.r * 1.3)) return { part: f.parts[i]!.index, from: "stool" };
      const d = hide(i, n);
      if (Math.abs(x - d.x) < d.w * 0.5 && y > d.y && y < d.y + d.h) return { part: f.parts[i]!.index, from: "rail" };
    }
    if (Math.abs(x - fg.x) < fg.w * 0.7 && y > fg.y - fg.h * 0.45 && y < fg.y + fg.h * 0.3 && host.get("skin.skin") >= 0) return { part: host.get("skin.skin"), from: "figure" };
    return null;
  };

  const dress = (skin: number) => {
    host.set("skin.skin", skin);
    if (skin >= 0 && host.get("skin.body") === skin) host.set("skin.body", -1);
  };
  const stand = (body: number) => {
    host.set("skin.body", body);
    if (body >= 0 && host.get("skin.skin") === body) host.set("skin.skin", -1);
  };

  return {
    draw(c, w, h, f) {
      W = w;
      H = h;
      c.drawImage(table(w, h, c.getTransform().a, paint), 0, 0, w, h);
      const bodyId = host.get("skin.body");
      const skinId = host.get("skin.skin");
      const body = f.parts.find((p) => p.index === bodyId);
      const skin = f.parts.find((p) => p.index === skinId);
      const m = body ? f.meters(body.index) : null;
      since += f.dt;
      while (since > 1 / 30) {
        since -= 1 / 30;
        ribs.copyWithin(1, 0);
        ribs[0] = clamp((body?.level ?? 0) * 3.5);
      }
      const fg = figure();
      const loud = clamp((body?.level ?? 0) * 4);
      glow(c, fg.x, H * 0.12, H * 0.9, "#ffd9a0", 0.2 + loud * 0.08);

      // the stand
      shadow(c, fg.x, H * 0.93, fg.w * 0.7, H * 0.035, 0.6);
      c.strokeStyle = "#4a3418";
      c.lineWidth = 7;
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(fg.x, fg.y + fg.h * 0.22);
      c.lineTo(fg.x, H * 0.9);
      c.moveTo(fg.x - fg.w * 0.42, H * 0.93);
      c.quadraticCurveTo(fg.x, H * 0.86, fg.x + fg.w * 0.42, H * 0.93);
      c.stroke();

      const learned = m?.[0] ?? 0;
      const worn = skin && body ? clamp(learned * 1.6) * host.get("skin.wet") : 0;
      // the wire frame: always there, ribs breathing with the body's loudness
      const half = bodyPath(c, fg, loud);
      c.fillStyle = "rgba(30,20,12,0.22)";
      c.fill();
      c.strokeStyle = "#3b2c1a";
      c.lineWidth = 2;
      c.stroke();
      c.save();
      c.clip();
      for (let i = 1; i < HIST; i += 2) {
        const [dx, y] = half[i]!;
        c.strokeStyle = alpha("#2e2212", 0.8);
        c.lineWidth = 1.4;
        c.beginPath();
        c.ellipse(fg.x, y, dx, dx * 0.14, 0, 0, Math.PI);
        c.stroke();
        if (body) {
          c.strokeStyle = alpha(body.color, 0.25 + ribs[i]! * 0.75);
          c.lineWidth = 2.5;
          c.stroke();
        }
      }
      for (const k of [-0.5, 0, 0.5]) {
        c.strokeStyle = "rgba(46,34,18,0.7)";
        c.beginPath();
        half.forEach(([dx, y], i) => (i ? c.lineTo(fg.x + dx * k * 1.4, y) : c.moveTo(fg.x + dx * k * 1.4, y)));
        c.stroke();
      }
      // the other's skin, sewn on in patches
      if (skin && worn > 0.02 && !(drag?.from === "figure")) {
        const where = m![3]!;
        const tile = mix(fg.w * 0.19, fg.w * 0.62, host.get("skin.pieces"));
        const shuffle = Math.floor(where * 97);
        const top = fg.y - fg.h * 0.46;
        let k = 0;
        for (let y = top; y < top + fg.h * 0.72; y += tile * 0.8) {
          for (let x = fg.x - fg.w; x < fg.x + fg.w; x += tile) {
            const r = rng(host.seed + k * 7 + ((k + shuffle) % 11));
            const show = rng(host.seed + k * 31)() < worn * 1.05;
            k++;
            if (!show) continue;
            c.save();
            c.translate(x + tile / 2, y + tile * 0.4);
            c.rotate((r() - 0.5) * 0.5);
            rounded(c, -tile * 0.56, -tile * 0.48, tile * 1.12, tile * 0.96, tile * 0.18);
            marks(c, -tile, -tile, tile * 2, tile * 2, skin, 50 + ((k + shuffle) % 13));
            rounded(c, -tile * 0.56, -tile * 0.48, tile * 1.12, tile * 0.96, tile * 0.18);
            c.setLineDash([3, 3]);
            c.strokeStyle = "rgba(250,235,200,0.75)";
            c.lineWidth = 1;
            c.stroke();
            c.restore();
          }
        }
        // the light still comes from above
        const shadeG = c.createLinearGradient(fg.x - fg.w * 0.7, 0, fg.x + fg.w * 0.7, 0);
        shadeG.addColorStop(0, "rgba(0,0,0,0.45)");
        shadeG.addColorStop(0.35, "rgba(255,230,190,0.12)");
        shadeG.addColorStop(1, "rgba(0,0,0,0.6)");
        c.fillStyle = shadeG;
        c.fillRect(fg.x - fg.w, top, fg.w * 2, fg.h);
      }
      c.restore();
      // a head: a wooden knob, unless dressed, when it opens one eye
      const hy = fg.y - fg.h * 0.49;
      c.fillStyle = lit(c, fg.x, hy, fg.w * 0.17, skin && worn > 0.5 ? shade(skin.color, -0.25) : "#8a6330");
      c.beginPath();
      c.ellipse(fg.x, hy, fg.w * 0.15, fg.w * 0.19, Math.sin(f.t * 0.7) * 0.05 * loud, 0, TAU);
      c.fill();
      if (skin && worn > 0.5) eye(c, fg.x, hy, fg.w * 0.06, W, H * 0.3, loud > 0.15 ? 0 : 0.85, "#20140a", "#efe6d0", shade(skin.color, -0.45));
      // where the pieces are coming from: a thread to the donor's hide
      if (skin && body && m && m[2]! > 0.005) {
        const d = hide(f.parts.indexOf(skin), f.parts.length);
        c.strokeStyle = alpha("#f4e2b0", 0.35 + clamp(m[2]! * 5) * 0.55);
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(d.x - d.w * 0.4, d.y + d.h * (0.2 + m[3]! * 0.7));
        c.quadraticCurveTo(mix(d.x, fg.x, 0.5), H * 0.95, fg.x + fg.w * 0.3, fg.y);
        c.stroke();
      }

      // hides on the rail
      swing.step((f.beat % 2 < 1 ? 1 : -1) * clamp(f.master * 3) * 0.05, f.dt);
      f.parts.forEach((p, i) => {
        const d = hide(i, f.parts.length);
        const taken = p.index === skinId;
        c.strokeStyle = "#b8955a";
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(d.x, d.y - 9);
        c.lineTo(d.x, d.y + 3);
        c.stroke();
        c.save();
        c.translate(d.x, d.y);
        c.rotate(swing.x * (1 + (i % 3) * 0.4) + clamp(p.level * 4) * 0.04 * Math.sin(f.t * 9 + i));
        hidePath(c, 0, 0, d.w, d.h, 60 + p.index);
        if (taken || (drag?.from === "rail" && drag.part === p.index)) {
          c.setLineDash([4, 5]);
          c.strokeStyle = alpha(p.color, 0.6);
          c.stroke();
          c.setLineDash([]);
        } else {
          marks(c, -d.w, 0, d.w * 2, d.h, p, 70 + p.index);
          hidePath(c, 0, 0, d.w, d.h, 60 + p.index);
          c.strokeStyle = shade(p.color, 0.45);
          c.lineWidth = 1.2;
          c.stroke();
          glow(c, 0, d.h * 0.45, d.w * 0.7, "#ffffff", clamp(p.level * 3) * 0.25);
        }
        c.restore();
        words(c, p.name, d.x, d.y + d.h + 9, 11, "#f1dfb8");
      });
      // the bodies waiting, as wire reels in each part's thread
      f.parts.forEach((p, i) => {
        const s = stool(i, f.parts.length);
        const on = p.index === bodyId;
        shadow(c, s.x, s.y + s.r, s.r * 1.3, s.r * 0.35, 0.5);
        c.fillStyle = lit(c, s.x, s.y, s.r, "#8a6330");
        rounded(c, s.x - s.r, s.y - s.r * 0.9, s.r * 2, s.r * 0.3, 3);
        c.fill();
        rounded(c, s.x - s.r, s.y + s.r * 0.6, s.r * 2, s.r * 0.3, 3);
        c.fill();
        if (!on) {
          c.fillStyle = lit(c, s.x, s.y, s.r, p.color);
          rounded(c, s.x - s.r * 0.78, s.y - s.r * 0.6, s.r * 1.56, s.r * 1.2, s.r * 0.3);
          c.fill();
          c.strokeStyle = shade(p.color, -0.45);
          c.lineWidth = 1;
          for (let k = -4; k <= 4; k++) {
            c.beginPath();
            c.moveTo(s.x - s.r * 0.78, s.y + k * s.r * 0.14);
            c.lineTo(s.x + s.r * 0.78, s.y + k * s.r * 0.14 + 3 + clamp(p.level * 4) * 3 * Math.sin(k + f.t * 20));
            c.stroke();
          }
        }
        if (keys && chosen === i) {
          c.strokeStyle = "#ffe08a";
          c.lineWidth = 2;
          blob(c, s.x, s.y, s.r * 1.4, s.r * 1.4, 3, 0.03);
          c.stroke();
        }
        words(c, p.name, s.x, s.y + s.r + 10, 11, on ? alpha("#f1dfb8", 0.4) : "#f1dfb8");
      });
      words(c, "bodies", W * 0.18, H * 0.075, 14, "#d8c090");
      words(c, "skins", W * 0.815, H * 0.025 + 4, 13, "#d8c090");

      if (drag) {
        const p = f.parts.find((q) => q.index === drag!.part);
        if (p) {
          if (drag.from === "stool") {
            c.fillStyle = lit(c, drag.x, drag.y, 22, p.color);
            rounded(c, drag.x - 18, drag.y - 14, 36, 28, 8);
            c.fill();
          } else {
            c.save();
            c.translate(drag.x, drag.y - 30);
            c.rotate(clamp((drag.x - drag.x0) / 600, -0.3, 0.3));
            hidePath(c, 0, 0, W * 0.11, H * 0.2, 60 + p.index);
            shadow(c, 8, 60, W * 0.06, H * 0.1, 0.4);
            hidePath(c, 0, 0, W * 0.11, H * 0.2, 60 + p.index);
            marks(c, -W * 0.11, 0, W * 0.22, H * 0.2, p, 70 + p.index);
            c.restore();
          }
        }
      }
      const line = !body ? "Stand a body in the middle." : !skin ? `${body.name} is bare. Pull a skin over it.` : learned < 0.9 ? `Cutting pieces of ${skin.name}…` : `${body.name}, wearing ${skin.name}.`;
      words(c, line, fg.x, H * 0.045, Math.max(12, Math.min(17, W / 46)), "#3a2a14");
    },

    pointer(kind, x, y, f) {
      if (kind === "down") {
        keys = false;
        const got = hit(x, y, f);
        if (got) drag = { ...got, x, y, x0: x, y0: y };
        return !!got;
      }
      if (kind === "move" && drag) {
        drag.x = x;
        drag.y = y;
        return true;
      }
      if (kind === "up" && drag) {
        const fg = figure();
        const onFigure = Math.abs(x - fg.x) < fg.w * 1.1 && y > H * 0.04 && y < H * 0.95;
        const tap = Math.hypot(x - drag.x0, y - drag.y0) < 6;
        if (drag.from === "rail") {
          if (onFigure || tap) dress(drag.part);
        } else if (drag.from === "stool") {
          if (onFigure || tap) stand(drag.part);
        } else if (!onFigure) dress(-1);
        drag = null;
        return true;
      }
      return !!hit(x, y, f);
    },

    key(key, down, f) {
      if (!down || !f.parts.length) return false;
      keys = true;
      const n = f.parts.length;
      if (key === "ArrowUp" || key === "ArrowLeft") chosen = (chosen + n - 1) % n;
      else if (key === "ArrowDown" || key === "ArrowRight") chosen = (chosen + 1) % n;
      else if (key === "Enter" || key === " ") stand(f.parts[chosen]!.index);
      else if (key === "s") dress(f.parts[chosen]!.index);
      else if (key === "Delete" || key === "Backspace") dress(-1);
      else return false;
      return true;
    },

    say(f) {
      const body = f.parts.find((p) => p.index === host.get("skin.body"));
      const skin = f.parts.find((p) => p.index === host.get("skin.skin"));
      if (!body || !skin) return "Nothing is changed yet: it needs a body and a skin.";
      const m = f.meters(body.index);
      if (!f.playing || !m || m[0]! < 0.2) return `It has to hear ${skin.name} for a moment before there is anything to cut.`;
      const note = m[4]! > 0 ? ` on ${["C", "C sharp", "D", "E flat", "E", "F", "F sharp", "G", "A flat", "A", "B flat", "B"][Math.round(m[4]!) % 12]}` : "";
      return `${body.name} keeps its rhythm and tune${note}; every sound you hear is a sliver of ${skin.name}.`;
    },
  };
};
