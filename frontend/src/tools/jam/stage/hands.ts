/**
 * What hands do to the body, as numbers. Pure: pointers and keys go in, and
 * each frame out come the amounts the sound is given (with weight: they are on
 * springs, so letting go overshoots and settles) and where the body is being
 * dragged. Where you grab matters.
 */
import type { BodyMesh } from "@/blocks/looks/body";
import { HAND_CONTROLS, type HandControl } from "./controls";

export type Zone = "heart" | "crown" | "left" | "right" | "tail" | "water";

export function zoneAt(mesh: Pick<BodyMesh, "heart" | "bounds" | "light">, x: number, y: number): Zone {
  const { heart, bounds, light } = mesh;
  const pad = light.r * 0.2;
  if (Math.hypot(x - heart.x, y - heart.y) < Math.max(22, heart.r * 0.75)) return "heart";
  if (x < bounds.x0 - pad || x > bounds.x1 + pad || y < bounds.y0 - pad || y > bounds.y1 + light.r * 1.6) return "water";
  const w = bounds.x1 - bounds.x0;
  const h = bounds.y1 - bounds.y0;
  if (y > bounds.y1 - h * 0.12) return "tail";
  if (y < bounds.y0 + h * 0.32 && Math.abs(x - (bounds.x0 + w / 2)) < w * 0.32) return "crown";
  if (x < bounds.x0 + w * 0.3) return "left";
  if (x > bounds.x1 - w * 0.3) return "right";
  return "crown";
}

/** What grabbing there will do, for the label by the pointer. */
export const ZONE_HINT: Record<Zone, string> = {
  heart: "pull apart",
  crown: "lift, or press down",
  left: "squeeze in, or stretch out",
  right: "squeeze in, or stretch out",
  tail: "stretch",
  water: "",
};

export type Mods = { shift?: boolean; alt?: boolean };
type Grab = { x0: number; y0: number; x: number; y: number; zone: Zone; mods: Mods; moved: boolean; lastX: number; dir: number; turns: number[] };

export interface Released {
  /** It was only a click, here. */
  tap: { x: number; y: number } | null;
  /** It was held up and let go: how high. */
  drop: number;
}

export type Amounts = Record<HandControl, number>;
const zero = (): Amounts => ({ squeeze: 0, stretch: 0, lift: 0, apart: 0, shake: 0 });
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const SLOP = 6;
const KEY_AMOUNT: Amounts = { squeeze: 0.9, stretch: 0.85, lift: 0.85, apart: 1, shake: 0.9 };

export class Hands {
  private grabs = new Map<number, Grab>();
  private keys = new Set<HandControl>();
  private latched = new Set<HandControl>();
  private wheeled = 0;
  private wheelIdle = 0;
  private shaking = 0;
  private now = 0;
  /** Held up, waiting for the downbeat. */
  hanging = 0;
  readonly value: Amounts = zero();
  private vel: Amounts = zero();
  /** Where the body is being carried, in body radii. */
  x = 0;
  y = 0;
  axis = 0;
  /** dB given to the voice (left hand) and the band (right) while both hold it apart. */
  voiceDb = 0;
  bandDb = 0;
  private two: { d: number; zone: Zone[]; y: [number, number] } | null = null;

  get holding(): boolean {
    return this.grabs.size > 0;
  }

