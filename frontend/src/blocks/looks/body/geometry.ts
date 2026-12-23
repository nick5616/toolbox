/**
 * The creature as triangles, pure. The genome says what it is made like (its
 * body plan, its pigments, which stem builds which organ); the stems' levels,
 * hits and recent past say what it is doing; the pose says what your hands are
 * doing to it. A muted stem's organ is not built: its matter comes away as
 * motes and is gone.
 */
import { clamp, hash, lerp, noise1, sample, smoothstep } from "../common/rand";
import { FORMS, stroke, type Form, type Motion, type V3 } from "./forms";
import { grow, type Genome, type Organ, type RGB } from "./genome";
import { Mat, Mesh, STRIDE, type Pt, type Skin } from "./mesh";
import type { BodyInput, BodyStem } from "./types";

export { STRIDE };

export interface BodyMesh {
  data: Float32Array;
  count: number;
  /** The light it throws: centre (px), radius (px), colour and strength. */
  light: { x: number; y: number; r: number; color: RGB; power: number };
  /** Where each stem's organ is, for hands and for the threads to the channels. */
  organs: { stem: string; x: number; y: number; r: number }[];
  heart: { x: number; y: number; r: number };
  crown: { x: number; y: number };
  /** The box the body itself fills. */
  bounds: { x0: number; y0: number; x1: number; y1: number };
}

const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const WHITE: RGB = [0.92, 0.96, 1];

/** Thin-film colour along a comb row, muted like the real animal's. */
const iris = (h: number): RGB => [0.62 + 0.38 * Math.cos(6.283 * h), 0.62 + 0.36 * Math.cos(6.283 * (h - 0.33)), 0.62 + 0.38 * Math.cos(6.283 * (h - 0.67))];

interface Sample {
  x: number;
  y: number;
  z: number;
  c: RGB;
  stem: BodyStem;
}

interface Kit {
  mesh: Mesh;
  R: number;
  g: Genome;
  form: Form;
  input: BodyInput;
  dense: number;
  detail: number;
  /** Body space to screen; `hand` -1 is the voice's, +1 the band's. */
  p(v: V3, hand: -1 | 1): Pt;
  /** Rotation only, for normals. */
  r(v: V3): V3;
  samples: Sample[];
}

interface Part {
  stem: BodyStem;
  organ: Organ;
  /** 0..1 how much of it has grown. */
  grown: number;
}

const hist = (s: BodyStem, back01: number) => sample(s.history, clamp(back01) * (s.history.length - 1));

const pool = new Mesh();
let shapes = new Map<string, Genome>();

/** The genome for stems nobody listened to (the lab, tests), kept by their names. */
function fallback(input: BodyInput): Genome {
  const key = `${input.seed}|${input.stems.map((s) => `${s.id}:${s.kind}`).join(",")}`;
  let g = shapes.get(key);
  if (!g) {
    if (shapes.size > 40) shapes = new Map();
    g = grow(input.stems, { tempoBpm: 120 }, input.seed);
    shapes.set(key, g);
  }
  return g;
}

export function buildBody(input: BodyInput, w: number, h: number, detail = 1): BodyMesh {
  const { pose, time, beat } = input;
  const g = input.genome ?? fallback(input);
  const mesh = pool;
  mesh.clear();
  const parts: Part[] = [];
  for (const organ of g.organs) {
    const stem = input.stems.find((s) => s.id === organ.stem);
    if (!stem) continue;
    const grown = clamp(stem.grow ?? (stem.muted ? 0 : 1));
    parts.push({ stem, organ, grown });
  }
  const part = (system: Organ["system"]) => parts.find((p) => p.organ.system === system);
  const mantle = part("mantle");
  const lead = mantle ?? parts[0];

  const motion: Motion = {
    time,
    cycle: beat / g.period,
    drive: lead ? clamp(lead.stem.level * 0.7 + lead.stem.hit * 0.5) * lead.grown : 0.2,
    past: (x) => (mantle ? hist(mantle.stem, x) * mantle.grown : 0),
  };
  const form = FORMS[g.plan](g, motion);

  const R = Math.min(h * form.size, w * form.size * 0.82);
  const cx = w / 2 + pose.x * R;
  const cy = h * form.middle + pose.y * R - pose.lift * R * 0.55 + Math.sin(time * 0.9) * R * 0.03;
  const squeeze = 1 - pose.squeeze * 0.3;
  const sq = pose.impact * 0.3;
  const sx = squeeze * (1 + sq);
  const sy = squeeze * (1 - sq * 0.9);
  const ax = Math.cos(pose.axis);
  const ay = Math.sin(pose.axis);
  const yaw = pose.turn + Math.sin(time * 0.13) * 0.5 * form.sway + (g.plan === "lantern" ? time * 0.05 : 0);
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const ct = Math.cos(form.tilt);
  const st = Math.sin(form.tilt);
  const hand = pose.split * Math.min(w * 0.22, R * 1.5);

  const r = (v: V3): V3 => {
    const x = v[0] * cosY - v[2] * sinY;
    const z0 = v[0] * sinY + v[2] * cosY;
    return [x, v[1] * ct - z0 * st, v[1] * st + z0 * ct];
  };
  const p = (v: V3, side: -1 | 1): Pt => {
    const q = r(v);
    const persp = 1 / (1 - q[2] * 0.13);
    let X = q[0] * persp * sx;
    let Y = -q[1] * persp * sy;
    const along = X * ax + Y * ay;
    const perpX = X - ax * along;
    const perpY = Y - ay * along;
    X += ax * along * pose.stretch * 0.75 - perpX * pose.stretch * 0.25;
    Y += ay * along * pose.stretch * 0.75 - perpY * pose.stretch * 0.25;
    return { x: cx + X * R + side * hand, y: cy + Y * R, z: q[2], k: persp };
  };

  const kit: Kit = { mesh, R, g, form, input, dense: 1 + pose.squeeze * 0.9 + pose.impact * 0.7, detail, p, r, samples: [] };
  const organs: BodyMesh["organs"] = [];
  const bounds = { x0: cx - R * 0.6, y0: cy - R * 0.6, x1: cx + R * 0.6, y1: cy + R * 0.6 };
  let heart = { ...p(form.heart, -1), r: R * 0.32 };
  let heartAt = { x: heart.x, y: heart.y, r: heart.r };
  const crownPt = p(form.crown, 1);

  const BUILD: Record<Organ["system"], (part: Part) => { x: number; y: number; r: number }> = {
    mantle: (x) => buildMantle(kit, x, bounds),
    plates: (x) => buildPlates(kit, x),
    heart: (x) => {
      const at = buildHeart(kit, x);
      heartAt = at;
      return at;
    },
    limbs: (x) => buildLimbs(kit, x),
    frills: (x) => buildFrills(kit, x),
    crown: (x) => buildCrown(kit, x),
    halo: (x) => buildHalo(kit, x),
    lace: (x) => buildLace(kit, x),
  };
  for (const x of parts) {
    if (x.grown <= 0.02) continue;
    const dim = input.focus && input.focus !== x.stem.id ? 0.22 : 1;
    mesh.alpha = smoothstep(0, 0.8, x.grown) * dim;
    const at = BUILD[x.organ.system](x);
    organs.push({ stem: x.stem.id, x: at.x, y: at.y, r: at.r });
  }
  mesh.alpha = 1;

  dissolve(kit, parts);
  if (pose.split > 0.02 && parts.length > 1) strands(kit, heartAt, parts);
  if (pose.shake > 0.01) shed(kit, cx, cy);
  heart = { ...heart, x: heartAt.x, y: heartAt.y };

  // The light it throws is the sum of what glows.
  const color: RGB = [0, 0, 0];
  let weight = 0;
  let loud = 0;
  for (const x of parts) {
    if (x.grown <= 0.02) continue;
    const pal = g.palette;
    const c = { mantle: mix(pal.deep, pal.warm, 0.5), plates: pal.plate, heart: pal.heart, limbs: pal.limb, frills: pal.extra, crown: pal.hot, halo: pal.extra, lace: pal.plate }[x.organ.system];
    const k = (0.15 + x.stem.level + x.stem.hit * 0.3) * x.grown;
    color[0] += c[0] * k;
    color[1] += c[1] * k;
    color[2] += c[2] * k;
    weight += k;
    loud += (x.stem.level + x.stem.hit * 0.25) * x.grown;
  }
  if (weight) {
    color[0] /= weight;
    color[1] /= weight;
    color[2] /= weight;
  }
  const alive = parts.filter((x) => x.grown > 0.02).length;
  const power = alive ? clamp(0.2 + (loud / alive) * 0.85 + pose.impact * 0.7 + pose.squeeze * 0.25) : 0;
  const done = mesh.finish();
  return { data: done.data, count: done.count, light: { x: cx, y: cy, r: R, color, power }, organs, heart, crown: crownPt, bounds };
}

