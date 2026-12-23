/**
 * The Thing in the Well. The camera hangs at the lip of the shaft; the only
 * light is the lamp you hold. Every arm is one throat: how far it climbs is
 * that throat's level, how it writhes is what the throat is saying, with the
 * weight of something that heavy. The maw opens on the sound that comes out.
 */
import { THROATS } from "../../../dsp/thing/dsp";
import { FULL_VS, lose, program, webgl } from "../../gl";
import type { CaptionScene } from "../../SceneCanvas";
import type { SceneHost } from "../../types";
import { lookAt, mul, perspective, type Mat } from "../geode/math";
import {
  add, ARM_COLS, ARM_ROWS, armPath, ballGeometry, buildArm, cross, dot, gridIndex, headGeometry, LIP_R, LIP_Z, lidGeometry, MAW, mouthWeight, needleGeometry, noiseBlock, opened, placeEyes, profile, scale, seededRandom, spline, STRIDE, sub, suckerGeometry, SUCKERS_PER_ARM, teethOf, unit, valueNoise, wallGeometry, waterGeometry,
  type ArmPose, type Geometry, type V3,
} from "./mesh";
import { BLUR_FS, BRIGHT_FS, DEPTH_FS, FINISH_FS, FS, LABEL_FS, LABEL_VS, VS } from "./shaders";

const NAMES = ["Weight", "Growl", "Gurgle", "Whisper", "Shriek", "Choir"];
/** Three arms climb each side, leaving the top and bottom of the picture to the head. */
const ANGLES = [0.62, -0.02, -0.68, Math.PI + 0.66, Math.PI - 0.6, Math.PI + 0.02];
const SHADOW = 1536;
const CAMERA: V3 = [0, -0.62, 3.25];
const TARGET: V3 = [0, 0.0, 0.16];

const MAT = { head: 0, arm: 1, cup: 2, tooth: 3, lid: 4, eye: 5, wall: 6, water: 7 } as const;
const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

interface Mesh {
  vao: WebGLVertexArrayObject;
  buf: WebGLBuffer;
  ibuf: WebGLBuffer;
  inst: WebGLBuffer | null;
  count: number;
  instances: number;
}

/** A value that follows with weight. */
class Spring {
  v = 0;
  constructor(
    public x: number,
    private readonly k: number,
    private readonly damp: number,
  ) {}
  step(to: number, dt: number, snap: boolean): number {
    if (snap) {
      this.x = to;
      this.v = 0;
      return to;
    }
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((to - this.x) * this.k - this.v * this.damp) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

function basis(x: V3, y: V3, z: V3, sx: number, sy: number, sz: number, at: V3, out: Float32Array, off = 0): Float32Array {
  out.set([x[0] * sx, x[1] * sx, x[2] * sx, 0, y[0] * sy, y[1] * sy, y[2] * sy, 0, z[0] * sz, z[1] * sz, z[2] * sz, 0, at[0], at[1], at[2], 1], off);
  return out;
}

const rotateAbout = (v: V3, axis: V3, a: number): V3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)));
};

