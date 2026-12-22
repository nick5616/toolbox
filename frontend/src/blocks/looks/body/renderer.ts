/**
 * Jam's body on its stage.
 *
 *   const body = createBody(canvas);
 *   body.resize(cssWidth, cssHeight, devicePixelRatio);
 *   body.render({ stems, pose: REST, time, beat, seed }); // once a frame
 *   body.hit(x, y);   // the stem id of the organ under the pointer
 *   body.dispose();
 *
 * The geometry is a pure function of the input (geometry.ts). WebGL2 draws it,
 * spreads its light and lays it on a floor; without WebGL2 the same triangles
 * are filled with Canvas2D. The host owns the gestures and the meters.
 */
import { Target } from "@/viz/gl/core";
import { fullscreen, Program, tryGL } from "../common/gl";
import { buildBody, hitBody, STRIDE, type BodyMesh } from "./geometry";
import type { BodyInput } from "./types";

const MESH_VS = `#version 300 es
in vec2 a_pos; in vec4 a_col; in vec3 a_edge;
uniform vec2 uSize;
out vec4 col; out vec3 edge;
void main(){ col=a_col; edge=a_edge; gl_Position=vec4(a_pos.x/uSize.x*2.-1., 1.-a_pos.y/uSize.y*2., 0., 1.); }`;

const MESH_FS = `#version 300 es
precision highp float;
in vec4 col; in vec3 edge; out vec4 o;
void main(){
  float d=length(edge.yz);
  float s = d>0. ? pow(max(0.,1.-d),1.4) : 1.;
  float a=col.a*s;
  o=vec4(col.rgb*a, a*edge.x);
}`;

const QUAD_VS = `#version 300 es
in vec2 a_pos; out vec2 uv;
void main(){ uv=a_pos*.5+.5; gl_Position=vec4(a_pos,0.,1.); }`;

const BLUR_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o; uniform sampler2D uTex; uniform vec2 uStep;
void main(){
  vec4 c=texture(uTex,uv)*.227;
  c+=(texture(uTex,uv+uStep*1.385)+texture(uTex,uv-uStep*1.385))*.316;
  c+=(texture(uTex,uv+uStep*3.231)+texture(uTex,uv-uStep*3.231))*.07;
  o=c;
}`;

const STAGE_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uScene, uSoft, uWide;
uniform vec2 uSize; uniform vec3 uLight; uniform vec4 uAt; uniform float uImpact;
float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec2 p=vec2(uv.x, 1.-uv.y)*uSize;
  float R=uAt.z, power=uAt.w;
  float floorY=uSize.y*.86;
  vec3 c=vec3(.030,.028,.036);
  // the air near it catches its light
  vec2 d=(p-uAt.xy)/(R*3.2);
  c+=uLight*power*.085*exp(-dot(d,d)*1.6);
  if(p.y>floorY-R*.5){
    // a dark polished floor seen at a low angle
    float depth=max(0.,p.y-(floorY-R*.5))/(uSize.y-floorY+R*.5);
    vec2 f=vec2((p.x-uAt.x)/(R*2.4), (p.y-floorY)/(R*.42));
    float height=clamp((floorY-uAt.y)/(R*2.5), .25, 1.6);
    float pool=exp(-dot(f/height,f/height)*1.7)/height;
    float boards=vn(vec2((p.x-uSize.x*.5)/(1.+depth*3.)/3.5, p.y/42.))*.6+vn(vec2(p.x/2.2, p.y/1.7))*.4;
    float edge=smoothstep(0., .35, depth);
    c=mix(c, vec3(.022,.020,.026), edge*.5);
    c+=uLight*power*pool*(.17+.11*boards)*edge;
    // its reflection, broken by the grain
    float my=2.*floorY-p.y;
    if(p.y>floorY){
      vec2 ruv=vec2(p.x/uSize.x + (vn(vec2(p.x/19., p.y/3.))-.5)*.006, 1.-my/uSize.y);
      if(ruv.y<1.) c+=texture(uSoft, ruv).rgb*.3*exp(-(p.y-floorY)/(R*.9));
    }
    if(uImpact>0.){
      float ring=abs(length(f)-(1.-uImpact)*2.4);
      c+=uLight*exp(-ring*ring*60.)*uImpact*.45*(.7+.6*boards);
    }
  }
  vec4 s=texture(uScene,uv);
  vec3 glow=texture(uSoft,uv).rgb*.42+texture(uWide,uv).rgb*.5;
  c=c*(1.-s.a)+s.rgb+glow*(1.-s.a*.5);
  c=(vec3(1.)-exp(-c*1.35))*1.06;
  c*=1.-pow(length((uv-.5)*vec2(1.,.85))*1.15,3.)*.45;
  c+=(h21(p+fract(uAt.x))-.5)/170.;
  o=vec4(c,1.);
}`;

