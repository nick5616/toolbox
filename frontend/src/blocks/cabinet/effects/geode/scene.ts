/**
 * The Geode picture: eight stepped crystals, one per ringing note, with small
 * twins growing off them that carry the upper partials. Each step is lit by the
 * energy of its own resonator. Drag turns the cluster with weight; a tap
 * strikes the crystal under it.
 */
import { lose, program, webgl, FULL_VS } from "../../gl";
import type { CaptionScene } from "../../SceneCanvas";
import type { SceneHost } from "../../types";
import { CRYSTALS, NOTE_NAMES } from "../../../dsp/geode/chords";
import { lookAt, mul, norm, ortho, perspective, place, type Mat } from "./math";
import { hopper, STRIDE } from "./mesh";
import { BACK_FS, CRYSTAL_FS, CRYSTAL_VS, DEPTH_FS, DEPTH_VS, SPARK_FS, SPARK_VS } from "./shaders";

interface Body {
  /** Which note (crystal) it belongs to; twins borrow the upper partials. */
  note: number;
  twin: boolean;
  x: number;
  y: number;
  z: number;
  s: number;
  rot: [number, number, number];
}

/** The cluster: the root large in the middle, the others around it by pitch. */
const HOMES: [number, number, number, number][] = [
  [0.02, 0.06, 0.15, 1.0],
  [-1.6, -0.2, 0.05, 0.69],
  [1.56, 0.06, 0.02, 0.73],
  [-0.84, 0.66, -0.5, 0.57],
  [0.9, -0.55, 0.62, 0.53],
  [-2.5, 0.3, -0.62, 0.49],
  [2.44, -0.36, -0.45, 0.48],
  [0.46, 0.86, -0.72, 0.47],
];
const TWINS: [number, number, number, number, number][] = [
  // note, dx, dy, dz, size
  [0, -0.86, -0.5, 0.78, 0.33],
  [0, 0.92, 0.72, 0.3, 0.29],
  [1, -0.5, -0.46, 0.36, 0.3],
  [2, 0.34, 0.6, 0.3, 0.3],
  [5, -0.44, -0.36, 0.3, 0.24],
  [6, 0.56, -0.16, 0.36, 0.23],
  [3, -0.4, 0.34, 0.24, 0.22],
  [4, 0.42, -0.26, 0.34, 0.22],
  [2, 0.62, -0.5, -0.2, 0.26],
];

