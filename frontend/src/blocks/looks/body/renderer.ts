/**
 * Jam's body on its stage.
 *
 *   const body = createBody(canvas);
 *   body.resize(cssWidth, cssHeight, devicePixelRatio);
 *   body.render({ stems, pose: REST, time, beat, seed, genome }); // once a frame
 *   body.hit(x, y);   // the stem id of the organ under the pointer
 *   body.dispose();
 *
 * The geometry is a pure function of the input (geometry.ts). WebGL2 shades it
 * (lit membranes, round limbs, hard plates), spreads its light through the
 * water and onto the floor, and hangs dust in it; without WebGL2 the same
 * triangles are filled with Canvas2D. The host owns the gestures and meters.
 *
 * Cost at full quality on a 1200 × 600 CSS stage at 2×: 25k to 70k vertices
 * built on the CPU (2 to 6 ms of JavaScript) and drawn once; about 3 layers of
 * membrane overdraw on the creature's quarter of the screen; one full-screen
 * stage pass (≈ 14 texture reads and 8 noise lookups a pixel); blur and ray
 * passes at 1/4 and 1/12 size. The quality steps down on its own when frames
 * run long.
 */
import { Target } from "@/viz/gl/core";
import { fullscreen, Program, tryGL } from "../common/gl";
import { buildBody, hitBody, STRIDE, type BodyMesh } from "./geometry";
import { Mat } from "./mesh";
import { createSkin, SKIN_REACH, type SkinMix } from "./skin";
import type { BodyInput } from "./types";

const MESH_VS = `#version 300 es
in vec2 a_pos; in vec4 a_col; in vec3 a_uvm; in vec3 a_nrm;
uniform vec2 uSize;
out vec4 col; out vec3 uvm; out vec3 nrm; out vec2 px;
void main(){ col=a_col; uvm=a_uvm; nrm=a_nrm; px=a_pos; gl_Position=vec4(a_pos.x/uSize.x*2.-1., 1.-a_pos.y/uSize.y*2., 0., 1.); }`;

const NOISE = `
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }`;

