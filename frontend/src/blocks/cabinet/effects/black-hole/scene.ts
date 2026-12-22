/**
 * The Black Hole picture. The stream is the sound going in, drawn by its own
 * levels: newest at the right, each moment riding left as it ages. A bright
 * filament marks where the hole is reading from right now, so stopping,
 * reversing and rushing back are all visible. The hole bends the stream the way
 * a lens does (both images, so there are true arcs), and its disc is the last
 * moments of sound wound round it.
 */
import { HORIZON, Mode } from "../../../dsp/black-hole/dsp";
import { FULL_VS, lose, program, webgl } from "../../gl";
import type { CaptionScene } from "../../SceneCanvas";
import type { SceneFrame, SceneHost } from "../../types";
import { HOLE_FS, LINE_FS, LINE_VS, SKY_FS } from "./shaders";

const PARK = 0.2;
const STREAM = 0.56;
const LINES = 13;
const RIBBONS = [
  { band: "high", at: -0.24, rgb: [1.0, 0.36, 0.25] },
  { band: "mid", at: -0.082, rgb: [1.0, 0.74, 0.28] },
  { band: "rms", at: 0.082, rgb: [0.9, 0.92, 1.0] },
  { band: "low", at: 0.24, rgb: [0.33, 0.52, 1.0] },
] as const;
const FLOATS = 7;