// ───────────────────────── the organs ─────────────────────────

function buildMantle(k: Kit, x: Part, bounds: BodyMesh["bounds"]) {
  const { form, g, R, mesh, input } = k;
  const { pose, time } = input;
  const s = x.stem;
  const pal = g.palette;
  const rows = Math.max(8, Math.round(form.rows * k.detail));
  const cols = Math.max(16, Math.round(form.cols * k.detail));
  const grown = 0.72 + 0.28 * x.grown;
  const wrinkle = pose.squeeze * 0.09;
  let mx = 0;
  let my = 0;
  let n = 0;
  for (let sheet = 0; sheet < form.sheets; sheet++) {
    const hand = 1 as const;
    const body: V3[] = [];
    for (let j = 0; j <= rows; j++) {
      const v = j / rows;
      for (let i = 0; i <= cols; i++) {
        const u = i / cols;
        let q = form.at(sheet, v, u);
        const bump = 1 + (wrinkle ? (noise1(u * 34 + sheet, j) - 0.5) * wrinkle * 2 : 0);
        q = [q[0] * grown * bump, q[1] * grown * bump, q[2] * grown * bump];
        body.push(q);
      }
    }
    const grid: Skin[] = [];
    const view = body.map((q) => k.r(q));
    const W = cols + 1;
    for (let j = 0; j <= rows; j++) {
      const v = j / rows;
      const wave = hist(s, v * 0.35);
      for (let i = 0; i <= cols; i++) {
        const o = j * W + i;
        const at = k.p(body[o]!, hand);
        const left = i > 0 ? o - 1 : form.closed ? o + cols - 1 : o;
        const right = i < cols ? o + 1 : form.closed ? o - cols + 1 : o;
        const up = j > 0 ? o - W : o;
        const down = j < rows ? o + W : o;
        let nrm = norm(cross(sub(view[right]!, view[left]!), sub(view[down]!, view[up]!)));
        if (!Number.isFinite(nrm[0]) || (nrm[0] === 0 && nrm[1] === 0 && nrm[2] === 0)) nrm = [0, 0, 1];
        const warm = clamp(smoothstep(0.45, 1, v) * wave * 1.35 + pose.squeeze * 0.35 + pose.impact * 0.5);
        const front = at.z > -0.1 ? 1 : 0.5;
        // Lifted, it loses its weight from the bottom up.
        const thin = 1 - pose.lift * smoothstep(0.15, 0.9, v) * 0.75;
        const alpha = (0.44 + wave * 0.32 + s.level * 0.24) * front * thin * k.dense * (g.plan === "wing" || g.plan === "chain" ? 1.3 : g.plan === "coil" ? 1.25 : 1);
        let c = mix(pal.deep, pal.warm, warm);
        if (pose.lift > 0) c = mix(c, WHITE, pose.lift * 0.35);
        grid.push({ ...at, nx: nrm[0], ny: nrm[1], nz: nrm[2], u: form.closed ? (i / cols) * g.ribs : (i / cols) * g.ribs * 0.8, v: v * (g.plan === "coil" ? g.segments * 3 : 1), c, a: alpha });
        if (at.z > -0.3 && j % 3 === 0 && i % 5 === 0) k.samples.push({ x: at.x, y: at.y, z: at.z, c: pal.warm, stem: s });
        mx += at.x;
        my += at.y;
        n++;
        bounds.x0 = Math.min(bounds.x0, at.x);
        bounds.x1 = Math.max(bounds.x1, at.x);
        bounds.y0 = Math.min(bounds.y0, at.y);
        bounds.y1 = Math.max(bounds.y1, at.y);
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const o = j * W + i;
        mesh.tri(grid[o]!, grid[o + 1]!, grid[o + W]!, g.rough);
        mesh.tri(grid[o + W]!, grid[o + 1]!, grid[o + W + 1]!, g.rough);
      }
    }
    // the drawn lips: where its skin ends
    const lips = g.plan === "medusa" || g.plan === "chain" || g.plan === "coil" ? [rows] : g.plan === "wing" && sheet === 0 ? [0, rows] : [];
    for (const j of lips) {
      const pts = [];
      for (let i = 0; i <= cols; i++) {
        const at = grid[j * W + i]!;
        pts.push({ ...at, w: R * 0.007 * (1 + s.level) * at.k, a: (at.z > 0 ? 0.6 : 0.25) * (0.35 + s.level * 0.9) * (1 - pose.lift * 0.6) });
      }
      mesh.strip(pts, mix(pal.warm, WHITE, 0.25), Mat.Line);
    }
  }
  // the walls between its chambers, lit one after another by what it just played
  if (g.plan === "coil") {
    const chambers = g.segments * 3;
    for (let c = 2; c < chambers; c++) {
      const v = c / chambers;
      const past = hist(s, (1 - v) * 0.6);
      const pts = [];
      for (let i = 0; i <= 22; i++) {
        const q = form.at(0, v, i / 22);
        const at = k.p([q[0] * grown, q[1] * grown, q[2] * grown], 1);
        pts.push({ ...at, w: R * (0.004 + 0.008 * v) * at.k, a: (0.1 + 0.6 * past) * (at.z > 0 ? 1 : 0.35) });
      }
      mesh.strip(pts, mix(pal.warm, WHITE, past * 0.5), Mat.Line);
    }
  }
  // canals from the crown outwards, carrying its last moments of sound
  if (g.plan === "medusa" || g.plan === "chain" || g.plan === "coil") {
    const many = g.plan === "coil" ? 3 : g.symmetry;
    for (let c = 0; c < many; c++) {
      const u = g.plan === "coil" ? 0.97 + c * 0.03 : (c + 0.5) / many;
      const sheet = g.plan === "chain" ? c % form.sheets : 0;
      const pts = [];
      for (let t = 0; t <= 26; t++) {
        const v = 0.05 + (t / 26) * 0.93;
        const q = form.at(sheet, v, (u + Math.sin(v * 11 + c) * 0.008) % 1);
        const at = k.p([q[0] * grown * 0.985, q[1] * grown * 0.985, q[2] * grown * 0.985], 1);
        pts.push({ ...at, w: R * 0.005 * at.k, a: (0.08 + 0.5 * hist(s, v * 0.35)) * (at.z > 0 ? 1 : 0.35) });
      }
      mesh.strip(pts, mix(pal.deep, WHITE, 0.5), Mat.Line);
    }
  }
  const c = n ? { x: mx / n, y: my / n } : k.p([0, 0, 0], 1);
  return { x: c.x, y: c.y, r: Math.max(R * 0.5, Math.min(bounds.x1 - bounds.x0, bounds.y1 - bounds.y0) * 0.42) };
}