export function createThingScene(canvas: HTMLCanvasElement, host: SceneHost): CaptionScene {
  const gl = webgl(canvas, false);
  const hdr = !!gl.getExtension("EXT_color_buffer_float");
  gl.getExtension("OES_texture_float_linear");
  const main = program(gl, VS, FS);
  const depth = program(gl, VS, DEPTH_FS);
  const bright = program(gl, FULL_VS, BRIGHT_FS);
  const blur = program(gl, FULL_VS, BLUR_FS);
  const finish = program(gl, FULL_VS, FINISH_FS);
  const label = program(gl, LABEL_VS, LABEL_FS);
  const empty = gl.createVertexArray()!;
  const meshes: Mesh[] = [];

  function mesh(g: Geometry, instances = 0, dynamic = false): Mesh {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, g.data, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    for (const [loc, size, off] of [
      [0, 3, 0],
      [1, 3, 3],
      [2, 3, 6],
      [3, 4, 9],
    ] as const) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, off * 4);
    }
    let inst: WebGLBuffer | null = null;
    if (instances) {
      inst = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, inst);
      gl.bufferData(gl.ARRAY_BUFFER, instances * 64, gl.DYNAMIC_DRAW);
      for (let c = 0; c < 4; c++) {
        gl.enableVertexAttribArray(4 + c);
        gl.vertexAttribPointer(4 + c, 4, gl.FLOAT, false, 64, c * 16);
        gl.vertexAttribDivisor(4 + c, 1);
      }
    }
    const ibuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, g.index, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const m = { vao, buf, ibuf, inst, count: g.index.length, instances };
    meshes.push(m);
    return m;
  }

  const seed = host.seed || 1;
  const rnd = seededRandom(seed * 101 + 9);
  const noise = valueNoise(seed + 41);
  const eyes = placeEyes();
  const teeth = teethOf(seed);
  const head = mesh(headGeometry(seed, eyes));
  const fangs = mesh(needleGeometry(), teeth.length);
  const ball = mesh(ballGeometry());
  const lidTop = mesh(lidGeometry(1.5));
  const lidLow = mesh(lidGeometry(1.45));
  const wall = mesh(wallGeometry());
  const water = mesh(waterGeometry());
  const armFloats = (ARM_ROWS + 1) * (ARM_COLS + 1) * STRIDE;
  const armData = new Float32Array(armFloats * 6);
  const one = gridIndex(ARM_COLS, ARM_ROWS);
  const armIndex = new Uint32Array(one.length * 6);
  for (let a = 0; a < 6; a++) for (let i = 0; i < one.length; i++) armIndex[a * one.length + i] = one[i]! + a * (ARM_ROWS + 1) * (ARM_COLS + 1);
  const arms = mesh({ data: armData, index: armIndex }, 0, true);
  const cupData = new Float32Array(SUCKERS_PER_ARM * 6 * 16);
  const cups = mesh(suckerGeometry(), SUCKERS_PER_ARM * 6);
  const toothData = new Float32Array(teeth.length * 16);

  // ---- textures and targets ----
  const tex3 = (cellular: boolean, unitNo: number) => {
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + unitNo);
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 64, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, noiseBlock(seed + (cellular ? 5 : 2), 64, cellular ? 9 : 8, cellular));
    gl.generateMipmap(gl.TEXTURE_3D);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
    return t;
  };
  const noiseTex = tex3(false, 0);
  const cellTex = tex3(true, 1);
  const shadowTex = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const shadowFb = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]);

  const format = hdr ? gl.RGBA16F : gl.RGBA8;
  const type = hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  const msColor = gl.createRenderbuffer()!;
  const msDepth = gl.createRenderbuffer()!;
  const msFb = gl.createFramebuffer()!;
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
  const target = () => {
    const t = gl.createTexture()!;
    const fb = gl.createFramebuffer()!;
    return { t, fb, w: 1, h: 1 };
  };
  const sceneT = target();
  const bloomA = target();
  const bloomB = target();
  const sizeTarget = (x: ReturnType<typeof target>, w: number, h: number) => {
    x.w = w;
    x.h = h;
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, x.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, x.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x.t, 0);
  };

  // ---- the six names, printed once ----
  const atlas = document.createElement("canvas");
  atlas.width = 256;
  atlas.height = 6 * 48;
  const pen = atlas.getContext("2d");
  if (pen) {
    pen.font = "italic 26px Georgia, 'Times New Roman', serif";
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.shadowColor = "#000";
    pen.shadowBlur = 8;
    pen.fillStyle = "#d8d2bf";
    NAMES.forEach((n, i) => {
      pen.fillText(n, 128, i * 48 + 24);
      pen.fillText(n, 128, i * 48 + 24);
    });
  }
  const labelTex = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, labelTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const labelVao = gl.createVertexArray()!;
  const labelBuf = gl.createBuffer()!;
  gl.bindVertexArray(labelVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, labelBuf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
  gl.bindVertexArray(null);

  // ---- the living state ----
  let W = 900;
  let H = 340;
  let k = 1;
  let slow = 0;
  let quality = 1;
  let clock = 3.7;
  let frames = 0;
  let VP: Mat = new Float32Array(16);
  const pulls = THROATS.map((id) => new Spring(host.get(id), 26, 7.5));
  const voices = THROATS.map(() => new Spring(0, 110, 15));
  const phases = THROATS.map((_, i) => i * 1.7);
  const mouth = new Spring(0.12, 190, 19);
  let before = 0;
  const lunge = new Spring(0, 130, 13);
  const lampX = new Spring(-0.35, 30, 10);
  const lampY = new Spring(0.45, 30, 10);
  let pointer: [number, number] | null = null;
  let idle = 9;
  let grab = -1;
  let grabFrom = 0;
  let grabValue = 0;
  let chosen = 0;
  let keys = 0;
  let hover = -1;
  let overMouth = false;
  let poke = 0;
  const tips: [number, number][] = THROATS.map(() => [0, 0]);
  const tops = THROATS.map(() => 1.5);
  const eyeState = eyes.map((_, i) => ({
    gaze: [0, 0, 1] as V3,
    want: [0, 0, 1] as V3,
    next: rnd() * 2,
    blinkAt: 1 + rnd() * 5 + i * 0.4,
    blink: 9,
    blinkLen: 0.2,
    kind: 0,
    open: 0.7,
  }));

  const project = (p: V3): [number, number, number] => {
    const w = VP[3]! * p[0] + VP[7]! * p[1] + VP[11]! * p[2] + VP[15]!;
    const x = (VP[0]! * p[0] + VP[4]! * p[1] + VP[8]! * p[2] + VP[12]!) / w;
    const y = (VP[1]! * p[0] + VP[5]! * p[1] + VP[9]! * p[2] + VP[13]!) / w;
    return [x * 0.5 + 0.5, 0.5 - y * 0.5, w];
  };

  const fovFor = (aspect: number) => {
    const half = aspect < 1.5 ? (1.12 * 1.5) / aspect : 1.02;
    return 2 * Math.atan(half / Math.hypot(CAMERA[1] - TARGET[1], CAMERA[2] - TARGET[2]));
  };
  const camera = () => {
    const lens = perspective(fovFor(W / H), W / H, 0.4, 12);
    // slide the whole view right, clear of the name
    lens[8] = -Math.max(0, Math.min(0.16, (W / H - 1.5) * 0.12));
    VP = mul(lens, lookAt(CAMERA, TARGET));
  };
  /** How high each arm may climb and still be seen. */
  const fit = () => {
    ANGLES.forEach((angle, i) => {
      let top = 0.5;
      for (let t = 0.5; t <= 1.95; t += 0.1) {
        const pts = armPath(i, { angle, pull: 1, voice: 0, phase: 0, top: t });
        const [x, y] = project(spline(pts, 0.6));
        const [x2, y2] = project(pts[5]!);
        if (Math.min(x, x2) > 0.035 && Math.max(x, x2) < 0.965 && Math.min(y, y2) > 0.07 && Math.max(y, y2) < 0.93) top = t;
      }
      tops[i] = top;
    });
  };

  const set3 = (p: ReturnType<typeof program>, name: string, v: V3) => gl.uniform3f(p.u(name), v[0], v[1], v[2]);

  const pose = (i: number, pull: number, voice: number): ArmPose => ({ angle: ANGLES[i]!, pull, voice, phase: phases[i]!, top: tops[i]! });

  const nearArm = (x: number, y: number): [number, number] => {
    let best = -1;
    let dist = 1e9;
    for (let i = 0; i < 6; i++) {
      const pts = armPath(i, pose(i, host.get(THROATS[i]!), 0));
      for (let s = 0.3; s <= 1.001; s += 0.05) {
        const [sx, sy] = project(spline(pts, s));
        const d = Math.hypot((sx - x) * W, (sy - y) * H);
        if (d < dist) {
          dist = d;
          best = i;
        }
      }
      const d = Math.hypot((tips[i]![0] - x) * W, (tips[i]![1] - y) * H) - 12;
      if (d < dist) {
        dist = d;
        best = i;
      }
    }
    return [best, dist];
  };

  const inMouth = (x: number, y: number) => {
    const [mx, my] = project([MAW[0], MAW[1], LIP_Z]);
    const [ex] = project([MAW[0] + LIP_R * 1.35, MAW[1], LIP_Z]);
    return Math.hypot((x - mx) * W, (y - my) * H) < Math.abs(ex - mx) * W;
  };

  const radial = (x: number, y: number) => Math.hypot((x - 0.5) * W, (y - 0.5) * H);

  function placeTeeth(open: number): void {
    teeth.forEach((t, i) => {
      const w = mouthWeight(t.v);
      const base = opened(profile(t.a, t.v), w, open);
      const inward = unit([MAW[0] - base[0], MAW[1] - base[1], 0]);
      const dir = unit(add(add(scale(inward, 1.15 - t.rise), [0, 0, t.rise]), scale([-inward[1], inward[0], 0], t.twist * 0.35)));
      // the hook points down the throat
      let x = unit(sub([0, 0, -1], scale(dir, -dir[2])));
      x = rotateAbout(x, dir, t.twist * 0.6);
      const y = cross(dir, x);
      const grow = 1 + open * 0.25;
      basis(x, y, dir, t.wide, t.wide, t.len * grow, sub(base, scale(dir, 0.008)), toothData, i * 16);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, fangs.inst);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, toothData);
  }

  const model = new Float32Array(16);
  const draw = (m: Mesh, p: ReturnType<typeof program>, mat: number, creature: boolean, maw: V3, modelM: Float32Array = IDENT) => {
    gl.uniform1i(p.u("uMat"), mat);
    gl.uniform1f(p.u("uCreature"), creature ? 1 : 0);
    gl.uniformMatrix4fv(p.u("uModel"), false, modelM);
    set3(p, "uMaw", maw);
    gl.bindVertexArray(m.vao);
    if (!m.inst) for (let c = 0; c < 4; c++) gl.vertexAttrib4f(4 + c, c === 0 ? 1 : 0, c === 1 ? 1 : 0, c === 2 ? 1 : 0, c === 3 ? 1 : 0);
    if (m.inst) gl.drawElementsInstanced(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0, m.instances);
    else gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
  };

  function drawAll(p: ReturnType<typeof program>, open: number, shadowPass: boolean, pupil: number): void {
    const shut: V3 = [MAW[0], MAW[1], 0];
    const maw: V3 = [MAW[0], MAW[1], open];
    if (!shadowPass) {
      draw(wall, p, MAT.wall, false, shut);
      draw(water, p, MAT.water, false, shut);
    }
    draw(head, p, MAT.head, true, maw);
    draw(fangs, p, MAT.tooth, true, shut);
    draw(arms, p, MAT.arm, true, shut);
    draw(cups, p, MAT.cup, true, shut);
    eyes.forEach((e, i) => {
      const st = eyeState[i]!;
      const g = st.gaze;
      let x = unit(cross([0, 1, 0], g));
      let y = cross(g, x);
      // the eyeball is pushed a little by the opening mouth
      const c = opened(e.c, 0.3 * (1 - Math.min(1, Math.hypot(e.c[0] - MAW[0], e.c[1] - MAW[1]) - 0.25)), open);
      basis(x, y, g, e.r, e.r, e.r, c, model);
      if (!shadowPass) {
        set3(p, "uGaze", g);
        gl.uniform1f(p.u("uPupil"), pupil * (i % 3 === 1 ? 0.55 : 1));
      }
      draw(ball, p, MAT.eye, true, shut, model);
      // lids turn about the socket's own across axis
      x = e.s;
      y = e.u;
      const o = st.open;
      const side = st.kind === 2;
      const axis = side ? y : x;
      const upCap = side ? x : y;
      const top = rotateAbout(upCap, axis, side ? 0.95 * o : -0.93 * o);
      const low = rotateAbout(scale(upCap, -1), axis, side ? -0.95 * o : 0.72 * o);
      for (const [cap, lid] of [
        [top, lidTop],
        [low, lidLow],
      ] as const) {
        const fwd = unit(cross(axis, cap));
        const across = cross(cap, fwd);
        basis(across, cap, fwd, e.r, e.r, e.r, c, model);
        draw(lid, p, MAT.lid, true, shut, model);
      }
    });
  }

  return {
    resize(width, height, dpr) {
      W = width;
      H = height;
      k = Math.min(dpr, Math.sqrt(1_500_000 / (width * height))) * quality;
      canvas.width = Math.max(2, Math.round(width * k));
      canvas.height = Math.max(2, Math.round(height * k));
      sizeTarget(sceneT, canvas.width, canvas.height);
      sizeTarget(bloomA, Math.max(2, canvas.width >> 2), Math.max(2, canvas.height >> 2));
      sizeTarget(bloomB, bloomA.w, bloomA.h);
      gl.bindRenderbuffer(gl.RENDERBUFFER, msColor);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, canvas.width, canvas.height);
      gl.bindRenderbuffer(gl.RENDERBUFFER, msDepth);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, canvas.width, canvas.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, msFb);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msColor);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msDepth);
      camera();
      fit();
    },

    frame(f) {
      // if the machine can't keep up, draw a little softer
      slow = f.dt > 0.042 ? slow + 1 : Math.max(0, slow - 2);
      if (slow > 40 && quality > 0.72) {
        quality *= 0.85;
        slow = 0;
        this.resize(W, H, Math.min(2, window.devicePixelRatio || 1));
      }
      const still = host.reducedMotion;
      const dt = f.dt;
      const live = still ? 0 : dt;
      clock += live;
      frames++;
      idle += dt;
      const m = f.meters;
      const has = m.length >= 12;
      const said = has ? m[10]! : 0;
      const pk = Math.max(has ? m[11]! : 0, poke);
      poke *= Math.exp(-dt / 0.5);

      const hunger = host.get("hunger");
      THROATS.forEach((id, i) => {
        pulls[i]!.step(host.get(id), dt, still);
        const v = still ? 0 : (has ? m[4 + i]! : 0);
        voices[i]!.step(v, dt, still);
        phases[i] = phases[i]! + live * (0.22 + Math.max(0, voices[i]!.x) * (i === 0 ? 2.6 : i === 4 ? 9 : 4.6));
      });
      // a hit in the sound makes every eye jerk to the lamp at once
      const hit = !still && said - before > 0.18;
      before = said;
      const open = Math.max(0, mouth.step(Math.min(1.35, 0.04 + said * (0.55 + 0.35 * hunger) + pk * 1.25), dt, still));
      const leap = lunge.step(pk > 0.55 ? 1 : 0, dt, still);
      const breathe = still ? 0 : Math.sin(clock * 0.9) * 0.6 + Math.sin(clock * 0.37 + 2) * 0.4;
      const bodyScale = 1 + breathe * 0.014 + f.in.low * 0.012 + leap * 0.16;
      const tremble = leap > 0.05 && !still ? Math.sin(clock * 71) * 0.012 * leap : 0;
      const body: [number, number, number, number] = [tremble, -leap * 0.06, breathe * 0.012 - 0.02 + leap * 0.34, bodyScale];
      const bodyAt: V3 = [MAW[0], MAW[1], body[2]];

      // the lamp follows your hand; left alone it hangs and drifts
      const roam = idle > 6 || !pointer;
      const tx = roam ? Math.sin(clock * 0.19) * 0.4 - 0.3 : (pointer![0] - 0.5) * 2.0;
      const ty = roam ? Math.cos(clock * 0.27) * 0.18 + 0.32 : (0.5 - pointer![1]) * 1.3;
      const lx = lampX.step(Math.max(-1.05, Math.min(1.05, tx)), dt, still);
      const ly = lampY.step(Math.max(-0.75, Math.min(0.75, ty)), dt, still);
      const lamp: V3 = [lx * 1.05, ly * 0.95 - 0.1, 1.62];
      const aim: V3 = [lx * 0.34, ly * 0.34, 0.14];
      const flick = still ? 1 : 0.93 + 0.07 * noise(clock * 9, 1.5, 0) - (noise(clock * 2.3, 7.5, 0) > 0.82 ? 0.22 * noise(clock * 31, 2, 0) : 0);
      const power = 6.2 * flick * (pk > 0.82 ? 0.18 : 1);
      const lightVP = mul(perspective(2.02, 1, 0.25, 7), lookAt(lamp, aim));

      // eyes: they find the lamp in jumps, each at its own pace
      eyes.forEach((e, i) => {
        const st = eyeState[i]!;
        st.next -= live;
        if (st.next <= 0 || still || (hit && i % 2 === 0)) {
          st.next = 0.25 + rnd() * rnd() * 2.6;
          const to = unit(sub(rnd() < 0.82 ? lamp : CAMERA, e.c));
          st.want = unit(add(add(scale(e.f, 0.55), scale(to, 0.8)), [(rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.12, 0]));
        }
        const ease = still ? 1 : 1 - Math.exp(-dt * (i % 3 === 0 ? 26 : 9));
        st.gaze = unit(add(st.gaze, scale(sub(st.want, st.gaze), ease)));
        st.blinkAt -= live;
        if (st.blinkAt <= 0) {
          st.blinkAt = 2.4 + rnd() * 7;
          st.blink = 0;
          // some blink sideways, some far too slowly
          st.kind = i === 1 || i === 5 ? 2 : 0;
          st.blinkLen = rnd() < 0.18 ? 1.4 : 0.14 + rnd() * 0.16;
        }
        st.blink += live;
        const shutting = st.blink < st.blinkLen ? Math.sin((st.blink / st.blinkLen) * Math.PI) : 0;
        const lidded = [0.56, 0.4, 0.34, 0.2, 0.62, 0.36, 0.12][i]!;
        const want = Math.min(1, lidded + said * 0.25 + pk * 0.8) * (1 - shutting);
        st.open = still ? want : st.open + (want - st.open) * Math.min(1, dt * 40);
      });

      // ---- the arms ----
      for (let i = 0; i < 6; i++) buildArm(i, pose(i, Math.max(-0.02, pulls[i]!.x), Math.max(0, voices[i]!.x)), armData, i * armFloats, cupData, i * SUCKERS_PER_ARM, noise);
      gl.bindBuffer(gl.ARRAY_BUFFER, arms.buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, armData);
      gl.bindBuffer(gl.ARRAY_BUFFER, cups.inst);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, cupData);
      placeTeeth(open);

      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      // what the lamp can't see
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFb);
      gl.viewport(0, 0, SHADOW, SHADOW);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      depth.use();
      gl.uniformMatrix4fv(depth.u("uVP"), false, lightVP);
      gl.uniform4f(depth.u("uBody"), ...body);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.5, 2);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, null);
      drawAll(depth, open, true, 1);
      gl.disable(gl.POLYGON_OFFSET_FILL);

      gl.bindFramebuffer(gl.FRAMEBUFFER, msFb);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      main.use();
      gl.uniformMatrix4fv(main.u("uVP"), false, VP);
      gl.uniformMatrix4fv(main.u("uLightVP"), false, lightVP);
      gl.uniform4f(main.u("uBody"), ...body);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_3D, noiseTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_3D, cellTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      gl.uniform1i(main.u("uNoise"), 0);
      gl.uniform1i(main.u("uCells"), 1);
      gl.uniform1i(main.u("uShadow"), 2);
      set3(main, "uEye", CAMERA);
      set3(main, "uLamp", lamp);
      set3(main, "uAim", aim);
      set3(main, "uBodyAt", bodyAt);
      gl.uniform1f(main.u("uPower"), power);
      gl.uniform1f(main.u("uTime"), clock);
      gl.uniform1f(main.u("uMouth"), open);
      gl.uniform1f(main.u("uHit"), pk);
      // slits narrow in the light and go wide on the scream
      drawAll(main, open, false, Math.min(1.4, 0.3 + f.out.low * 0.35 + pk * 0.9));

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msFb);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, sceneT.fb);
      gl.blitFramebuffer(0, 0, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);

      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(empty);
      const pass = (p: ReturnType<typeof program>, to: ReturnType<typeof target> | null, from: WebGLTexture, set: () => void) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fb ?? null);
        gl.viewport(0, 0, to?.w ?? canvas.width, to?.h ?? canvas.height);
        p.use();
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, from);
        gl.uniform1i(p.u("uTex"), 3);
        set();
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      pass(bright, bloomA, sceneT.t, () => gl.uniform2f(bright.u("uPx"), 1 / canvas.width, 1 / canvas.height));
      for (let i = 0; i < 2; i++) {
        pass(blur, bloomB, bloomA.t, () => gl.uniform2f(blur.u("uStep"), (1 + i) / bloomA.w, 0));
        pass(blur, bloomA, bloomB.t, () => gl.uniform2f(blur.u("uStep"), 0, (1 + i) / bloomA.h));
      }
      pass(finish, null, sceneT.t, () => {
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, bloomA.t);
        gl.uniform1i(finish.u("uBloom"), 4);
        gl.uniform2f(finish.u("uRes"), canvas.width, canvas.height);
        gl.uniform1f(finish.u("uGrain"), still ? 0 : (frames % 97) * 17.3);
        gl.uniform1f(finish.u("uHit"), pk);
        gl.uniform1f(finish.u("uFlash"), pk > 0.82 ? 0.6 : 0);
      });

      // ---- the names, by the ends of the arms ----
      const quads: number[] = [];
      const alpha: number[] = [];
      for (let i = 0; i < 6; i++) {
        const pts = armPath(i, pose(i, pulls[i]!.x, voices[i]!.x));
        const [tx2, ty2] = project(pts[5]!);
        tips[i] = [tx2, ty2];
        const out = Math.sign(tx2 - 0.5) || 1;
        const w = 120 / W;
        const h = 22 / H;
        let x = tx2 + out * (30 / W);
        let y = ty2 - 4 / H;
        x = Math.max(w / 2, Math.min(1 - w / 2, x));
        y = Math.max(x < 0.4 ? 82 / H : 14 / H, Math.min(1 - 42 / H, y));
        const x0 = (x - w / 2) * 2 - 1;
        const x1 = (x + w / 2) * 2 - 1;
        const y0 = 1 - (y - h / 2) * 2;
        const y1 = 1 - (y + h / 2) * 2;
        const v0 = i / 6;
        const v1 = (i + 1) / 6;
        const u0 = 128 / 2 / 256 - 0.03;
        const u1 = 1 - u0;
        quads.push(x0, y0, u0, v0, x1, y0, u1, v0, x0, y1, u0, v1, x1, y0, u1, v0, x1, y1, u1, v1, x0, y1, u0, v1);
        alpha.push(grab === i || (keys > 0 && chosen === i) ? 0.95 : hover === i ? 0.8 : 0.5 + Math.min(0.35, voices[i]!.x * 0.6));
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      label.use();
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, labelTex);
      gl.uniform1i(label.u("uTex"), 3);
      gl.bindVertexArray(labelVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, labelBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(quads), gl.DYNAMIC_DRAW);
      for (let i = 0; i < 6; i++) {
        gl.uniform1f(label.u("uA"), alpha[i]!);
        gl.drawArrays(gl.TRIANGLES, i * 6, 6);
      }
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
      if (keys > 0) keys -= dt;
    },

    pointer(e) {
      pointer = [e.x, e.y];
      idle = 0;
      if (e.kind === "down") {
        if (inMouth(e.x, e.y)) {
          poke = 1;
          host.trigger("poke");
          return true;
        }
        const [i, d] = nearArm(e.x, e.y);
        if (i >= 0 && d < Math.max(46, H * 0.14)) {
          grab = chosen = i;
          grabFrom = radial(e.x, e.y);
          grabValue = host.get(THROATS[i]!);
          host.set(THROATS[i]!, grabValue, "start");
          return true;
        }
        return false;
      }
      if (e.kind === "move" && grab >= 0) {
        // away from the middle pulls it up the wall
        host.set(THROATS[grab]!, grabValue + (radial(e.x, e.y) - grabFrom) / Math.min(W * 0.26, H * 0.55), "move");
        return true;
      }
      if (e.kind === "up") {
        if (grab >= 0) host.set(THROATS[grab]!, host.get(THROATS[grab]!), "end");
        grab = -1;
        return true;
      }
      if (e.kind === "wheel") {
        host.set("hunger", host.get("hunger") - e.wheel * 0.05, "move");
        return true;
      }
      overMouth = inMouth(e.x, e.y);
      const [i, d] = nearArm(e.x, e.y);
      hover = !overMouth && d < Math.max(46, H * 0.14) ? i : -1;
      return hover >= 0 || overMouth;
    },

    key(key, shift) {
      const d = shift ? 0.02 : 0.08;
      if (key === "ArrowLeft" || key === "ArrowRight") {
        chosen = (chosen + (key === "ArrowRight" ? 1 : 5)) % 6;
        keys = 6;
        return true;
      }
      if (key >= "1" && key <= "6") {
        chosen = Number(key) - 1;
        keys = 6;
        return true;
      }
      if (key === "ArrowUp" || key === "ArrowDown") {
        const id = THROATS[chosen]!;
        host.set(id, host.get(id) + (key === "ArrowUp" ? d : -d), "move");
        keys = 6;
        return true;
      }
      if (key === "Enter" || key === " ") {
        poke = 1;
        host.trigger("poke");
        return true;
      }
      return false;
    },

    caption() {
      if (grab >= 0) return `${NAMES[grab]}: ${Math.round(host.get(THROATS[grab]!) * 100)}. Away from it pulls it up.`;
      if (keys > 0) return `${NAMES[chosen]}: ${Math.round(host.get(THROATS[chosen]!) * 100)}. Up and down pull it; Enter pokes.`;
      if (overMouth) return "Put your hand in.";
      if (hover >= 0) return `${NAMES[hover]}. Pull it up the wall.`;
      return "Pull an arm up the wall: each is a throat. The lamp is in your hand.";
    },
    cursor: () => (overMouth ? "pointer" : hover >= 0 ? "grab" : "crosshair"),

    dispose() {
      for (const m of meshes) {
        gl.deleteVertexArray(m.vao);
        gl.deleteBuffer(m.buf);
        gl.deleteBuffer(m.ibuf);
        if (m.inst) gl.deleteBuffer(m.inst);
      }
      for (const t of [noiseTex, cellTex, shadowTex, labelTex, sceneT.t, bloomA.t, bloomB.t]) gl.deleteTexture(t);
      lose(gl);
    },
  };
}