export function createHoleScene(canvas: HTMLCanvasElement, host: SceneHost): CaptionScene {
  const gl = webgl(canvas, false);
  const sky = program(gl, FULL_VS, SKY_FS);
  const line = program(gl, LINE_VS, LINE_FS);
  const hole = program(gl, FULL_VS, HOLE_FS);
  const emptyVao = gl.createVertexArray()!;
  const vao = gl.createVertexArray()!;
  const buf = gl.createBuffer()!;
  const data = new Float32Array(260_000 * FLOATS);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  for (const [loc, size, off] of [
    [0, 2, 0],
    [1, 1, 2],
    [2, 4, 3],
  ] as const) {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, FLOATS * 4, off * 4);
  }
  gl.bindVertexArray(null);

  let W = 800;
  let H = 450;
  let k = 1;
  let holeX = 0.6;
  let shownX = 0.6;
  let shownY = PARK;
  let grabbed = false;
  let grabDx = 0;
  let grabDy = 0;
  let hover = false;
  let spin = 0;
  let time = 0;
  let n = 0;
  let span = 9;
  let lastMode: number = Mode.Live;
  let lastRate = 1;
  let lastLag = 0;
  let lastRush = 0;
  let lastClose = 0;
  const disc = new Float32Array(48);

  const targetY = () => PARK + (STREAM - PARK) * host.get("pull");

  // one stream line being written: positions, colours, alphas
  const px = new Float32Array(1024);
  const py = new Float32Array(1024);
  const pc = new Float32Array(1024 * 4);
  const pw = new Float32Array(1024);

  /** Turns the points into a soft triangle strip (joined by zero-area stitches). */
  const emit = (count: number) => {
    let first = true;
    for (let i = 0; i < count; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(count - 1, i + 1);
      let nx = -(py[i1]! - py[i0]!);
      let ny = px[i1]! - px[i0]!;
      const l = Math.hypot(nx, ny) || 1;
      const w = pw[i]!;
      nx = (nx / l) * w;
      ny = (ny / l) * w;
      for (let side = -1; side <= 1; side += 2) {
        const reps = first ? 2 : 1;
        first = false;
        for (let r = 0; r < reps; r++) {
          const o = n * FLOATS;
          data[o] = px[i]! + nx * side;
          data[o + 1] = py[i]! + ny * side;
          data[o + 2] = side;
          data[o + 3] = pc[i * 4]!;
          data[o + 4] = pc[i * 4 + 1]!;
          data[o + 5] = pc[i * 4 + 2]!;
          data[o + 6] = pc[i * 4 + 3]!;
          n++;
        }
      }
    }
    // stitch to the next strip
    if (count && n > 0) {
      data.copyWithin(n * FLOATS, (n - 1) * FLOATS, n * FLOATS);
      n++;
    }
  };

  const stream = (f: SceneFrame, hx: number, hy: number, rs: number, close: number, lag: number, flash: number, rush: number) => {
    n = 0;
    const step = Math.max(3.2, W / 300);
    const near = host.get("pull");
    const E = rs * (1.22 + 0.55 * close);
    const reach = H * (0.16 + 0.26 * close);
    const headX = W * (1 - Math.min(0.985, lag / span)) - 2;
    const headLevel = f.ago("rms", lag);
    const x0 = -W * 0.04;
    const x1 = W * 1.04;
    for (let k = 0; k < RIBBONS.length; k++) {
      const rib = RIBBONS[k]!;
      const baseY = H * (STREAM + rib.at * 0.98);
      for (let j = 0; j < LINES; j++) {
        const u = (j - (LINES - 1) / 2) / (LINES / 2);
        const env = Math.exp(-u * u * 1.9);
        const y0 = baseY + u * H * 0.058;
        const freq = 2.1 + k * 0.55 + Math.sin(j * 2.7) * 0.18;
        for (let image = 0; image < 2; image++) {
          let count = 0;
          for (let x = x0; x <= x1 && count < 1023; x += step) {
            const age = Math.max(0, (1 - x / W) * span);
            const raw = (f.ago(rib.band, age) + f.ago(rib.band, age + 0.05) + f.ago(rib.band, Math.max(0, age - 0.05))) / 3;
            const s = Math.min(1, raw * 2.1) ** 1.15;
            // the wave is printed on the sound, so it rides with it
            const w = f.t - age;
            const phase = w * freq * 6.283 + j * 0.42 + k * 2;
            const wave = Math.sin(phase) * 0.76 + Math.sin(w * freq * 15.7 + j * 1.3) * 0.24;
            // the rising face of each wave catches the light
            const crest = Math.max(0, Math.cos(phase)) ** 3 * s;
            const X = x;
            const Y = y0 - wave * (s * H * 0.062 * (0.35 + 0.65 * env) + H * 0.0038) - Math.sin(x * 0.006 + j * 0.2 + k) * H * 0.006;
            let dx = X - hx;
            let dy = Y - hy;
            const r = Math.hypot(dx, dy) || 1;
            // falling: dragged inward and wound round, harder the closer it passes
            const grip = near * Math.exp(-r / reach);
            const rin = r * (1 - 0.72 * grip);
            const turn = (2.3 * Math.exp(-r / (rs * 2.6)) + 0.45 * Math.exp(-r / (rs * 6))) * (0.12 + close) - flash * 1.4 * Math.exp(-r / (rs * 4));
            const ct = Math.cos(turn);
            const st = Math.sin(turn);
            const rx = (dx * ct - dy * st) / r;
            const ry = (dx * st + dy * ct) / r;
            dx = rx;
            dy = ry;
            // the lens: two images of every point behind the hole
            const root = Math.sqrt(rin * rin + 4 * E * E);
            let R = image === 0 ? (rin + root) / 2 : (root - rin) / 2;
            const mag = image === 0 ? 1 : Math.min(1, (R / E) ** 3) * 1.1;
            R += flash * rs * 2.2 * Math.exp(-r / (rs * 5));
            const sign = image === 0 ? 1 : -1;
            const fx = hx + dx * sign * Math.max(rs * 1.02, R);
            const fy = hy + dy * sign * Math.max(rs * 1.02, R);
            const heat = Math.exp(-Math.max(0, Math.max(rs, R) - rs) / (rs * 0.95));
            // what has been swallowed but not yet heard goes red
            const unheard = lag > 0.05 && age < lag ? Math.min(1, lag * 1.5) : 0;
            const red = Math.min(1, unheard * 0.7 + grip * 0.55);
            const head = Math.exp(-(((x - headX) / (step * 2.4)) ** 2));
            const wake = Math.exp(-Math.abs(x - headX) / (W * 0.05));
            let cr = rib.rgb[0];
            let cg = rib.rgb[1];
            let cb = rib.rgb[2];
            cr += (0.9 - cr) * red;
            cg += (0.1 - cg) * red;
            cb += (0.09 - cb) * red;
            const h = heat * 0.8 + head * 0.55 * (0.25 + headLevel) + crest * 0.2;
            cr += (1 - cr) * Math.min(1, h);
            cg += (0.9 - cg) * Math.min(1, h);
            cb += (0.74 - cb) * Math.min(1, h);
            let a = (0.13 + 0.34 * s + 0.55 * crest + 0.1 * env) * (1 + 0.55 * heat) * mag;
            a *= 1 - unheard * 0.3;
            a += (head * (0.55 + headLevel) + wake * 0.14 * headLevel) * (lag > 0.05 ? 1 : 0.35) * mag;
            if (image === 1 && mag < 0.04) {
              if (count > 1) emit(count);
              count = 0;
              continue;
            }
            // a long jump means the line passed through the centre: break it
            if (count && Math.hypot(fx - px[count - 1]!, fy - py[count - 1]!) > H * 0.16) {
              emit(count);
              count = 0;
            }
            px[count] = fx;
            py[count] = fy;
            pc[count * 4] = cr;
            pc[count * 4 + 1] = cg;
            pc[count * 4 + 2] = cb;
            pc[count * 4 + 3] = Math.min(1.25, a * (rush > 0 ? 1.25 : 1));
            pw[count] = 1.5 + s * 1.5 + head * 2.5 * (lag > 0.05 ? 1 : 0.3) + heat * 1.3;
            count++;
          }
          if (count > 1) emit(count);
          // the second image only exists close behind the hole
          if (image === 0 && Math.abs(y0 - hy) > E * 3.2) break;
        }
      }
    }
  };

  const onHole = (x: number, y: number) => Math.hypot((x - shownX) * W, (y - shownY) * H) < H * 0.14 + 16;

  const place = (x: number, y: number, phase: "start" | "move") => {
    holeX = Math.max(0.1, Math.min(0.9, x));
    const pull = y <= STREAM ? (y - PARK) / (STREAM - PARK) : Math.max(0.6, 1 - (y - STREAM) * 1.2);
    host.set("pull", Math.max(0, Math.min(1, pull)), phase);
  };

  return {
    resize(width, height, dpr) {
      k = Math.min(dpr, Math.sqrt(2_200_000 / (width * height)));
      canvas.width = Math.max(2, Math.round(width * k));
      canvas.height = Math.max(2, Math.round(height * k));
      W = width;
      H = height;
    },

    frame(f) {
      const m = f.meters;
      const live = m.length >= 12;
      const mode = live ? m[7]! : Mode.Live;
      const close = live ? m[4]! : 0;
      const lag = live ? m[5]! : 0;
      const rush = live ? m[8]! : 0;
      const flash = live ? m[10]! : 0;
      lastMode = mode;
      lastRate = live ? m[6]! : 1;
      lastLag = lag;
      lastRush = rush;
      lastClose = close;
      const still = host.reducedMotion;
      time += still ? 0 : f.dt;
      const wanted = Math.max(8, (live ? m[11]! : 4) * 2 + 1.2);
      span += (wanted - span) * Math.min(1, f.dt * 2);
      // the disc turns with time as the hole reads it: backwards when time does
      if (f.playing && !still) spin += f.dt * 0.11 * (mode === Mode.Live ? 1 : lastRate);
      for (let i = 0; i < 48; i++) disc[i] = Math.min(1, f.ago("rms", lag + (i < 24 ? i : 47 - i) * 0.045));
      // while it rushes, the hole holds its place
      if (mode !== Mode.Rushing) {
        const ease = still ? 1 : Math.min(1, f.dt * (grabbed ? 30 : 7));
        shownX += (holeX - shownX) * ease;
        shownY += (targetY() - shownY) * ease;
      }
      const hx = shownX * W;
      const hy = shownY * H;
      const low = f.in.low;
      const rs = Math.min(H, W * 0.6) * (0.062 + 0.072 * host.get("mass")) * (1 + low * 0.05) * (mode === Mode.Rushing ? 1 + Math.sin(rush * 3.14) * 0.35 : 1);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(emptyVao);
      sky.use();
      gl.uniform2f(sky.u("uRes"), W, H);
      gl.uniform2f(sky.u("uHole"), hx, hy);
      gl.uniform1f(sky.u("uE"), rs * (1.22 + 0.55 * close) * 1.25);
      gl.uniform1f(sky.u("uRs"), rs);
      gl.uniform1f(sky.u("uLevel"), f.out.rms);
      gl.uniform1f(sky.u("uFlash"), flash);
      gl.uniform1f(sky.u("uTime"), time);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      stream(f, hx, hy, rs, close, lag, flash, rush);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      line.use();
      gl.uniform2f(line.u("uRes"), W, H);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * FLOATS);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, n);

      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(emptyVao);
      hole.use();
      gl.uniform2f(hole.u("uRes"), W, H);
      gl.uniform2f(hole.u("uHole"), hx, hy);
      gl.uniform1f(hole.u("uRs"), rs);
      gl.uniform1f(hole.u("uClose"), close);
      gl.uniform1f(hole.u("uFlash"), flash);
      gl.uniform1f(hole.u("uInvert"), mode === Mode.Rushing ? Math.min(1, rush * 4) : flash * flash * 0.6);
      gl.uniform1f(hole.u("uTime"), time);
      gl.uniform1f(hole.u("uSpin"), spin);
      gl.uniform1f(hole.u("uHeat"), Math.min(1, f.out.rms * 1.6) + (hover || grabbed ? 0.25 : 0));
      gl.uniform1fv(hole.u("uDisc[0]"), disc);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(null);
    },

    pointer(e) {
      if (e.kind === "down") {
        grabbed = true;
        const on = onHole(e.x, e.y);
        grabDx = on ? shownX - e.x : 0;
        grabDy = on ? shownY - e.y : 0;
        host.set("pull", host.get("pull"), "start");
        if (!on) place(e.x, e.y, "move");
        return true;
      }
      if (e.kind === "move" && grabbed) {
        place(e.x + grabDx, e.y + grabDy, "move");
        return true;
      }
      if (e.kind === "up") {
        grabbed = false;
        host.set("pull", host.get("pull"), "end");
        return true;
      }
      if (e.kind === "wheel") {
        host.set("mass", host.get("mass") - e.wheel * 0.05, "move");
        return true;
      }
      hover = onHole(e.x, e.y);
      return true;
    },

    key(key, shift) {
      const d = shift ? 0.02 : 0.07;
      if (key === "ArrowDown" || key === "ArrowUp") {
        host.set("pull", host.get("pull") + (key === "ArrowDown" ? d : -d), "move");
        return true;
      }
      if (key === "ArrowLeft" || key === "ArrowRight") {
        holeX = Math.max(0.1, Math.min(0.9, holeX + (key === "ArrowLeft" ? -d : d)));
        return true;
      }
      if (key === "Enter" || key === " ") {
        host.trigger("invert");
        if (host.get("pull") > 0) host.set("pull", 0, "move");
        return true;
      }
      return false;
    },

    caption() {
      const behind = lastLag > 0.05 ? ` Now playing ${lastLag.toFixed(1)} s ago.` : "";
      switch (lastMode) {
        case Mode.Falling:
          return `Falling: time at ${Math.round(lastRate * 100)}%.${behind}`;
        case Mode.Stopped:
          return "The horizon. Time stops.";
        case Mode.Backwards:
          return `Past the horizon: two bars at a time, backwards.${behind}`;
        case Mode.Rushing:
          return `Inside out. Landing in ${Math.round((1 - lastRush) * 100)}%.`;
        case Mode.Returning:
          return "Springing back to now.";
        default:
          return lastClose >= HORIZON ? "" : "Drag the hole down into the stream. Scroll to feed it.";
      }
    },
    cursor: () => (hover ? "grab" : "crosshair"),

    dispose() {
      gl.deleteBuffer(buf);
      gl.deleteVertexArray(vao);
      lose(gl);
    },
  };
}