const MESH_FS = `#version 300 es
precision highp float;
in vec4 col; in vec3 uvm; in vec3 nrm; in vec2 px; out vec4 o;
uniform vec3 uHeart, uHeartCol;
uniform sampler2D uSkin; uniform float uSkinAmt; uniform vec3 uSkinAt;
${NOISE}
// the picture at this point of the flesh, bent by the way the surface turns here
vec4 pictured(vec2 bend){
  vec2 at=(px-uSkinAt.xy)/(uSkinAt.z*${(SKIN_REACH * 2).toFixed(2)})+.5+bend;
  vec4 k=texture(uSkin, vec2(at.x,1.-at.y));
  vec3 c=k.rgb/max(k.a,.001);
  float lum=dot(c,vec3(.3,.59,.11));
  return vec4(max(mix(vec3(lum),c,1.3),0.), k.a*uSkinAmt);
}
const vec3 L = vec3(-.46,.62,.63);
void main(){
  float mat=floor(uvm.z+.001), extra=fract(uvm.z);
  vec3 c=col.rgb; float a=col.a, cover=0.;
  if(mat<.5){
    a*=pow(max(0.,1.-abs(uvm.y)),1.4);
  } else if(mat<1.5){
    float q=clamp(uvm.y,-1.,1.), z=sqrt(max(0.,1.-q*q));
    vec3 n=vec3(normalize(nrm.xy+1e-5)*q*vec2(1.,-1.), z);
    float spec=pow(max(0.,dot(n,L)),14.);
    if(uSkinAmt>0.){
      vec4 k=pictured(n.xy*.05);
      c=mix(c, k.rgb*k.rgb*1.5+c*.12, k.a*.6);
    }
    c=c*(.55+.45*z+.7*pow(1.-z,2.))+vec3(spec*.55);
    a*=smoothstep(0.,.45,1.-abs(q)*.96);
    cover=.3;
  } else if(mat<2.5){
    vec3 n=normalize(nrm);
    float facing=abs(n.z), rim=pow(1.-facing,1.7);
    vec2 q=uvm.xy;
    float w=vn(vec2(q.x*2.3,q.y*6.));
    float line=abs(sin((q.x+(w-.5)*.55+.1*sin(q.y*11.))*3.14159));
    float vein=pow(1.-line,11.)*smoothstep(.04,.4,q.y);
    float branch=pow(1.-abs(vn(vec2(q.x*5.,q.y*9.))*2.-1.),14.)*smoothstep(.3,.9,q.y);
    float pore=smoothstep(.66,.86,vn(q*vec2(8.,21.)))*extra;
    float fine=vn(q*vec2(27.,66.));
    float d=length(px-uHeart.xy)/max(1.,uHeart.z);
    vec3 inner=uHeartCol*exp(-d*d*.5);
    vec3 film=.5+.5*cos(6.283*(facing*1.25+q.y*.3+vec3(0.,.33,.67)));
    float spec=pow(max(0.,dot(n,L)),22.)+pow(max(0.,dot(n,vec3(.62,-.2,.76))),60.)*.6;
    a*=(.17+rim*1.3+vein*.55+branch*.28+pore*.55)*(.78+.45*fine);
    c=c*(.72+.55*rim+vein*.7+pore*.5)+inner*(.5+vein*.5)+(film-.5)*rim*.3+vec3(spec*.55);
    a+=spec*.12*col.a;
    cover=.42;
    if(uSkinAmt>0.){
      // through the skin: the far wall lies deeper, so it is bent the other way and dimmer
      float deep=n.z<0. ? -1. : 1.;
      vec4 k=pictured((n.xy*vec2(1.,-1.)*(.07+.05*rim)+vec2(w-.5,fine-.5)*.018)*deep);
      float amt=k.a*smoothstep(0.,.12,col.a);
      vec3 pic=pow(k.rgb,vec3(1.65))*1.12;
      // thick where it is seen edge on, veined and pored, the picture dim in the thin of it
      vec3 flesh=pic*(.4+.46*rim+vein*.85+branch*.45+pore*.35+.12*fine)*(deep<0.?.55:1.)
        +c*(rim*.6+vein*.3)+inner*.16+vec3(spec*.5);
      c=mix(c, flesh, amt);
      a=mix(a, clamp(.24+rim*.6+vein*.3+branch*.18+pore*.2,0.,.9), amt*.85);
      cover=mix(cover,.8,amt);
    }
  } else if(mat<3.5){
    float r=length(uvm.xy);
    if(r>1.) discard;
    vec3 n=normalize(vec3(uvm.x*.8,-uvm.y*.8, sqrt(max(0.,1.-r*r))+.2));
    float spec=pow(max(0.,dot(n,L)),18.);
    float ridge=.82+.18*sin(uvm.x*11.+uvm.y*uvm.y*4.);
    c=c*(.28+.75*n.z*ridge+pow(r,4.)*(.5+extra))+vec3(spec*.85);
    a*=smoothstep(1.,.78,r);
    cover=.62;
  } else {
    a*=pow(max(0.,1.-length(uvm.xy)),1.6);
  }
  a=min(a,1.);
  // the glow spreads whatever is written here: nothing but sane numbers
  if(isnan(a)||isinf(a)||isnan(c.r+c.g+c.b)||isinf(c.r+c.g+c.b)) discard;
  o=vec4(min(c,vec3(40.))*a, a*cover);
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

/** Its light in the water: a radial smear away from it, broken by drifting murk. */
const RAYS_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o; uniform sampler2D uTex; uniform vec2 uCentre; uniform float uTime;
${NOISE}
void main(){
  vec2 d=uv-uCentre;
  vec3 sum=vec3(0.); float w=1.;
  for(int i=0;i<20;i++){
    float k=1.-float(i)/22.;
    sum+=texture(uTex, uCentre+d*k*k).rgb*w; w*=.91;
  }
  float ang=atan(d.y,d.x);
  float murk=.35+1.3*vn(vec2(ang*7.+uTime*.11, uTime*.07))*vn(vec2(ang*17.-uTime*.09, 3.));
  o=vec4(sum*.085*murk,1.);
}`;

