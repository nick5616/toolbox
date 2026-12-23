/**
 * Shader maths that can't make a pixel that isn't a number.
 *
 * `pow` of a hair under zero and `normalize` of nothing are undefined in GLSL.
 * A software renderer rounds them away; a real graphics card gives NaN, and one
 * such pixel turns into flashing black squares as soon as a glow is blurred out
 * of the picture (seen in Jam, 2026-12-23). Every shader of the looks and the
 * Cabinet goes through here.
 */
const SAFE = `
float tPow(float a,float b){return pow(max(abs(a),1e-9),b);}
vec2 tPow(vec2 a,vec2 b){return pow(max(abs(a),1e-9),b);}
vec3 tPow(vec3 a,vec3 b){return pow(max(abs(a),1e-9),b);}
vec2 tUnit(vec2 v){return v*inversesqrt(max(dot(v,v),1e-12));}
vec3 tUnit(vec3 v){return v*inversesqrt(max(dot(v,v),1e-12));}
#define pow tPow
#define normalize tUnit
`;

export function tame(src: string): string {
  if (!/\b(pow|normalize)\(/.test(src)) return src;
  const precision = /precision\s+(highp|mediump)\s+float;/.exec(src);
  // after the precision line, or in a vertex shader (which has its own) after the version
  const at = precision ? precision.index + precision[0].length : src.indexOf("\n");
  return src.slice(0, at) + SAFE + src.slice(at);
}
