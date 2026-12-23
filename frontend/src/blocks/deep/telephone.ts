/**
 * Telephone's picture: eight strangers in a paper theatre, joined cup to cup by
 * one long string. The bar is a necklace of sixteen beads. Each stranger holds
 * it as they heard it, which is exactly what their generation plays: beads in
 * another's place take that colour, backwards ones turn over, retuned ones sit
 * high or low, lost ones are holes. Drop a part into the first cup; click a
 * stranger to listen to them.
 */
import { generations, SLICES, type Op } from "../dsp/telephone/plan";
import { alpha, blob, clamp, eye, glow, grain, layer, lit, near, rng, rounded, shade, shadow, Spring, TAU, vignette, words } from "./kit";
import type { DeepFrame, MakeScene } from "./types";

const BEAD = ["#e8603c", "#f0a23c", "#e9d15a", "#8fbf6a", "#4fae9e", "#4f8fc4", "#8a74c9", "#c96a9e"];
const WHO = ["#d9a58c", "#9fb89a", "#c9b06a", "#a99bc4", "#d98a7a", "#8fb4c0", "#c4a084", "#b0b88a"];

export const telephoneScene: MakeScene = (host) => {
  const gens = generations(host.seed);
  const stage = layer();
  let W = 1;
  let H = 1;
  let drag: { part: number; x: number; y: number; x0: number } | null = null;
  let hover = -1;
  const lean = Array.from({ length: 8 }, () => new Spring(0, 90, 9));

  /** Eight along the line, staggered so their necklaces have room. */
  const spot = (i: number) => ({ x: W * (0.15 + (i * 0.775) / 7), y: H * (i % 2 ? 0.49 : 0.39), r: Math.min(W * 0.041, H * 0.105) });
  const cup = () => ({ x: W * 0.045, y: H * 0.56 });
  const jar = (i: number, n: number) => ({ x: W * (0.5 + (i - (n - 1) / 2) * Math.min(0.11, 0.7 / n)), y: H * 0.885 });

  const paint = (c: CanvasRenderingContext2D) => {
    const sky = c.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#15213a");
    sky.addColorStop(0.65, "#34395a");
    sky.addColorStop(1, "#1a1420");
    c.fillStyle = sky;
    c.fillRect(0, 0, W, H);
    const r = rng(host.seed + 4);
    // three rows of cut-paper hills
    for (const [y0, col] of [[0.55, "#232a48"], [0.64, "#1d2038"], [0.74, "#18172b"]] as const) {
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(0, H);
      for (let x = 0; x <= W + 40; x += 40) c.lineTo(x, H * y0 + Math.sin(x * 0.012 + y0 * 30) * H * 0.04 + r() * 8);
      c.lineTo(W, H);
      c.fill();
    }
    for (let i = 0; i < 70; i++) {
      c.fillStyle = alpha("#f4ead0", 0.2 + r() * 0.6);
      c.fillRect(r() * W, r() * H * 0.4, 1.4, 1.4);
    }
    // curtains
    for (const side of [0, 1]) {
      c.fillStyle = "#4a1620";
      c.beginPath();
      const x = side ? W : 0;
      const d = side ? -1 : 1;
      c.moveTo(x, 0);
      c.quadraticCurveTo(x + d * W * 0.11, H * 0.1, x + d * W * 0.025, H * 0.42);
      c.lineTo(x, H * 0.46);
      c.fill();
    }
    c.fillStyle = "#4a1620";
    for (let x = 0; x < W; x += W / 14) {
      c.beginPath();
      c.ellipse(x + W / 28, 0, W / 26, H * 0.045, 0, 0, Math.PI);
      c.fill();
    }
    grain(c, W, H, 5, 0.1);
    vignette(c, W, H, 0.6);
  };

  const necklace = (c: CanvasRenderingContext2D, ops: readonly Op[], x: number, y: number, w: number, lit_: number, faded: boolean) => {
    const step = w / 8;
    for (let i = 0; i < SLICES; i++) {
      const op = ops[i]!;
      const bx = x - w / 2 + (i % 8) * step + step / 2;
      const by = y + Math.floor(i / 8) * step * 1.5 + Math.sin((i % 8) * 0.45) * 3 - op.degree * step * 0.3;
      const r = step * 0.42 * (op.kind === "stuttered" ? 0.75 : 1);
      // the colour is where the sound came from
      const colour = BEAD[Math.floor(op.src / 2)]!;
      const on = i === lit_;
      if (on) glow(c, bx, by, step * 1.8, "#fff4d0", 0.8);
      c.save();
      c.translate(bx, by);
      c.globalAlpha = faded ? 0.55 : 1;
      if (op.kind === "lost") {
        c.strokeStyle = "rgba(244,234,208,0.5)";
        c.lineWidth = 1;
        c.beginPath();
        c.arc(0, 0, r * 0.75, 0, TAU);
        c.stroke();
      } else {
        const soft = clamp(op.mumble / 9);
        c.fillStyle = lit(c, 0, 0, r, shade(colour, -soft * 0.35));
        if (op.kind === "backwards") {
          c.beginPath();
          c.moveTo(-r * 1.15, 0);
          c.lineTo(r * 0.7, -r * 0.95);
          c.lineTo(r * 0.7, r * 0.95);
          c.closePath();
          c.fill();
        } else if (op.kind === "stuttered") {
          for (const d of [-r * 0.9, 0, r * 0.9]) {
            c.beginPath();
            c.arc(d, 0, r * 0.55, 0, TAU);
            c.fill();
          }
        } else {
          blob(c, 0, 0, r * (1 + soft * 0.25), r * (on ? 1.3 : 1), i + op.src * 3, soft * 0.3);
          c.fill();
        }
        if (op.kind !== "kept") {
          c.strokeStyle = "#fff4d0";
          c.lineWidth = 0.8;
          c.stroke();
        }
      }
      c.restore();
    }
  };

  const stranger = (c: CanvasRenderingContext2D, i: number, x: number, y: number, r: number, f: DeepFrame, speaking: number, tilt: number) => {
    const col = WHO[i]!;
    c.save();
    c.translate(x, y);
    c.rotate(tilt);
    // shoulders, cut from paper
    c.fillStyle = shade(col, -0.55);
    c.beginPath();
    c.moveTo(-r * 1.2, r * 2);
    c.quadraticCurveTo(-r * 1.1, r * 0.8, 0, r * 0.8);
    c.quadraticCurveTo(r * 1.1, r * 0.8, r * 1.2, r * 2);
    c.fill();
    c.fillStyle = lit(c, 0, 0, r * 1.2, col);
    // eight heads, none alike
    const [rx, ry, lump] = [[0.82, 1.15, 0.04], [1.1, 0.85, 0.06], [0.7, 0.95, 0.02], [0.95, 1.05, 0.12], [1.2, 1.0, 0.03], [0.75, 1.25, 0.08], [1.0, 0.9, 0.16], [0.9, 0.9, 0.02]][i]!;
    blob(c, 0, 0, r * rx!, r * ry!, 200 + i, lump!);
    c.fill();
    // ears to hear badly with
    const ear = [0.22, 0.42, 0.15, 0.3, 0.2, 0.5, 0.25, 0.36][i]!;
    for (const d of [-1, 1]) {
      blob(c, d * r * rx! * 1.02, -r * 0.05, r * ear * 0.6, r * ear * (i === 2 ? 2 : 1), i * 7 + d, 0.1);
      c.fill();
    }
    // hair, hats and bald spots
    c.fillStyle = shade(col, -0.7);
    if (i === 0) rounded(c, -r * 0.5, -r * 1.75, r, r * 0.7, 3);
    else if (i === 2) blob(c, 0, -r * 1.0, r * 0.75, r * 0.35, 9, 0.25);
    else if (i === 3) blob(c, -r * 0.3, -r * 0.95, r * 0.8, r * 0.3, 4, 0.2);
    else if (i === 5) blob(c, 0, -r * 1.3, r * 0.3, r * 0.45, 2, 0.3);
    else if (i === 6) rounded(c, -r, -r * 0.95, r * 2, r * 0.22, 4);
    else blob(c, 0, -r * 0.9, r * 0.5, r * 0.12, i, 0.4);
    c.fill();
    const look = { x: i < 7 ? r * 4 : -r * 4, y: 0 };
    const blink = (f.t * 1.3 + i * 2.3) % 6 < 0.12 ? 1 : 0;
    const er = r * [0.2, 0.24, 0.14, 0.27, 0.17, 0.2, 0.3, 0.19][i]!;
    eye(c, -r * 0.33, -r * 0.2, er, look.x, look.y, blink || (speaking > 0 ? 0 : 0.35), "#2a1c10", "#f4eee0", shade(col, -0.2));
    eye(c, r * 0.36, -r * 0.24, er * 0.85, look.x, look.y, blink || (speaking > 0 ? 0 : 0.35), "#2a1c10", "#f4eee0", shade(col, -0.2));
    c.strokeStyle = shade(col, -0.45);
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(r * 0.02, -r * 0.08);
    c.quadraticCurveTo(r * (i % 2 ? 0.28 : -0.22), r * 0.3, 0, r * 0.3);
    c.stroke();
    c.fillStyle = "#2a0c10";
    c.beginPath();
    c.ellipse(r * 0.04, r * 0.58, r * (0.2 + (i % 3) * 0.07), 1.2 + clamp(speaking) * r * 0.26, (i - 4) * 0.04, 0, TAU);
    c.fill();
    c.restore();
  };

  const hit = (x: number, y: number): number => {
    for (let i = 0; i < 8; i++) {
      const s = spot(i);
      if (Math.abs(x - s.x) < s.r * 1.3 && y > s.y - s.r * 1.6 && y < s.y + s.r * 3.4) return i;
    }
    return -1;
  };
  const listen = (gen: number) => {
    host.set("phone.chain", 0);
    host.set("phone.gen", host.get("phone.gen") === gen && !host.get("phone.chain") ? 0 : gen);
  };

  return {
    draw(c, w, h, f) {
      W = w;
      H = h;
      c.drawImage(stage(w, h, c.getTransform().a, paint), 0, 0, w, h);
      const who = host.get("phone.who");
      const part = f.parts.find((p) => p.index === who);
      const m = part ? f.meters(part.index) : null;
      const caught = m?.[0] ?? 0;
      const gen = m ? Math.round(m[1]!) : 0;
      const slice = m && caught >= 1 ? Math.round(m[2]!) : -1;
      const level = part?.level ?? 0;
      const selected = host.get("phone.gen");

      // the string, plucked by whatever is going down it
      const cu = cup();
      c.strokeStyle = "rgba(244,230,200,0.75)";
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(cu.x, cu.y);
      let px = cu.x;
      let py = cu.y;
      for (let i = 0; i < 8; i++) {
        const s = spot(i);
        const y = s.y + s.r * 0.75;
        const buzz = i < gen || gen === 0 ? Math.sin(f.t * 40 + i) * clamp(level * 4) * 4 : 0;
        c.quadraticCurveTo((px + s.x) / 2, (py + y) / 2 + H * 0.035 + buzz, s.x, y);
        px = s.x;
        py = y;
      }
      c.stroke();

      for (let i = 0; i < 8; i++) {
        const s = spot(i);
        const active = gen === i + 1;
        if (active) glow(c, s.x, s.y, s.r * 4, "#ffd98a", 0.45);
        const tilt = lean[i]!.step(active ? -0.16 : hover === i ? 0.08 : 0, f.dt);
        shadow(c, s.x, s.y + s.r * 2, s.r * 1.6, s.r * 0.35, 0.4);
        stranger(c, i, s.x, s.y - (active ? s.r * 0.18 : 0), s.r, f, active ? level * 5 : 0, tilt);
        // the cup at the ear
        c.fillStyle = "#b8bfc8";
        c.beginPath();
        c.moveTo(s.x - s.r * 1.05, s.y + s.r * 0.6);
        c.lineTo(s.x - s.r * 0.5, s.y + s.r * 0.75);
        c.lineTo(s.x - s.r * 0.6, s.y + s.r * 1.2);
        c.lineTo(s.x - s.r * 1.2, s.y + s.r * 1.0);
        c.closePath();
        c.fill();
        const nw = Math.min(W * 0.098, s.r * 2.6);
        necklace(c, gens[i + 1]!, s.x, s.y + s.r * 2.35, nw, active ? slice : -1, !active && selected !== i + 1);
        words(c, `${i + 1}`, s.x, s.y - s.r * 1.95, 13, active ? "#fff1c4" : "rgba(244,234,208,0.55)");
        if (selected === i + 1 && !host.get("phone.chain")) {
          c.strokeStyle = "#ffd98a";
          c.lineWidth = 1.5;
          c.setLineDash([3, 4]);
          rounded(c, s.x - nw / 2 - 4, s.y + s.r * 2.35 - 10, nw + 8, nw * 0.19 + 20, 6);
          c.stroke();
          c.setLineDash([]);
        }
      }
      // the first cup: the original
      shadow(c, cu.x, cu.y + 30, 34, 8, 0.5);
      c.fillStyle = lit(c, cu.x, cu.y, 30, part ? part.color : "#9aa0aa");
      c.beginPath();
      c.moveTo(cu.x - 24, cu.y - 24);
      c.lineTo(cu.x + 24, cu.y - 24);
      c.lineTo(cu.x + 17, cu.y + 26);
      c.lineTo(cu.x - 17, cu.y + 26);
      c.closePath();
      c.fill();
      c.fillStyle = "#1a1420";
      c.beginPath();
      c.ellipse(cu.x, cu.y - 24, 24, 7, 0, 0, TAU);
      c.fill();
      if (part && caught > 0 && caught < 1) {
        c.strokeStyle = "#ffd98a";
        c.lineWidth = 3;
        c.beginPath();
        c.arc(cu.x, cu.y, 34, -Math.PI / 2, -Math.PI / 2 + caught * TAU);
        c.stroke();
      }
      if (part) necklace(c, gens[0]!, Math.max(W * 0.075, cu.x + 20), cu.y + H * 0.11, Math.min(W * 0.1, 96), gen === 0 ? slice : -1, false);
      words(c, part ? (caught < 1 ? "listening" : part.name) : "a part here", Math.max(34, cu.x + 6), cu.y - 40, 12, "#f4ead0");

      // the parts, as jam jars waiting to be whispered
      f.parts.forEach((p, i) => {
        const j = jar(i, f.parts.length);
        if (drag?.part === p.index) return;
        c.fillStyle = alpha(p.color, p.index === who ? 0.25 : 0.85);
        rounded(c, j.x - 17, j.y - 13 - clamp(p.level * 4) * 4, 34, 28, 8);
        c.fill();
        c.fillStyle = "#c9b890";
        c.fillRect(j.x - 13, j.y - 18 - clamp(p.level * 4) * 4, 26, 6);
        words(c, p.name, j.x, j.y + 27, 11, "#f4ead0");
      });
      // in order
      const chain = host.get("phone.chain") >= 0.5;
      const b = { x: W * 0.9, y: H * 0.885 };
      c.fillStyle = chain ? "#ffd98a" : "rgba(244,234,208,0.18)";
      rounded(c, b.x - 46, b.y - 14, 92, 28, 14);
      c.fill();
      words(c, "pass it on", b.x, b.y, 13, chain ? "#2a1c10" : "#f4ead0");
      // hang up
      const hx = W * 0.075;
      words(c, "hang up", hx, H * 0.885, 12, "rgba(244,234,208,0.7)");

      if (drag) {
        const p = f.parts.find((q) => q.index === drag!.part);
        if (p) {
          c.fillStyle = p.color;
          rounded(c, drag.x - 17, drag.y - 14, 34, 28, 8);
          c.fill();
        }
      }
      words(c, !part ? "Whisper something to the first one." : caught < 1 ? "Wait for it…" : gen === 0 ? "That is what was said." : `Number ${gen} heard this.`, W / 2, H * 0.11, Math.max(13, Math.min(20, W / 40)), "#f7ecd0");
    },

    pointer(kind, x, y, f) {
      const cu = cup();
      const n = f.parts.length;
      let jarAt = -1;
      for (let i = 0; i < n; i++) if (near(x, y, jar(i, n).x, jar(i, n).y, 24)) jarAt = f.parts[i]!.index;
      const onChain = Math.abs(x - W * 0.9) < 46 && Math.abs(y - H * 0.885) < 16;
      const onHang = Math.abs(x - W * 0.075) < 34 && Math.abs(y - H * 0.885) < 14;
      if (kind === "down") {
        if (jarAt >= 0) drag = { part: jarAt, x, y, x0: x };
        else if (onChain) host.set("phone.chain", host.get("phone.chain") >= 0.5 ? 0 : 1);
        else if (onHang) host.fire("phone!redial");
        else if (near(x, y, cu.x, cu.y, 36)) host.set("phone.who", -1);
        else if (hit(x, y) >= 0) listen(hit(x, y) + 1);
        else return false;
        return true;
      }
      if (kind === "move" && drag) {
        drag.x = x;
        drag.y = y;
        return true;
      }
      if (kind === "up" && drag) {
        const tap = Math.abs(x - drag.x0) < 6 && jarAt === drag.part;
        if (tap || (x < W * 0.2 && y > H * 0.3)) {
          host.set("phone.who", drag.part);
          if (host.get("phone.gen") === 0 && !host.get("phone.chain")) host.set("phone.gen", 1);
        }
        drag = null;
        return true;
      }
      hover = hit(x, y);
      return hover >= 0 || jarAt >= 0 || onChain || onHang;
    },

    key(key, down, f) {
      if (!down) return false;
      const n = f.parts.length;
      if (key === "ArrowRight") listen(Math.min(8, Math.round(host.get("phone.gen")) + 1));
      else if (key === "ArrowLeft") {
        host.set("phone.chain", 0);
        host.set("phone.gen", Math.max(0, Math.round(host.get("phone.gen")) - 1));
      } else if ((key === "ArrowUp" || key === "ArrowDown") && n) {
        const at = f.parts.findIndex((p) => p.index === host.get("phone.who"));
        const next = f.parts[(at + (key === "ArrowUp" ? 1 : n - 1) + (at < 0 ? 1 : 0)) % n]!.index;
        host.set("phone.who", next);
        if (host.get("phone.gen") === 0) host.set("phone.gen", 1);
      } else if (key === "Enter" || key === " ") host.set("phone.chain", host.get("phone.chain") >= 0.5 ? 0 : 1);
      else if (key === "h") host.fire("phone!redial");
      else return false;
      return true;
    },

    say(f) {
      const part = f.parts.find((p) => p.index === host.get("phone.who"));
      if (!part) return "Untouched. Drop a part in the first cup and one bar of it will be caught.";
      const m = f.meters(part.index);
      if (!m || m[0]! < 1) return `Catching the next whole bar of ${part.name}.`;
      const gen = Math.round(m[1]!);
      if (!gen) return `The original ${part.name}, as it is. Click a stranger to hear their version.`;
      const changed = gens[gen]!.filter((o) => o.kind !== "kept").length;
      return `Listener ${gen}: ${changed} of 16 pieces of the bar from ${part.name} are misheard, all still in the chord. The caught bar loops until you hang up.`;
    },
  };
};