function buildPlates(k: Kit, x: Part) {
  const { form, g, R, mesh, input } = k;
  const { time, pose } = input;
  const s = x.stem;
  const pal = g.palette;
  const { rows, along, gait, kind } = g.plates;
  const n = Math.max(5, Math.round(along * (0.6 + 0.4 * k.detail)));
  let tx = 0;
  let ty = 0;
  let best = -1;
  for (let row = 0; row < rows; row++) {
    for (let i = 0; i < Math.round(n * x.grown); i++) {
      const t = (i + 0.5) / n;
      // The bar's sixteen places, written down the row: the rhythm is readable.
      const weight = gait[Math.min(15, Math.floor(t * 16))] ?? 0;
      const past = hist(s, t * 0.3);
      const flash = Math.pow(clamp(past), 2);
      const at = form.line(row, rows, t);
      const q = form.at(at.sheet, at.v, at.u);
      const du = form.at(at.sheet, at.v, (at.u + 0.016) % 1);
      const dv = form.at(at.sheet, Math.min(1, at.v + 0.02), at.u);
      let out = norm(cross(sub(du, q), sub(dv, q)));
      // outwards: away from the middle, or towards you for a flat animal
      const away: V3 = g.plan === "wing" ? [0, 0, 1] : q;
      if (out[0] * away[0] + out[1] * away[1] + out[2] * away[2] < 0) out = [-out[0], -out[1], -out[2]];
      const lift = 0.02 + flash * 0.04;
      const c0 = k.p(add(q, out, lift), 1);
      const front = c0.z > -0.12 ? 1 : 0.28;
      const size = (0.35 + weight * 0.85) * (1 + flash * 0.5);
      const alpha = (0.2 + 0.85 * flash + weight * 0.12) * front * k.dense;
      const col = mix(kind === "comb" ? mix(iris(t * 1.6 + time * 0.16 + row * 0.07), pal.plate, 0.35) : pal.plate, pal.hot, flash * 0.5);
      if (kind === "comb") {
        const wide = 0.05 + 0.07 * weight;
        const a = k.p(add(form.at(at.sheet, at.v, (at.u - wide * 0.3 + 1) % 1), out, lift), 1);
        const b = k.p(add(form.at(at.sheet, at.v, (at.u + wide * 0.3) % 1), out, lift), 1);
        const mid = { ...c0, y: c0.y + R * 0.016 * (1 + flash * 2) };
        mesh.strip(
          [
            { ...a, w: R * 0.004, a: alpha * 0.5 },
            { ...mid, w: R * 0.012 * size, a: alpha },
            { ...b, w: R * 0.004, a: alpha * 0.5 },
          ],
          col,
          Mat.Line,
        );
      } else if (kind === "scale") {
        const u1 = k.p(add(du, out, lift), 1);
        const v1 = k.p(add(dv, out, lift), 1);
        const ux = u1.x - c0.x;
        const uy = u1.y - c0.y;
        const vx = v1.x - c0.x;
        const vy = v1.y - c0.y;
        const ul = Math.hypot(ux, uy) || 1;
        const vl = Math.hypot(vx, vy) || 1;
        const rx = R * 0.055 * size * c0.k;
        const ry = R * 0.033 * size * c0.k;
        mesh.plate(c0, (ux / ul) * rx, (uy / ul) * rx, (vx / vl) * ry, (vy / vl) * ry, col, alpha * 0.85, 0.4 + flash * 0.6);
      } else if (kind === "spine") {
        const tip = k.p(add(q, out, (0.07 + 0.17 * weight) * (1 + flash * 0.8) * (1 - pose.squeeze * 0.5)), 1);
        mesh.strip(
          [
            { ...c0, w: R * 0.014 * size * c0.k, a: alpha },
            { ...tip, w: R * 0.001, a: alpha * 0.6 },
          ],
          col,
          Mat.Tube,
        );
        if (weight > 0.45 || flash > 0.5) mesh.dot(tip, R * (0.012 + 0.035 * flash) * size, pal.hot, (0.25 + flash * 0.7) * front);
      } else {
        mesh.dot(c0, R * 0.022 * size * c0.k, col, alpha);
        mesh.dot(c0, R * 0.008 * size * c0.k, WHITE, alpha);
      }
      if (flash > 0.5 && hash(row, i, g.seed) > 0.55) mesh.dot(c0, R * 0.085 * flash, col, 0.22 * front);
      if (c0.z > 0 && i % 3 === 0) k.samples.push({ x: c0.x, y: c0.y, z: c0.z, c: col, stem: s });
      if (c0.z > best) {
        best = c0.z;
        tx = c0.x;
        ty = c0.y;
      }
    }
  }
  if (best < -0.9) return { ...k.p(form.crown, 1), r: R * 0.3 };
  return { x: tx, y: ty, r: R * 0.3 };
}