export function createGeodeScene(canvas: HTMLCanvasElement, host: SceneHost): CaptionScene {
  const gl = webgl(canvas, true);
  const crystal = program(gl, CRYSTAL_VS, CRYSTAL_FS);
  const depth = program(gl, DEPTH_VS, DEPTH_FS);
  const back = program(gl, FULL_VS, BACK_FS);
  const spark = program(gl, SPARK_VS, SPARK_FS);

  // fixed irregularity from the seed, so a saved take looks the same
  let s = (host.seed * 2654435761) >>> 0 || 7;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const bodies: Body[] = [];
  HOMES.forEach(([x, y, z, size], i) => bodies.push({ note: i, twin: false, x, y, z, s: size * 0.82, rot: [0.5 + (rnd() - 0.5) * (i ? 0.55 : 0.1), 0.72 + (rnd() - 0.5) * (i ? 0.7 : 0.1), (rnd() - 0.5) * (i ? 0.5 : 0.08)] }));
  for (const [note, dx, dy, dz, size] of TWINS) {
    const h = HOMES[note]!;
    bodies.push({ note, twin: true, x: h[0] + dx, y: h[1] + dy, z: h[2] + dz, s: size * 0.82, rot: [0.5 + (rnd() - 0.5), 0.7 + (rnd() - 0.5), (rnd() - 0.5) * 0.8] });
  }

  // one mesh per step count (Facets changes how many steps there are)
  const meshes = new Map<number, { vao: WebGLVertexArrayObject; count: number; buf: WebGLBuffer }>();
  const mesh = (steps: number) => {
    let m = meshes.get(steps);
    if (!m) {
      const data = hopper(steps);
      const vao = gl.createVertexArray()!;
      const buf = gl.createBuffer()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      for (const [loc, off] of [
        [0, 0],
        [1, 3],
        [2, 6],
      ] as const) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, STRIDE * 4, off * 4);
      }
      m = { vao, count: data.length / STRIDE, buf };
      meshes.set(steps, m);
    }
    return m;
  };

  const shadowTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, 1024, 1024);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const shadowFbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const emptyVao = gl.createVertexArray()!;
  const sparkVao = gl.createVertexArray()!;
  const sparkBuf = gl.createBuffer()!;
  const sparks = new Float32Array(bodies.length * 4 * 2);
  gl.bindVertexArray(sparkVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, sparkBuf);
  gl.bufferData(gl.ARRAY_BUFFER, sparks.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
  gl.bindVertexArray(null);

  const sun = norm([-0.45, 0.72, 0.52]);
  const lightVP = mul(ortho(4.4, 1, 14), lookAt(sun.map((v) => v * 7), [0, 0, 0]));

  let W = 800;
  let H = 450;
  let yaw = -0.12;
  let pitch = 0.16;
  let vyaw = 0;
  let vpitch = 0;
  let held = false;
  let moved = 0;
  let selected = -1;
  let hover = -1;
  let time = 0;
  const energy = new Float32Array(CRYSTALS);
  const flare = new Float32Array(CRYSTALS);
  const notes = [38, 50, 53, 57, 62, 65, 69, 74];
  const models: Mat[] = bodies.map(() => new Float32Array(16));
  const screen = bodies.map(() => ({ x: 0, y: 0, r: 0, z: 0 }));
  const uE = new Float32Array(6);
  const spill = new Float32Array(32);
  const hue = new Float32Array(8);

  const tintOf = (midi: number) => 0.56 + (((midi * 7) % 12) / 12) * 0.93; // fifths sit next to each other

  const pick = (x: number, y: number): number => {
    let best = -1;
    let z = 1e9;
    bodies.forEach((_, i) => {
      const p = screen[i]!;
      if (Math.hypot(x * W - p.x, y * H - p.y) < Math.max(22, p.r * 1.12) && p.z < z) {
        z = p.z;
        best = i;
      }
    });
    return best < 0 ? -1 : bodies[best]!.note;
  };

  const strike = (note: number) => {
    selected = note;
    flare[note] = 1;
    host.trigger("strike", (note + 0.5) / CRYSTALS);
  };

  const noteName = (midi: number) => `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;

  return {
    resize(width, height, dpr) {
      const k = Math.min(dpr, Math.sqrt(2_600_000 / (width * height)));
      canvas.width = Math.max(2, Math.round(width * k));
      canvas.height = Math.max(2, Math.round(height * k));
      W = width;
      H = height;
    },

    frame(f) {
      time += host.reducedMotion ? 0 : f.dt;
      const facets = Math.max(1, Math.min(6, host.get("facets")));
      const crack = host.get("crack");
      const bend = host.get("bend");
      const shine = host.get("shine");
      const ring = host.get("ring");
      const steps = 3 + Math.round(facets);
      const m = f.meters;
      const live = m.length >= 12 + CRYSTALS;
      for (let c = 0; c < CRYSTALS; c++) {
        const e = live ? m[4 + c]! : 0;
        energy[c] = Math.max(e, energy[c]! * Math.exp(-f.dt * 7));
        flare[c] = flare[c]! * Math.exp(-f.dt * (5 - 3.6 * ring));
        if (live && m[4 + CRYSTALS + c]! > 0) notes[c] = m[4 + CRYSTALS + c]!;
      }
      if (!held) {
        yaw += vyaw * f.dt;
        pitch += vpitch * f.dt;
        const damp = Math.exp(-f.dt * 1.7);
        vyaw *= damp;
        vpitch *= damp;
        if (!host.reducedMotion) yaw += f.dt * 0.055 * (f.playing ? 1 : 0.35);
      }
      pitch = Math.max(-0.9, Math.min(1.0, pitch));

      // ---- where everything is ----
      const aspect = W / H;
      // fit the cluster's width and height, whichever is tighter
      const half = Math.atan(Math.max(2.02 / 7.2, 3.42 / 7.2 / aspect));
      const eye = [0, 0.34, 7.2];
      const viewProj = mul(perspective(half * 2, aspect, 1, 30), lookAt(eye, [0, -0.04, 0]));
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const spread = 0.76 + 0.34 * crack;
      const loud = f.out.rms;
      bodies.forEach((b, i) => {
        const e = energy[b.note]!;
        const breathe = 1 + e * 0.035 + flare[b.note]! * 0.07;
        const x = b.x * spread;
        const y = b.y * spread + (host.reducedMotion ? 0 : Math.sin(time * 0.6 + i * 1.7) * 0.025 * crack);
        const z = b.z * spread;
        const x1 = cy * x + sy * z;
        const z1 = -sy * x + cy * z;
        const y2 = cp * y - sp * z1;
        const z2 = sp * y + cp * z1;
        // bend skews the crystals out of true
        const skew = bend * 0.55 * Math.sin(i * 2.3 + 1);
        // higher notes a touch smaller; Shine favours the high ones
        const size = b.s * breathe * (1 + (shine - 0.5) * 0.26 * (b.note / 7 - 0.5));
        const model = models[i]!;
        place(b.rot[0] + skew * 0.6, b.rot[1], b.rot[2] + skew, size, 0, 0, 0, model);
        // turn with the whole cluster: R(pitch) · R(yaw) · own
        for (let c = 0; c < 3; c++) {
          const ox = model[c * 4]!;
          const oy = model[c * 4 + 1]!;
          const oz = model[c * 4 + 2]!;
          const ax = cy * ox + sy * oz;
          const az = -sy * ox + cy * oz;
          model[c * 4] = ax;
          model[c * 4 + 1] = cp * oy - sp * az;
          model[c * 4 + 2] = sp * oy + cp * az;
        }
        model[12] = x1;
        model[13] = y2;
        model[14] = z2;
        const w = viewProj[3]! * x1 + viewProj[7]! * y2 + viewProj[11]! * z2 + viewProj[15]!;
        const px = (viewProj[0]! * x1 + viewProj[4]! * y2 + viewProj[8]! * z2 + viewProj[12]!) / w;
        const py = (viewProj[1]! * x1 + viewProj[5]! * y2 + viewProj[9]! * z2 + viewProj[13]!) / w;
        const sc = screen[i]!;
        sc.x = (px * 0.5 + 0.5) * W;
        sc.y = (0.5 - py * 0.5) * H;
        sc.r = (size * 1.25 * H) / (2 * w * Math.tan(half));
        sc.z = w;
        if (!b.twin) {
          spill[b.note * 4] = (sc.x - W / 2) / H;
          spill[b.note * 4 + 1] = (H / 2 - sc.y) / H;
          spill[b.note * 4 + 2] = sc.r / H;
          spill[b.note * 4 + 3] = Math.min(1.4, e + flare[b.note]!);
          hue[b.note] = tintOf(notes[b.note]!);
        }
      });

      // ---- shadow map ----
      const msh = mesh(steps);
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
      gl.viewport(0, 0, 1024, 1024);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      depth.use();
      gl.uniformMatrix4fv(depth.u("uLight"), false, lightVP);
      gl.bindVertexArray(msh.vao);
      for (let i = 0; i < bodies.length; i++) {
        gl.uniformMatrix4fv(depth.u("uModel"), false, models[i]!);
        gl.drawArrays(gl.TRIANGLES, 0, msh.count);
      }

      // ---- the night, then the stones ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.disable(gl.DEPTH_TEST);
      back.use();
      gl.uniform2f(back.u("uRes"), canvas.width, canvas.height);
      gl.uniform1f(back.u("uTime"), time);
      gl.uniform1f(back.u("uLevel"), loud);
      gl.uniform1f(back.u("uCrack"), crack);
      gl.uniform4fv(back.u("uSpill[0]"), spill);
      gl.uniform1fv(back.u("uHue[0]"), hue);
      gl.bindVertexArray(emptyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      crystal.use();
      gl.uniformMatrix4fv(crystal.u("uViewProj"), false, viewProj);
      gl.uniformMatrix4fv(crystal.u("uLight"), false, lightVP);
      gl.uniform3f(crystal.u("uEye"), eye[0]!, eye[1]!, eye[2]!);
      gl.uniform3f(crystal.u("uSun"), sun[0]!, sun[1]!, sun[2]!);
      gl.uniform1f(crystal.u("uSteps"), steps);
      gl.uniform1f(crystal.u("uTime"), time);
      gl.uniform1f(crystal.u("uBend"), bend);
      gl.uniform1f(crystal.u("uSat"), 0.35 + 0.65 * Math.min(1, crack * 1.5));
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      gl.uniform1i(crystal.u("uShadow"), 0);
      gl.bindVertexArray(msh.vao);
      bodies.forEach((b, i) => {
        const base = 12 + CRYSTALS + b.note * 6;
        const ringing = Math.round(facets);
        for (let q = 0; q < 6; q++) {
          // a twin shows the upper half of its note's partials
          const src = b.twin ? Math.min(ringing - 1, q + Math.floor(ringing / 2)) : q;
          const e = m.length > base + src ? m[base + src]! : 0;
          uE[q] = Math.min(1.3, e * (b.twin ? 0.8 : 1) + flare[b.note]! * (b.twin ? 0.35 : 0.6) * Math.max(0, 1 - q * 0.12));
        }
        gl.uniform1fv(crystal.u("uE[0]"), uE);
        gl.uniform1f(crystal.u("uFacets"), facets);
        gl.uniform1f(crystal.u("uTint"), tintOf(notes[b.note]!) + (b.twin ? 0.11 : 0));
        gl.uniform1f(crystal.u("uDim"), (b.twin ? 0.92 : 1) * (0.9 + 0.1 * Math.min(1, loud * 2)));
        gl.uniform1f(crystal.u("uSelected"), !b.twin && (b.note === selected || b.note === hover) ? (b.note === hover ? 0.5 : 0.8) : 0);
        gl.uniformMatrix4fv(crystal.u("uModel"), false, models[i]!);
        gl.drawArrays(gl.TRIANGLES, 0, msh.count);
      });

      // ---- glints ----
      let n = 0;
      bodies.forEach((b, i) => {
        const a = Math.max(flare[b.note]! * 0.9, (energy[b.note]! - 0.6) * 1.4);
        if (a < 0.04) return;
        const model = models[i]!;
        for (const k of [1, -1]) {
          const x = model[12]! + (model[0]! * k + model[4]! + model[8]!) * 1.0;
          const y = model[13]! + (model[1]! * k + model[5]! + model[9]!) * 1.0;
          const z = model[14]! + (model[2]! * k + model[6]! + model[10]!) * 1.0;
          const w = viewProj[3]! * x + viewProj[7]! * y + viewProj[11]! * z + viewProj[15]!;
          sparks[n * 4] = (viewProj[0]! * x + viewProj[4]! * y + viewProj[8]! * z + viewProj[12]!) / w;
          sparks[n * 4 + 1] = (viewProj[1]! * x + viewProj[5]! * y + viewProj[9]! * z + viewProj[13]!) / w;
          sparks[n * 4 + 2] = Math.min(96, (canvas.height / 14) * (0.4 + a));
          sparks[n * 4 + 3] = Math.min(1, a) * (b.twin ? 0.5 : 0.85);
          n++;
        }
      });
      if (n) {
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        spark.use();
        gl.bindVertexArray(sparkVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, sparkBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, sparks, 0, n * 4);
        gl.drawArrays(gl.POINTS, 0, n);
        gl.disable(gl.BLEND);
      }
      gl.bindVertexArray(null);
    },

    pointer(e) {
      if (e.kind === "down") {
        held = true;
        moved = 0;
        vyaw = vpitch = 0;
        return true;
      }
      if (e.kind === "move" && held) {
        moved += Math.abs(e.dx * W) + Math.abs(e.dy * H);
        if (e.shift) {
          host.set("crack", host.get("crack") - e.dy * 1.4, "move");
        } else {
          yaw += e.dx * 4.2;
          pitch += e.dy * 2.6;
          vyaw = vyaw * 0.5 + e.dx * 4.2 * 30;
          vpitch = vpitch * 0.5 + e.dy * 2.6 * 30;
        }
        return true;
      }
      if (e.kind === "up") {
        held = false;
        vyaw = Math.max(-5, Math.min(5, vyaw));
        vpitch = Math.max(-3, Math.min(3, vpitch));
        if (moved < 7) {
          vyaw = vpitch = 0;
          const n = pick(e.x, e.y);
          if (n >= 0) strike(n);
        }
        return true;
      }
      if (e.kind === "wheel") {
        host.set("crack", host.get("crack") - e.wheel * 0.05, "move");
        return true;
      }
      hover = pick(e.x, e.y);
      return hover >= 0;
    },

    key(key, shift) {
      if (key === "ArrowLeft" || key === "ArrowRight") {
        const d = key === "ArrowLeft" ? -1 : 1;
        if (shift) selected = (selected + d + CRYSTALS) % CRYSTALS;
        else vyaw += d * 1.1;
        return true;
      }
      if (key === "ArrowUp" || key === "ArrowDown") {
        vpitch += key === "ArrowUp" ? -0.8 : 0.8;
        return true;
      }
      if (key === "Enter" || key === " ") {
        selected = selected < 0 ? 0 : selected;
        strike(selected);
        selected = (selected + 1) % CRYSTALS;
        return true;
      }
      if (key >= "1" && key <= "8") {
        strike(Number(key) - 1);
        return true;
      }
      return false;
    },

    caption() {
      const n = hover >= 0 ? hover : selected;
      if (n >= 0) return `Crystal ${n + 1} · ${noteName(notes[n]!)}. Tap to strike it.`;
      return "Tap a crystal to strike it. Drag to turn the cluster; scroll to crack it open.";
    },
    cursor: () => (hover >= 0 ? "pointer" : "grab"),

    dispose() {
      meshes.forEach((m) => {
        gl.deleteBuffer(m.buf);
        gl.deleteVertexArray(m.vao);
      });
      gl.deleteTexture(shadowTex);
      gl.deleteFramebuffer(shadowFbo);
      gl.deleteBuffer(sparkBuf);
      lose(gl);
    },
  };
}
