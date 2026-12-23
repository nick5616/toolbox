/**
 * Couples Therapy's picture: a consulting room. The parts wait on stools; drag
 * two onto the velvet couch. Each patient is made of felt in its part's colour,
 * swells and talks with its level, and leans away as it is made to give way.
 * Where they actually fight, the air between them crackles, band by band.
 * The talking stick is dragged to whoever should be heard; the cushion between
 * them is pulled apart for more room; the egg timer makes them take turns.
 */
import { alpha, blob, clamp, eye, fibres, fuzz, glow, grain, layer, lit, mix, near, rng, rounded, shade, shadow, Spring, TAU, vignette, words } from "./kit";
import type { DeepFrame, DeepPart, MakeScene } from "./types";

const BANDS = 10;

export const couplesScene: MakeScene = (host) => {
  const room = layer();
  let W = 1;
  let H = 1;
  let drag: { what: "part" | "stick" | "cushion"; part: number; x: number; y: number; from: number; value: number } | null = null;
  let hover = "";
  let chosen = 0;
  const lean = [new Spring(), new Spring()];
  const puff = [new Spring(), new Spring()];
  let flip = 0;
  /** What each seat has lately given up, dB: collisions are over in a blink. */
  const gave = [0, 0];

  const seat = (i: number) => ({ x: W * (i ? 0.66 : 0.34), y: H * 0.56 });
  const stool = (i: number, n: number) => ({ x: W * (0.5 + (i - (n - 1) / 2) * Math.min(0.12, 0.8 / Math.max(1, n))), y: H * 0.875 });
  const size = () => Math.min(W * 0.14, H * 0.2);
  const timer = () => ({ x: W * 0.9, y: H * 0.26 });
  const stickAt = () => {
    const s = host.get("couples.stick");
    return { x: W * (0.5 + s * 0.2), y: H * (0.25 + Math.abs(s) * 0.07) };
  };
  const cushion = () => ({ x: W * 0.5, y: H * 0.63, w: size() * (0.55 + 0.75 * host.get("couples.room")) });

  const paintRoom = (c: CanvasRenderingContext2D) => {
    const wall = c.createLinearGradient(0, 0, 0, H * 0.75);
    wall.addColorStop(0, "#1f2f2b");
    wall.addColorStop(1, "#2f463d");
    c.fillStyle = wall;
    c.fillRect(0, 0, W, H);
    // damask: the same tired flower, not quite straight
    const r = rng(host.seed + 9);
    for (let y = -20; y < H * 0.74; y += 46) {
      for (let x = ((y / 46) & 1) * 23; x < W + 30; x += 46) {
        c.save();
        c.translate(x + r() * 2, y + r() * 2);
        c.fillStyle = "rgba(214,190,140,0.075)";
        for (let k = 0; k < 6; k++) {
          c.rotate(TAU / 6);
          c.beginPath();
          c.ellipse(0, -9, 3.4, 8, 0, 0, TAU);
          c.fill();
        }
        c.beginPath();
        c.arc(0, 0, 3, 0, TAU);
        c.fill();
        c.restore();
      }
    }
    const floor = c.createLinearGradient(0, H * 0.74, 0, H);
    floor.addColorStop(0, "#3a2317");
    floor.addColorStop(1, "#170d09");
    c.fillStyle = floor;
    c.fillRect(0, H * 0.74, W, H * 0.26);
    fibres(c, 0, H * 0.74, W, H * 0.26, 4, "#c58a52", 70);
    c.fillStyle = "#120b08";
    c.fillRect(0, H * 0.735, W, 4);
    // a framed print of nothing in particular
    c.fillStyle = "#8a6a32";
    rounded(c, W * 0.075, H * 0.11, W * 0.12, H * 0.2, 3);
    c.fill();
    c.fillStyle = "#d9cdb0";
    c.fillRect(W * 0.085, H * 0.125, W * 0.1, H * 0.17);
    c.fillStyle = "#3d3a58";
    blob(c, W * 0.135, H * 0.21, W * 0.03, H * 0.045, 31, 0.3);
    c.fill();
    // the couch
    const x0 = W * 0.16;
    const x1 = W * 0.84;
    shadow(c, W * 0.5, H * 0.8, W * 0.42, H * 0.05, 0.7);
    const velvet = c.createLinearGradient(0, H * 0.36, 0, H * 0.78);
    velvet.addColorStop(0, "#8c2b33");
    velvet.addColorStop(0.55, "#6a1b27");
    velvet.addColorStop(1, "#340b14");
    c.fillStyle = velvet;
    rounded(c, x0 + 10, H * 0.37, x1 - x0 - 20, H * 0.3, 46);
    c.fill();
    for (const x of [x0 - 8, x1 - W * 0.07 + 8]) {
      rounded(c, x, H * 0.5, W * 0.07, H * 0.25, W * 0.035);
      c.fill();
    }
    rounded(c, x0, H * 0.6, x1 - x0, H * 0.15, 20);
    c.fill();
    // buttons and their creases
    for (let i = 1; i < 10; i++) {
      const x = x0 + ((x1 - x0) * i) / 10;
      const y = H * (0.45 + (i & 1) * 0.05);
      glow(c, x, y, 16, "#000000", 0.45);
      c.fillStyle = "#b8894a";
      c.beginPath();
      c.arc(x, y, 2.6, 0, TAU);
      c.fill();
    }
    c.strokeStyle = "rgba(255,190,170,0.18)";
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(x0 + 18, H * 0.615);
    c.lineTo(x1 - 18, H * 0.615);
    c.stroke();
    for (const x of [x0 + 24, x1 - 36]) {
      c.fillStyle = "#2a160c";
      rounded(c, x, H * 0.745, 12, H * 0.045, 4);
      c.fill();
    }
    grain(c, W, H, 17, 0.09);
    vignette(c, W, H, 0.62);
  };

  /** One patient: felt, two eyes, a mouth that only opens for its own sound. */
  const patient = (c: CanvasRenderingContext2D, part: DeepPart, x: number, y: number, s: number, f: DeepFrame, look: { x: number; y: number }, cut: number, muffled: number) => {
    const loud = clamp(part.level * 4);
    const tall = 1.05 + (part.role === "bass" ? -0.18 : part.role === "drums" ? -0.08 : 0.16);
    const wide = part.role === "bass" ? 1.18 : 0.92;
    const rx = s * 0.62 * wide * (1 - cut * 0.22) * (1 + loud * 0.04);
    const ry = s * 0.78 * tall * (1 - cut * 0.12) * (1 + loud * 0.09);
    const seed = 100 + part.index * 13;
    shadow(c, x, y + s * 0.72, rx * 1.2, s * 0.16, 0.55);
    // ears, or whatever these are
    c.fillStyle = lit(c, x, y - ry * 0.5, rx, part.color);
    if (part.role === "lead-vocal" || part.role === "music") {
      for (const d of [-1, 1]) {
        blob(c, x + d * rx * 0.55, y - ry * 0.55 - loud * 3, rx * 0.17, ry * 0.42, seed + d, 0.08);
        c.fill();
      }
    } else if (part.role === "drums") {
      for (let i = -2; i <= 2; i++) {
        c.beginPath();
        c.moveTo(x + i * rx * 0.28, y - ry * 0.55);
        c.lineTo(x + i * rx * 0.34, y - ry * (1.02 + loud * 0.3));
        c.lineWidth = 5;
        c.strokeStyle = shade(part.color, -0.3);
        c.lineCap = "round";
        c.stroke();
      }
    }
    c.fillStyle = lit(c, x, y - (s * 0.78 - ry) , Math.max(rx, ry), part.color);
    blob(c, x, y - (ry - s * 0.7), rx, ry, seed, 0.05 + loud * 0.025, f.t * 0.7);
    c.fill();
    const cy = y - (ry - s * 0.7);
    fuzz(c, x, cy, rx, ry, seed + 2, alpha(shade(part.color, 0.25), 0.7), 5, 190);
    // stitches down the front
    c.strokeStyle = alpha(shade(part.color, -0.7), 0.6);
    c.lineWidth = 1.2;
    c.setLineDash([4, 4]);
    c.beginPath();
    c.moveTo(x + rx * 0.1, cy + ry * 0.45);
    c.quadraticCurveTo(x - rx * 0.05, cy + ry * 0.7, x + rx * 0.02, cy + ry * 0.95);
    c.stroke();
    c.setLineDash([]);
    const er = s * 0.13;
    const blink = (f.beat + part.index * 2.7) % 11 < 0.18 ? 1 : 0;
    const lid = Math.max(blink, cut * 0.65, muffled);
    eye(c, x - rx * 0.32, cy - ry * 0.22, er, look.x, look.y, lid, "#3a2414", "#f2ecdd", shade(part.color, -0.25));
    eye(c, x + rx * 0.3, cy - ry * 0.25, er * 0.86, look.x, look.y, lid, "#3a2414", "#f2ecdd", shade(part.color, -0.25));
    // the mouth
    const open = clamp(part.level * 5) * (1 - muffled * 0.8);
    c.fillStyle = "#1a0508";
    c.beginPath();
    c.ellipse(x, cy + ry * 0.16, rx * 0.22 + open * rx * 0.06, 1.6 + open * ry * 0.19, 0, 0, TAU);
    c.fill();
    if (open > 0.25) {
      c.fillStyle = "#b0505a";
      c.beginPath();
      c.ellipse(x, cy + ry * 0.16 + open * ry * 0.11, rx * 0.13, open * ry * 0.07, 0, 0, TAU);
      c.fill();
    }
    return { cy, rx, ry };
  };

  const partAt = (x: number, y: number, f: DeepFrame): number => {
    const a = host.get("couples.a");
    const b = host.get("couples.b");
    for (const [i, who] of [a, b].entries()) if (who >= 0 && near(x, y, seat(i).x, seat(i).y - size() * 0.2, size() * 0.75)) return who;
    for (let i = 0; i < f.parts.length; i++) {
      const p = stool(i, f.parts.length);
      if (near(x, y, p.x, p.y, Math.max(18, size() * 0.36))) return f.parts[i]!.index;
    }
    return -1;
  };

  const sit = (part: number, where: 0 | 1 | -1) => {
    const a = host.get("couples.a");
    const b = host.get("couples.b");
    if (where === 0) {
      if (b === part) host.set("couples.b", a);
      host.set("couples.a", part);
    } else if (where === 1) {
      if (a === part) host.set("couples.a", b);
      host.set("couples.b", part);
    } else {
      if (a === part) host.set("couples.a", -1);
      if (b === part) host.set("couples.b", -1);
    }
    const seated = host.get("couples.a") >= 0 && host.get("couples.b") >= 0;
    if (seated && host.get("couples.room") === 0) host.set("couples.room", 0.6);
  };

  return {
    draw(c, w, h, f) {
      W = w;
      H = h;
      c.drawImage(room(w, h, c.getTransform().a, paintRoom), 0, 0, w, h);
      const who = [host.get("couples.a"), host.get("couples.b")];
      const m = who.map((i) => (i >= 0 ? f.meters(i) : null));
      const fight = Math.max(m[0]?.[1] ?? 0, m[1]?.[1] ?? 0);
      const s = size();
      const turns = host.get("couples.turns") >= 0.5;

      // a lamp that warms with the whole song
      const lx = W * 0.93;
      glow(c, lx, H * 0.5, W * 0.26, "#f2b463", 0.14 + clamp(f.master * 2) * 0.2);
      c.strokeStyle = "#5b4322";
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(lx, H * 0.52);
      c.lineTo(lx, H * 0.78);
      c.stroke();
      c.fillStyle = "#d99b4e";
      c.beginPath();
      c.moveTo(lx - W * 0.03, H * 0.43);
      c.lineTo(lx + W * 0.03, H * 0.43);
      c.lineTo(lx + W * 0.045, H * 0.54);
      c.lineTo(lx - W * 0.045, H * 0.54);
      c.fill();

      // the cushion between them: how much room
      const cu = cushion();
      const g = c.createLinearGradient(0, cu.y - s * 0.3, 0, cu.y + s * 0.3);
      g.addColorStop(0, "#d9a441");
      g.addColorStop(1, "#7b4f12");
      c.fillStyle = g;
      blob(c, cu.x, cu.y, cu.w * 0.3, s * 0.3, 77, 0.06);
      c.fill();
      fuzz(c, cu.x, cu.y, cu.w * 0.3, s * 0.3, 8, "rgba(255,220,140,0.5)", 4, 70);
      c.strokeStyle = "rgba(60,30,5,0.6)";
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(cu.x - cu.w * 0.25, cu.y);
      c.quadraticCurveTo(cu.x, cu.y - s * 0.12, cu.x + cu.w * 0.25, cu.y);
      c.stroke();

      for (const i of [0, 1] as const) {
        const at = seat(i);
        const part = f.parts.find((p) => p.index === who[i]);
        if (!part) {
          c.setLineDash([3, 6]);
          c.strokeStyle = "rgba(255,230,200,0.45)";
          c.lineWidth = 1.5;
          c.beginPath();
          c.ellipse(at.x, at.y + s * 0.1, s * 0.5, s * 0.55, 0, 0, TAU);
          c.stroke();
          c.setLineDash([]);
          words(c, i ? "and you" : "you", at.x, at.y + s * 0.1, 13, "rgba(255,235,205,0.75)");
          continue;
        }
        if (drag?.what === "part" && drag.part === part.index) continue;
        const cuts = m[i] ? Array.from(m[i]!.subarray(3 + BANDS, 3 + BANDS * 2)) : [];
        const deepest = cuts.reduce((a, v) => Math.max(a, v), 0);
        gave[i] = Math.max(deepest, gave[i]! - f.dt * 4);
        const cut = clamp(deepest / 11);
        const muffled = turns && m[i] && m[i]![2] === 0 ? 0.9 : 0;
        const away = lean[i]!.step((i ? 1 : -1) * (cut * s * 0.22 + host.get("couples.room") * s * 0.12), f.dt);
        const x = at.x + away;
        const look = who[1 - i]! >= 0 ? { x: seat(1 - i).x, y: seat(1 - i).y - s * (muffled ? -1 : 0.3) } : { x: W / 2, y: H };
        c.save();
        c.translate(x, at.y + s * 0.7);
        c.rotate(away * 0.0025);
        c.translate(-x, -(at.y + s * 0.7));
        const body = patient(c, part, x, at.y - puff[i]!.step(clamp(part.level * 3) * 4, f.dt), s, f, look, muffled ? 0.6 : cut, muffled);
        if (muffled) {
          // hand over mouth
          c.fillStyle = lit(c, x, body.cy + body.ry * 0.2, s * 0.3, shade(part.color, 0.1));
          blob(c, x, body.cy + body.ry * 0.18, s * 0.27, s * 0.13, 5, 0.1);
          c.fill();
        }
        c.restore();
        words(c, part.name, at.x, H * 0.705, 13, "#f7e8cf");
      }

      // where they fight, the air crackles; low bands low, high bands high
      if (m[0] && m[1] && fight > 0.02) {
        const r = rng(Math.floor(f.t * 24) + 3);
        for (let k = 0; k < BANDS; k++) {
          const cut = Math.max(m[0][3 + BANDS + k]!, m[1][3 + BANDS + k]!) / 14;
          if (cut < 0.05) continue;
          const y = H * 0.66 - (k / BANDS) * H * 0.4;
          const x0 = seat(0).x + s * 0.55;
          const x1 = seat(1).x - s * 0.55;
          c.strokeStyle = alpha(k % 2 ? "#fff1a8" : "#ffd36b", 0.35 + cut * 0.65);
          c.lineWidth = 0.8 + cut * 2.2;
          c.beginPath();
          c.moveTo(x0, y);
          for (let j = 1; j <= 8; j++) c.lineTo(mix(x0, x1, j / 8), y + (j === 8 ? 0 : (r() - 0.5) * (8 + cut * 22)));
          c.stroke();
          glow(c, mix(x0, x1, 0.5), y, 18 + cut * 30, "#ffcc55", cut * 0.45);
        }
      }

      // the talking stick
      const st = drag?.what === "stick" ? { x: drag.x, y: drag.y } : stickAt();
      c.save();
      c.translate(st.x, st.y);
      c.rotate(host.get("couples.stick") * 0.6 - 0.35);
      shadow(c, 4, 12, s * 0.5, 7, 0.4);
      const wood = c.createLinearGradient(0, -6, 0, 6);
      wood.addColorStop(0, "#c89a62");
      wood.addColorStop(1, "#5a3a1c");
      c.fillStyle = wood;
      rounded(c, -s * 0.55, -5, s * 1.1, 10, 5);
      c.fill();
      for (const [dx, col] of [[-0.34, "#d94a4a"], [-0.24, "#e8c14c"], [0.3, "#4aa3a0"]] as const) {
        c.fillStyle = col;
        c.fillRect(s * dx, -6, s * 0.06, 12);
      }
      // a feather, mandatory
      c.fillStyle = "#e9e2d0";
      c.beginPath();
      c.moveTo(s * 0.54, 0);
      c.quadraticCurveTo(s * 0.62, s * 0.3 + Math.sin(f.t * 2) * 3, s * 0.5, s * 0.46);
      c.quadraticCurveTo(s * 0.44, s * 0.22, s * 0.54, 0);
      c.fill();
      c.restore();

      // the egg timer
      const t = timer();
      flip += ((turns ? Math.PI : 0) - flip) * Math.min(1, f.dt * 8 || 1);
      c.save();
      c.translate(t.x, t.y);
      c.rotate(flip);
      c.fillStyle = "#8a6a32";
      c.fillRect(-15, -26, 30, 5);
      c.fillRect(-15, 21, 30, 5);
      c.strokeStyle = "rgba(220,240,240,0.7)";
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(-12, -21);
      c.bezierCurveTo(-12, -4, -2, -4, -2, 0);
      c.bezierCurveTo(-2, 4, -12, 4, -12, 21);
      c.lineTo(12, 21);
      c.bezierCurveTo(12, 4, 2, 4, 2, 0);
      c.bezierCurveTo(2, -4, 12, -4, 12, -21);
      c.stroke();
      const run = turns ? (((f.beat % 4) + 4) % 4) / 4 : 0.5;
      c.fillStyle = "#e8c170";
      c.beginPath();
      c.moveTo(-9 * (1 - run), -4 - 11 * (1 - run));
      c.lineTo(9 * (1 - run), -4 - 11 * (1 - run));
      c.lineTo(0, -2);
      c.fill();
      c.beginPath();
      c.moveTo(-11, 21);
      c.lineTo(11, 21);
      c.lineTo(0, 21 - 4 - 12 * run);
      c.fill();
      c.restore();
      words(c, turns ? "taking turns" : "both at once", t.x, t.y + 40, 11, "#e9d9b4");

      // the waiting room
      f.parts.forEach((p, i) => {
        const at = stool(i, f.parts.length);
        const seated = who.includes(p.index);
        const r = Math.max(12, size() * 0.26);
        shadow(c, at.x, at.y + r, r * 1.3, r * 0.3, 0.5);
        if (!seated && !(drag?.what === "part" && drag.part === p.index)) {
          c.fillStyle = lit(c, at.x, at.y, r, p.color);
          blob(c, at.x, at.y - clamp(p.level * 4) * 4, r, r * 1.05, 100 + p.index * 13, 0.07, f.t);
          c.fill();
          eye(c, at.x - r * 0.32, at.y - r * 0.2 - clamp(p.level * 4) * 4, r * 0.22, seat(0).x, seat(0).y, 0);
          eye(c, at.x + r * 0.3, at.y - r * 0.2 - clamp(p.level * 4) * 4, r * 0.19, seat(0).x, seat(0).y, 0);
        }
        if (chosen === i && hover === "keys") {
          c.strokeStyle = "#ffe08a";
          c.lineWidth = 2;
          c.beginPath();
          c.arc(at.x, at.y, r * 1.35, 0, TAU);
          c.stroke();
        }
        words(c, p.name, at.x, at.y + r + 11, 11, seated ? "rgba(255,230,200,0.35)" : "#e9d9b4");
      });

      if (drag?.what === "part") {
        const p = f.parts.find((q) => q.index === drag!.part);
        if (p) patient(c, p, drag.x, drag.y, s * 0.85, f, { x: drag.x, y: H }, 0, 0);
      }
      words(c, who[0]! < 0 || who[1]! < 0 ? "Sit two of them down." : fight > 0.25 ? "And how does that make you feel?" : "Go on.", W / 2, H * 0.08, Math.max(13, Math.min(20, W / 40)), "#f3e3c0");
    },

    pointer(kind, x, y, f) {
      const st = stickAt();
      const cu = cushion();
      const t = timer();
      const s = size();
      if (kind === "down") {
        hover = "";
        if (near(x, y, t.x, t.y, 30)) {
          host.set("couples.turns", host.get("couples.turns") >= 0.5 ? 0 : 1);
          return true;
        }
        if (Math.abs(x - st.x) < s * 0.65 && Math.abs(y - st.y) < 24) {
          drag = { what: "stick", part: -1, x, y, from: x, value: host.get("couples.stick") };
          return true;
        }
        const p = partAt(x, y, f);
        if (p >= 0) {
          drag = { what: "part", part: p, x, y, from: x, value: 0 };
          return true;
        }
        if (Math.abs(x - cu.x) < cu.w * 0.45 && Math.abs(y - cu.y) < s * 0.4) {
          drag = { what: "cushion", part: -1, x, y, from: x, value: host.get("couples.room") };
          return true;
        }
        return false;
      }
      if (kind === "move" && drag) {
        drag.x = x;
        drag.y = y;
        if (drag.what === "stick") host.set("couples.stick", clamp((x - W * 0.5) / (W * 0.2), -1, 1));
        if (drag.what === "cushion") {
          const away = Math.sign(drag.from - W * 0.5 || 1);
          host.set("couples.room", clamp(drag.value + ((x - drag.from) * away) / (W * 0.16)));
        }
        return true;
      }
      if (kind === "up" && drag) {
        if (drag.what === "part") {
          const to: 0 | 1 | -1 = y > H * 0.8 ? -1 : x < W * 0.5 ? 0 : 1;
          const moved = Math.hypot(x - drag.from, 0) > 6;
          // a tap on a stool sits them in the first free seat
          if (!moved && to === -1) {
            const a = host.get("couples.a");
            const b = host.get("couples.b");
            if (a === drag.part || b === drag.part) sit(drag.part, -1);
            else sit(drag.part, a < 0 ? 0 : 1);
          } else sit(drag.part, to);
        }
        drag = null;
        return true;
      }
      return partAt(x, y, f) >= 0 || near(x, y, t.x, t.y, 30) || near(x, y, st.x, st.y, s * 0.6) || near(x, y, cu.x, cu.y, s * 0.4);
    },

    key(key, down, f) {
      if (!down) return false;
      hover = "keys";
      const n = f.parts.length;
      if (!n) return false;
      if (key === "ArrowLeft") chosen = (chosen + n - 1) % n;
      else if (key === "ArrowRight") chosen = (chosen + 1) % n;
      else if (key === "Enter" || key === " ") {
        const p = f.parts[chosen]!.index;
        const a = host.get("couples.a");
        const b = host.get("couples.b");
        if (a === p || b === p) sit(p, -1);
        else sit(p, a < 0 ? 0 : 1);
      } else if (key === "ArrowUp") host.set("couples.room", clamp(host.get("couples.room") + 0.1));
      else if (key === "ArrowDown") host.set("couples.room", clamp(host.get("couples.room") - 0.1));
      else if (key === "[") host.set("couples.stick", clamp(host.get("couples.stick") - 0.25, -1, 1));
      else if (key === "]") host.set("couples.stick", clamp(host.get("couples.stick") + 0.25, -1, 1));
      else if (key === "t") host.set("couples.turns", host.get("couples.turns") >= 0.5 ? 0 : 1);
      else return false;
      return true;
    },

    say(f) {
      const a = f.parts.find((p) => p.index === host.get("couples.a"));
      const b = f.parts.find((p) => p.index === host.get("couples.b"));
      if (!a || !b) return "Nothing is changed until two parts are on the couch.";
      const turns = host.get("couples.turns") >= 0.5 ? " They also take a bar each." : "";
      const most = Math.max(gave[0]!, gave[1]!);
      if (most < 1) return `${a.name} and ${b.name} aren't in each other's way at the moment, so nothing is ducked.${turns}`;
      const who = gave[0]! > gave[1]! ? a : b;
      return `Where they collide, ${who.name} is giving up to ${most.toFixed(0)} dB, only in those bands, only while they do.${turns}`;
    },
  };
};