function buildHeart(k: Kit, x: Part) {
  const { form, g, R, mesh, input } = k;
  const { time, pose } = input;
  const s = x.stem;
  const pal = g.palette;
  const seed = x.organ.dna.seed;
  const own = (1 + pose.split * 0.55) * (0.5 + 0.5 * x.grown) * (g.plan === "chain" ? 1.4 : 1);
  const rise = (s.pitch >= 0 ? s.pitch - 0.45 : 0) * 0.35;
  const c: V3 = [form.heart[0], form.heart[1] + rise, form.heart[2]];
  const at = k.p(c, -1);
  const loud = s.level;
  const kind = g.heart.kind;
  if (kind === "ribbons") {
    for (let f = 0; f < 4; f++) {
      const a0 = (f / 4) * Math.PI * 2 + 0.4;
      const N = Math.round(80 * k.detail);
      const edge = [];
      let prev: Skin | null = null;
      let prevIn: Skin | null = null;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const past = hist(s, Math.abs(t - 0.5) * 1.1);
        const th = a0 + Math.PI + (t - 0.5) * 5.1;
        const size = own * (0.14 + 0.2 * past);
        const ruffle = (noise1(t * 11 + time * 2.2, seed + f) - 0.5) * (0.04 + 0.22 * past);
        const place = (scale: number, drop: number): Pt =>
          k.p(add(c, [Math.cos(a0) * 0.2 * own + Math.cos(th) * (size + ruffle) * scale, Math.sin(t * Math.PI) * 0.12 - drop + ruffle * 0.9, Math.sin(a0) * 0.2 * own + Math.sin(th) * (size + ruffle) * scale]), -1);
        const o = place(1, 0);
        const inner = place(0.35, 0.08 + 0.14 * past);
        const col = mix(pal.heart, pal.hot, clamp(past * 1.7 - 0.6));
        const al = (0.18 + 0.5 * past) * k.dense * Math.sin(Math.PI * (0.06 + 0.88 * t));
        const skin: Skin = { ...o, nx: Math.cos(th) * 0.8, ny: 0.3, nz: 0.5, u: t * 6, v: 0.95, c: col, a: al };
        const skinIn: Skin = { ...inner, nx: 0, ny: 0.2, nz: 1, u: t * 6, v: 0.2, c: pal.heart, a: al * 0.35 };
        edge.push({ ...o, w: R * (0.004 + 0.01 * past), a: al * 1.8 });
        if (prev && prevIn) {
          mesh.tri(prev, prevIn, skin, 0.2);
          mesh.tri(skin, prevIn, skinIn, 0.2);
        }
        prev = skin;
        prevIn = skinIn;
      }
      mesh.strip(edge, mix(pal.heart, pal.hot, 0.35), Mat.Line);
    }
  } else if (kind === "lure") {
    // a stalk from the crown with its own lamp on the end
    const top = form.crown;
    const reach = own * (0.55 + 0.25 * hash(1, 2, seed));
    const sway = Math.sin(time * 1.1 + seed) * 0.14 + (hist(s, 0.2) - 0.4) * 0.25;
    const tip: V3 = [top[0] + reach * 0.62 + sway, top[1] + reach * 0.34 + rise * 0.6, top[2] + reach * 0.55];
    const bend: V3 = [top[0] + reach * 0.02, top[1] + reach * 0.9, top[2] + reach * 0.1];
    const stalk = [];
    for (let i = 0; i <= 28; i++) {
      const t = i / 28;
      const q: V3 = [0, 1, 2].map((d) => (1 - t) * (1 - t) * c[d]! + 2 * t * (1 - t) * bend[d]! + t * t * tip[d]!) as V3;
      const pt = k.p(q, -1);
      stalk.push({ ...pt, w: R * (0.022 - 0.015 * t) * pt.k, a: (0.35 + 0.45 * hist(s, (1 - t) * 0.5)) * k.dense });
    }
    mesh.strip(stalk, (i) => mix(pal.heart, pal.hot, hist(s, (1 - i / 28) * 0.5)));
    const lamp = k.p(tip, -1);
    mesh.dot(lamp, R * own * (0.24 + 0.4 * loud), pal.heart, 0.45 + 0.35 * loud);
    mesh.dot(lamp, R * own * (0.07 + 0.09 * loud), pal.hot, 0.95);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + time * 0.2;
      const past = hist(s, (i % 7) / 9);
      const q = add(tip, [Math.cos(a) * 0.3 * past, Math.sin(a) * 0.24 * past - 0.12 - 0.2 * past, Math.sin(a * 2) * 0.12]);
      const end = k.p(q, -1);
      mesh.strip(
        [
          { ...lamp, w: R * 0.004, a: 0.6 * past },
          { ...end, w: R * 0.001, a: 0.05 },
        ],
        pal.hot,
        Mat.Line,
      );
    }
    k.samples.push({ x: lamp.x, y: lamp.y, z: lamp.z, c: pal.hot, stem: s });
  } else if (kind === "lattice") {
    // a turning cage of glass threads that each note pushes out of shape
    const N = 14;
    const nodes: V3[] = [];
    for (let i = 0; i < N; i++) {
      const y = 1 - (2 * (i + 0.5)) / N;
      const rr = Math.sqrt(1 - y * y);
      const a = i * 2.39996 + time * 0.35;
      const push = own * (0.2 + 0.28 * hist(s, (i % 7) / 8));
      nodes.push(add(c, [Math.cos(a) * rr * push, y * push * 1.15, Math.sin(a) * rr * push]));
    }
    for (let i = 0; i < N; i++) {
      const a = k.p(nodes[i]!, -1);
      for (const step of [1, 3, 5]) {
        const b = k.p(nodes[(i + step) % N]!, -1);
        const past = hist(s, ((i + step) % 9) / 10);
        mesh.strip(
          [
            { ...a, w: R * 0.0055, a: (0.18 + 0.55 * past) * k.dense },
            { ...b, w: R * 0.0055, a: (0.18 + 0.55 * past) * k.dense },
          ],
          mix(pal.heart, pal.hot, past),
          Mat.Tube,
        );
      }
      mesh.dot(a, R * (0.02 + 0.05 * hist(s, (i % 7) / 8)), pal.hot, 0.8);
    }
  } else {
    // a cluster of glass sacs, each lit by a different moment of the line
    for (let i = 0; i < 17; i++) {
      const past = hist(s, (i % 9) / 10);
      const a = i * 2.39996;
      const rr = own * 0.34 * Math.sqrt((i + 0.4) / 17);
      const q = add(c, [Math.cos(a) * rr, Math.sin(a) * rr * 0.85 + Math.sin(time * 1.4 + i) * 0.015, Math.sin(i * 1.7) * rr * 0.6]);
      const pt = k.p(q, -1);
      const size = R * own * (0.04 + 0.075 * past) * (0.7 + 0.6 * hash(i, 4, seed)) * pt.k;
      mesh.plate(pt, size, 0, 0, size * 1.12, mix(pal.heart, pal.hot, past), (0.35 + 0.5 * past) * k.dense, 0.15);
      mesh.dot(pt, size * 0.55, pal.hot, past * 0.9);
      if (i % 3 === 0) k.samples.push({ x: pt.x, y: pt.y, z: pt.z, c: pal.heart, stem: s });
    }
  }
  // what every voice does: threads of it rising, and the glow inside
  for (let i = 0; i < 12; i++) {
    const pts = [];
    const a = hash(i, 1, seed) * 6.283;
    const len = 0.25 + 0.45 * hash(i, 2, seed);
    for (let t = 0; t <= 20; t++) {
      const f = t / 20;
      const past = hist(s, f * 0.6);
      const curl = (noise1(f * 4 - time * 1.3, seed + i * 7) - 0.5) * (0.15 + 0.5 * past) * f;
      const rr = own * (0.05 + Math.sin(f * Math.PI * 0.8) * 0.14 * (0.4 + past) + curl);
      const pt = k.p(add(c, [Math.cos(a + curl * 4) * rr, f * len * (0.3 + loud), Math.sin(a + curl * 4) * rr]), -1);
      pts.push({ ...pt, w: R * 0.0042 * (1 - f * 0.6), a: (0.03 + 0.65 * past) * (1 - f) * k.dense });
    }
    mesh.strip(pts, (t) => mix(pal.hot, pal.heart, t / 20), Mat.Line);
  }
  mesh.dot({ ...at, z: at.z - 0.2 }, R * own * (0.34 + 0.6 * loud), pal.heart, 0.22 + 0.3 * loud + pose.squeeze * 0.25);
  mesh.dot(at, R * own * (0.05 + 0.15 * loud), pal.hot, 0.25 + 0.55 * loud);
  k.samples.push({ x: at.x, y: at.y, z: at.z, c: pal.hot, stem: s });
  return { x: at.x, y: at.y, r: R * 0.34 };
}

