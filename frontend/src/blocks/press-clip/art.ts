/**
 * The printed art of a frame: one WebGL2 pass that screens the print's own ink
 * densities (and the album covers) into halftone dots, each ink on its own
 * plate at its own angle, so plates can slip, swell and be squeegeed across.
 */
import { fieldsOf } from "@/blocks/looks/press/field";
import { inkAt, PAPER } from "@/blocks/looks/press/inks";
import { cropOf, rasterise, SCREENS } from "@/blocks/looks/press/renderer";
import { COVER, type PressPrint } from "@/blocks/looks/press/types";
import { fullscreen, Program, tryGL } from "@/blocks/looks/common/gl";
import { hash } from "@/blocks/looks/common/rand";
import type { Layout } from "./layout";
import type { ClipSpec } from "./types";

const VS = `#version 300 es
in vec2 a_pos;
void main(){ gl_Position=vec4(a_pos,0.,1.); }`;

const FS = `#version 300 es
precision highp float;
precision highp int;
out vec4 o;
uniform sampler2D uField, uCover, uNoise;
uniform vec2 uRes, uMid, uOff[4], uPan, uShift;
uniform vec4 uArt, uCrop[4];
uniform vec3 uInk[4], uPaper;
uniform vec2 uRip[3];
uniform float uHas[4], uPresence[4];
uniform float uUnit, uSpin, uTurn, uPitch, uSwell, uLift, uSweep, uWipe, uSeed, uNight, uLinear, uGroundZoom;
uniform int uCount, uPlate, uUnder;

float h21(vec2 p){ uvec2 q=uvec2(ivec2(floor(p))+ivec2(8192)); uint h=q.x*1597334677u ^ q.y*3812015801u ^ uint(uSeed)*2246822519u; h*=2654435761u; return float(h>>8)/16777216.; }
/* value noise, read from a tile of random numbers */
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return textureLod(uNoise, (i+f+.5)/256., 0.).r; }
const float SCREEN[4]=float[4](__SCREENS__);
mat2 turn(float a){ return mat2(cos(a), sin(a), -sin(a), cos(a)); }

/* frame pixels to the sheet's own units (1 wide, 1.2 tall) */
vec2 sheetAt(vec2 c){
  vec2 v=turn(-uSpin-uTurn)*((c-uMid)/uUnit);
  return v+vec2(.5,.564)+uPan;
}

void main(){
  vec2 px=vec2(gl_FragCoord.x, uRes.y-gl_FragCoord.y);
  float s=min(uRes.x,uRes.y)/1080.;
  vec2 q=px/s;                        // design pixels, for grain
  float fibre=vn(vec2(q.x*.55+q.y*.12, q.y*.09))*.5+vn(q*.42)*.5;
  float tooth=vn(q*.9);
  float grain=(vn(q/150.)-.5)*.02+(fibre-.5)*.04+(tooth-.5)*.035;
  vec3 col=uPaper*(1.+grain*mix(1.,2.2,uNight));
  float p=uPitch;
  vec2 artMid=uArt.xy+uArt.zw*.5;
  float artSpan=max(uArt.z,uArt.w);
  for(int i=0;i<uCount;i++){
    mat2 R=turn(SCREEN[i]);
    vec2 pos=px-uOff[i];
    // the printed window, a plate at a time: a slipped plate bleeds into the margin
    vec2 in0=pos-uArt.xy, in1=uArt.xy+uArt.zw-pos;
    float edge=(vn(q*.11+float(i)*7.)-.5)*2.6*s;
    float win=smoothstep(-.8,.8,min(min(in0.x,in0.y),min(in1.x,in1.y))+edge);
    if(win<=0.) continue;
    vec2 g=transpose(R)*pos/p;
    vec2 base=floor(g-.5);
    float cov=0.;
    float rough=(vn(q*.55+float(i)*9.)-.5)*p*.13;
    for(int k=0;k<4;k++){
      vec2 cell=base+vec2(k&1, k>>1)+.5;
      vec2 c=R*(cell*p);
      float dist=length(pos-c)+rough;
      if(dist>p*1.12) continue;
      vec2 sh=sheetAt(c);
      vec4 f=vec4(0);
      if(sh.x>0.&&sh.x<1.&&sh.y>0.&&sh.y<1.2) f=textureLod(uField, vec2(sh.x, sh.y/1.2), 0.);
      float d=f[i];
      if(uHas[i]>0. && d>0.){
        vec2 v=(sh-vec2(.5,.6))/1.2; float cs=cos(uCrop[i].w), sn=sin(uCrop[i].w);
        float t=textureLod(uCover, vec2(cs*v.x+sn*v.y, cs*v.y-sn*v.x)*uCrop[i].z+uCrop[i].xy, 0.)[i];
        d=min(1., d*(.28+1.15*t));
      }
      d*=uPresence[i];
      // the sweep: ink is wettest just behind the roller
      if(d>0.){
        float behind;
        if(uLinear>.5) behind=fract(uSweep-sh.x*1.2+4.);
        else { vec2 r=c-uMid; behind=fract(uSweep-(atan(r.y,r.x)/6.2831853+.25)+4.); }
        d=min(1.25, d*(.86+.45*exp(-behind*6.)));
      }
      // rings thrown out by the hits
      float far=length(c-uMid), rings=0.;
      for(int j=0;j<3;j++){
        float ring=(far-(uUnit*.16+uRip[j].x*uUnit*1.25))/(uUnit*.032);
        rings+=uRip[j].y*exp(-ring*ring);
      }
      float all=d*(1.+rings*.6)*(1.+uSwell);
      if(all<=.012) continue;
      float rad=sqrt(min(all,1.3))*.72*p*(1.+(h21(cell+float(i)*31.)-.5)*.14);
      cov=max(cov, 1.-smoothstep(rad-1., rad+1., dist));
    }
    // the ground: the leading song's photograph, full bleed, in a coarser screen,
    // knocked back under the figure
    float front=uWipe*1.16-.08+(vn(vec2(q.y/120., 1.))-.5)*.03;
    if(i==((pos.x-uArt.x)/uArt.z<front?uPlate:uUnder)){
      float gp=p*1.75;
      mat2 T=turn(SCREEN[i]+.52);
      vec2 gb=floor(transpose(T)*pos/gp-.5);
      for(int k=0;k<4;k++){
        vec2 cell=gb+vec2(k&1, k>>1)+.5;
        vec2 c=T*(cell*gp);
        float dist=length(pos-c)+rough*1.6;
        if(dist>gp*.9) continue;
        float t;
        if(uHas[i]>0.){
          vec2 v=(c-artMid)/artSpan*uGroundZoom;
          vec2 uv=turn((h21(vec2(float(i),9.))-.5)*.16)*v+.5+uShift;
          t=smoothstep(.06,.96,textureLod(uCover, clamp(uv,0.,1.), 0.)[i]);
          t=t*(.11+.15*t)+.012+.045*uLift;
        } else {
          float r=length(c-uMid)/artSpan;
          t=.015+.05*uLift+.14*smoothstep(.2,.85,r)+.05*sin(r*46.-uSweep*6.2831853)*smoothstep(.22,.5,r);
        }
        vec2 sh=sheetAt(c);
        vec4 f=vec4(0);
        if(sh.x>0.&&sh.x<1.&&sh.y>0.&&sh.y<1.2) f=textureLod(uField, vec2(sh.x, sh.y/1.2), 0.);
        t*=1.-.85*smoothstep(0.,.14,max(max(f.x,f.y),max(f.z,f.w)));
        float far=length(c-uMid);
        for(int j=0;j<3;j++){
          float ring=(far-(uUnit*.16+uRip[j].x*uUnit*1.25))/(uUnit*.032);
          t+=uRip[j].y*exp(-ring*ring)*(.14+t*.9);
        }
        if(t<=.012) continue;
        float rad=sqrt(min(t,1.))*.72*gp*(1.+uSwell*.35);
        cov=max(cov, 1.-smoothstep(rad-1., rad+1., dist));
      }
    }
    // the wet bead at the squeegee
    float along=(px.x-uArt.x)/uArt.z;
    float ragged=(vn(vec2(q.y/150., float(i)))-.5)*.035+(vn(vec2(q.y/19., 3.))-.5)*.007;
    if(i==uPlate && uWipe<1.){
      float fr=uWipe*1.16-.08+ragged;
      cov=max(cov, smoothstep(.05,.0,fr-along)*step(along,fr)*(.8+.2*vn(q/9.)));
    }
    float mottle=.92+.08*vn(q/23.+float(i)*13.)-.14*smoothstep(.7,.92,vn(q*.71+float(i)*5.))-.08*smoothstep(.55,.9,fibre);
    float a=clamp(cov*win*mottle,0.,1.);
    if(uNight>.5) col=1.-(1.-col)*(1.-uInk[i]*a*.92);
    else col*=mix(vec3(1.), uInk[i], a*.96);
  }
  o=vec4(col,1.);
}`;

