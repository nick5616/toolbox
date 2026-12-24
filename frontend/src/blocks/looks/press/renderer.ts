/**
 * Overprint's printing press.
 *
 *   const press = createPress();
 *   const sheet = press.render(print, 360);           // a cached bitmap for the wall
 *   const live = press.render(print, 720, { playhead: 0.4 }); // the hovered one
 *   press.render(print, 3600);                        // print size, same code
 *   press.dispose();
 *
 * Each song's ink density is computed on a grid (pure, see field.ts) and a
 * WebGL2 shader screens it: real halftone dots per ink at its own angle, grain
 * from the drum, then multiplied onto paper so inks make third colours.
 * Without WebGL2 the dots are drawn with Canvas2D. The returned canvas is
 * cached and shared: draw it, don't draw on it.
 */
import { canvas2d, fullscreen, Program, tryGL } from "../common/gl";
import { hash, noise1, rgba, seedOf } from "../common/rand";
import { fieldsOf, SHEET, type Field } from "./field";
import { inkAt, PAPER } from "./inks";
import { COVER, type PressPrint, type PressState } from "./types";

/** Screen angle per ink slot, radians: far enough apart to make rosettes, not moiré. */
export const SCREENS = [0.26, 1.31, 0.79, 0.02];
/** Dot pitch as a fraction of the sheet's width. */
export const PITCH = 1 / 108;

/** Coarser on small sheets, so a thumbnail still reads as halftone and not mush. */
export const pitchFor = (width: number): number => Math.max(PITCH, 3.6 / width);

const VS = `#version 300 es
in vec2 a_pos;
void main(){ gl_Position=vec4(a_pos,0.,1.); }`;