function buildLimbs(k: Kit, x: Part) {
  const { form, g, R, mesh, input } = k;
  const { time, pose } = input;
  const s = x.stem;
  const pal = g.palette;
  const seed = x.organ.dna.seed;
  const { kind, length, curl, thick } = g.limbs;
  const n = Math.max(3, Math.round(g.limbs.count * (0.55 + 0.45 * k.detail)));
  const droop = (g.plan === "wing" || g.plan === "coil" ? 0.25 : 0.55) * (1 - pose.lift * 1.5);
  let sumX = 0;
  let sumY = 0;
  let count = 0;

  /** A limb as points in body space, from a root along `d`. */
  const path = (i: number, root: V3, d: V3, len: number, steps: number): V3[] => {
    const side = norm(cross(d, [0, 0.2, 1]));
    const side2 = norm(cross(d, side));
    const phase = hash(i, 3, seed) * 6.28;
    const out: V3[] = [];
    for (let t = 0; t <= steps; t++) {
      const f = t / steps;
      const past = hist(s, f * 0.85);
      const swing = (Math.sin(f * (5 + curl * 6) - time * 2.3 + phase) * (0.03 + 0.2 * past) + Math.sin(f * 15 - time * 4 + phase * 2) * 0.025 * past) * f;
      const bow = Math.sin(f * Math.PI * (0.6 + curl) + phase) * 0.14 * curl * f;
      let q = add(root, d, f * len * (1 - 0.3 * f * droop));
      q = add(q, side, swing + bow);
      q = add(q, side2, swing * 0.5);
      q = add(q, [-pose.x * f * f * 0.3, -droop * f * f * len * 0.7, 0]);
      out.push(q);
    }
    return out;
  };

  for (let i = 0; i < n; i++) {
    const { p: root, d } = form.root(i, n);
    const own = length * (0.55 + 0.75 * hash(i, 2, seed) ** 1.5) * x.grown * (1 + pose.lift * 0.2);
    if (kind === "tentacle") {
      const body = path(i, root, d, own * 1.15, 24);
      const pts = body.map((q, t) => {
        const f = t / 24;
        const past = hist(s, f * 0.9);
        const pt = k.p(q, 1);
        return { ...pt, w: R * (0.011 * thick * (1 - f) + 0.0024) * (1 + past * 0.8) * pt.k, a: (0.1 + 0.55 * past) * (1 - f * f) * k.dense };
      });
      mesh.strip(pts, (t) => mix(mix(pal.limb, pal.deep, 0.35 * (t / 24)), WHITE, clamp(hist(s, (t / 24) * 0.9) * 0.9 - 0.55)));
      for (let t = 2; t < 24; t += 3) {
        const past = hist(s, (t / 24) * 0.9);
        if (past - hist(s, ((t - 2) / 24) * 0.9) > 0.05 || hash(i, t, seed) < past * 0.12) mesh.dot(pts[t]!, R * (0.012 + 0.034 * past), mix(pal.limb, WHITE, 0.6), 0.6 * (1 - t / 30));
      }
      sumX += pts[12]!.x;
      sumY += pts[12]!.y;
      count++;
      if (i % 3 === 0) k.samples.push({ x: pts[10]!.x, y: pts[10]!.y, z: pts[10]!.z, c: pal.limb, stem: s });
    } else if (kind === "ribbon") {
      const body = path(i, root, d, own * 1.35, 30);
      const across = norm(cross(d, [0.2, 0.1, 1]));
      let prev: [Skin, Skin] | null = null;
      const edge = [];
      for (let t = 0; t <= 30; t++) {
        const f = t / 30;
        const past = hist(s, f * 0.85);
        const wide = (0.05 + 0.09 * thick) * Math.sin(Math.PI * clamp(f * 0.85 + 0.08)) * (1 + past * 0.6);
        const turn = f * 5 * curl + time * 0.7 + i;
        const q = body[t]!;
        const a = k.p(add(q, across, Math.cos(turn) * wide), 1);
        const b = k.p(add(q, across, -Math.cos(turn) * wide), 1);
        const col = mix(pal.limb, WHITE, past * 0.3);
        const al = (0.14 + 0.5 * past) * (1 - f * 0.8) * k.dense;
        const nrm = norm(k.r([Math.sin(turn), 0.2, Math.abs(Math.cos(turn)) * 0.6 + 0.1]));
        const sa: Skin = { ...a, nx: nrm[0], ny: nrm[1], nz: nrm[2], u: f * 9, v: 1, c: col, a: al };
        const sb: Skin = { ...b, nx: -nrm[0], ny: nrm[1], nz: nrm[2], u: f * 9, v: 0, c: col, a: al * 0.55 };
        if (prev) {
          mesh.tri(prev[0], prev[1], sa, 0.1);
          mesh.tri(sa, prev[1], sb, 0.1);
        }
        prev = [sa, sb];
        edge.push({ ...a, w: R * 0.0045, a: al * 1.9 });
      }
      mesh.strip(edge, mix(pal.limb, WHITE, 0.4), Mat.Line);
      sumX += edge[14]!.x;
      sumY += edge[14]!.y;
      count++;
      if (i % 2 === 0) k.samples.push({ x: edge[12]!.x, y: edge[12]!.y, z: edge[12]!.z, c: pal.limb, stem: s });
    } else if (kind === "branch") {
      const draw = (from: V3, dir: V3, len: number, wide: number, level: number, id: number) => {
        const body = path(id, from, dir, len, 12);
        const pts = body.map((q, t) => {
          const f = t / 12;
          const past = hist(s, level * 0.25 + f * 0.5);
          const pt = k.p(q, 1);
          return { ...pt, w: R * wide * (1 - f * 0.6) * pt.k, a: (0.25 + 0.6 * past) * (1 - f * 0.45) * k.dense };
        });
        mesh.strip(pts, (t) => mix(pal.limb, WHITE, clamp(hist(s, level * 0.25 + (t / 12) * 0.5) - 0.5)));
        const tip = pts[12]!;
        if (level >= 2) mesh.dot(tip, R * (0.016 + 0.035 * hist(s, 0.6)), mix(pal.limb, WHITE, 0.5), 0.35 + hist(s, 0.6) * 0.5);
        else
          for (let b = 0; b < 3; b++) {
            const t = 4 + b * 3;
            const sign = (b + id) % 2 ? 1 : -1;
            const side = norm(cross(dir, [0, 0, 1]));
            draw(body[t]!, norm(add(add(dir, side, sign * (0.8 + 0.4 * hist(s, 0.2))), [0, 0, (hash(id, b, seed) - 0.5) * 0.9])), len * (0.5 - b * 0.07), wide * 0.55, level + 1, id * 5 + b + 1);
          }
        if (level === 0) {
          sumX += pts[6]!.x;
          sumY += pts[6]!.y;
          count++;
          k.samples.push({ x: pts[8]!.x, y: pts[8]!.y, z: pts[8]!.z, c: pal.limb, stem: s });
        }
      };
      draw(root, d, own * 0.9, 0.02 * thick, 0, i);
    } else {
      // jointed feelers that snap to a new angle on a hit
      let q = root;
      let dir = d;
      const joints = 6;
      let prev = k.p(q, 1);
      for (let j = 0; j < joints; j++) {
        const past = hist(s, (j / joints) * 0.6);
        const side = norm(cross(dir, [0, 0.3, 1]));
        const kink = (hash(i, j, seed) - 0.5) * (0.9 + curl) + Math.sin(time * 1.6 + i + j) * 0.12 + (past - 0.4) * (j % 2 ? 0.7 : -0.7);
        dir = norm(add(add(dir, side, kink), [0, -droop * 0.35, 0]));
        q = add(q, dir, (own * 1.1) / joints);
        const next = k.p(q, 1);
        const al = (0.3 + 0.6 * past) * (1 - (j / joints) * 0.5) * k.dense;
        const wide = R * 0.024 * thick * (1 - j / (joints + 0.6)) * next.k;
        mesh.strip(
          [
            { ...prev, w: wide, a: al },
            { ...next, w: wide * 0.72, a: al * 0.9 },
          ],
          mix(pal.limb, WHITE, past * 0.35),
        );
        if (past > 0.45 || j === joints - 1) mesh.dot(next, R * (0.008 + 0.03 * past), mix(pal.limb, WHITE, 0.6), 0.5 * past + 0.15);
        prev = next;
        if (j === 2) {
          sumX += next.x;
          sumY += next.y;
          count++;
          if (i % 2 === 0) k.samples.push({ x: next.x, y: next.y, z: next.z, c: pal.limb, stem: s });
        }
      }
    }
  }
  const mid = count ? { x: sumX / count, y: sumY / count } : k.p([0, -1, 0], 1);
  // the middle of a ring of limbs is the body; hold them where they hang
  const hang = k.p(form.root(Math.floor(n / 3), n).p, 1);
  return { x: (mid.x + hang.x) / 2, y: (mid.y + hang.y) / 2 + (g.plan === "star" ? 0 : R * 0.25), r: R * 0.6 };
}

