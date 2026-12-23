/** A sheet hanging from one peg: a damped pendulum, pure. Angles are radians. */
export interface Swing {
  angle: number;
  speed: number;
}

export const still = (rest = 0): Swing => ({ angle: rest, speed: 0 });

const STIFF = 38; // how hard gravity pulls it back
const DRAG = 2.6; // air
export const MAX_ANGLE = 0.16;

export function push(s: Swing, impulse: number): Swing {
  return { angle: s.angle, speed: Math.max(-1.6, Math.min(1.6, s.speed + impulse)) };
}

export function step(s: Swing, rest: number, dt: number): Swing {
  let { angle, speed } = s;
  for (let left = Math.min(0.1, dt); left > 0; left -= 1 / 120) {
    const h = Math.min(1 / 120, left);
    speed += (-STIFF * (angle - rest) - DRAG * speed) * h;
    angle += speed * h;
  }
  return { angle: Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, angle)), speed };
}

export const resting = (s: Swing, rest: number): boolean => Math.abs(s.angle - rest) < 0.0006 && Math.abs(s.speed) < 0.004;
