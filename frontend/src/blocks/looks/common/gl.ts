/** The little WebGL2 the looks need: no float targets, so it runs anywhere WebGL2 does. */
import { Program as Plain } from "@/viz/gl/core";
import { tame } from "./tame";

export class Program extends Plain {
  constructor(gl: WebGL2RenderingContext, vs: string, fs: string, attribs?: Record<string, number>) {
    super(gl, tame(vs), tame(fs), attribs);
  }
}

export type GLCanvas = HTMLCanvasElement | OffscreenCanvas;

/** A context, or null when this machine can't (callers take their Canvas2D path). */
export function tryGL(canvas: GLCanvas, opts: WebGLContextAttributes = {}): WebGL2RenderingContext | null {
  try {
    return (canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, premultipliedAlpha: true, preserveDrawingBuffer: true, ...opts }) as WebGL2RenderingContext | null) ?? null;
  } catch {
    return null;
  }
}

export function fullscreen(gl: WebGL2RenderingContext): { draw(): void; dispose(): void } {
  const vao = gl.createVertexArray();
  const buf = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return {
    draw() {
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    },
    dispose() {
      gl.deleteBuffer(buf);
      gl.deleteVertexArray(vao);
    },
  };
}

export function canvas2d(w: number, h: number): { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  return { canvas, g: canvas.getContext("2d") as CanvasRenderingContext2D };
}
