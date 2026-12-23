/**
 * The Weather picture. The mountains are the sound of the last twelve seconds,
 * newest at the right: highs make the middle peaks, mids the green hills, lows
 * the near bank, and the whole level the faint range behind. The climate comes
 * from the sound's own numbers, so what you see arriving is what you hear.
 */
import { frontAt } from "../../../dsp/weather/dsp";
import { FULL_VS, lose, program, webgl } from "../../gl";
import type { CaptionScene } from "../../SceneCanvas";
import type { SceneHost } from "../../types";
import { seeded } from "../../random";
import { LAND_FS } from "./shaders";

const N = 512;
const SPAN = 19;
const WATER = 0.85;

export function createWeatherScene(canvas: HTMLCanvasElement, host: SceneHost): CaptionScene {
  const gl = webgl(canvas, false);
  const land = program(gl, FULL_VS, LAND_FS);
  const vao = gl.createVertexArray()!;
  const data = new Uint8Array(N * 4);
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  let W = 900;
  let H = 380;
  let drift = 3;
  let blow = 0;
  let clock = 5;
  let flashes = -1;
  let flashAge = 9;
  const bolt = new Float32Array(160);
  let bolts = 0;
  let drag: { x: number; y: number; moved: boolean } | null = null;
  let hover = false;
  let keys = 0;
  let shown = { front: 0, storm: 0, bar: 0, beat: 0 };
  const smooth = new Float32Array(N * 4);

  const draw = (x: number, seed: number) => {
    const r = seeded(seed);
    bolts = 0;
    const seg = (x0: number, y0: number, x1: number, y1: number) => {
      if (bolts < 40) bolt.set([x0, y0, x1, y1], bolts++ * 4);
    };
    let px = x;
    let py = -0.02;
    const forks: [number, number, number][] = [];
    for (let i = 0; i < 14; i++) {
      const nx = px + (r.next() - 0.5) * 0.055;
      const ny = py + 0.028 + r.next() * 0.022;
      seg(px, py, nx, ny);
      if (r.next() < 0.3) forks.push([nx, ny, r.next() < 0.5 ? -1 : 1]);
      px = nx;
      py = ny;
    }
    for (const [fx, fy, side] of forks) {
      let qx = fx;
      let qy = fy;
      for (let i = 0; i < 4; i++) {
        const nx = qx + side * (0.008 + r.next() * 0.022);
        const ny = qy + 0.015 + r.next() * 0.025;
        seg(qx, qy, nx, ny);
        qx = nx;
        qy = ny;
      }
    }
  };

  const call = (x: number) => host.trigger("bolt", Math.max(0.02, Math.min(0.98, x)));

  const place = (x: number, y: number) => {
    const lean = host.get("lean");
    const side = lean > 0 ? 1 - x : x;
    host.set("front", side, "move");
    host.set("storm", Math.max(0, Math.min(1, 1 - (y - 0.06) / 0.5)), "move");
  };

  return {
    resize(width, height, dpr) {
      W = width;
      H = height;
      const k = Math.min(dpr, Math.sqrt(1_300_000 / (width * height)));
      canvas.width = Math.max(2, Math.round(width * k));
      canvas.height = Math.max(2, Math.round(height * k));
    },

    frame(f) {
      const m = f.meters;
      const has = m.length >= 16;
      const still = host.reducedMotion;
      const live = still ? 0 : f.dt;
      const v = (i: number, id: string) => (has ? m[i]! : host.get(id));
      const bar = host.get("bar");
      const front = has ? m[6]! : bar > 0 ? frontAt(bar, f.beat) : host.get("front");
      const storm = has ? m[7]! : host.get("storm") * front;
      const wind = v(10, "wind");
      const rain = v(8, "rain");
      const fog = v(9, "fog");
      const press = v(11, "press");
      shown = { front, storm, bar, beat: f.beat };
      clock += live;
      // the land scrolls with the sound; the air moves as hard as the wind blows
      if (!still) drift = f.t;
      const lean = host.get("lean");
      blow += live * (0.08 + wind * 0.9 + (has ? (m[4]! - 0.5) * wind : 0)) * -lean;

      // heights: smoothed along time, so peaks are hills and not needles
      for (let i = 0; i < N; i++) {
        const sec = (1 - i / (N - 1)) * SPAN;
        const at = (band: "rms" | "low" | "mid" | "high") => (f.ago(band, sec) * 2 + f.ago(band, sec + 0.07) + f.ago(band, Math.max(0, sec - 0.07)) + f.ago(band, sec + 0.16) * 0.5 + f.ago(band, Math.max(0, sec - 0.16)) * 0.5) / 5;
        smooth[i * 4] = Math.min(1, at("rms") * 2.6);
        smooth[i * 4 + 1] = Math.min(1, at("high") * 6);
        smooth[i * 4 + 2] = Math.min(1, at("mid") * 3.6);
        smooth[i * 4 + 3] = Math.min(1, at("low") * 2.4);
      }
      // a brush can't turn corners that fast
      for (let c = 0; c < 4; c++) {
        let y = smooth[c]!;
        for (let i = 1; i < N; i++) smooth[i * 4 + c] = y += (smooth[i * 4 + c]! - y) * 0.15;
        for (let i = N - 2; i >= 0; i--) smooth[i * 4 + c] = y += (smooth[i * 4 + c]! - y) * 0.15;
      }
      for (let i = 0; i < N * 4; i++) data[i] = smooth[i]! * 255;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);

      if (has) {
        flashAge = m[12]!;
        if (m[14]! !== flashes) {
          flashes = m[14]!;
          if (flashes > 0) draw(m[13]!, host.seed * 31 + flashes);
        }
      }
      // two or three flickers, then gone (once, gently, if movement is off)
      let flash = 0;
      if (flashAge < 0.8) {
        flash = Math.exp(-flashAge * 5);
        if (!still && flashAge > 0.08 && flashAge < 0.13) flash *= 0.12;
        if (still) flash *= 0.35;
      }

      const after = bolts > 0 && flashAge < 2.6 && flashAge > 0.1 ? 1 - flashAge / 2.6 : 0;

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.bindVertexArray(vao);
      land.use();
      const set = (n: string, x: number) => gl.uniform1f(land.u(n), x);
      gl.uniform1i(land.u("uHills"), 0);
      gl.uniform2f(land.u("uRes"), W, H);
      set("uAspect", W / H);
      set("uNow", clock % 600);
      set("uDrift", drift % 6000);
      set("uBlow", blow % 4000);
      set("uSeed", host.seed % 131);
      set("uWind", wind);
      set("uRain", rain);
      set("uFog", fog);
      set("uPress", press);
      set("uStorm", storm);
      set("uFront", front);
      set("uLean", lean >= 0 ? Math.max(0.25, lean) : Math.min(-0.25, lean));
      set("uLevel", Math.min(1, f.out.rms * 2.4));
      set("uFlash", flash);
      set("uAfter", after);
      set("uThunder", has ? m[15]! : 0);
      set("uWaterline", WATER);
      set("uHover", drag ? 1 : hover || keys > 0 ? 0.55 : 0);
      gl.uniform4fv(land.u("uBolt[0]"), bolt);
      gl.uniform1i(land.u("uBolts"), bolts);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      if (keys > 0) keys -= f.dt;
    },

    pointer(e) {
      if (e.kind === "down") {
        drag = { x: e.x, y: e.y, moved: false };
        host.set("front", host.get("front"), "start");
        host.set("storm", host.get("storm"), "start");
        return true;
      }
      if (e.kind === "move" && drag) {
        if (!drag.moved && Math.hypot((e.x - drag.x) * W, (e.y - drag.y) * H) < 6) return true;
        drag.moved = true;
        // dragging it yourself takes it off the timetable
        if (host.get("bar") > 0) host.set("bar", 0, "move");
        place(e.x, e.y);
        return true;
      }
      if (e.kind === "up" && drag) {
        if (!drag.moved) call(drag.x);
        host.set("front", host.get("front"), "end");
        host.set("storm", host.get("storm"), "end");
        drag = null;
        return true;
      }
      if (e.kind === "wheel") {
        host.set("fog", host.get("fog") - e.wheel * 0.05, "move");
        return true;
      }
      hover = e.y < 0.6;
      return true;
    },

    key(key, shift) {
      const d = shift ? 0.02 : 0.08;
      const lean = host.get("lean") > 0 ? -1 : 1;
      if (key === "ArrowLeft" || key === "ArrowRight") {
        host.set("front", host.get("front") + (key === "ArrowRight" ? d : -d) * lean, "move");
        keys = 6;
        return true;
      }
      if (key === "ArrowUp" || key === "ArrowDown") {
        host.set("storm", host.get("storm") + (key === "ArrowUp" ? d : -d), "move");
        keys = 6;
        return true;
      }
      if (key === "Enter" || key === " ") {
        call(0.2 + ((flashes + 1) % 5) * 0.15);
        return true;
      }
      return false;
    },

    caption() {
      const { front, storm, bar, beat } = shown;
      if (bar > 0) {
        const left = Math.ceil(((bar - 1) * 4 - beat) / 4);
        return left > 0 ? `The storm is due at bar ${bar}: ${left} bar${left === 1 ? "" : "s"} off.` : `The storm arrived at bar ${bar}.`;
      }
      const now = storm > 0.55 ? "It's coming down." : storm > 0.25 ? "Weather overhead." : front > 0.05 ? "Something on the way." : "Fair.";
      return `${now} Drag a front across the sky; tap for lightning.`;
    },
    cursor: () => (hover ? "grab" : "crosshair"),

    dispose() {
      gl.deleteTexture(tex);
      gl.deleteVertexArray(vao);
      lose(gl);
    },
  };
}
