/**
 * Undertow's picture: a shore at night. Drag the edge of the sea away from you:
 * that is how many beats it goes out. Let go and it gathers; the wet sand it
 * uncovered shines, the wave stands up exactly as loud as the swell you hear,
 * and it breaks on the downbeat.
 */
import { alpha, blob, clamp, glow, grain, layer, mix, rng, shade, Spring, TAU, vignette, words } from "./kit";
import type { DeepFrame, MakeScene } from "./types";

export const undertowScene: MakeScene = (host) => {
  const sky = layer();
  let W = 1;
  let H = 1;
  let drag: { y0: number; beats: number; moved: boolean } | null = null;
  let foam = 0;
  let wasOut = false;
  const tide = new Spring(0, 22, 9);
  const horizon = () => H * 0.34;
  /** The shoreline at rest, and how far out `u` (0..1) takes it. */
  const shore = (u: number) => mix(H * 0.73, H * 0.45, u);
  const moon = () => ({ x: W * 0.76, y: H * 0.15, r: H * 0.065 });

  const paint = (c: CanvasRenderingContext2D) => {
    const g = c.createLinearGradient(0, 0, 0, horizon());
    g.addColorStop(0, "#060b1c");
    g.addColorStop(1, "#27405e");
    c.fillStyle = g;
    c.fillRect(0, 0, W, horizon() + 2);
    const r = rng(host.seed + 33);
    for (let i = 0; i < 110; i++) {
      c.fillStyle = alpha("#e8f0ff", r() * 0.8);
      c.fillRect(r() * W, r() * horizon() * 0.9, r() < 0.06 ? 2 : 1.1, 1.1);
    }
    const m = moon();
    glow(c, m.x, m.y, H * 0.3, "#cfe0ff", 0.3);
    c.fillStyle = "#eef2ff";
    c.beginPath();
    c.arc(m.x, m.y, m.r, 0, TAU);
    c.fill();
    c.fillStyle = "rgba(170,190,220,0.45)";
    for (let i = 0; i < 6; i++) {
      c.beginPath();
      c.arc(m.x + (r() - 0.5) * m.r * 1.3, m.y + (r() - 0.5) * m.r * 1.3, m.r * (0.08 + r() * 0.16), 0, TAU);
      c.fill();
    }
    // the headland and its one light
    c.fillStyle = "#0a1020";
    c.beginPath();
    c.moveTo(0, horizon());
    c.lineTo(0, H * 0.2);
    c.quadraticCurveTo(W * 0.08, H * 0.17, W * 0.13, H * 0.27);
    c.quadraticCurveTo(W * 0.2, H * 0.29, W * 0.3, horizon());
    c.fill();
    c.fillStyle = "#1a2236";
    c.fillRect(W * 0.075, H * 0.12, W * 0.012, H * 0.085);
  };

  const pull = (beats: number) => {
    host.set("undertow.beats", beats);
    host.fire("undertow!pull");
  };

  return {
    draw(c, w, h, f: DeepFrame) {
      W = w;
      H = h;
      c.fillStyle = "#000";
      c.fillRect(0, 0, W, H);
      c.drawImage(sky(w, h, c.getTransform().a, paint), 0, 0, w, h);
      const m = f.meters();
      const out = m?.[1] ?? 0;
      const level = m?.[2] ?? 0;
      const beats = Math.round(host.get("undertow.beats"));
      const far = (beats - 1) / 7;
      // out quickly, then held out while the wave stands up
      const u = tide.step(drag ? far * 0.85 + 0.15 : out > 0 ? clamp(0.3 + out * 2) * (0.35 + far * 0.65) * (1 - clamp((out - 0.8) * 5)) : 0, f.dt);
      if (wasOut && out === 0) foam = 1;
      wasOut = out > 0;
      foam = Math.max(0, foam - f.dt * 0.55);
      const swell = clamp(level * 7);
      const edge = shore(u) + Math.sin(f.t * 0.9) * H * 0.008 + foam * H * 0.14;
      const hz = horizon();
      const lamp = 0.35 + 0.65 * clamp(f.master * 3);
      glow(c, W * 0.081, H * 0.12, H * 0.09, "#ffd060", lamp * (0.6 + 0.4 * Math.sin(f.t * 1.6)));

      // sand, wet where the sea has just been
      const sand = c.createLinearGradient(0, hz, 0, H);
      sand.addColorStop(0, "#1c2438");
      sand.addColorStop(0.45, "#3a3440");
      sand.addColorStop(1, "#55463c");
      c.fillStyle = sand;
      c.fillRect(0, hz, W, H - hz);
      const wetTo = shore(0) + H * 0.03;
      const wet = c.createLinearGradient(0, edge, 0, wetTo);
      wet.addColorStop(0, "rgba(120,160,210,0.45)");
      wet.addColorStop(1, "rgba(60,80,120,0)");
      c.fillStyle = wet;
      if (wetTo > edge) c.fillRect(0, edge, W, wetTo - edge);
      // things the tide uncovers
      const r = rng(host.seed + 5);
      for (let i = 0; i < 46; i++) {
        const x = r() * W;
        const y = hz + H * 0.1 + r() * (H - hz - H * 0.12);
        const s = 2 + r() * 6 * ((y - hz) / (H - hz));
        const shown = y > edge ? 1 : 0;
        const kind = r();
        if (!shown) continue;
        c.fillStyle = kind < 0.6 ? alpha("#c8b8a0", 0.55) : kind < 0.85 ? alpha("#20202c", 0.8) : alpha("#e0a090", 0.8);
        if (kind < 0.85) {
          blob(c, x, y, s, s * 0.55, i + 3, 0.2);
          c.fill();
        } else {
          // a starfish
          c.beginPath();
          for (let k = 0; k < 10; k++) {
            const a = (k / 10) * TAU + i;
            const rr = k % 2 ? s * 0.5 : s * 1.7;
            c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.55);
          }
          c.fill();
        }
      }
      // a bottle with something in it, too far out to reach unless the sea goes
      const by = shore(0.45);
      if (by > edge) {
        c.save();
        c.translate(W * 0.63, by);
        c.rotate(-0.25);
        c.fillStyle = "rgba(110,200,170,0.6)";
        c.fillRect(-18, -6, 30, 12);
        c.fillRect(12, -3, 10, 6);
        c.fillStyle = "#efe4c8";
        c.fillRect(-12, -3, 18, 6);
        c.restore();
      }

      // the sea: bands to the horizon, then the wave at its edge
      const sea = c.createLinearGradient(0, hz, 0, edge);
      sea.addColorStop(0, "#1c3a58");
      sea.addColorStop(1, "#0c5a66");
      c.fillStyle = sea;
      c.beginPath();
      c.moveTo(0, hz);
      c.lineTo(W, hz);
      for (let x = W; x >= -20; x -= 20) c.lineTo(x, edge + Math.sin(x * 0.018 + f.t * 1.4) * 6 + Math.sin(x * 0.047 - f.t) * 3);
      c.fill();
      const mn = moon();
      for (let i = 0; i < 18; i++) {
        const y = hz + ((i + 0.5) / 18) * Math.max(1, edge - hz - 8);
        const spread = 6 + i * 4;
        c.strokeStyle = alpha("#dce8ff", 0.5 - i * 0.018 + swell * 0.3);
        c.lineWidth = 1 + i * 0.08;
        c.beginPath();
        const x = mn.x + Math.sin(f.t * 1.7 + i * 2.1) * spread * 0.6;
        c.moveTo(x - spread * (0.4 + 0.6 * Math.abs(Math.sin(i * 3 + f.t))), y);
        c.lineTo(x + spread * 0.6, y);
        c.stroke();
      }
      for (let i = 1; i < 6; i++) {
        const y = mix(hz, edge, (i / 6) ** 1.6);
        c.strokeStyle = "rgba(160,210,230,0.18)";
        c.beginPath();
        for (let x = 0; x <= W; x += 24) c.lineTo(x, y + Math.sin(x * 0.012 * (7 - i) + f.t * (0.5 + i * 0.2) + i) * i * 0.8);
        c.stroke();
      }
      // the wave stands as tall as the swell is loud
      if (swell > 0.02 && out > 0) {
        const tall = H * 0.26 * swell * clamp(0.3 + out);
        const crest = edge - tall;
        const g = c.createLinearGradient(0, crest, 0, edge);
        g.addColorStop(0, "#bfeee4");
        g.addColorStop(0.25, "#2a9a98");
        g.addColorStop(1, "#063848");
        c.fillStyle = g;
        c.beginPath();
        c.moveTo(0, edge);
        for (let x = 0; x <= W + 16; x += 16) c.lineTo(x, crest + Math.sin(x * 0.011 + f.t * 2) * tall * 0.18 + Math.sin(x * 0.037 - f.t * 3) * tall * 0.07);
        for (let x = W; x >= -20; x -= 20) c.lineTo(x, edge + Math.sin(x * 0.018 + f.t * 1.4) * 6);
        c.fill();
        c.fillStyle = "rgba(240,252,255,0.85)";
        for (let i = 0; i < 90 * out; i++) {
          const x = (i * 137.5 + f.t * 30) % W;
          c.beginPath();
          c.arc(x, crest + Math.sin(x * 0.011 + f.t * 2) * tall * 0.18 - ((i * 7) % 13) * out, 1 + (i % 3), 0, TAU);
          c.fill();
        }
      }
      // foam where it breaks
      c.strokeStyle = alpha("#f4fbff", 0.55 + foam * 0.4);
      c.lineWidth = 2 + foam * 5;
      c.beginPath();
      for (let x = 0; x <= W + 16; x += 14) c.lineTo(x, edge + Math.sin(x * 0.018 + f.t * 1.4) * 6 + Math.sin(x * 0.047 - f.t) * 3);
      c.stroke();
      if (foam > 0.02) {
        const q = rng(8);
        for (let i = 0; i < 160; i++) {
          c.fillStyle = alpha("#f4fbff", foam * q());
          c.beginPath();
          c.arc(q() * W, edge - q() * H * 0.2 * foam * (1 - foam) * 3 + q() * H * 0.05, 0.8 + q() * 3 * foam, 0, TAU);
          c.fill();
        }
      }
      // posts that count the beats out
      for (let i = 1; i <= 8; i++) {
        const y = shore((i - 1) / 7);
        const x = W * 0.09;
        const on = i <= beats;
        c.fillStyle = shade("#6a5240", on ? 0.1 : -0.4);
        c.fillRect(x - 3, y - 14, 6, 18);
        c.fillStyle = on ? "#ffd890" : "rgba(220,220,230,0.3)";
        c.fillRect(x - 3, y - 17, 6, 3);
        if (i === beats || i === 1 || i === 8) words(c, `${i}`, x - 16, y - 8, 12, "#f0e0c0");
      }
      c.drawImage(layerGrain(W, H, c.getTransform().a, (g2) => grain(g2, W, H, 44, 0.08)), 0, 0, W, H);
      vignette(c, W, H, 0.55);
      words(c, !f.playing ? "The sea is waiting for the song." : drag ? `${beats} ${beats === 1 ? "beat" : "beats"} out.` : out > 0 ? "Here it comes." : (m?.[0] ?? 0) < 1 ? "Listening for a downbeat." : "Drag the sea away from you.", W * 0.45, H * 0.1, Math.max(13, Math.min(19, W / 42)), "#e8f0ff");
    },

    pointer(kind, _x, y) {
      const inSea = y > horizon() - 10;
      if (kind === "down") {
        if (!inSea) return false;
        drag = { y0: y, beats: Math.round(host.get("undertow.beats")), moved: false };
        return true;
      }
      if (kind === "move" && drag) {
        if (Math.abs(y - drag.y0) > 5) drag.moved = true;
        if (drag.moved) {
          const next = clamp(Math.round(drag.beats + ((drag.y0 - y) / (H * 0.34)) * 7), 1, 8);
          if (next !== Math.round(host.get("undertow.beats"))) host.set("undertow.beats", next);
        }
        return true;
      }
      if (kind === "up" && drag) {
        pull(Math.round(host.get("undertow.beats")));
        drag = null;
        return true;
      }
      return inSea;
    },

    key(key, down) {
      if (!down) return false;
      const beats = Math.round(host.get("undertow.beats"));
      if (key === "ArrowUp") host.set("undertow.beats", Math.min(8, beats + 1));
      else if (key === "ArrowDown") host.set("undertow.beats", Math.max(1, beats - 1));
      else if (key === "Enter" || key === " ") pull(beats);
      else return false;
      return true;
    },

    say(f) {
      const m = f.meters();
      const beats = Math.round(host.get("undertow.beats"));
      if ((m?.[1] ?? 0) > 1e-4) return "The last downbeat, in a long room, played backwards: it arrives with the next one, and the music thins in front of it.";
      return `Untouched until you pull. Then ${beats === 8 ? "an" : "a"} ${beats}-beat swell, made from this song's own downbeat, ends exactly on a downbeat.`;
    },
  };
};

const layerGrain = layer();