/** Curtains round the mouth. */
function buildFrills(k: Kit, x: Part) {
  const { form, R, mesh, input, g } = k;
  const { time } = input;
  const s = x.stem;
  const col = g.palette.extra;
  const seed = x.organ.dna.seed;
  const base = form.root(0, 8).p;
  const low = Math.min(base[1], form.heart[1]) * 0.6;
  let last = k.p(form.heart, 1);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const N = Math.round(46 * k.detail);
    let prev: [Skin, Skin] | null = null;
    const edge = [];
    for (let t = 0; t <= N; t++) {
      const f = t / N;
      const past = hist(s, f * 0.8);
      const rad = 0.12 + 0.3 * f * f + Math.sin(f * 24 - time * 3 + i) * (0.02 + 0.1 * past) * f;
      const aa = a + Math.sin(f * 5 + time * 0.8 + hash(i, 1, seed) * 6) * 0.4;
      const y = low - f * (0.9 + 0.3 * hash(i, 2, seed)) * x.grown;
      const o = k.p([form.heart[0] + Math.cos(aa) * rad, y, Math.sin(aa) * rad], 1);
      const inner = k.p([form.heart[0] + Math.cos(aa) * rad * 0.3, y + 0.07, Math.sin(aa) * rad * 0.3], 1);
      const al = (0.18 + 0.55 * past) * (1 - f * 0.85) * k.dense;
      const so: Skin = { ...o, nx: Math.cos(aa), ny: 0, nz: 0.5, u: f * 7, v: 1, c: col, a: al };
      const si: Skin = { ...inner, nx: 0, ny: 0, nz: 1, u: f * 7, v: 0.1, c: col, a: al * 0.2 };
      if (prev) {
        mesh.tri(prev[0], prev[1], so, 0.3);
        mesh.tri(so, prev[1], si, 0.3);
      }
      prev = [so, si];
      edge.push({ ...o, w: R * 0.0045, a: al * 1.8 });
      if (t === Math.floor(N / 2)) last = o;
    }
    mesh.strip(edge, col, Mat.Line);
    k.samples.push({ x: last.x, y: last.y, z: last.z, c: col, stem: s });
  }
  return { x: last.x, y: last.y, r: R * 0.34 };
}

