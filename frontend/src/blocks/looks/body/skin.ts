/**
 * Pictures under the skin. Up to four of them (a host's album covers) are
 * folded into the body's own symmetry on a small target, each holding as much
 * of the flesh as its share says, their borders bleeding into each other like
 * ink. The mesh, the floor and the water read that one target.
 */
import { FULLSCREEN_VS, Target } from "@/viz/gl/core";
import { fullscreen, Program } from "../common/gl";

export const SKIN_SLOTS = 4;
/** The target reaches this many body radii either side of the centre. */
export const SKIN_REACH = 1.8;

export interface SkinMix {
  /** Each slot's share of the flesh, 0..1. Together they are at most 1. */
  shares: readonly number[];
  /** The share left bare (songs with no picture). */
  bare: number;
  /** The pictures' colour, for the light the body throws around itself. */
  tint?: readonly [number, number, number];
}

const SKIN_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uPic0, uPic1, uPic2, uPic3;
uniform vec4 uShare; uniform float uBare, uFolds, uTime, uSeed;
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
// one picture seen through the fold: each turns its own way and wanders
vec3 picture(sampler2D pic, float k, float f, float r, float zoom){
  float turn=k*1.7+uTime*.012;
  vec2 at=vec2(cos(f+turn), sin(f+turn))*r*zoom;
  at+=.5+vec2(.09*sin(uTime*.071+k*2.1), .09*cos(uTime*.057+k*3.3));
  return texture(pic, at).rgb;
}
void main(){
  vec2 p=(uv-.5)*2.*${SKIN_REACH.toFixed(2)};
  float t=uTime;
  // the tissue it lies in never quite holds still
  vec2 warp=vec2(vn(p*1.6+vec2(t*.09,uSeed)), vn(p*1.6+vec2(uSeed+7.,-t*.08)))-.5;
  vec2 w=p+warp*.34;
  float r=length(w);
  float a=atan(w.y,w.x+1e-5)+sin(t*.043)*.7+r*.22*sin(t*.061);
  float seg=6.2831853/uFolds;
  float f=abs(mod(a,seg)-seg*.5);
  // territories: noise decides where each one is, its share how much it gets
  vec2 q=p*2.2+warp*1.8;
  vec4 ground=vec4(
    vn(q+vec2(3.1+t*.05,uSeed)), vn(q+vec2(17.4,t*.047+uSeed)),
    vn(q+vec2(31.7-t*.043,5.2)), vn(q+vec2(47.9,29.3-t*.051)));
  float none=vn(q+vec2(63.2+t*.037,11.8));
  vec4 s=uShare*exp(ground*10.);
  float sb=uBare*exp(none*10.);
  float sum=s.x+s.y+s.z+s.w+sb+1e-6;
  s/=sum;
  vec3 col=vec3(0.);
  float zoom=.45+.035*sin(t*.11);
  float ripple=.012*sin(r*11.-t*1.3);
  if(s.x>.004) col+=picture(uPic0,0.,f,r+ripple,zoom)*s.x;
  if(s.y>.004) col+=picture(uPic1,1.,f,r+ripple,zoom)*s.y;
  if(s.z>.004) col+=picture(uPic2,2.,f,r+ripple,zoom)*s.z;
  if(s.w>.004) col+=picture(uPic3,3.,f,r+ripple,zoom)*s.w;
  float cover=s.x+s.y+s.z+s.w;
  // where two meet, a thin bright seam
  float top=max(max(max(s.x,s.y),max(s.z,s.w)),sb/sum);
  float seam=pow(clamp((1.-top)*2.,0.,1.),3.);
  col+=(col*.9+.12*(.5+.5*cos(6.283*(r*.5-t*.06+vec3(0.,.33,.67)))))*seam*cover;
  o=vec4(col,cover);
}`;

export function createSkin(gl: WebGL2RenderingContext) {
  let program: Program | null = null;
  let broken = false;
  /** The tissue turns slowly: it is folded anew every other frame, or at once when a picture changes. */
  let stale = true;
  let turn = 0;
  let quad: ReturnType<typeof fullscreen> | null = null;
  let target: Target | null = null;
  const held: Array<{ picture: TexImageSource; tex: WebGLTexture } | null> = Array.from({ length: SKIN_SLOTS }, () => null);

  const drop = (slot: number) => {
    const h = held[slot];
    if (h) gl.deleteTexture(h.tex);
    held[slot] = null;
  };

  return {
    /** Gives a slot its picture (uploaded once), or lets go of it. */
    set(slot: number, picture: TexImageSource | null): void {
      if (slot < 0 || slot >= SKIN_SLOTS || held[slot]?.picture === picture) return;
      drop(slot);
      stale = true;
      if (!picture) return;
      const tex = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
      held[slot] = { picture, tex };
    },
    /** Folds them for this frame. null = nothing under the skin: draw as ever. */
    draw(mix: SkinMix | undefined, folds: number, time: number, seed: number, side: number): WebGLTexture | null {
      const share = (i: number) => (held[i] ? Math.max(0, mix?.shares[i] ?? 0) : 0);
      const s = [share(0), share(1), share(2), share(3)] as const;
      if (broken || s[0] + s[1] + s[2] + s[3] < 0.002) return null;
      try {
        program ??= new Program(gl, FULLSCREEN_VS, SKIN_FS);
      } catch (e) {
        console.error(e);
        broken = true;
        return null;
      }
      quad ??= fullscreen(gl);
      if (!target || target.w !== side) {
        target?.dispose();
        target = new Target(gl, side, side, false);
        stale = true;
      }
      turn ^= 1;
      if (!stale && turn) return target.tex;
      stale = false;
      target.bind();
      gl.disable(gl.BLEND);
      const p = program.use();
      for (let i = 0; i < SKIN_SLOTS; i++) p.tex(`uPic${i}`, i, held[i]?.tex ?? null);
      p.f4("uShare", s[0], s[1], s[2], s[3])
        .f1("uBare", Math.max(0, mix?.bare ?? 0))
        .f1("uFolds", Math.max(3, folds))
        .f1("uTime", time)
        .f1("uSeed", (seed % 97) * 0.37);
      quad.draw();
      return target.tex;
    },
    dispose(): void {
      for (let i = 0; i < SKIN_SLOTS; i++) drop(i);
      target?.dispose();
      program?.dispose();
      quad?.dispose();
    },
  };
}