/** What it leaves behind when the sound is smeared or echoed. */
const TRAIL_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o; uniform sampler2D uTex, uPrev; uniform vec2 uCentre; uniform float uDecay, uGrow;
void main(){
  vec4 prev=texture(uPrev, uCentre+(uv-uCentre)/uGrow)*uDecay;
  o=max(texture(uTex,uv), prev-.004);
}`;

const STAGE_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uScene, uSoft, uWide, uRays, uTrail;
uniform vec2 uSize; uniform vec3 uLight; uniform vec4 uAt;
uniform float uImpact, uTime, uLift, uTrailAmount, uRaysOn, uDust;
uniform sampler2D uSkin; uniform float uSkinAmt;
${NOISE}
float caustic(vec2 p, float t){
  vec2 q=p+vec2(vn(p*.8+t*.21), vn(p*.8-t*.17))*1.3;
  float a=1.-abs(vn(q+vec2(t*.35,0.))*2.-1.);
  float b=1.-abs(vn(q*1.7-vec2(0.,t*.29))*2.-1.);
  return pow(a*b,3.5)*3.;
}
void main(){
  vec2 p=vec2(uv.x, 1.-uv.y)*uSize;
  float R=uAt.z, power=uAt.w;
  vec2 rel=(p-uAt.xy)/R;
  float floorY=uSize.y*.87;
  // deep water: a little colder and lighter far above
  vec3 c=mix(vec3(.018,.030,.046), vec3(.006,.007,.014), smoothstep(0.,.8,p.y/uSize.y));
  float murk=vn(p/R*1.1+vec2(uTime*.02,-uTime*.035))*.6+vn(p/R*3.1-vec2(uTime*.05,0.))*.4;
  c+=uLight*power*(.085*exp(-dot(rel,rel)*.14)+.05*exp(-dot(rel,rel)*.55))*(.55+.9*murk);
  if(uRaysOn>.5) c+=texture(uRays,uv).rgb*(.55+.35*power)*(1.-.62*uSkinAmt);
  float horizon=floorY-R*.62;
  if(p.y>horizon){
    float depth=(p.y-horizon)/(uSize.y-horizon);
    float z=1./(depth+.12);
    vec2 ground=vec2((p.x-uAt.x)/R*z*.55, z*1.6);
    float height=clamp((floorY-uAt.y)/(R*2.4),.3,1.6);
    vec2 f=vec2((p.x-uAt.x)/(R*2.6), (p.y-floorY)/(R*.46));
    float pool=exp(-dot(f/height,f/height)*1.5)/height;
    float edge=smoothstep(0.,.4,depth);
    float sand=vn(ground*9.)*.5+vn(ground*31.)*.5;
    c=mix(c, vec3(.012,.012,.020)+sand*.008, edge*.75);
    float ca=caustic(ground*2.6, uTime*.9);
    c+=uLight*power*pool*edge*(.12+.09*sand+ca*.34)*(1.-uLift*.55)*(1.-.45*uSkinAmt);
    float my=2.*floorY-p.y;
    if(p.y>floorY){
      vec2 ruv=vec2(uv.x+(vn(vec2(p.x/23.,p.y/3.5-uTime*2.))-.5)*.012, 1.-my/uSize.y);
      if(ruv.y<1.) c+=texture(uSoft,ruv).rgb*.34*exp(-(p.y-floorY)/(R*.75));
    }
    if(uSkinAmt>0.){
      // the still water holds the pictures: squashed under it, broken by its ripples
      vec2 rip=vec2(vn(vec2(p.x/31.,p.y/4.-uTime*1.6))-.5, vn(vec2(p.x/17.+9.,p.y/5.+uTime*1.1))-.5);
      vec2 m=vec2(rel.x*.62, (floorY-p.y)/R*1.5+1.25)+rip*vec2(.22,.3);
      vec4 k=texture(uSkin, vec2(m.x,-m.y)/${(SKIN_REACH * 2).toFixed(2)}+.5);
      vec3 pic=k.rgb*k.rgb*1.4;
      float held=exp(-dot(m,m)*.55)*edge*uSkinAmt;
      c+=pic*held*(.07+ca*.22)*smoothstep(-.1,.5,(p.y-floorY)/R+.45);
    }
    if(uImpact>0.){
      float d=length(vec2(f.x, f.y*1.1));
      float ring=abs(d-(1.-uImpact)*2.6), ring2=abs(d-(1.-uImpact)*1.6);
      c+=uLight*(exp(-ring*ring*90.)+exp(-ring2*ring2*200.)*.5)*uImpact*.7*(.6+ca);
    }
  }
  // marine snow at three depths, lit only near it
  for(int i=0;i<3;i++){
    if(float(i)>=uDust) break;
    float cell= i==0 ? 23. : i==1 ? 47. : 131.;
    vec2 q=p/cell;
    q.y+=uTime*(.09+.05*float(i))*(1.-uLift*3.)+float(i)*7.3;
    q.x+=sin(uTime*.11+q.y*.7+float(i))*.35;
    vec2 id=floor(q), g=fract(q)-.5;
    float n=h21(id+float(i)*19.7);
    if(n<(i==2?.22:.34)){
      vec2 off=(vec2(h21(id+3.1),h21(id+9.4))-.5)*.62;
      float rad=i==0?.035:i==1?.04:.11;
      float d=length(g-off)/rad;
      float m= i==2 ? smoothstep(1.,.55,d)*(.55+.45*smoothstep(.4,.9,d)) : smoothstep(1.,0.,d);
      float near=exp(-dot(rel,rel)*.2);
      float tw=.6+.4*sin(uTime*(.8+n*3.)+n*40.);
      c+=mix(vec3(.55,.65,.8),uLight,.6)*m*tw*(.02+near*power*(i==2?.14:.55));
    }
  }
  vec4 s=texture(uScene,uv);
  vec3 glow=(texture(uSoft,uv).rgb*.46+texture(uWide,uv).rgb*.6)*(1.-.35*uSkinAmt);
  if(uTrailAmount>0.) c+=texture(uTrail,uv).rgb*uTrailAmount*(1.-s.a);
  c=c*(1.-s.a)+s.rgb+glow*(1.-s.a*.45);
  c=(vec3(1.)-exp(-c*1.4))*1.05;
  c*=1.-pow(length((uv-.5)*vec2(1.,.8))*1.12,3.)*.5;
  c+=(h21(p+fract(uTime))-.5)/150.;
  o=vec4(c,1.);
}`;