const FS = `#version 300 es
precision highp float;
precision highp int;
out vec4 o;
uniform sampler2D uField, uCover;
uniform float uHas[4];
uniform vec4 uCrop[4];
uniform vec2 uRes, uOff[4];
uniform vec3 uInk[4], uPaper;
uniform float uAng[4], uProgress, uSeed, uTorn, uCurl, uPlay, uPitch, uLinear;
uniform int uCount;
float h21(vec2 p){ uvec2 q=uvec2(ivec2(p)+ivec2(8192)); uint h=q.x*1597334677u ^ q.y*3812015801u ^ uint(uSeed)*2246822519u; h*=2654435761u; return float(h>>8)/16777216.; }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec2 px=vec2(gl_FragCoord.x, uRes.y-gl_FragCoord.y);
  vec2 p=px/uRes.x;                 // sheet units: 1 wide
  float H=uRes.y/uRes.x;
  float aa=.9/uRes.x;
  vec2 q=p*1000.;                   // paper grain space
  float fibre=vn(vec2(q.x*.55+q.y*.12, q.y*.09))*.5+vn(q*.42)*.5;
  float tooth=vn(q*.9);
  vec3 col=uPaper*(1.+(vn(q/140.)-.5)*.018+(fibre-.5)*.035+(tooth-.5)*.028);
  float pitch=uPitch;
  for(int i=0;i<uCount;i++){
    float a=uAng[i]; mat2 R=mat2(cos(a), sin(a), -sin(a), cos(a));
    vec2 pi=p-uOff[i];
    vec2 g=transpose(R)*pi/pitch;
    float cov=0.;
    vec2 base=floor(g);
    for(int k=0;k<4;k++){
      vec2 cell=base+vec2(k&1, k>>1)+vec2(0.);
      vec2 c=R*(cell*pitch);
      float d=texture(uField, vec2(c.x, c.y/H))[i];
      if(uHas[i]>=0.){
        // the photograph: full strength where the song plays, a ghost of it on the rest of the sheet
        vec2 v=(c-vec2(.5,H*.5))/H; float cs=cos(uCrop[i].w), sn=sin(uCrop[i].w);
        float t=texture(uCover, vec2(cs*v.x+sn*v.y, cs*v.y-sn*v.x)*uCrop[i].z+uCrop[i].xy)[i];
        float in4=smoothstep(.035,.06,c.x)*smoothstep(.035,.06,1.-c.x)*smoothstep(.035,.06,c.y)*smoothstep(.075,.1,H-c.y);
        d=max(min(1., d*(.1+1.35*t)), uHas[i]*t*(.35+.65*t)*in4);
      }
      if(d<=.02) continue;
      float rad=sqrt(d)*.74*pitch*(1.+(vn(cell*1.7+float(i)*31.)-.5)*.16);
      float dist=length(pi-c)+(vn(q*.55+float(i)*9.)-.5)*pitch*.16;
      cov=max(cov, 1.-smoothstep(rad-aa, rad+aa, dist));
    }
    float film=1.;
    if(i>0 && uProgress<1.){
      float front=uProgress*1.14-.07+(vn(vec2(q.y/160., float(i)))-.5)*.022+(vn(vec2(q.y/21., 3.))-.5)*.004;
      film=1.-smoothstep(front-aa*2., front+aa*2., p.x);
      // the squeegee's bead of wet ink
      float bead=smoothstep(.022,0.,front-p.x)*step(p.x,front)*step(.04,p.x)*step(p.x,.96);
      cov=max(cov*film, bead*(.5+.4*vn(q/11.))*step(.04,p.y)*step(p.y,H-.04)); film=1.;
    }
    // drum mottle and paper showing through
    float mottle=.9+.1*vn(q/23.+float(i)*13.)-.16*smoothstep(.68,.92,vn(q*.71+float(i)*5.))-.1*smoothstep(.55,.9,fibre);
    col*=mix(vec3(1.), uInk[i], clamp(cov*mottle*film,0.,1.));
  }
  if(uPlay>=0.){
    vec2 c=vec2(.5, H*.47); vec2 d=p-c; float r=length(d);
    float ang=fract(atan(d.y,d.x)/6.2831853+.25-uPlay+.5)-.5;
    float line=1.-smoothstep(aa, aa*2.5, abs(ang)*6.2831853*r);
    float on=step(.02,r)*step(r,.47);
    if(uLinear>.5){ line=1.-smoothstep(aa, aa*2.5, abs(p.x-mix(.08,.92,uPlay))); on=step(.06,p.y)*step(p.y,H-.08); }
    col=mix(col, vec3(.09,.08,.13), line*.75*on);
  }
  float alpha=1.;
  if(uTorn>.5){
    // the tear runs across the lower part; above it survives
    float edge=H*(.74+.1*(vn(vec2(p.x*3.,uSeed))-.5)+ (p.x-.5)*.16*(h21(vec2(2,3))-.5)*2.)
      +(vn(vec2(p.x*19.,1.))-.5)*.05+(vn(vec2(p.x*90.,2.))-.5)*.014+(vn(q*.3)-.5)*.006;
    alpha=1.-smoothstep(edge-aa, edge+aa, p.y);
    float fib=smoothstep(.016+.012*vn(vec2(p.x*40.,7.)), 0., edge-p.y);
    col=mix(col, uPaper*1.04*(.94+.12*vn(vec2(q.x*.8,q.y*.2))), fib);
  }
  if(uCurl>0.){
    float c=uCurl*.3;
    float s=((1.-p.x)+(H-p.y))-c;       // < 0 beyond the fold
    if(s<0.){
      // the lifted corner: gone here, its back folded over
      alpha=0.;
    } else {
      float back=s;                      // mirrored flap just above the fold
      vec2 m=vec2(1.,H)-vec2(H-p.y, 1.-p.x); // reflection across the fold
      bool flap = back<c && (p.x>1.-c) && (p.y>H-c);
      if(flap){
        float shade=.82+.2*smoothstep(0.,c,back)-.12*smoothstep(c*.75,c,back)+(tooth-.5)*.03;
        col=uPaper*shade;
      } else {
        col*=1.-.22*smoothstep(c*.6,0.,back-c)*step(1.-c*1.5,p.x)*step(H-c*1.5,p.y);
      }
    }
  }
  o=vec4(col*alpha, alpha);
}`;

