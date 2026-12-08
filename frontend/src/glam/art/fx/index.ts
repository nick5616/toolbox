/** Particle shapes (≥ 16; SPEC §5.5). Owned by W3. */
import type { ParticleShape } from "../types";

export const PARTICLE_SHAPES: readonly ParticleShape[] = [
  { id: "dot", label: "Dot", glsl: "float sdf_dot(vec2 p) { return length(p) - 1.0; }" },
];

const byId = new Map(PARTICLE_SHAPES.map((s) => [s.id, s]));
export function particleShape(id: string): ParticleShape | undefined {
  return byId.get(id);
}