export interface BodyLook {
  /** 0..1 how much it smears (stretch, echo): earlier frames linger. */
  trail?: number;
  /** How the pictures given with `picture` share the flesh. */
  skin?: SkinMix;
}

/** Full, then three cheaper steps. */
const TIERS = [
  { scale: 1, detail: 1, rays: true, dust: 3 },
  { scale: 0.8, detail: 0.85, rays: true, dust: 3 },
  { scale: 0.65, detail: 0.68, rays: false, dust: 2 },
  { scale: 0.5, detail: 0.52, rays: false, dust: 1 },
] as const;

export function createBody(canvas: HTMLCanvasElement, opts: { flat?: boolean; maxScale?: number; quality?: number | "auto" } = {}) {
  const gl = opts.flat ? null : tryGL(canvas, { alpha: false, preserveDrawingBuffer: false });
  let w = 1;
  let h = 1;
  let ratio = 1;
  let dpr = 1;
  let mesh: BodyMesh | null = null;
  let targets: Target[] = [];
  let trailNow = 0;
  let auto = opts.quality === undefined || opts.quality === "auto";
  let tier = auto ? 0 : Math.max(0, Math.min(TIERS.length - 1, opts.quality as number));
  let lastAt = 0;
  let cost = 16;
  let slow = 0;
  let quick = 0;
  const hdr = !!gl && !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
  const skin = gl ? createSkin(gl) : null;
  const gpu = gl
    ? {
        mesh: new Program(gl, MESH_VS, MESH_FS, { a_pos: 0, a_col: 1, a_uvm: 2, a_nrm: 3 }),
        blur: new Program(gl, QUAD_VS, BLUR_FS),
        rays: new Program(gl, QUAD_VS, RAYS_FS),
        trail: new Program(gl, QUAD_VS, TRAIL_FS),
        stage: new Program(gl, QUAD_VS, STAGE_FS),
        quad: fullscreen(gl),
        vao: gl.createVertexArray(),
        buf: gl.createBuffer(),
      }
    : null;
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
    attr(3, 3, 9);
    gl.bindVertexArray(null);
  }

  const sized = () => {
    const t = TIERS[tier]!;
    dpr = Math.min(ratio, opts.maxScale ?? 2) * (gl ? t.scale : 1);
    if (!gl) dpr = Math.min(dpr, 1.5);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    if (gl) {
      for (const x of targets) x.dispose();
      const at = (k: number) => new Target(gl, Math.max(1, Math.round(canvas.width / k)), Math.max(1, Math.round(canvas.height / k)), hdr);
      // scene, two quarters, two twelfths, rays, two halves for the trail
      targets = [at(1), at(4), at(4), at(12), at(12), at(4), at(2), at(2)];
      for (const x of targets) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, x.fb);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
    }
  };

  const drawGL = (m: BodyMesh, input: BodyInput, look: BodyLook) => {
    if (!gl || !gpu) return;
    const [scene, a, b, c, d, rays, t0, t1] = targets as [Target, Target, Target, Target, Target, Target, Target, Target];
    const under = skin?.draw(look.skin, input.genome?.symmetry ?? 6, input.time, input.seed, tier < 2 ? 320 : 224) ?? null;
    // how much of it is covered at all, so arriving pictures fade in
    const amount = under ? Math.min(1, look.skin!.shares.reduce((a, b) => a + b, 0) * 4) : 0;
    const tint = under ? look.skin?.tint : undefined;
    const light: [number, number, number] = tint ? [0, 1, 2].map((i) => m.light.color[i]! * 0.4 + tint[i]! * 0.6) as [number, number, number] : m.light.color;
    const pass = (t: Target | null, W: number, H: number) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t?.fb ?? null);
      gl.viewport(0, 0, W, H);
    };
    pass(scene, scene.w, scene.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gpu.mesh
      .use()
      .f2("uSize", w, h)
      .f3("uHeart", [m.heart.x, m.heart.y, m.light.r * 0.75])
      .f3("uHeartCol", heartColor(input))
      .tex("uSkin", 0, under)
      .f1("uSkinAmt", amount)
      .f3("uSkinAt", [m.light.x, m.light.y, m.light.r]);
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
    const t = TIERS[tier]!;
    const centre: [number, number] = [m.light.x / w, 1 - m.light.y / h];
    if (t.rays) {
      pass(rays, rays.w, rays.h);
      gpu.rays.use().tex("uTex", 0, b.tex).f2("uCentre", centre[0], centre[1]).f1("uTime", input.time);
      gpu.quad.draw();
    }
    const trail = look.trail ?? 0;
    let trailTex = t0;
    if (trail > 0.02 || trailNow > 0.02) {
      trailNow = Math.max(trail, trailNow * 0.93);
      pass(t1, t1.w, t1.h);
      gpu.trail
        .use()
        .tex("uTex", 0, scene.tex)
        .tex("uPrev", 1, t0.tex)
        .f2("uCentre", centre[0], centre[1])
        .f1("uDecay", 0.86 + 0.1 * trailNow)
        .f1("uGrow", 1 + 0.012 * trailNow);
      gpu.quad.draw();
      targets[6] = t1;
      targets[7] = t0;
      trailTex = t1;
    } else trailNow = 0;
    pass(null, canvas.width, canvas.height);
    gpu.stage
      .use()
      .tex("uScene", 0, scene.tex)
      .tex("uSoft", 1, b.tex)
      .tex("uWide", 2, d.tex)
      .tex("uRays", 3, rays.tex)
      .tex("uTrail", 4, trailTex.tex)
      .f2("uSize", w, h)
      .tex("uSkin", 5, under)
      .f1("uSkinAmt", amount)
      .f3("uLight", light)
      .f4("uAt", m.light.x, m.light.y, m.light.r, m.light.power)
      .f1("uImpact", input.pose.impact)
      .f1("uTime", input.time)
      .f1("uLift", input.pose.lift)
      .f1("uTrailAmount", trailNow > 0.02 ? Math.min(0.75, trailNow) : 0)
      .f1("uRaysOn", t.rays ? 1 : 0)
      .f1("uDust", t.dust);
    gpu.quad.draw();
  };

  const draw2d = (m: BodyMesh) => {
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "#070910";
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = "lighter";
    const { x: lx, y: ly, r, color, power } = m.light;
    const rgb = (c: ArrayLike<number>, at: number) => `${(c[at]! * 255) | 0},${(c[at + 1]! * 255) | 0},${(c[at + 2]! * 255) | 0}`;
    const halo = g.createRadialGradient(lx, ly, 0, lx, ly, r * 2.6);
    halo.addColorStop(0, `rgba(${rgb(color, 0)},${(0.16 * power).toFixed(3)})`);
    halo.addColorStop(1, `rgba(${rgb(color, 0)},0)`);
    g.fillStyle = halo;
    g.fillRect(0, 0, w, h);
    const d = m.data;
    for (let i = 0; i < m.count; i += 3) {
      const o = i * STRIDE;
      const mat = Math.floor(d[o + 8]!);
      if (mat === Mat.Dot || mat === Mat.Plate) {
        // a quad: the first and third corners are opposite
        const x = (d[o]! + d[o + 2 * STRIDE]!) / 2;
        const y = (d[o + 1]! + d[o + 2 * STRIDE + 1]!) / 2;
        const size = Math.max(0.5, Math.hypot(d[o + 2 * STRIDE]! - d[o]!, d[o + 2 * STRIDE + 1]! - d[o + 1]!) / 2.8);
        g.fillStyle = `rgba(${rgb(d, o + 2)},${(d[o + 5]! * (mat === Mat.Dot ? 0.35 : 0.8)).toFixed(3)})`;
        g.beginPath();
        g.arc(x, y, mat === Mat.Dot ? size * 0.6 : size, 0, Math.PI * 2);
        g.fill();
        i += 3;
        continue;
      }
      const alpha = ((d[o + 5]! + d[o + STRIDE + 5]! + d[o + 2 * STRIDE + 5]!) / 3) * (mat === Mat.Membrane ? 0.3 : 0.55);
      if (alpha < 0.012) continue;
      g.fillStyle = `rgba(${rgb(d, o + 2)},${Math.min(1, alpha).toFixed(3)})`;
      g.beginPath();
      g.moveTo(d[o]!, d[o + 1]!);
      g.lineTo(d[o + STRIDE]!, d[o + STRIDE + 1]!);
      g.lineTo(d[o + 2 * STRIDE]!, d[o + 2 * STRIDE + 1]!);
      g.fill();
    }
  };

  /** Steps the quality down when frames run long, and back up after a long quiet spell. */
  const pace = () => {
    if (!auto || !gl) return;
    const now = performance.now();
    const dt = now - lastAt;
    lastAt = now;
    if (dt > 250) return;
    cost += (dt - cost) * 0.08;
    slow = cost > 24 ? slow + 1 : 0;
    quick = cost < 17.8 ? quick + 1 : 0;
    if (slow > 45 && tier < TIERS.length - 1) {
      tier++;
      slow = 0;
      sized();
    } else if (quick > 600 && tier > 0) {
      tier--;
      quick = 0;
      sized();
    }
  };

  return {
    /** Gives one of the four places under the skin a picture (kept until replaced or set to null). */
    picture(slot: number, picture: TexImageSource | null) {
      skin?.set(slot, picture);
    },
    resize(width: number, height: number, devicePixels = 1) {
      w = Math.max(1, width);
      h = Math.max(1, height);
      ratio = devicePixels;
      sized();
    },
    render(input: BodyInput, look: BodyLook = {}) {
      pace();
      mesh = buildBody(input, w, h, gl ? TIERS[tier]!.detail : 0.45);
      if (gl) drawGL(mesh, input, look);
      else draw2d(mesh);
    },
    /** "auto", or a fixed step: 0 is full. */
    quality(next: number | "auto") {
      auto = next === "auto";
      const want = next === "auto" ? 0 : Math.max(0, Math.min(TIERS.length - 1, next));
      if (want !== tier) {
        tier = want;
        sized();
      }
    },
    tier: () => tier,
    hit: (x: number, y: number): string | null => (mesh ? hitBody(mesh, x, y) : null),
    /** Where the body is now: centre and radius in CSS px. */
    where: (): { x: number; y: number; r: number } | null => (mesh ? { x: mesh.light.x, y: mesh.light.y, r: mesh.light.r } : null),
    /** The last frame's shape, for hands and labels. */
    mesh: (): BodyMesh | null => mesh,
    dispose() {
      if (gl && gpu) {
        for (const t of targets) t.dispose();
        gpu.mesh.dispose();
        gpu.blur.dispose();
        gpu.rays.dispose();
        gpu.trail.dispose();
        gpu.stage.dispose();
        gpu.quad.dispose();
        skin?.dispose();
        gl.deleteBuffer(gpu.buf);
        gl.deleteVertexArray(gpu.vao);
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      }
    },
  };
}

/** The colour of the light inside it: the heart's, if it has one singing. */
function heartColor(input: BodyInput): [number, number, number] {
  const g = input.genome;
  if (!g) return [0.4, 0.2, 0.12];
  const organ = g.organs.find((o) => o.system === "heart");
  const stem = organ && input.stems.find((s) => s.id === organ.stem);
  const k = stem ? (stem.grow ?? (stem.muted ? 0 : 1)) * (0.2 + stem.level * 0.7) : 0.08;
  return [g.palette.heart[0] * k, g.palette.heart[1] * k, g.palette.heart[2] * k];
}

export type BodyRenderer = ReturnType<typeof createBody>;