interface Fields {
  data: Uint8Array;
  w: number;
  h: number;
}

/** Densities for up to four songs, one per channel. Pure. */
export function rasterise(fields: Field[], w: number): Fields {
  const h = Math.round(w * SHEET);
  const data = new Uint8Array(w * h * 4);
  fields.slice(0, 4).forEach((f, i) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) data[(y * w + x) * 4 + i] = Math.round(f((x + 0.5) / w, (y + 0.5) / w) * 255);
    }
  });
  return { data, w, h };
}

const offsetOf = (print: PressPrint, i: number): [number, number] => {
  const o = print.registration?.[i];
  if (o) return [o[0] / 1000, o[1] / 1000];
  if (!i) return [0, 0];
  const s = seedOf(print.id, print.seed);
  return [(hash(i, 1, s) - 0.5) * 0.007, (hash(i, 2, s) - 0.5) * 0.007];
};

/** How strongly each song's photograph shows where it isn't playing: one song's is the ground, the others stay in their shapes. -1 = no photograph. */
export function grounds(print: PressPrint): number[] {
  const some = print.groups.slice(0, 4).flatMap((x, i) => (x.cover ? [i] : []));
  const ground = some[Math.floor(hash(5, 11, seedOf(print.id, print.seed)) * some.length)];
  return [0, 1, 2, 3].map((i) => (print.groups[i]?.cover ? (i === ground ? 0.5 : 0) : -1));
}

/** Which part of its cover a print uses: centre, size and turn. No two prints cut it the same way. */
export function cropOf(print: PressPrint, i: number): [number, number, number, number] {
  const s = seedOf(print.id, print.seed);
  const size = 0.5 + 0.5 * hash(i, 21, s);
  const slack = (1 - size) / 2;
  return [0.5 + (hash(i, 22, s) * 2 - 1) * slack, 0.5 + (hash(i, 23, s) * 2 - 1) * slack, size, (hash(i, 24, s) - 0.5) * 0.5];
}

interface Back {
  draw(print: PressPrint, grid: Fields, W: number, H: number, state: PressState): CanvasImageSource | null;
  dispose(): void;
}

