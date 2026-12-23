/**
 * Spill's picture: a walnut table. On it a narrow glass tube tray, "one bar":
 * sixteen cups, the marbles sitting where the loud hits of the last bar were.
 * Flick the tray and it tips; the marbles drop and hop exactly as the sound
 * does (their heights are the device's own), and are all back in their cups on
 * the downbeat. Tilt the floor by its brass handle.
 */
import { alpha, clamp, fibres, glow, grain, layer, lit, rounded, shade, shadow, Spring, TAU, vignette, words } from "./kit";
import type { DeepFrame, MakeScene } from "./types";

const MARBLES = 10;
const GLASS = ["#e8503c", "#f09a30", "#e8d040", "#7ac050", "#30b09a", "#3a90d0", "#6a6ad0", "#a860c0", "#d85890", "#d8d8e0"];

export const spillScene: MakeScene = (host) => {
  const table = layer();
  let W = 1;
  let H = 1;
  let drag: { what: "tray" | "tilt"; x0: number; y0: number; value: number } | null = null;
  const tip = new Spring(0, 140, 12);
  const floor = new Spring(0, 90, 10);
  /** Each marble's place along the table, remembered while it rolls. */
  const roll = new Float32Array(MARBLES);
  const hist = new Float32Array(16);
  let step = -1;
  let wobble = 0;

  const tray = () => ({ x: W * 0.5, y: H * 0.3, w: W * 0.72, h: H * 0.12 });
  const handle = () => ({ x: W * (0.5 + host.get("spill.tilt") * 0.26), y: H * 0.91 });
  const cup = (i: number) => {
    const t = tray();
    return t.x - t.w / 2 + ((i + 0.5) * t.w) / 16;
  };

  const paint = (c: CanvasRenderingContext2D) => {
    const g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#5a321c");
    g.addColorStop(0.5, "#40210f");
    g.addColorStop(1, "#1e0e06");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    fibres(c, 0, 0, W, H, 13, "#140803", 260, 1.6);
    fibres(c, 0, 0, W, H, 14, "#c08a58", 90);
    // a ring somebody's mug left
    c.strokeStyle = "rgba(20,8,2,0.35)";
    c.lineWidth = 5;
    c.beginPath();
    c.ellipse(W * 0.88, H * 0.7, H * 0.09, H * 0.085, 0, 0.3, TAU);
    c.stroke();
    // the floor's level: a brass track with a bubble handle
    c.fillStyle = "#1a0d06";
    rounded(c, W * 0.22, H * 0.885, W * 0.56, H * 0.05, H * 0.025);
    c.fill();
    c.strokeStyle = "#a88a48";
    c.lineWidth = 1.5;
    c.stroke();
    for (let i = -4; i <= 4; i++) {
      c.fillStyle = "rgba(220,190,120,0.6)";
      c.fillRect(W * (0.5 + i * 0.065) - 0.5, H * 0.94, 1, i ? 5 : 10);
    }
    grain(c, W, H, 19, 0.09);
    vignette(c, W, H, 0.6);
  };

  const marble = (c: CanvasRenderingContext2D, x: number, y: number, r: number, i: number, turn: number, bright: number) => {
    const col = GLASS[i % GLASS.length]!;
    c.fillStyle = lit(c, x, y, r, col);
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fill();
    c.save();
    c.clip();
    c.translate(x, y);
    c.rotate(turn);
    c.strokeStyle = alpha("#ffffff", 0.55);
    c.lineWidth = r * 0.22;
    c.beginPath();
    c.moveTo(-r, -r * 0.2);
    c.bezierCurveTo(-r * 0.2, -r * 0.8, r * 0.2, r * 0.8, r, r * 0.2);
    c.stroke();
    c.restore();
    c.fillStyle = "rgba(255,255,255,0.9)";
    c.beginPath();
    c.ellipse(x - r * 0.33, y - r * 0.4, r * 0.24, r * 0.16, -0.6, 0, TAU);
    c.fill();
    if (bright > 0.05) glow(c, x, y, r * 3.2, col, bright * 0.8);
  };

  const knock = (hard: number) => {
    host.fire("spill!knock");
    wobble = hard;
  };

  return {
    draw(c, w, h, f) {
      W = w;
      H = h;
      c.drawImage(table(w, h, c.getTransform().a, paint), 0, 0, w, h);
      const m = f.meters();
      const progress = m?.[0] ?? 0;
      const spilling = progress > 0;
      const count = spilling ? Math.round(m![1]!) : 8;
      const tiltV = floor.step(host.get("spill.tilt"), f.dt);
      // while standing, remember how loud each sixteenth of the bar is
      const s = Math.floor(((((f.beat % 4) + 4) % 4) / 4) * 16);
      if (f.playing && !spilling) {
        if (s !== step) hist[s] = 0;
        hist[s] = Math.max(hist[s]!, f.master);
        step = s;
      }
      wobble = Math.max(0, wobble - f.dt * 1.4);
      const r = Math.min(W * 0.019, H * 0.042);
      const t = tray();
      const floorY = H * 0.77;

      // the light shifts with the tilt
      glow(c, W * (0.5 + tiltV * 0.3), H * 0.45, H * 0.9, "#ffd8a0", 0.13 + clamp(f.master * 2) * 0.1);

      // the floor the marbles fall to: a tray lip that leans
      c.save();
      c.translate(W / 2, floorY + r * 1.6);
      c.rotate(tiltV * 0.09);
      shadow(c, 0, 14, W * 0.42, H * 0.03, 0.5);
      const felt = c.createLinearGradient(0, -6, 0, 14);
      felt.addColorStop(0, "#2a5a48");
      felt.addColorStop(1, "#0e241c");
      c.fillStyle = felt;
      rounded(c, -W * 0.42, -2, W * 0.84, 15, 6);
      c.fill();
      c.fillStyle = "rgba(255,240,200,0.3)";
      c.fillRect(-W * 0.41, -2, W * 0.82, 1.5);
      c.restore();

      // the bar: a glass trough on two brass feet
      c.save();
      const angle = tip.step(spilling ? (progress < 0.85 ? 0.62 : 0) : drag?.what === "tray" ? 0.12 : 0, f.dt) + Math.sin(f.t * 40) * wobble * 0.05;
      c.translate(t.x - t.w / 2, t.y + t.h / 2);
      c.rotate(angle * 0.22);
      c.translate(-(t.x - t.w / 2), -(t.y + t.h / 2));
      shadow(c, t.x, t.y + t.h * 1.1, t.w * 0.55, t.h * 0.22, 0.4);
      const glass = c.createLinearGradient(0, t.y - t.h / 2, 0, t.y + t.h / 2);
      glass.addColorStop(0, "rgba(200,230,255,0.06)");
      glass.addColorStop(0.75, "rgba(200,230,255,0.14)");
      glass.addColorStop(1, "rgba(220,240,255,0.34)");
      c.fillStyle = glass;
      rounded(c, t.x - t.w / 2 - 8, t.y - t.h / 2, t.w + 16, t.h, t.h * 0.32);
      c.fill();
      c.strokeStyle = "rgba(230,245,255,0.55)";
      c.lineWidth = 1.5;
      c.stroke();
      for (let i = 0; i < 16; i++) {
        const x = cup(i);
        if (i) {
          c.fillStyle = i % 4 ? "rgba(200,170,110,0.35)" : "#c8a45c";
          c.fillRect(x - t.w / 32 - 1, t.y + (i % 4 ? t.h * 0.18 : -t.h * 0.12), 2, i % 4 ? t.h * 0.3 : t.h * 0.6);
        }
        if (!spilling && f.playing) glow(c, x, t.y + t.h * 0.25, t.w / 20, "#ffe0a0", clamp(hist[i]! * 2.5) * (i === s ? 0.9 : 0.25));
        words(c, i % 4 ? "" : `${i / 4 + 1}`, x, t.y + t.h * 0.72, 12, "rgba(240,215,160,0.8)");
      }
      c.fillStyle = "#c8a45c";
      for (const d of [-1, 1]) {
        rounded(c, t.x + d * t.w * 0.47 - 7, t.y + t.h * 0.46, 14, 14, 3);
        c.fill();
      }
      // at rest: the marbles sit in the cups of the loudest sixteenths
      const loudest = Array.from({ length: 16 }, (_, i) => i).sort((a, b) => hist[b]! - hist[a]!).slice(0, 8).sort((a, b) => a - b);
      if (!spilling) loudest.forEach((i, k) => marble(c, cup(i), t.y + t.h / 2 - r * 0.95 - (i === s ? clamp(f.master * 3) * r * 0.8 : 0), r, k, i, i === s ? 0.5 : 0));
      c.restore();

      if (spilling) {
        const gap = floorY - t.y - t.h;
        for (let k = 0; k < count; k++) {
          const height = m![4 + k]!;
          const flash = m![4 + MARBLES + k]!;
          // they spread as they fall, roll with the tilt, and go home at the end
          const home = cup(loudest[k % loudest.length] ?? k);
          const out = home + (k - count / 2) * r * 1.4 + Math.sin(progress * Math.PI) * tiltV * W * 0.17 + Math.sin(k * 2.4) * progress * r * 4;
          const back = clamp((progress - 0.82) / 0.18);
          const x = clamp(home + (out - home) * clamp(progress * 3) * (1 - back * back), r, W - r);
          const lift = t.y + t.h / 2 - r;
          const ground = floorY + tiltV * (x - W / 2) * 0.09 - r + r * 1.4;
          let y = ground - clamp(height) * gap * 0.85;
          y = y + (lift - y) * back * back;
          roll[k] = x / r;
          shadow(c, x, ground + r * 0.85, r * (1.4 - height * 0.6), r * 0.35, 0.5 * (1 - height * 0.6) * (1 - back));
          marble(c, x, y, r, k, roll[k]!, flash);
          if (flash > 0.6 && height < 0.12) {
            c.strokeStyle = alpha("#fff0c0", flash - 0.5);
            c.lineWidth = 1;
            c.beginPath();
            c.ellipse(x, ground + r * 0.8, r * (3 - flash * 2), r * (0.9 - flash * 0.5), 0, 0, TAU);
            c.stroke();
          }
        }
        // the run down to the downbeat
        c.strokeStyle = "#e8c878";
        c.lineWidth = 3;
        c.beginPath();
        c.arc(W * 0.92, H * 0.14, 16, -Math.PI / 2, -Math.PI / 2 + progress * TAU);
        c.stroke();
        words(c, "1", W * 0.92, H * 0.14, 15, "#ffe8b0");
      }
      const hd = handle();
      shadow(c, hd.x, hd.y + 8, 30, 7, 0.5);
      c.fillStyle = lit(c, hd.x, hd.y, 22, "#c8a45c");
      c.beginPath();
      c.ellipse(hd.x, hd.y, 24, H * 0.035, 0, 0, TAU);
      c.fill();
      c.fillStyle = alpha("#c8f0b0", 0.85);
      c.beginPath();
      c.ellipse(hd.x + tiltV * 8, hd.y, 7, H * 0.017, 0, 0, TAU);
      c.fill();
      words(c, "tilt the floor", W * 0.13, H * 0.91, 12, "#e0c890");
      // hard or soft floor: two swatches
      const bounce = host.get("spill.bounce");
      for (const [i, label] of (["soft", "hard"] as const).entries()) {
        const x = W * (0.84 + i * 0.09);
        const on = i ? bounce > 0.5 : bounce <= 0.5;
        c.fillStyle = shade(i ? "#8a94a0" : "#7a3048", on ? 0.15 : -0.45);
        rounded(c, x - 24, H * 0.91 - 12, 48, 24, i ? 3 : 12);
        c.fill();
        words(c, label, x, H * 0.91, 12, on ? "#fff4dc" : "rgba(255,240,215,0.55)");
      }
      words(c, spilling ? "Oh dear." : f.playing ? "One bar, standing. Knock it over." : "Press play, then knock it over.", W / 2, H * 0.09, Math.max(13, Math.min(19, W / 42)), "#f4e0c0");
    },

    pointer(kind, x, y) {
      const t = tray();
      const onTray = Math.abs(x - t.x) < t.w / 2 + 20 && Math.abs(y - t.y) < t.h * 1.1;
      const onTilt = y > H * 0.86 && x > W * 0.2 && x < W * 0.8;
      const onFloor = y > H * 0.86 && x > W * 0.8;
      if (kind === "down") {
        if (onTray) drag = { what: "tray", x0: x, y0: y, value: 0 };
        else if (onTilt) {
          drag = { what: "tilt", x0: x, y0: y, value: 0 };
          host.set("spill.tilt", clamp((x - W / 2) / (W * 0.26), -1, 1));
        } else if (onFloor) host.set("spill.bounce", x > W * 0.885 ? 0.9 : 0.2);
        else return false;
        return true;
      }
      if (kind === "move" && drag) {
        if (drag.what === "tilt") host.set("spill.tilt", clamp((x - W / 2) / (W * 0.26), -1, 1));
        return true;
      }
      if (kind === "up" && drag) {
        // a flick knocks harder than a tap
        if (drag.what === "tray") knock(clamp(0.5 + Math.hypot(x - drag.x0, y - drag.y0) / (H * 0.4)));
        drag = null;
        return true;
      }
      return onTray || onTilt || onFloor;
    },

    key(key, down) {
      if (!down) return false;
      if (key === "Enter" || key === " ") knock(1);
      else if (key === "ArrowLeft") host.set("spill.tilt", clamp(host.get("spill.tilt") - 0.2, -1, 1));
      else if (key === "ArrowRight") host.set("spill.tilt", clamp(host.get("spill.tilt") + 0.2, -1, 1));
      else if (key === "ArrowUp") host.set("spill.bounce", clamp(host.get("spill.bounce") + 0.15));
      else if (key === "ArrowDown") host.set("spill.bounce", clamp(host.get("spill.bounce") - 0.15));
      else return false;
      return true;
    },

    say(f: DeepFrame) {
      const m = f.meters();
      const tilt = host.get("spill.tilt");
      const bunch = Math.abs(tilt) < 0.1 ? "a level floor" : tilt < 0 ? "bounces bunching late" : "bounces bunching early";
      if (m && m[0]! > 0) return `${Math.round(m[1]!)} hits of the last bar are bouncing in place of the music and will all land on the downbeat (${bunch}).`;
      return `Untouched until knocked. Then the last bar's hits bounce until the next downbeat, ${bunch}.`;
    },
  };
};