  down(id: number, x: number, y: number, zone: Zone, mods: Mods = {}): void {
    this.grabs.set(id, { x0: x, y0: y, x, y, zone, mods, moved: false, lastX: x, dir: 0, turns: [] });
    if (this.grabs.size === 2) {
      const [a, b] = [...this.grabs.values()] as [Grab, Grab];
      const [left, right] = a.x <= b.x ? [a, b] : [b, a];
      this.two = { d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), zone: [a.zone, b.zone], y: [left.y, right.y] };
      a.moved = b.moved = true;
    }
  }

  move(id: number, x: number, y: number): void {
    const g = this.grabs.get(id);
    if (!g) return;
    g.x = x;
    g.y = y;
    if (Math.hypot(x - g.x0, y - g.y0) > SLOP) g.moved = true;
    // turning back and forth quickly is a shake
    const dx = x - g.lastX;
    if (Math.abs(dx) > 9) {
      const dir = Math.sign(dx);
      if (g.dir && dir !== g.dir) g.turns.push(this.now);
      g.dir = dir;
      g.lastX = x;
    }
  }

  up(id: number, cancelled = false): Released {
    const g = this.grabs.get(id);
    const out: Released = { tap: null, drop: 0 };
    if (!g) return out;
    this.grabs.delete(id);
    if (this.two) {
      // the other hand lets go too: what was between them is over
      if (this.grabs.size === 0) this.two = null;
    } else if (!cancelled) {
      if (!g.moved) out.tap = { x: g.x, y: g.y };
      else if (this.value.lift > 0.3 && !this.keys.has("lift") && !this.latched.has("lift")) out.drop = this.value.lift;
    }
    return out;
  }

  wheel(deltaY: number): void {
    this.wheeled = clamp(this.wheeled + deltaY * 0.0016);
    this.wheelIdle = 0;
  }

  /** A held key; with `latch` it stays until pressed again. Returns what letting go dropped. */
  key(control: HandControl, down: boolean, latch = false): number {
    if (down) {
      if (latch) {
        if (this.latched.has(control)) this.latched.delete(control);
        else this.latched.add(control);
      } else {
        this.latched.delete(control);
        this.keys.add(control);
      }
      return 0;
    }
    if (!this.keys.delete(control)) return 0;
    return control === "lift" && this.value.lift > 0.3 ? this.value.lift : 0;
  }

  /** Lets go of everything at once (Panic, leaving the window). */
  reset(): void {
    this.grabs.clear();
    this.keys.clear();
    this.latched.clear();
    this.two = null;
    this.wheeled = this.shaking = this.hanging = 0;
    this.voiceDb = this.bandDb = 0;
    for (const k of HAND_CONTROLS) this.value[k] = this.vel[k] = 0;
    this.x = this.y = 0;
  }

  /** The held-up body arrives: no spring, it is there at once. */
  land(): void {
    this.hanging = 0;
    this.value.lift = this.vel.lift = 0;
  }

  private wants(r: number): { want: Amounts; x: number; y: number; axis: number | null } {
    const want = zero();
    let x = 0;
    let y = 0;
    let axis: number | null = null;
    this.voiceDb = this.bandDb = 0;
    const grabs = [...this.grabs.values()];
    if (this.two && grabs.length === 2) {
      const [a, b] = grabs as [Grab, Grab];
      const ratio = Math.hypot(a.x - b.x, a.y - b.y) / this.two.d;
      if (this.two.zone.includes("heart")) {
        want.apart = clamp((ratio - 1) * 1.2);
        const [left, right] = a.x <= b.x ? [a, b] : [b, a];
        if (want.apart > 0.1) {
          this.voiceDb = Math.max(-9, Math.min(6, (this.two.y[0] - left.y) / (r * 0.18)));
          this.bandDb = Math.max(-9, Math.min(6, (this.two.y[1] - right.y) / (r * 0.18)));
        }
      } else if (ratio < 1) want.squeeze = clamp((1 - ratio) * 2);
      else {
        want.stretch = clamp(ratio - 1);
        axis = Math.atan2(b.y - a.y, b.x - a.x);
      }
    } else if (grabs.length === 1 && !this.two) {
      const g = grabs[0]!;
      const dx = g.x - g.x0;
      const dy = g.y - g.y0;
      if (g.moved) {
        const dist = Math.hypot(dx, dy);
        const zone: Zone = g.mods.shift ? "heart" : g.mods.alt ? "tail" : g.zone;
        if (zone === "heart") {
          want.apart = clamp(dist / (r * 1.5));
        } else if (zone === "tail") {
          if (dy < -r * 0.2 && !g.mods.alt) {
            want.lift = clamp(-dy / (r * 1.1));
            y = dy / r;
          } else {
            want.stretch = clamp(dist / (r * 1.8));
            axis = Math.atan2(dy, dx);
          }
        } else if (zone === "left" || zone === "right") {
          const inward = zone === "left" ? dx : -dx;
          if (Math.abs(dy) > Math.abs(dx) * 1.3 && dy < 0) {
            want.lift = clamp(-dy / (r * 1.1));
            y = dy / r;
          } else if (inward > 0) want.squeeze = clamp(inward / (r * 0.9));
          else {
            want.stretch = clamp(-inward / (r * 1.6));
            axis = 0;
          }
        } else if (zone === "crown") {
          x = dx / r;
          y = Math.max(-1.1, Math.min(0.5, dy / r));
          if (dy < 0) want.lift = clamp(-dy / (r * 1.1));
          else want.squeeze = clamp(dy / (r * 1.0));
        }
      }
    }
    for (const g of grabs) {
      g.turns = g.turns.filter((t) => this.now - t < 0.6);
      if (g.turns.length >= 3) this.shaking = Math.max(this.shaking, clamp((g.turns.length - 1) / 4));
    }
    want.shake = this.shaking;
    want.squeeze = Math.max(want.squeeze, this.wheeled);
    for (const k of HAND_CONTROLS) if (this.keys.has(k) || this.latched.has(k)) want[k] = Math.max(want[k], KEY_AMOUNT[k]);
    if (want.shake > 0.3 && grabs.length) {
      // while it is being shaken, the drag means only that
      want.squeeze = this.wheeled;
      want.stretch = want.lift = 0;
    }
    if (this.hanging) {
      want.lift = this.hanging;
      y = -this.hanging * 0.5;
    }
    return { want, x, y, axis };
  }

  /** Moves everything on by `dt` seconds; `r` is the body's radius on screen. */
  step(dt: number, r: number): void {
    const h = Math.min(0.05, Math.max(0.001, dt));
    this.now += h;
    this.wheelIdle += h;
    // the wheel is a squeeze that pushes back once you stop
    if (this.wheelIdle > 0.45) this.wheeled = Math.max(0, this.wheeled - h * 2.2);
    this.shaking = Math.max(0, this.shaking - h * 1.4);
    const { want, x, y, axis } = this.wants(Math.max(40, r));
    if (axis !== null) this.axis = axis;
    for (const k of HAND_CONTROLS) {
      this.vel[k] += ((want[k] - this.value[k]) * 130 - this.vel[k] * 15) * h;
      this.value[k] += this.vel[k] * h;
      if (this.value[k] > 1) {
        this.value[k] = 1;
        this.vel[k] = Math.min(0, this.vel[k]);
      }
      if (this.value[k] < 0) {
        this.value[k] = 0;
        this.vel[k] = Math.max(0, this.vel[k]);
      }
      if (want[k] === 0 && this.value[k] < 0.008 && Math.abs(this.vel[k]) < 0.15) this.value[k] = this.vel[k] = 0;
    }
    const ease = Math.min(1, h * 12);
    this.x += (x - this.x) * ease;
    this.y += (y - this.y) * ease;
  }
}

/** A value as it is sent: coarse enough that a held hand is one move, not hundreds. */
export const quantise = (v: number): number => Math.round(v * 100) / 100;
