/**
 * Wrong Door's picture: a corridor that goes on a little too long. Four doors,
 * none of which belongs in this building. Walk by dragging towards them (or
 * click a door): you go past them one by one, and the door you stand at is
 * open, showing what you are hearing: the party's lamps jump with the kick, the
 * violin's strings hum, the ice creaks light, the mouth says its vowels.
 */
import { alpha, blob, clamp, glow, grain, layer, mix, rng, rounded, shade, Spring, TAU, vignette, words } from "./kit";
import type { DeepFrame, MakeScene } from "./types";

const NAMES = ["the corridor", "next door to the party", "inside a violin", "under ice", "in somebody's mouth"];
const LIGHT = ["#e8d8a8", "#ff4fa0", "#ffb050", "#8fe0ff", "#ff6a6a"];

export const doorScene: MakeScene = (host) => {
  const speck = layer();
  let W = 1;
  let H = 1;
  let drag: { x0: number; y0: number; walk: number; moved: boolean } | null = null;
  const camera = new Spring(0, 40, 13);
  const open = [new Spring(), new Spring(), new Spring(), new Spring()];

  /** Depth z (≥ 0.3 in front of the eye) to screen scale. */
  const scale = (z: number) => 1 / (1 + z * 0.62);
  const centre = () => ({ x: W * 0.5, y: H * 0.45 });
  const project = (x: number, y: number, z: number): [number, number] => {
    const k = scale(z);
    const m = centre();
    return [m.x + x * W * 0.56 * k, m.y + y * H * 0.6 * k];
  };
  /** Door i (1..4) on alternate walls, in corridor depth. */
  const doorZ = (i: number) => i * 1.5;
  const side = (i: number) => (i % 2 ? -1 : 1);
  const camZ = () => camera.x * 1.5;

  const quad = (c: CanvasRenderingContext2D, pts: Array<[number, number]>, fill: string | CanvasGradient) => {
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  };

  /** The four points of a door's opening on its wall, at open depth. */
  const doorway = (i: number): Array<[number, number]> | null => {
    const z = doorZ(i) - camZ() + 0.6;
    const z0 = z - 0.42;
    const z1 = z + 0.42;
    if (z1 < -0.5) return null;
    const near = Math.max(-0.55, z0);
    const s = side(i);
    return [project(s, -0.55, near), project(s, -0.55, z1), project(s, 1, z1), project(s, 1, near)];
  };

  /** What is behind (or on) each door, drawn inside a unit box. */
  const inside = (c: CanvasRenderingContext2D, i: number, w: number, h: number, f: DeepFrame, m: Float32Array | null, amount: number) => {
    const live = amount > 0.02 && m ? m : null;
    if (i === 1) {
      const kick = clamp((live?.[3] ?? 0) * 6);
      c.fillStyle = "#1a0620";
      c.fillRect(0, 0, w, h);
      const r = rng(31);
      for (let k = 0; k < 9; k++) glow(c, r() * w, r() * h * 0.7, w * (0.18 + kick * 0.25), ["#ff4fa0", "#7a5cff", "#ffd34f"][k % 3]!, 0.35 + kick * 0.6);
      // dancers, from the knees up
      c.fillStyle = "#12030f";
      for (let k = 0; k < 4; k++) {
        const x = w * (0.15 + k * 0.24);
        const bob = Math.sin(f.beat * Math.PI * 2 + k) * h * 0.03 * (0.3 + kick);
        blob(c, x, h * 0.58 + bob, w * 0.09, h * 0.07, k + 4, 0.1);
        c.fill();
        blob(c, x, h * 0.86 + bob, w * 0.14, h * 0.24, k + 14, 0.1);
        c.fill();
      }
    } else if (i === 2) {
      const g = c.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, "#c8742c");
      g.addColorStop(0.5, "#7a3a12");
      g.addColorStop(1, "#2a1204");
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "rgba(40,15,2,0.5)";
      for (let k = 0; k < 26; k++) {
        c.beginPath();
        c.moveTo((k / 26) * w, 0);
        c.bezierCurveTo((k / 26) * w + 6, h * 0.3, (k / 26) * w - 8, h * 0.7, (k / 26) * w + 3, h);
        c.stroke();
      }
      // the f-hole, from the wrong side
      glow(c, w * 0.5, h * 0.5, w * 0.6, "#ffe0a0", 0.45 + clamp((live?.[1] ?? 0) * 5) * 0.4);
      c.strokeStyle = "#ffe8b8";
      c.lineWidth = Math.max(2, w * 0.07);
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(w * 0.62, h * 0.18);
      c.bezierCurveTo(w * 0.3, h * 0.24, w * 0.7, h * 0.72, w * 0.38, h * 0.8);
      c.stroke();
      c.lineWidth = 1.2;
      for (let k = 0; k < 4; k++) {
        const x = w * (0.2 + k * 0.2);
        c.strokeStyle = "rgba(255,245,220,0.8)";
        c.beginPath();
        c.moveTo(x, 0);
        c.quadraticCurveTo(x + Math.sin(f.t * (38 + k * 7)) * clamp((live?.[1] ?? 0) * 6) * w * 0.07, h / 2, x, h);
        c.stroke();
      }
    } else if (i === 3) {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#d8f6ff");
      g.addColorStop(0.3, "#4aa0c8");
      g.addColorStop(1, "#041428");
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      const r = rng(77);
      c.strokeStyle = "rgba(235,255,255,0.75)";
      for (let k = 0; k < 7; k++) {
        let x = r() * w;
        let y = r() * h * 0.25;
        c.lineWidth = 0.6 + r();
        c.beginPath();
        c.moveTo(x, y);
        for (let j = 0; j < 5; j++) {
          x += (r() - 0.5) * w * 0.3;
          y += r() * h * 0.09;
          c.lineTo(x, y);
        }
        c.stroke();
      }
      for (let k = 0; k < 14; k++) {
        const y = h - ((f.t * (8 + (k % 5) * 6) + k * 37) % h);
        c.strokeStyle = "rgba(220,250,255,0.55)";
        c.lineWidth = 1;
        c.beginPath();
        c.arc(w * ((k * 0.618) % 1) + Math.sin(f.t + k) * 4, y, 1.5 + (k % 3) + clamp((live?.[1] ?? 0) * 8), 0, TAU);
        c.stroke();
      }
      glow(c, w * 0.6, 0, w, "#ffffff", 0.4 + clamp((live?.[1] ?? 0) * 6) * 0.4);
    } else {
      const vowel = clamp(live?.[2] ?? 0.3);
      c.fillStyle = "#3a0408";
      c.fillRect(0, 0, w, h);
      glow(c, w * 0.5, h * 0.5, w * 0.7, "#c01830", 0.9);
      // the throat
      for (let k = 4; k >= 0; k--) {
        c.fillStyle = ["#1a0004", "#3c020a", "#5e0814", "#80101e", "#a01c2a"][k]!;
        blob(c, w * 0.5, h * 0.48, w * (0.1 + k * 0.08), h * (0.05 + k * 0.05) * (0.6 + vowel), k + 2, 0.05);
        c.fill();
      }
      const gapY = h * (0.14 + vowel * 0.2);
      c.fillStyle = "#e8e0d0";
      for (let k = 0; k < 6; k++) {
        const x = w * (0.1 + k * 0.14);
        const t = h * 0.09 * (k === 0 || k === 5 ? 0.7 : 1);
        for (const d of [-1, 1]) {
          c.beginPath();
          c.moveTo(x - w * 0.055, h * 0.48 + d * (gapY + t));
          c.quadraticCurveTo(x, h * 0.48 + d * (gapY - t * 0.5), x + w * 0.055, h * 0.48 + d * (gapY + t));
          c.fill();
        }
      }
      // the tongue
      c.fillStyle = "#c8485a";
      blob(c, w * 0.5, h * 0.48 + gapY + h * (0.1 - clamp((live?.[1] ?? 0) * 3) * 0.04), w * 0.34, h * 0.09, 8, 0.07, f.t * 2);
      c.fill();
      c.strokeStyle = "rgba(255,220,220,0.35)";
      c.beginPath();
      c.moveTo(w * 0.5, h * 0.48 + gapY + h * 0.03);
      c.lineTo(w * 0.5, h * 0.48 + gapY + h * 0.14);
      c.stroke();
    }
  };

  const hitDoor = (x: number, y: number): number => {
    for (let i = 1; i <= 4; i++) {
      const d = doorway(i);
      if (!d) continue;
      const xs = d.map((p) => p[0]);
      const ys = d.map((p) => p[1]);
      if (x >= Math.min(...xs) - 6 && x <= Math.max(...xs) + 6 && y >= Math.min(...ys) && y <= Math.max(...ys)) return i;
    }
    return 0;
  };

  return {
    draw(c, w, h, f) {
      W = w;
      H = h;
      const walk = host.get("door.walk");
      const m = f.meters();
      camera.step(walk, f.dt);
      const cam = camZ();
      const near = -0.6;
      const far = 8.2 - cam;
      c.fillStyle = "#07050a";
      c.fillRect(0, 0, W, H);
      // walls, floor, ceiling in slices, each a little darker
      const SLICE = 0.375;
      const first = Math.floor((cam + near) / SLICE) * SLICE;
      for (let z = first + Math.floor(far / SLICE + 2) * SLICE; z >= first; z -= SLICE) {
        const a = Math.max(near, z - cam);
        const b = Math.min(far, z - cam + SLICE);
        if (b <= a) continue;
        const dark = -clamp(a / 7) * 0.85;
        const odd = Math.round(z / SLICE) & 1;
        quad(c, [project(-1, -1, a), project(-1, -1, b), project(-1, 1, b), project(-1, 1, a)], shade(odd ? "#5a3448" : "#512e41", dark));
        quad(c, [project(1, -1, a), project(1, -1, b), project(1, 1, b), project(1, 1, a)], shade(odd ? "#4a2a3e" : "#422436", dark));
        quad(c, [project(-1, 0.42, a), project(-1, 0.42, b), project(-1, 1, b), project(-1, 1, a)], shade("#2a1a18", dark));
        quad(c, [project(1, 0.42, a), project(1, 0.42, b), project(1, 1, b), project(1, 1, a)], shade("#231614", dark));
        quad(c, [project(-1, -1, a), project(1, -1, a), project(1, -1, b), project(-1, -1, b)], shade("#241a22", dark));
        quad(c, [project(-1, 1, a), project(1, 1, a), project(1, 1, b), project(-1, 1, b)], shade(odd ? "#6a1626" : "#59101e", dark));
        // the runner's gold edge
        for (const s of [-0.55, 0.55]) quad(c, [project(s - 0.025, 1, a), project(s + 0.025, 1, a), project(s + 0.025, 1, b), project(s - 0.025, 1, b)], shade("#b8924a", dark));
        if (Math.round(z / SLICE) % 4 === 0) {
          const [lx, ly] = project(0, -0.92, a);
          const k = scale(a);
          glow(c, lx, ly, W * 0.22 * k, "#ffd890", 0.35 * (1 - clamp(a / 8)) * (0.85 + 0.15 * Math.sin(f.t * 11 + z)));
          c.fillStyle = "#ffeec0";
          c.beginPath();
          c.ellipse(lx, ly, 14 * k, 4 * k, 0, 0, TAU);
          c.fill();
        }
      }
      // the far end: one small window that never gets closer
      const [ex0, ey0] = project(-0.34, -0.5, far);
      const [ex1, ey1] = project(0.34, 0.6, far);
      c.fillStyle = "#04030a";
      c.fillRect(ex0, ey0, ex1 - ex0, ey1 - ey0);
      glow(c, (ex0 + ex1) / 2, (ey0 + ey1) / 2, (ex1 - ex0) * 0.8, "#8890c0", 0.25);

      for (let i = 4; i >= 1; i--) {
        const d = doorway(i);
        if (!d) continue;
        const weight = clamp(1 - Math.abs(walk - i));
        const swing = open[i - 1]!.step(clamp(1 - Math.abs(camera.x - i) * 1.3), f.dt);
        const [tl, tr, br, bl] = d as [[number, number], [number, number], [number, number], [number, number]];
        // light spilling on the floor from under it
        const s = side(i);
        const z = doorZ(i) - cam + 0.6;
        if (z > -0.3) {
          const [fx, fy] = project(s * 0.6, 1, Math.max(-0.4, z));
          glow(c, fx, fy, W * 0.24 * scale(Math.max(0, z)), LIGHT[i]!, 0.18 + swing * 0.4 + weight * 0.2);
        }
        // the door's frame
        c.lineJoin = "round";
        c.strokeStyle = "#1a0e10";
        c.lineWidth = Math.max(3, 12 * scale(Math.max(0, z)));
        c.beginPath();
        c.moveTo(bl[0], bl[1]);
        c.lineTo(tl[0], tl[1]);
        c.lineTo(tr[0], tr[1]);
        c.lineTo(br[0], br[1]);
        c.stroke();
        // what is behind it, sheared into the wall
        const top = (tl[1] + tr[1]) / 2;
        const bottom = (bl[1] + br[1]) / 2;
        const x0 = Math.min(tl[0], tr[0]);
        const width = Math.max(1, Math.abs(tr[0] - tl[0]));
        const height = Math.max(1, Math.max(bl[1], br[1]) - Math.min(tl[1], tr[1]));
        c.save();
        c.beginPath();
        d.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
        c.closePath();
        c.clip();
        c.translate(x0, Math.min(tl[1], tr[1]));
        inside(c, i, width, height, f, m, weight);
        c.restore();
        // the leaf, swinging in
        const hinge = s < 0 ? [tl, bl] : [tr, br];
        const free = s < 0 ? [tr, br] : [tl, bl];
        const leaf = (p: [number, number], q: [number, number]): [number, number] => [mix(q[0], p[0], swing * 0.82) + -s * swing * width * 0.45, mix(q[1], p[1], swing * 0.82)];
        const top2 = leaf(hinge[0]!, free[0]!);
        const bot2 = leaf(hinge[1]!, free[1]!);
        const wood = c.createLinearGradient(hinge[0]![0], 0, top2[0] + 1, 0);
        const paintColour = ["", "#7a1f56", "#8a4a1c", "#4a8aa8", "#a82a34"][i]!;
        wood.addColorStop(0, shade(paintColour, -0.45));
        wood.addColorStop(1, shade(paintColour, -clamp(z / 8) * 0.6));
        quad(c, [hinge[0]!, top2, bot2, hinge[1]!], wood);
        c.strokeStyle = alpha(LIGHT[i]!, 0.55);
        c.lineWidth = 1.2;
        c.stroke();
        const at = (u: number, v: number): [number, number] => [mix(mix(hinge[0]![0], top2[0], u), mix(hinge[1]![0], bot2[0], u), v), mix(mix(hinge[0]![1], top2[1], u), mix(hinge[1]![1], bot2[1], u), v)];
        for (const [v0, v1] of [[0.08, 0.44], [0.54, 0.92]] as const) {
          c.strokeStyle = "rgba(0,0,0,0.45)";
          c.lineWidth = 2;
          c.beginPath();
          [at(0.16, v0), at(0.84, v0), at(0.84, v1), at(0.16, v1)].forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
          c.closePath();
          c.stroke();
        }
        const [kx, ky] = at(0.82, 0.52);
        c.fillStyle = "#e0b860";
        c.beginPath();
        c.arc(kx, ky, Math.max(2, 6 * scale(Math.max(0, z))), 0, TAU);
        c.fill();
        // its plaque
        const px = (tl[0] + tr[0]) / 2;
        const py = top - Math.max(9, 20 * scale(Math.max(0, z)));
        if (py > 26 && bottom > 0 && z > -0.1 && z < 4) {
          c.font = "italic 11px ui-serif, Georgia, serif";
          const tw = c.measureText(NAMES[i]!).width + 14;
          const cx = clamp(px, tw / 2 + 4, W - tw / 2 - 4);
          c.fillStyle = weight > 0.5 ? "#f4dca0" : "rgba(214,180,110,0.75)";
          rounded(c, cx - tw / 2, py - 9, tw, 18, 3);
          c.fill();
          words(c, NAMES[i]!, cx, py, 11, "#241408");
        }
      }
      // the whole air of the room you are in
      const low = Math.min(3, Math.floor(walk));
      const t = walk - low;
      for (const [room, k] of [[low, 1 - t], [low + 1, t]] as const) if (room > 0 && k > 0.01) glow(c, W / 2, H / 2, Math.hypot(W, H) * 0.6, LIGHT[room]!, k * 0.13 * (0.7 + clamp((m?.[1] ?? 0) * 4)));
      c.drawImage(speck(W, H, c.getTransform().a, (g) => grain(g, W, H, 3, 0.09)), 0, 0, W, H);
      vignette(c, W, H, 0.65);
      const nearest = Math.round(walk);
      words(c, Math.abs(walk - nearest) < 0.15 ? (nearest ? `You are ${NAMES[nearest]}.` : "Pick a door. Not that one.") : "Walking.", W / 2, H * 0.075, Math.max(13, Math.min(19, W / 42)), "#f4e6d0");
    },

    pointer(kind, x, y) {
      if (kind === "down") {
        drag = { x0: x, y0: y, walk: host.get("door.walk"), moved: false };
        return true;
      }
      if (kind === "move" && drag) {
        if (Math.hypot(x - drag.x0, y - drag.y0) > 5) drag.moved = true;
        // pushing up the corridor walks into it
        if (drag.moved) host.set("door.walk", clamp(drag.walk + ((drag.y0 - y) / H) * 5, 0, 4));
        return true;
      }
      if (kind === "up" && drag) {
        if (!drag.moved) {
          const d = hitDoor(x, y);
          if (d) host.set("door.walk", d);
          else if (y > H * 0.8) host.set("door.walk", 0);
        }
        drag = null;
        return true;
      }
      return true;
    },

    key(key, down) {
      if (!down) return false;
      const walk = host.get("door.walk");
      if (key === "ArrowUp" || key === "ArrowRight") host.set("door.walk", clamp(walk + 0.25, 0, 4));
      else if (key === "ArrowDown" || key === "ArrowLeft") host.set("door.walk", clamp(walk - 0.25, 0, 4));
      else if (/^[0-4]$/.test(key)) host.set("door.walk", Number(key));
      else return false;
      return true;
    },

    say() {
      const walk = host.get("door.walk");
      const low = Math.min(3, Math.floor(walk));
      const t = walk - low;
      if (walk < 0.02) return "In the corridor: the song as it is.";
      if (t < 0.05 || t > 0.95) {
        const room = Math.round(walk);
        return [
          "",
          "Next door: almost everything above 350 Hz stays in the other room, and the thump comes through the wall.",
          "Inside a violin: the song shakes the box's own resonances and an open string hums along.",
          "Under ice: muffled and slowly bending, with glassy rings and a very long cold tail.",
          "In a mouth: three moving formants say a, o, e, u, one a beat, very close and wet.",
        ][room]!;
      }
      return `Between ${NAMES[low]} and ${NAMES[low + 1]}: you hear both, ${Math.round((1 - t) * 100)} to ${Math.round(t * 100)}.`;
    },
  };
};