const NIGHT = [0.075, 0.066, 0.11] as const;

const unbase64 = (b: string): Uint8Array => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));

export interface ArtState {
  spin: number;
  pan: [number, number];
  unit: number;
  /** Per plate, in pixels. */
  off: [number, number][];
  presence: number[];
  swell: number;
  lift: number;
  sweep: number;
  plate: number;
  under: number;
  wipe: number;
  ripples: [number, number][];
  groundZoom: number;
  shift: [number, number];
}

export interface Art {
  /** The canvas now holds the frame's art. */
  draw(state: ArtState): void;
  readonly canvas: OffscreenCanvas;
  dispose(): void;
}

export const LINEAR: ReadonlySet<string> = new Set(["bands", "weave", "mirror"]);

export function createArt(spec: ClipSpec, at: Layout): Art {
  const W = spec.width;
  const H = spec.height;
  const canvas = new OffscreenCanvas(W, H);
  const gl = tryGL(canvas as unknown as HTMLCanvasElement);
  if (!gl) throw new Error("This computer can't draw the print (WebGL2)");
  const quad = fullscreen(gl);
  const prog = new Program(gl, VS, FS.replace("__SCREENS__", SCREENS.join(",")));

  const print: PressPrint = {
    id: spec.press.id,
    seed: spec.press.seed,
    layout: spec.press.layout,
    angle: spec.press.angle,
    groups: spec.press.groups.map((g) => ({ id: g.id, ink: g.ink, lanes: g.lanes, cover: g.cover ? unbase64(g.cover) : undefined })),
  };
  const n = Math.min(4, print.groups.length);
  const texture = (unit: number, w: number, h: number, data: Uint8Array) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    return t;
  };
  const grid = rasterise(fieldsOf(print, 0.09), 480);
  const field = texture(0, grid.w, grid.h, grid.data);
  const some = print.groups.some((g) => g.cover);
  const side = some ? COVER : 1;
  const tones = new Uint8Array(side * side * 4);
  if (some)
    print.groups.slice(0, 4).forEach((g, i) => {
      if (g.cover) for (let k = 0; k < side * side; k++) tones[k * 4 + i] = g.cover[k]!;
    });
  const covers = texture(1, side, side, tones);
  const speckle = new Uint8Array(256 * 256 * 4);
  for (let k = 0; k < 256 * 256; k++) speckle[k * 4] = Math.floor(hash(k, 3, 11) * 256);
  const noise = texture(2, 256, 256, speckle);
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.REPEAT);

  const night = spec.style === "night";
  const inks = new Float32Array(12);
  print.groups.slice(0, 4).forEach((g, i) => {
    const rgb = inkAt(g.ink).rgb;
    // on black stock the inks are pulled up to glow
    const top = Math.max(...rgb);
    inks.set(night ? rgb.map((v) => Math.min(1, (v / top) * 0.96 + 0.04)) : rgb, i * 3);
  });
  const linear = LINEAR.has(print.layout);

  return {
    canvas,
    draw(state) {
      gl.viewport(0, 0, W, H);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, field);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, covers);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, noise);
      prog.use();
      const off = new Float32Array(8);
      const has = new Float32Array(4);
      const presence = new Float32Array(4);
      for (let i = 0; i < n; i++) {
        off.set(state.off[i] ?? [0, 0], i * 2);
        has[i] = print.groups[i]!.cover ? 1 : 0;
        presence[i] = state.presence[i] ?? 1;
      }
      gl.uniform2fv(prog.loc("uOff"), off);
      gl.uniform1fv(prog.loc("uHas"), has);
      gl.uniform1fv(prog.loc("uPresence"), presence);
      gl.uniform3fv(prog.loc("uInk"), inks);
      gl.uniform2fv(prog.loc("uRip"), state.ripples.flat());
      gl.uniform4fv(prog.loc("uCrop"), [0, 1, 2, 3].flatMap((i) => cropOf(print, i)));
      prog
        .i1("uField", 0)
        .i1("uCover", 1)
        .i1("uNoise", 2)
        .i1("uCount", n)
        .i1("uPlate", state.plate)
        .i1("uUnder", state.under)
        .f2("uRes", W, H)
        .f2("uMid", at.cx, at.cy)
        .f2("uPan", state.pan[0], state.pan[1])
        .f2("uShift", state.shift[0], state.shift[1])
        .f3("uPaper", night ? NIGHT : PAPER)
        .f1("uUnit", state.unit)
        .f1("uSpin", state.spin)
        // time runs down a tall frame for the designs that run along
        .f1("uTurn", linear && at.format === "tall" ? Math.PI / 2 : 0)
        .f1("uPitch", (Math.min(W, H) / 1080) * 13.2)
        .f1("uSwell", state.swell)
        .f1("uLift", state.lift)
        .f1("uSweep", state.sweep)
        .f1("uWipe", state.wipe)
        .f1("uSeed", Math.floor(hash(spec.press.seed, 4) * 997))
        .f1("uNight", night ? 1 : 0)
        .f1("uLinear", linear ? 1 : 0)
        .f1("uGroundZoom", state.groundZoom);
      gl.uniform4f(prog.loc("uArt"), at.art.x, at.art.y, at.art.w, at.art.h);
      quad.draw();
    },
    dispose() {
      prog.dispose();
      gl.deleteTexture(field);
      gl.deleteTexture(covers);
      gl.deleteTexture(noise);
      quad.dispose();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
