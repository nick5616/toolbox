/**
 * The particle system (pure): `particlesFor` returns where every particle of one fx item is at motion phase `s`
 * (seconds of `f.integral("rate")`).
 *
 * Stateless by construction: each slot has a fixed phase inside its life; at time t it is at age (phase + t) mod life,
 * in cycle floor((phase + t) / life), and everything random about it comes from `rng(hash(seed, slot, cycle))`. So a
 * frame is a function of (payload, seed, s) only, a particle forgets everything after one life (≤ 8 s), and a still
 * (s = 0) is a pretty frozen moment of the same system with every slot at a different point of its life.
 *
 * Positions are 0..1 of the photo, x right, y down; sizes are half-sizes as fractions of the photo's WIDTH.
 */
import { cheeksIso, eyesIso, faceHeightIso, faceWidthIso, headCentreIso, mouthIso, type FaceGeo, type V2 } from "../../face/anchors";
import type { FxItem } from "../../types";
import { hashN, hsl, parseHex, rng } from "../kit";
import { shapeIndex } from "./shapes.glsl";
import { EMITTER_DENSITY, kindCfg, MAX_SLOTS, type Style } from "./kinds";

export interface Particle {
  x: number;
  y: number;
  /** Half size (photo-width fraction) and width/height multipliers. */
  size: number;
  sx: number;
  sy: number;
  rot: number;
  /** Index into PARTICLE_SHAPES. */
  shape: number;
  /** Linear colour. */
  r: number;
  g: number;
  b: number;
  a: number;
  style: Style;
  /** 1: shown only where the photo is bright (the highlights emitter). */
  gate: number;
}

const TAU = Math.PI * 2;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const srgbLin = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/** The size unit for particles not tied to a face: a typical face width as a fraction of the photo. */
export const SCREEN_UNIT = 0.28;

/** Slots for an item: kind count × amount × emitter density, capped. */
export function slotCount(item: FxItem): number {
  const cfg = kindCfg(item.kind);
  if (!cfg) return 0;
  return Math.max(0, Math.min(MAX_SLOTS, Math.round(cfg.count * item.amount * (EMITTER_DENSITY[item.emit] ?? 1))));
}

function hexLinear(hex: string): [number, number, number] {
  const c = parseHex(hex);
  return [srgbLin(c[0] / 255), srgbLin(c[1] / 255), srgbLin(c[2] / 255)];
}

export interface PlaceEnv {
  aspect: number;
  /** The look's/clip's seed (ctx.seed). */
  seed: number;
  /** The face this item is tied to (null for screen and highlights). */
  geo: FaceGeo | null;
  /** The face's number (0 = largest). */
  faceN: number;
  /** Index of the item in the look (seeds slots apart). */
  itemIndex: number;
}

