/**
 * The Laser Box picture. The beams are the same trace the sound runs through
 * (dsp/laser-box/trace.ts). A stretch of beam is lit by the input as it was as
 * long ago as light takes to get there, so you can watch the sound travel and
 * see each wall light up exactly when its echo speaks.
 */
import { BOX_H, BOX_W, HIT, MIRROR_HALF, MIRRORS, MUZZLE, PRISM_R, SEG, emitterY, newTrace, prismAt, secondsPerUnit, trace } from "../../../dsp/laser-box/trace";
import { FULL_VS, lose, program, webgl } from "../../gl";
import type { CaptionScene } from "../../SceneCanvas";
import type { SceneHost } from "../../types";
import { BEAM_FS, BEAM_VS, BLUR_FS, BRIGHT_FS, FINISH_FS, FLARE_FS, FLARE_VS, HARD_FS, ROOM_FS } from "./shaders";

const ENV = 1024;
const SPAN = 8;
const NAMES = ["The emitter", "Mirror 1", "Mirror 2", "Mirror 3", "The prism"];
const TURN = ["turn1", "turn2", "turn3"];

interface Grab {
  what: number;
  dx: number;
  dy: number;
  angle: number;
  turn: number;
  moved: boolean;
}

export function createLaserScene(canvas: HTMLCanvasElement, host: SceneHost): CaptionScene {
  const gl = webgl(canvas, false);
  const hdr = !!gl.getExtension("EXT_color_buffer_float");
  const room = program(gl, FULL_VS, ROOM_FS);
  const beams = program(gl, BEAM_VS, BEAM_FS);
  const flares = program(gl, FLARE_VS, FLARE_FS);
  const hard = program(gl, FULL_VS, HARD_FS);
  const bright = program(gl, FULL_VS, BRIGHT_FS);
  const blur = program(gl, FULL_VS, BLUR_FS);
  const finish = program(gl, FULL_VS, FINISH_FS);
  const empty = gl.createVertexArray()!;

  const instanced = (stride: number, attrs: [loc: number, size: number, off: number][]) => {
    const vao = gl.createVertexArray()!;
    const buf = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    for (const [loc, n, off] of attrs) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, stride * 4, off * 4);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.bindVertexArray(null);
    return { vao, buf };
  };
  const beamGeo = instanced(SEG, [
    [0, 4, 0],
    [1, 3, 4],
  ]);
  const flareGeo = instanced(5, [
    [0, 4, 0],
    [1, 1, 4],
  ]);

  const format = hdr ? gl.RGBA16F : gl.RGBA8;
  const type = hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  const target = () => ({ t: gl.createTexture()!, fb: gl.createFramebuffer()!, w: 1, h: 1 });
  type Target = ReturnType<typeof target>;
  const main = target();
  const b1 = target();
  const b2 = target();
  const c1 = target();
  const c2 = target();
  const sizeTarget = (x: Target, w: number, h: number) => {
    x.w = w;
    x.h = h;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, x.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, gl.RGBA, type, null);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ] as const)
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, x.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x.t, 0);
  };
  const env = new Uint8Array(ENV * 4);
  const envTex = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, envTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, ENV, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, env);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const tr = newTrace();
  const flareData = new Float32Array(300 * 5);
  let W = 900;
  let H = 380;
  let k = 1;
  let ox = 0;
  let oy = 0;
  let s = 300;
  let time = 0;
  let frames = 0;
  let grab: Grab | null = null;
  let hover = -1;
  let chosen = 0;
  let keys = 0;
  let echoes = 0;
  let firstMs = 0;
  let fired = 0;

  const read = () => {
    const box = {
      aim: host.get("aim"),
      height: host.get("height"),
      turn: TURN.map((id) => host.get(id)),
      prismX: host.get("prismX"),
      prismY: host.get("prismY"),
      bounces: host.get("bounces"),
      gloss: host.get("gloss"),
    };
    return box;
  };

  const pos = (what: number): [number, number] => {
    if (what === 0) return [MUZZLE - 0.05, emitterY(host.get("height"))];
    if (what === 4) return prismAt(host.get("prismX"), host.get("prismY"));
    return MIRRORS[what - 1]!;
  };

  const under = (x: number, y: number): number => {
    const slack = 12 / s;
    for (let i = 0; i < 3; i++) {
      const a = (host.get(TURN[i]!) * Math.PI) / 180;
      const [mx, my] = MIRRORS[i]!;
      const hx = mx + Math.cos(a) * (MIRROR_HALF + 0.034);
      const hy = my + Math.sin(a) * (MIRROR_HALF + 0.034);
      if (Math.hypot(x - hx, y - hy) < 0.02 + slack) return i + 1;
    }
    const [px, py] = pos(4);
    if (Math.hypot(x - px, y - py) < PRISM_R + slack * 0.5) return 4;
    const ey = emitterY(host.get("height"));
    if (x < MUZZLE + 0.06 && x > -0.06 && Math.abs(y - ey) < 0.055 + slack) return 0;
    for (let i = 0; i < 3; i++) {
      const a = (host.get(TURN[i]!) * Math.PI) / 180;
      const [mx, my] = MIRRORS[i]!;
      const u = Math.max(-MIRROR_HALF, Math.min(MIRROR_HALF, (x - mx) * Math.cos(a) + (y - my) * Math.sin(a)));
      if (Math.hypot(x - mx - Math.cos(a) * u, y - my - Math.sin(a) * u) < 0.015 + slack) return i + 1;
    }
    return -1;
  };

  const params = (what: number): string[] => (what === 0 ? ["aim", "height"] : what === 4 ? ["prismX", "prismY"] : [TURN[what - 1]!]);
  const fire = (x: number) => {
    fired = 2;
    host.trigger("zap", Math.max(0, Math.min(0.999, x / BOX_W)));
  };

  return {
    resize(width, height, dpr) {
      W = width;
      H = height;
      k = Math.min(dpr, Math.sqrt(1_800_000 / (width * height)));
      canvas.width = Math.max(2, Math.round(width * k));
      canvas.height = Math.max(2, Math.round(height * k));
      sizeTarget(main, canvas.width, canvas.height);
      sizeTarget(b1, Math.max(2, canvas.width >> 2), Math.max(2, canvas.height >> 2));
      sizeTarget(b2, b1.w, b1.h);
      sizeTarget(c1, Math.max(2, canvas.width >> 4), Math.max(2, canvas.height >> 4));
      sizeTarget(c2, c1.w, c1.h);
      // the box fills the height, a little right of the middle so the name has room
      s = Math.min((width - 60) / BOX_W, (height - 56) / BOX_H);
      ox = (width - BOX_W * s) / 2 + Math.max(0, Math.min((width - BOX_W * s) / 2 - 24, width * 0.07));
      oy = (height - BOX_H * s) / 2 - 9;
    },

    frame(f) {
      const m = f.meters;
      const has = m.length >= 12;
      const still = host.reducedMotion;
      time += still ? 0 : f.dt;
      frames++;
      fired -= f.dt;
      const box = read();
      const perUnit = secondsPerUnit(host.get("size"), f.bpm);
      trace(box, (SPAN - 0.05) / perUnit, tr);
      echoes = tr.nHits;
      firstMs = tr.nHits ? tr.hits[2]! * perUnit * 1000 : 0;

      for (let i = 0; i < ENV; i++) {
        const sec = (i / (ENV - 1)) * SPAN;
        env[i * 4] = Math.min(255, f.ago("rms", sec) * 620);
        env[i * 4 + 1] = Math.min(255, f.ago("low", sec) * 600);
        env[i * 4 + 2] = Math.min(255, f.ago("mid", sec) * 900);
        env[i * 4 + 3] = Math.min(255, f.ago("high", sec) * 1500);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, envTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ENV, 1, gl.RGBA, gl.UNSIGNED_BYTE, env);

      const zap = [0, 1, 2].map((i) => (has && m[6 + i]! < SPAN ? m[6 + i]! / perUnit : -1)) as [number, number, number];
      const level = Math.min(1, f.in.rms * 2);
      const bk: [number, number, number] = [ox * k, oy * k, s * k];

      gl.bindFramebuffer(gl.FRAMEBUFFER, main.fb);
      gl.viewport(0, 0, main.w, main.h);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(empty);
      room.use();
      gl.uniform2f(room.u("uRes"), canvas.width, canvas.height);
      gl.uniform3f(room.u("uBox"), ...bk);
      gl.uniform1f(room.u("uLevel"), level);
      gl.uniform1f(room.u("uSeed"), host.seed % 97);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      beams.use();
      gl.uniform2f(beams.u("uRes"), canvas.width, canvas.height);
      gl.uniform3f(beams.u("uBox"), ...bk);
      gl.uniform1f(beams.u("uWide"), 30 * k);
      gl.uniform1f(beams.u("uK"), k);
      gl.uniform1i(beams.u("uEnv"), 0);
      gl.uniform1f(beams.u("uPerUnit"), perUnit);
      gl.uniform1f(beams.u("uSpan"), SPAN);
      gl.uniform1f(beams.u("uTime"), time);
      gl.uniform3f(beams.u("uZap"), ...zap);
      gl.bindVertexArray(beamGeo.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, beamGeo.buf);
      gl.bufferData(gl.ARRAY_BUFFER, tr.segs.subarray(0, tr.nSegs * SEG), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, tr.nSegs);

      let n = 0;
      const snap = host.get("snap") > 0.5;
      const sixteenth = 15 / (f.bpm || 120);
      for (let i = 0; i < tr.nHits; i++) {
        const o = i * HIT;
        let sec = tr.hits[o + 2]! * perUnit;
        if (snap) sec = Math.max(1, Math.round(sec / sixteenth)) * sixteenth;
        const beam = tr.hits[o + 3]!;
        const g = tr.hits[o + 4]!;
        const lv = f.ago(beam === 0 ? "rms" : beam === 1 ? "low" : beam === 2 ? "mid" : "high", sec);
        let light = Math.min(1, lv * [2.4, 2.4, 3.6, 6][beam]!) ** 2 * 1.3;
        for (const z of zap) if (z >= 0) light += Math.exp(-(((z - tr.hits[o + 2]!) * 9) ** 2)) * 2;
        flareData.set([tr.hits[o]!, tr.hits[o + 1]!, (7 + light * 26) * (0.4 + 0.6 * g) * k, beam, (0.1 + light) * (0.3 + 0.7 * g)], n++ * 5);
      }
      flares.use();
      gl.uniform2f(flares.u("uRes"), canvas.width, canvas.height);
      gl.uniform3f(flares.u("uBox"), ...bk);
      gl.bindVertexArray(flareGeo.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, flareGeo.buf);
      gl.bufferData(gl.ARRAY_BUFFER, flareData.subarray(0, n * 5), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      gl.disable(gl.BLEND);

      gl.bindVertexArray(empty);
      const pass = (p: ReturnType<typeof program>, to: Target, from: WebGLTexture, set: () => void) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb);
        gl.viewport(0, 0, to.w, to.h);
        p.use();
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, from);
        gl.uniform1i(p.u("uTex"), 1);
        set();
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      const soften = (a: Target, b: Target) => {
        for (let i = 0; i < 2; i++) {
          pass(blur, b, a.t, () => gl.uniform2f(blur.u("uStep"), (1 + i) / a.w, 0));
          pass(blur, a, b.t, () => gl.uniform2f(blur.u("uStep"), 0, (1 + i) / a.h));
        }
      };
      pass(bright, b1, main.t, () => gl.uniform2f(bright.u("uPx"), 1 / main.w, 1 / main.h));
      soften(b1, b2);
      pass(bright, c1, b1.t, () => gl.uniform2f(bright.u("uPx"), 1.5 / b1.w, 1.5 / b1.h));
      soften(c1, c2);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      finish.use();
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, main.t);
      gl.uniform1i(finish.u("uTex"), 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, b1.t);
      gl.uniform1i(finish.u("uBloomA"), 2);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, c1.t);
      gl.uniform1i(finish.u("uBloomB"), 3);
      gl.uniform1f(finish.u("uGrain"), still ? 0 : (frames % 89) * 13.1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // the hardware stands in front of the light
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      hard.use();
      gl.uniform2f(hard.u("uRes"), canvas.width, canvas.height);
      gl.uniform3f(hard.u("uBox"), ...bk);
      const lit = (i: number) => (grab?.what === i ? 1 : hover === i || (keys > 0 && chosen === i) ? 0.7 : 0);
      const mirrors = new Float32Array(12);
      for (let i = 0; i < 3; i++) mirrors.set([MIRRORS[i]![0], MIRRORS[i]![1], (box.turn[i]! * Math.PI) / 180, lit(i + 1)], i * 4);
      gl.uniform4fv(hard.u("uMirror[0]"), mirrors);
      const [px, py] = prismAt(box.prismX, box.prismY);
      const split = tr.segs.subarray(0, tr.nSegs * SEG).some((v, i) => i % SEG === 5 && v > 0);
      gl.uniform4f(hard.u("uPrism"), px, py, split ? level : 0, lit(4));
      gl.uniform4f(hard.u("uGun"), emitterY(box.height), (box.aim * Math.PI) / 180, level + Math.max(0, fired * 0.5), lit(0));
      gl.uniform1f(hard.u("uHalf"), MIRROR_HALF);
      gl.uniform1f(hard.u("uPrismR"), PRISM_R);
      gl.uniform1f(hard.u("uMuzzle"), MUZZLE);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
      if (keys > 0) keys -= f.dt;
    },

    pointer(e) {
      const x = (e.x * W - ox) / s;
      const y = (e.y * H - oy) / s;
      if (e.kind === "down") {
        const what = under(x, y);
        if (what < 0) {
          if (x > 0 && x < BOX_W && y > 0 && y < BOX_H) fire(x);
          return false;
        }
        chosen = what;
        const [cx, cy] = pos(what);
        grab = { what, dx: cx - x, dy: cy - y, angle: Math.atan2(y - cy, x - cx), turn: what >= 1 && what <= 3 ? host.get(TURN[what - 1]!) : 0, moved: false };
        for (const id of params(what)) host.set(id, host.get(id), "start");
        return true;
      }
      if (e.kind === "move" && grab) {
        grab.moved = true;
        const what = grab.what;
        if (what === 4) {
          host.set("prismX", (x + grab.dx - 0.3) / 1.2, "move");
          host.set("prismY", (y + grab.dy - 0.1) / 0.8, "move");
        } else if (what === 0) {
          // near the back wall it slides; further out it points
          if (x < 0.22) host.set("height", (y + grab.dy - 0.08) / 0.84, "move");
          else host.set("aim", (Math.atan2(y - emitterY(host.get("height")), x - MUZZLE) * 180) / Math.PI, "move");
        } else {
          const [cx, cy] = MIRRORS[what - 1]!;
          if (Math.hypot(x - cx, y - cy) > 0.02) {
            const d = ((Math.atan2(y - cy, x - cx) - grab.angle) * 180) / Math.PI;
            host.set(TURN[what - 1]!, (((grab.turn + d) % 180) + 180) % 180, "move");
          }
        }
        return true;
      }
      if (e.kind === "up") {
        if (grab) for (const id of params(grab.what)) host.set(id, host.get(id), "end");
        grab = null;
        return true;
      }
      if (e.kind === "wheel") {
        host.set("bounces", host.get("bounces") - e.wheel * 2, "move");
        return true;
      }
      hover = under(x, y);
      return hover >= 0;
    },

    key(key, shift) {
      const d = shift ? 0.25 : 1;
      if (key >= "1" && key <= "5") {
        chosen = Number(key) - 1;
        keys = 8;
        return true;
      }
      const dx = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
      const dy = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
      if (dx || dy) {
        keys = 8;
        if (chosen === 0) {
          if (dx) host.set("aim", host.get("aim") + dx * 3 * d, "move");
          if (dy) host.set("height", host.get("height") + dy * 0.04 * d, "move");
        } else if (chosen === 4) {
          if (dx) host.set("prismX", host.get("prismX") + dx * 0.03 * d, "move");
          if (dy) host.set("prismY", host.get("prismY") + dy * 0.04 * d, "move");
        } else host.set(TURN[chosen - 1]!, (((host.get(TURN[chosen - 1]!) + (dx - dy) * 4 * d) % 180) + 180) % 180, "move");
        return true;
      }
      if (key === "Enter" || key === " ") {
        fire((MUZZLE + 0.2 + chosen * 0.3) % BOX_W);
        return true;
      }
      return false;
    },

    caption() {
      const held = grab?.what ?? (hover >= 0 ? hover : keys > 0 ? chosen : -1);
      const count = `${echoes} echo${echoes === 1 ? "" : "es"}${echoes ? `, the first after ${firstMs < 1000 ? `${Math.round(firstMs)} ms` : `${(firstMs / 1000).toFixed(2)} s`}` : ""}.`;
      if (held === 0) return `${NAMES[0]}: near the wall it slides, further out it aims. ${count}`;
      if (held === 4) return `${NAMES[4]}. In the beam it splits lows, mids and highs. ${count}`;
      if (held > 0) return `${NAMES[held]}: turned ${Math.round(host.get(TURN[held - 1]!))}°. ${count}`;
      return `${count} Turn the mirrors, move the prism, tap the glass to fire.`;
    },
    cursor: () => (hover >= 0 ? "grab" : "crosshair"),

    dispose() {
      for (const g of [beamGeo, flareGeo]) {
        gl.deleteVertexArray(g.vao);
        gl.deleteBuffer(g.buf);
      }
      for (const t of [main, b1, b2, c1, c2]) {
        gl.deleteTexture(t.t);
        gl.deleteFramebuffer(t.fb);
      }
      gl.deleteTexture(envTex);
      lose(gl);
    },
  };
}
