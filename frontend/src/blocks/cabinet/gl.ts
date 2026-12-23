/** The few WebGL2 helpers the pictures share. */
import { tame } from "@/blocks/looks/common/tame";

export function webgl(canvas: HTMLCanvasElement, antialias: boolean): WebGL2RenderingContext {
  const gl = canvas.getContext("webgl2", { antialias, alpha: false, premultipliedAlpha: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("This picture needs WebGL. The sound and the knobs still work.");
  return gl;
}

export function program(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const p = gl.createProgram();
  if (!p) throw new Error("The picture didn't start");
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const s = gl.createShader(type);
    if (!s) throw new Error("The picture didn't start");
    gl.shaderSource(s, tame(src));
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`The picture's shader failed: ${gl.getProgramInfoLog(p) ?? ""}`);
  const cache = new Map<string, WebGLUniformLocation | null>();
  return {
    p,
    use: () => gl.useProgram(p),
    u(name: string): WebGLUniformLocation | null {
      let l = cache.get(name);
      if (l === undefined) {
        l = gl.getUniformLocation(p, name);
        cache.set(name, l);
      }
      return l;
    },
  };
}

/** Frees the context so switching effects never runs out of them. */
export function lose(gl: WebGL2RenderingContext): void {
  gl.getExtension("WEBGL_lose_context")?.loseContext();
}

/** A full-screen triangle. */
export const FULL_VS = `#version 300 es
out vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0,1);}`;