/** Every particle of `item` at motion phase `s` (seconds). Empty for unknown kinds, no amount or a missing face. */
export function particlesFor(item: FxItem, env: PlaceEnv, s: number): Particle[] {
  const cfg = kindCfg(item.kind);
  if (!cfg) return [];
  const needsFace = item.emit !== "screen" && item.emit !== "highlights";
  if (needsFace && !env.geo) return [];
  const n = slotCount(item);
  const aspect = env.aspect;
  const geo = env.geo;
  const seed = hashN(item.seed ?? 0, env.faceN + 1, env.itemIndex, env.seed, hashN(...item.kind.split("").map((c) => c.charCodeAt(0))));
  const palette = (item.colors && item.colors.length > 0 ? item.colors : cfg.palette).map(hexLinear);
  const out: Particle[] = [];
  const u = Math.max(0, s) * Math.max(0, item.speed);
  const unit = geo ? Math.max(faceWidthIso(geo) / aspect * 1.4, 0.06) : SCREEN_UNIT;

  for (let i = 0; i < n; i++) {
    const r0 = rng(hashN(seed, i, 0x51ed));
    const phase = r0();
    const life = Math.min(8, lerp(cfg.life[0], cfg.life[1], r0()));
    const t = phase * life + u;
    const cycle = Math.floor(t / life);
    const age = t / life - cycle;
    const rc = rng(hashN(seed, i, cycle + 1000));

    // random draws in a fixed order
    const ra = rc(), rb = rc(), rcol = rc(), rshape = rc(), rsize = rc(), rrot = rc(), rph = rc(), rside = rc(), rdir = rc();

    const env0 = smooth(0, 0.14, age) * (1 - smooth(0.72, 1, age));
    let tw = 1;
    if (cfg.twinkle > 0) tw = 1 - cfg.twinkle + cfg.twinkle * (0.5 + 0.5 * Math.sin(TAU * (age * (1.5 + 2 * rph) + rph)));
    const alpha = lerp(cfg.alpha[0], cfg.alpha[1], rb);
    const a = alpha * env0 * (cfg.motion === "twinkle" ? 0.35 + 0.65 * tw : 1);

    let size = lerp(cfg.size[0], cfg.size[1], rsize) * item.size * unit * (cfg.twinkle > 0 && cfg.motion !== "twinkle" ? 0.75 + 0.25 * tw : 1);
    if (cfg.motion === "twinkle") size *= 0.55 + 0.45 * tw;
    let sx = 1, sy = 1;

    // base position (isotropic: x in photo heights) and drift
    let px = 0, py = 0;
    let heading = rrot * TAU * 0.25 - TAU * 0.125;
    let gate = 0;
    let beamLen = 0;

    const sway = cfg.sway * Math.sin(TAU * (age * 1.4 + rph));
    const travel = cfg.travel * age;

    switch (item.emit) {
      case "screen":
      case "highlights": {
        px = ra * aspect;
        py = rb;
        if (item.emit === "highlights") gate = 1;
        break;
      }
      case "around-head": {
        const g = geo as FaceGeo;
        const c = headCentreIso(g);
        const rx = 0.6 * faceWidthIso(g) * (0.85 + 0.45 * rb), ry = 0.7 * faceHeightIso(g) * (0.85 + 0.45 * rb);
        const orbit = cfg.motion === "twinkle" ? 0.12 * age * (rdir < 0.5 ? 1 : -1) : 0;
        const th = (ra + orbit) * TAU;
        px = c[0] + g.right[0] * rx * Math.cos(th) + g.up[0] * ry * Math.sin(th);
        py = c[1] + g.right[1] * rx * Math.cos(th) + g.up[1] * ry * Math.sin(th);
        break;
      }
      case "mouth": {
        const g = geo as FaceGeo;
        const m = mouthIso(g);
        // out along the face's forward direction (projected), fanning up and out; frontal faces fan upwards
        let dx = g.fwd[0] * 1.6 + g.up[0] * 0.5, dy = g.fwd[1] * 1.6 + g.up[1] * 0.5;
        const dl = Math.hypot(dx, dy) || 1;
        dx /= dl;
        dy /= dl;
        const spread = (ra - 0.5) * 1.1;
        const ca = Math.cos(spread), sa = Math.sin(spread);
        const ddx = dx * ca - dy * sa, ddy = dx * sa + dy * ca;
        const dist = age * 0.9 * faceHeightIso(g);
        px = m[0] + ddx * dist;
        py = m[1] + ddy * dist;
        size *= 0.55 + 0.95 * age;
        break;
      }
      case "eyes": {
        const g = geo as FaceGeo;
        const e = eyesIso(g)[rside < 0.5 ? 0 : 1];
        const rr = 0.3 * g.ipd * aspect * Math.sqrt(ra), th = rb * TAU;
        px = e[0] + Math.cos(th) * rr;
        py = e[1] + Math.sin(th) * rr;
        if (cfg.motion === "beam") {
          // beams leave the eye along the forward direction, angled outwards and down
          const outward: V2 = [rside < 0.5 ? -g.right[0] : g.right[0], rside < 0.5 ? -g.right[1] : g.right[1]];
          let dx = g.fwd[0] * 0.9 + outward[0] * 0.5 - g.up[0] * 0.55, dy = g.fwd[1] * 0.9 + outward[1] * 0.5 - g.up[1] * 0.55;
          dx += (ra - 0.5) * 0.25;
          const dl = Math.hypot(dx, dy) || 1;
          dx /= dl;
          dy /= dl;
          px = e[0];
          py = e[1];
          heading = Math.atan2(dy, dx);
          beamLen = 0.42 * faceHeightIso(g) * 2.2;
        }
        break;
      }
      case "cheeks": {
        const g = geo as FaceGeo;
        const c = cheeksIso(g)[rside < 0.5 ? 0 : 1];
        const rr = 0.2 * faceWidthIso(g) * Math.sqrt(ra), th = rb * TAU;
        px = c[0] + Math.cos(th) * rr;
        py = c[1] + Math.sin(th) * rr * 0.8;
        break;
      }
    }

    // motion
    switch (cfg.motion) {
      case "rise": py -= travel; px += sway; break;
      case "fall": py += travel - cfg.travel * 0.5; px += sway; break;
      case "drift": px += (rdir - 0.5) * cfg.travel * 2 * age + sway; py += (rph - 0.5) * cfg.travel * 2 * age; break;
      case "twinkle": px += (rdir - 0.5) * cfg.travel * age; py -= cfg.travel * age * 0.5; break;
      case "flutter": {
        px += 0.14 * Math.sin(TAU * (age * 2 + rph)) + 0.25 * (age - 0.5) * (rdir - 0.5) * 2;
        py += 0.09 * Math.sin(TAU * (age * 3 + rph * 2)) - 0.1 * (age - 0.5);
        heading = 0.5 * Math.cos(TAU * (age * 2 + rph));
        sx = 0.55 + 0.45 * Math.abs(Math.cos(TAU * (age * life) * 1.7 + rph * 6));
        break;
      }
      case "beam": {
        if (item.emit !== "eyes") {
          // screen beams sweep from the top corners
          const fromLeft = rside < 0.5;
          px = fromLeft ? 0.05 * aspect : 0.95 * aspect;
          py = -0.03;
          const sweep = Math.sin(TAU * (age + rph)) * 0.18;
          heading = (fromLeft ? 1.0 : Math.PI - 1.0) + (fromLeft ? 1 : -1) * (0.25 + rb * 0.7) * 0.9 + sweep;
          beamLen = 1.6;
        }
        break;
      }
    }
    if (cfg.motion === "beam") {
      // the quad is centred on the beam's middle: move the centre half a length along the heading
      size = Math.max(size, 0.004);
      px += (Math.cos(heading) * beamLen) / 2;
      py += (Math.sin(heading) * beamLen) / 2;
      sx = beamLen / aspect / 2 / size;
    } else if (cfg.spin > 0) {
      heading += TAU * cfg.spin * (age * (rdir < 0.5 ? 1 : -1) + rph);
    }

    // colour
    let r: number, g: number, b: number;
    if (cfg.rainbow && !(item.colors && item.colors.length > 0)) {
      const c = parseHex(hsl(((age + rcol) % 1) * 360, 0.85, 0.65));
      [r, g, b] = [srgbLin(c[0] / 255), srgbLin(c[1] / 255), srgbLin(c[2] / 255)];
    } else {
      const col = palette[Math.floor(rcol * palette.length) % Math.max(1, palette.length)] ?? [1, 1, 1];
      [r, g, b] = col;
    }

    const x = px / aspect, y = py;
    // cull what has left the photo with room to spare (beams are long: keep them)
    if (cfg.motion !== "beam" && (x < -0.3 || x > 1.3 || y < -0.3 || y > 1.3)) continue;
    if (a <= 0.003) continue;
    out.push({
      x, y, size, sx, sy, rot: heading, shape: shapeIndex(cfg.shapes[Math.floor(rshape * cfg.shapes.length) % cfg.shapes.length] ?? "dot"),
      r, g, b, a, style: cfg.style, gate,
    });
  }
  return out;
}