function glBack(): Back | null {
  const canvas = document.createElement("canvas");
  const gl = tryGL(canvas);
  if (!gl) return null;
  const quad = fullscreen(gl);
  const prog = new Program(gl, VS, FS);
  const tex = gl.createTexture();
  const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  const covers = gl.createTexture();
  let held: Fields | null = null;
  let hung: PressPrint | null = null;
  /** The covers' tones, one ink a channel. */
  const hang = (print: PressPrint) => {
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, covers);
    if (hung === print) return;
    hung = print;
    const some = print.groups.some((x) => x.cover);
    const side = some ? COVER : 1;
    const data = new Uint8Array(side * side * 4);
    if (some)
      print.groups.slice(0, 4).forEach((x, i) => {
        if (x.cover) for (let k = 0; k < side * side; k++) data[k * 4 + i] = x.cover[k]!;
      });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, side, side, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  return {
    draw(print, grid, W, H, state) {
      if (W > max || H > max || gl.isContextLost()) return null;
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      gl.viewport(0, 0, W, H);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (held !== grid) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, grid.w, grid.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, grid.data);
        for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
        for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
        held = grid;
      }
      prog.use();
      const inks = new Float32Array(12);
      const off = new Float32Array(8);
      print.groups.slice(0, 4).forEach((g, i) => {
        inks.set(inkAt(g.ink).rgb, i * 3);
        off.set(offsetOf(print, i), i * 2);
      });
      gl.uniform3fv(prog.loc("uInk"), inks);
      gl.uniform2fv(prog.loc("uOff"), off);
      gl.uniform1fv(prog.loc("uAng"), SCREENS);
      hang(print);
      gl.uniform1fv(prog.loc("uHas"), grounds(print));
      gl.uniform4fv(prog.loc("uCrop"), print.groups.slice(0, 4).flatMap((_, i) => cropOf(print, i)));
      prog
        .i1("uField", 0)
        .i1("uCover", 1)
        .i1("uCount", Math.min(4, print.groups.length))
        .f2("uRes", W, H)
        .f3("uPaper", PAPER)
        .f1("uSeed", seedOf(print.id, print.seed) % 1000)
        .f1("uPitch", pitchFor(W))
        .f1("uProgress", state.progress ?? 1)
        .f1("uTorn", state.torn ? 1 : 0)
        .f1("uCurl", state.curl ?? 0)
        .f1("uPlay", state.playhead ?? -1)
        .f1("uLinear", print.layout === "bands" || print.layout === "mirror" || print.layout === "weave" ? 1 : 0);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      quad.draw();
      return canvas;
    },
    dispose() {
      prog.dispose();
      gl.deleteTexture(tex);
      gl.deleteTexture(covers);
      quad.dispose();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

/** The reduced path: the same screens, drawn dot by dot. */
export function flatPrint(print: PressPrint, grid: Fields, W: number, H: number, state: PressState = {}): HTMLCanvasElement {
  const { canvas, g } = canvas2d(W, H);
  if (state.torn) {
    const s = seedOf(print.id, print.seed);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(W, 0);
    for (let x = W; x >= 0; x -= W / 60) g.lineTo(x, H * (0.72 + 0.07 * noise1((x / W) * 9, s) + 0.02 * hash(Math.round(x), 3, s)));
    g.clip();
  }
  g.fillStyle = rgba(PAPER, 1);
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = "multiply";
  const pitch = pitchFor(W) * W;
  print.groups.slice(0, 4).forEach((group, i) => {
    const a = SCREENS[i]!;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const [ox, oy] = offsetOf(print, i);
    g.save();
    if (i && state.progress !== undefined) {
      g.beginPath();
      g.rect(0, 0, W * state.progress, H);
      g.clip();
    }
    const reach = Math.ceil(Math.hypot(W, H) / pitch);
    g.fillStyle = rgba(inkAt(group.ink).rgb, 0.92);
    g.beginPath();
    for (let u = -reach; u <= reach; u++) {
      for (let v = -reach; v <= reach; v++) {
        const x = (u * ca - v * sa) * pitch;
        const y = (u * sa + v * ca) * pitch;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        let d = grid.data[(Math.floor((y / H) * grid.h) * grid.w + Math.floor((x / W) * grid.w)) * 4 + i]! / 255;
        if (group.cover) {
          const [cx, cy, size] = cropOf(print, i);
          const at = (v: number, half: number, mid: number) => Math.max(0, Math.min(COVER - 1, Math.floor((((v - half) / H) * size + mid) * COVER)));
          d = Math.min(1, d * (0.1 + (1.35 * group.cover[at(y, H / 2, cy) * COVER + at(x, W / 2, cx)]!) / 255));
        }
        if (d <= 0.02) continue;
        const rad = Math.sqrt(d) * 0.72 * pitch;
        g.moveTo(x + ox * W + rad, y + oy * W);
        g.arc(x + ox * W, y + oy * W, rad, 0, Math.PI * 2);
      }
    }
    g.fill();
    g.restore();
  });
  return canvas;
}

/** Registration marks in every ink and the pencil a printmaker leaves. */
function marks(g: CanvasRenderingContext2D, print: PressPrint, W: number, state: PressState) {
  const s = W / 1000;
  g.save();
  g.globalCompositeOperation = "multiply";
  g.lineWidth = Math.max(0.6, 1.7 * s);
  for (const [x, y] of [
    [34, 34],
    [966, 34],
    [34, SHEET * 1000 - 34],
    [966, SHEET * 1000 - 34],
  ] as const) {
    if (state.torn && y > 600) continue;
    if (state.curl && x > 500 && y > 600) continue;
    print.groups.slice(0, 4).forEach((group, i) => {
      const [ox, oy] = offsetOf(print, i);
      const cx = (x + ox * 1000) * s;
      const cy = (y + oy * 1000) * s;
      g.strokeStyle = inkAt(group.ink).hex;
      g.beginPath();
      g.arc(cx, cy, 9 * s, 0, Math.PI * 2);
      g.moveTo(cx - 17 * s, cy);
      g.lineTo(cx + 17 * s, cy);
      g.moveTo(cx, cy - 17 * s);
      g.lineTo(cx, cy + 17 * s);
      g.stroke();
    });
  }
  if (!state.torn && W >= 240) {
    const seed = seedOf(print.id, print.seed);
    const y = (SHEET * 1000 - 30) * s;
    g.fillStyle = "rgba(70,66,72,.82)";
    g.font = `italic ${22 * s}px "Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif`;
    g.fillText(`${1 + (seed % 29)}/30`, 76 * s, y + 6 * s);
    g.textAlign = "right";
    // a song printed in two colours is still named once
    const names = [...new Set(print.groups.map((x) => x.name ?? x.id))].join("  ×  ");
    if (!state.curl) g.fillText(names, 924 * s, y + 6 * s, 560 * s);
    // ink swatches, as on a proof
    print.groups.slice(0, 4).forEach((group, i) => {
      g.fillStyle = inkAt(group.ink).hex;
      g.beginPath();
      for (let k = 0; k < 3; k++) g.rect((150 + i * 52 + k * 13) * s, y - (10 - noise1(i * 3 + k, seed) * 2) * s, (11 - k * 0.5) * s, 15 * s);
      g.globalAlpha = 0.9;
      g.fill();
      g.globalAlpha = 1;
    });
  }
  g.restore();
}

export interface PressOptions {
  /** How many bitmaps to keep. */
  keep?: number;
  flat?: boolean;
}

export function createPress(opts: PressOptions = {}) {
  let back = opts.flat ? null : glBack();
  const keep = opts.keep ?? 24;
  const sheets = new Map<string, HTMLCanvasElement>();
  const grids = new WeakMap<PressPrint, Map<number, Fields>>();
  const ids = new WeakMap<PressPrint, number>();
  let next = 0;

  const gridFor = (print: PressPrint, width: number): Fields => {
    // Fine enough that the screen, not the grid, is what you see.
    const n = Math.max(220, Math.min(720, Math.round(width / 2) * 2));
    let m = grids.get(print);
    if (!m) grids.set(print, (m = new Map()));
    let f = m.get(n);
    if (!f) m.set(n, (f = rasterise(fieldsOf(print), n)));
    return f;
  };

  return {
    /** A sheet `width` px wide (height = width × SHEET). A new print object means new content. */
    render(print: PressPrint, width: number, state: PressState = {}): HTMLCanvasElement {
      const W = Math.max(16, Math.round(width));
      const H = Math.round(W * SHEET);
      if (!ids.has(print)) ids.set(print, ++next);
      const q = (v: number | undefined) => (v === undefined ? "-" : v.toFixed(3));
      const key = `${ids.get(print)}/${W}/${q(state.progress)}/${state.torn ? 1 : 0}/${q(state.curl)}/${q(state.playhead)}`;
      const had = sheets.get(key);
      if (had) {
        sheets.delete(key);
        sheets.set(key, had);
        return had;
      }
      const grid = gridFor(print, W);
      const drawn = back?.draw(print, grid, W, H, state) ?? null;
      let out: HTMLCanvasElement;
      if (drawn) {
        const c = canvas2d(W, H);
        c.g.drawImage(drawn, 0, 0);
        out = c.canvas;
      } else {
        out = flatPrint(print, grid, W, H, state);
      }
      marks(out.getContext("2d") as CanvasRenderingContext2D, print, W, state);
      sheets.set(key, out);
      while (sheets.size > keep) sheets.delete(sheets.keys().next().value as string);
      return out;
    },
    dispose() {
      back?.dispose();
      back = null;
      sheets.clear();
    },
  };
}

export type Press = ReturnType<typeof createPress>;