/** Fine hairs over the top, each with a light at its end. */
function buildCrown(k: Kit, x: Part) {
  const { form, R, mesh, input, g } = k;
  const s = x.stem;
  const col = g.palette.hot;
  const seed = x.organ.dna.seed;
  const top = form.crown;
  let tip = k.p(top, 1);
  for (let i = 0; i < 17; i++) {
    const a = (hash(i, 1, seed) - 0.5) * 2.6;
    const len = (0.3 + 0.45 * hash(i, 2, seed)) * x.grown;
    const pts = [];
    for (let t = 0; t <= 14; t++) {
      const f = t / 14;
      const past = hist(s, f * 0.6);
      const sway = Math.sin(input.time * 1.3 + i + f * 4) * 0.07 * f * (0.5 + past);
      const q = add(top, [Math.sin(a) * len * f + sway, Math.cos(a) * len * f - f * f * 0.1, (hash(i, 3, seed) - 0.5) * f * 0.6]);
      const pt = k.p(q, 1);
      pts.push({ ...pt, w: R * 0.0038 * (1 - f * 0.6), a: (0.18 + 0.6 * past) * k.dense });
    }
    mesh.strip(pts, col, Mat.Line);
    const end = pts[14]!;
    mesh.dot(end, R * (0.012 + 0.04 * hist(s, 0.55)), col, 0.3 + 0.6 * hist(s, 0.55));
    if (i === 8) tip = end;
    if (i % 3 === 0) k.samples.push({ x: end.x, y: end.y, z: end.z, c: col, stem: s });
  }
  return { x: tip.x, y: tip.y, r: R * 0.34 };
}

/** Small ones that keep it company, each lit a moment later than the last. */
function buildHalo(k: Kit, x: Part) {
  const { R, mesh, input, g } = k;
  const s = x.stem;
  const col = g.palette.extra;
  const seed = x.organ.dna.seed;
  const n = Math.round(11 * x.grown);
  let first = { x: 0, y: 0 };
  for (let i = 0; i < n; i++) {
    const past = hist(s, i / 14);
    const a = (i / 11) * Math.PI * 2 + input.time * 0.12;
    const rad = 1.55 + 0.25 * hash(i, 1, seed) + past * 0.12;
    const q: V3 = [Math.cos(a) * rad, Math.sin(a * 2 + i) * 0.14 + (hash(i, 2, seed) - 0.5) * 0.5, Math.sin(a) * rad * 0.7];
    const pt = k.p(q, 1);
    const size = R * (0.035 + 0.05 * past) * (0.6 + 0.8 * hash(i, 3, seed)) * pt.k;
    mesh.plate(pt, size, 0, 0, size * 0.72, col, 0.3 + 0.55 * past, 0.3);
    mesh.dot(pt, size * 1.8, col, 0.15 + 0.3 * past);
    for (let h = -1; h <= 1; h++) {
      mesh.strip(
        [
          { ...pt, x: pt.x + h * size * 0.5, w: R * 0.003, a: 0.4 },
          { ...pt, x: pt.x + h * size * 0.9 + Math.sin(input.time * 2 + i + h) * size * 0.5, y: pt.y + size * (2 + past * 2), w: R * 0.001, a: 0 },
        ],
        col,
        Mat.Line,
      );
    }
    if (i === 0) first = pt;
    k.samples.push({ x: pt.x, y: pt.y, z: pt.z, c: col, stem: s });
  }
  return { x: first.x, y: first.y, r: R * 0.22 };
}