export function createBody(canvas: HTMLCanvasElement, opts: { flat?: boolean; maxScale?: number } = {}) {
  const gl = opts.flat ? null : tryGL(canvas, { alpha: false, preserveDrawingBuffer: false });
  let w = 1;
  let h = 1;
  let dpr = 1;
  let mesh: BodyMesh | null = null;
  let targets: Target[] = [];
  const hdr = !!gl && !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
  const gpu = gl ? { mesh: new Program(gl, MESH_VS, MESH_FS, { a_pos: 0, a_col: 1, a_edge: 2 }), blur: new Program(gl, QUAD_VS, BLUR_FS), stage: new Program(gl, QUAD_VS, STAGE_FS), quad: fullscreen(gl), vao: gl.createVertexArray(), buf: gl.createBuffer() } : null;
  if (gl && gpu) {
    gl.bindVertexArray(gpu.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.buf);
    const attr = (loc: number, size: number, at: number) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, at * 4);
    };
    attr(0, 2, 0);
    attr(1, 4, 2);
    attr(2, 3, 6);
    gl.bindVertexArray(null);
  }

  const drawGL = (m: BodyMesh, input: BodyInput) => {
    if (!gl || !gpu) return;
    const [scene, a, b, c, d] = targets as [Target, Target, Target, Target, Target];
    const pass = (t: Target | null, W: number, H: number) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t?.fb ?? null);
      gl.viewport(0, 0, W, H);
    };
    pass(scene, scene.w, scene.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gpu.mesh.use().f2("uSize", w, h);
    gl.bindVertexArray(gpu.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.buf);
    gl.bufferData(gl.ARRAY_BUFFER, m.data.subarray(0, m.count * STRIDE), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, m.count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    const blur = (from: Target, to: Target, sx: number, sy: number) => {
      pass(to, to.w, to.h);
      gpu.blur.use().tex("uTex", 0, from.tex).f2("uStep", sx / from.w, sy / from.h);
      gpu.quad.draw();
    };
    blur(scene, a, 2, 0);
    blur(a, b, 0, 1);
    blur(b, c, 2.5, 0);
    blur(c, d, 0, 2);
    blur(d, c, 2.5, 0);
    blur(c, d, 0, 2);
    pass(null, canvas.width, canvas.height);
    gpu.stage
      .use()
      .tex("uScene", 0, scene.tex)
      .tex("uSoft", 1, b.tex)
      .tex("uWide", 2, d.tex)
      .f2("uSize", w, h)
      .f3("uLight", m.light.color)
      .f4("uAt", m.light.x, m.light.y, m.light.r, m.light.power)
      .f1("uImpact", input.pose.impact);
    gpu.quad.draw();
  };

  const draw2d = (m: BodyMesh) => {
    const g = canvas.getContext("2d") as CanvasRenderingContext2D;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "#09080b";
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = "lighter";
    const d = m.data;
    for (let i = 0; i < m.count; i += 3) {
      const o = i * STRIDE;
      if (d[o + 7]) {
        // a soft dot: six vertices, corners first and third
        const x = (d[o]! + d[o + 2 * STRIDE]!) / 2;
        const y = (d[o + 1]! + d[o + 2 * STRIDE + 1]!) / 2;
        const r = (d[o + 2 * STRIDE]! - d[o]!) / 2;
        const rgb = `${(d[o + 2]! * 255) | 0},${(d[o + 3]! * 255) | 0},${(d[o + 4]! * 255) | 0}`;
        const q = g.createRadialGradient(x, y, 0, x, y, Math.max(0.5, r));
        q.addColorStop(0, `rgba(${rgb},${d[o + 5]!.toFixed(3)})`);
        q.addColorStop(1, `rgba(${rgb},0)`);
        g.fillStyle = q;
        g.fillRect(x - r, y - r, r * 2, r * 2);
        i += 3;
        continue;
      }
      const alpha = ((d[o + 5]! + d[o + STRIDE + 5]! + d[o + 2 * STRIDE + 5]!) / 3) * (d[o + 7] || d[o + 8] ? 0.5 : 1);
      if (alpha < 0.01) continue;
      g.fillStyle = `rgba(${(d[o + 2]! * 255) | 0},${(d[o + 3]! * 255) | 0},${(d[o + 4]! * 255) | 0},${alpha.toFixed(3)})`;
      g.beginPath();
      g.moveTo(d[o]!, d[o + 1]!);
      g.lineTo(d[o + STRIDE]!, d[o + STRIDE + 1]!);
      g.lineTo(d[o + 2 * STRIDE]!, d[o + 2 * STRIDE + 1]!);
      g.fill();
    }
  };

  return {
    resize(width: number, height: number, ratio = 1) {
      w = Math.max(1, width);
      h = Math.max(1, height);
      dpr = Math.min(ratio, opts.maxScale ?? 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      if (gl) {
        for (const t of targets) t.dispose();
        const at = (k: number) => new Target(gl, Math.max(1, Math.round(canvas.width / k)), Math.max(1, Math.round(canvas.height / k)), hdr);
        targets = [at(1), at(4), at(4), at(12), at(12)];
      }
    },
    render(input: BodyInput) {
      mesh = buildBody(input, w, h);
      if (gl) drawGL(mesh, input);
      else draw2d(mesh);
    },
    hit: (x: number, y: number): string | null => (mesh ? hitBody(mesh, x, y) : null),
    /** Where the body is now: centre and radius in CSS px. */
    where: (): { x: number; y: number; r: number } | null => (mesh ? { x: mesh.light.x, y: mesh.light.y, r: mesh.light.r } : null),
    dispose() {
      if (gl && gpu) {
        for (const t of targets) t.dispose();
        gpu.mesh.dispose();
        gpu.blur.dispose();
        gpu.stage.dispose();
        gpu.quad.dispose();
        gl.deleteBuffer(gpu.buf);
        gl.deleteVertexArray(gpu.vao);
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      }
    },
  };
}

export type BodyRenderer = ReturnType<typeof createBody>;