/** A net of light slung round its middle. */
function buildLace(k: Kit, x: Part) {
  const { R, mesh, input, g, form } = k;
  const s = x.stem;
  const col = g.palette.plate;
  const n = 26;
  let mark = k.p(form.heart, 1);
  for (let ring = 0; ring < 3; ring++) {
    const pts: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const a = ((i % n) / n) * Math.PI * 2 + ring * 0.12 + input.time * 0.04;
      const past = hist(s, ((i % n) / n) * 0.7);
      const rad = (1.14 + ring * 0.07 + past * 0.14) * x.grown;
      pts.push(k.p([Math.cos(a) * rad, -0.28 - ring * 0.17 + Math.sin(a * 5 + input.time) * 0.04 * (1 + past * 2), Math.sin(a) * rad], 1));
    }
    mesh.strip(
      pts.map((pt, i) => ({ ...pt, w: R * 0.0035, a: (0.14 + 0.5 * hist(s, ((i % n) / n) * 0.7)) * (pt.z > 0 ? 1 : 0.4) })),
      col,
      Mat.Line,
    );
    for (let i = 0; i < n; i += 2) mesh.dot(pts[i]!, R * (0.006 + 0.02 * hist(s, (i / n) * 0.7)), col, 0.7);
    if (ring === 1) mark = pts[Math.floor(n / 4)]!;
    k.samples.push({ x: pts[ring * 3]!.x, y: pts[ring * 3]!.y, z: pts[ring * 3]!.z, c: col, stem: s });
  }
  return { x: mark.x, y: mark.y, r: R * 0.25 };
}

// ───────────────────────── what hands do ─────────────────────────

/** Matter leaving or coming back: motes from where the organ was (or will be). */
function dissolve(k: Kit, parts: Part[]) {
  const { mesh, R, g, input } = k;
  for (const x of parts) {
    const between = x.grown * (1 - x.grown) * 4;
    if (between < 0.05) continue;
    const away = 1 - x.grown;
    for (let i = 0; i < 90; i++) {
      const a = hash(i, 21, g.seed) * 6.283;
      const d = R * (0.2 + 1.3 * hash(i, 22, g.seed));
      const at = k.p([Math.cos(a) * 0.7 * hash(i, 23, g.seed), (hash(i, 24, g.seed) - 0.6) * 1.4, Math.sin(a) * 0.6], x.organ.system === "heart" ? -1 : 1);
      mesh.dot({ ...at, x: at.x + Math.cos(a) * d * away, y: at.y + Math.sin(a) * d * away - R * away * 0.6 + Math.sin(input.time * 2 + i) * 3 }, R * (0.008 + 0.018 * hash(i, 25, g.seed)), g.palette.hot, between * 0.55);
    }
  }
}

/** The strands that still join the two hands when voice and band are pulled apart. */
function strands(k: Kit, heart: { x: number; y: number }, parts: Part[]) {
  const { mesh, R, g, input } = k;
  const voice = parts.find((x) => x.organ.system === "heart" && x.grown > 0.02);
  if (!voice) return;
  const other = k.p(k.form.heart, 1);
  const split = input.pose.split;
  const thin = 1 - split * 0.5;
  for (let i = 0; i < 16; i++) {
    const sag = (hash(i, 5, g.seed) - 0.3) * R * 1.1;
    const pts = [];
    for (let t = 0; t <= 30; t++) {
      const f = t / 30;
      const belly = Math.sin(f * Math.PI);
      pts.push({
        x: lerp(heart.x, other.x, f),
        y: lerp(heart.y, other.y, f) + sag * belly + Math.sin(f * 9 + input.time * 3 + i) * R * 0.025 * belly + (hash(i, 6, g.seed) - 0.5) * R * 0.5 * (1 - belly),
        z: 0.1,
        k: 1,
        w: R * 0.0065 * thin,
        a: 0.8 * thin * (0.35 + voice.stem.level) * clamp(split * 4),
      });
    }
    mesh.strip(pts, (t) => mix(g.palette.hot, g.palette.plate, t / 30), Mat.Tube);
  }
}

/** Shaken, it sheds pieces of itself; they fall back in on the beat. */
function shed(k: Kit, cx: number, cy: number) {
  const { mesh, R, g, input, samples } = k;
  const { pose, beat } = input;
  if (!samples.length) return;
  const phase = beat - Math.floor(beat);
  const out = Math.sin(Math.PI * Math.pow(phase, 0.7));
  for (let i = 0; i < 260 * pose.shake; i++) {
    const from = samples[Math.floor(hash(i, 10, g.seed) * samples.length)]!;
    const far = R * pose.shake * (0.35 + 1.25 * hash(i, 13, g.seed)) * (0.25 + out);
    const dir = Math.atan2(from.y - cy, from.x - cx) + (hash(i, 14, g.seed) - 0.5) * 1.2;
    const x = from.x + Math.cos(dir) * far;
    const y = from.y + Math.sin(dir) * far + far * phase * 0.4;
    const spin = dir + phase * 6 * (hash(i, 16, g.seed) - 0.5);
    const len = R * (0.02 + 0.055 * hash(i, 15, g.seed));
    mesh.plate({ x, y, z: from.z, k: 1 }, Math.cos(spin) * len, Math.sin(spin) * len, -Math.sin(spin) * len * 0.34, Math.cos(spin) * len * 0.34, from.c, 0.35 + 0.6 * from.stem.level, stroke(phase));
    mesh.strip(
      [
        { x, y, z: from.z, k: 1, w: R * 0.008, a: 0.5 },
        { x: x - Math.cos(dir) * len * 2.5, y: y - Math.sin(dir) * len * 2.5, z: from.z, k: 1, w: R * 0.001, a: 0 },
      ],
      from.c,
      Mat.Line,
    );
  }
}

export function hitBody(mesh: BodyMesh, x: number, y: number): string | null {
  let best: string | null = null;
  let score = 1;
  for (const o of mesh.organs) {
    const d = Math.hypot(x - o.x, y - o.y) / o.r;
    if (d < score) {
      score = d;
      best = o.stem;
    }
  }
  return best;
}
