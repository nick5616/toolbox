/**
 * The No Far Side picture. Hold to fall, drag to look, let go to drift. How far
 * you are down, how fast, how awake the thing is and how long one pass takes
 * all come from the sound's own numbers; the light going down is the input of
 * the last few seconds.
 */
import { passSeconds } from "../../../dsp/no-far-side/dsp";
import { FULL_VS, lose, program, webgl } from "../../gl";
import type { CaptionScene } from "../../SceneCanvas";
import type { SceneHost } from "../../types";
import { seeded } from "../../random";
import { SHAFT_FS } from "./shaders";

const N = 256;
/** World units in one of the meter's "shaft lengths". */
const UNIT = 20;

export function createShaftScene(canvas: HTMLCanvasElement, host: SceneHost): CaptionScene {
  const gl = webgl(canvas, false);
  const shaft = program(gl, FULL_VS, SHAFT_FS);
  const vao = gl.createVertexArray()!;
  const data = new Uint8Array(N * 2);
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, N, 1, 0, gl.RG, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const rand = seeded(host.seed * 5 + 1);
  let W = 900;
  let H = 380;
  let ratio = 1;
  let scale = 1;
  let slow = 0;
  let cam = -1;
  let clock = 3;
  let roll = 0.4;
  let tilt = 0.1;
  let rollWant = 0.4;
  let tiltWant = 0.1;
  let held = false;
  let keyFall = false;
  let blink = 1;
  let blinkAt = 4;
  let pupil = 0.3;
  let wake = 0;
  let speed = 0;
  let frost = 0;
  let depth = 0;

  const fit = () => {
    const k = Math.min(ratio, Math.sqrt(900_000 / (W * H))) * scale;
    canvas.width = Math.max(2, Math.round(W * k));
    canvas.height = Math.max(2, Math.round(H * k));
  };
  const fall = (on: boolean) => host.trigger("fall", on ? 1 : 0);
  const look = (dr: number, dt: number) => {
    rollWant += dr;
    tiltWant = Math.max(-0.15, Math.min(1.45, tiltWant + dt));
  };

  return {
    resize(width, height, dpr) {
      W = width;
      H = height;
      ratio = dpr;
      fit();
    },

    frame(f) {
      // a slow machine gets fewer pixels, not a slow shaft
      slow = f.dt > 0.028 ? slow + 1 : Math.max(0, slow - 2);
      if (slow > 30 && scale > 0.6) {
        scale -= 0.12;
        slow = 0;
        fit();
      }
      const m = f.meters;
      const has = m.length >= 12;
      const still = host.reducedMotion;
      const live = still ? 0 : f.dt;
      clock += live;
      const k = (s: number) => 1 - Math.exp(-f.dt * s);
      speed += ((has ? m[6]! : 0) - speed) * k(6);
      const fallen = (has ? m[5]! : 0) * UNIT + 2;
      depth = fallen;
      if (cam < 0 || (!still && Math.abs(fallen - cam) > 60)) cam = fallen;
      else if (!still) cam += (fallen - cam) * k(8);
      const asked = host.get("dread") * 0.25;
      wake += ((has ? m[8]! : asked) - wake) * k(2);
      // it blinks when it likes
      blinkAt -= live;
      if (blinkAt < 0) blinkAt = rand.between(3.5, 11);
      blink = blinkAt < 0.32 ? Math.abs(blinkAt - 0.16) / 0.16 : 1;
      pupil += (Math.min(1, f.in.low * 2.6) - pupil) * k(5);
      // drifting: the eyes wander back down the hole
      if (!held) {
        tiltWant += (0.1 - tiltWant) * k(0.22);
        rollWant += live * 0.025;
      }
      roll += (rollWant - roll) * k(still ? 30 : 6);
      tilt += (tiltWant - tilt) * k(still ? 30 : 6);
      frost += ((host.get("hold") > 0.5 ? 1 : 0) - frost) * k(still ? 30 : 3);

      for (let i = 0; i < N; i++) {
        const sec = (i / N) * 8;
        data[i * 2] = Math.min(1, f.ago("rms", sec) * 2.6) * 255;
        data[i * 2 + 1] = Math.min(1, f.ago("high", sec) * 8) * 255;
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, 1, gl.RG, gl.UNSIGNED_BYTE, data);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.bindVertexArray(vao);
      shaft.use();
      const set = (n: string, x: number) => gl.uniform1f(shaft.u(n), x);
      gl.uniform1i(shaft.u("uEcho"), 0);
      gl.uniform2f(shaft.u("uRes"), W, H);
      // the stonework repeats every 64 galleries, so the numbers stay small
      set("uCam", cam % (4.6 * 64));
      set("uRoll", roll);
      set("uTilt", tilt);
      set("uNow", clock % 600);
      set("uWake", wake);
      set("uBreath", has && !still ? m[7]! : 0.5);
      set("uDeep", has ? m[4]! : 0);
      set("uSpeed", still ? 0 : speed);
      set("uSink", Math.min(1, (has ? m[10]! : host.get("sink")) / 250));
      set("uLight", host.get("light"));
      set("uBlink", blink);
      set("uPupil", pupil);
      set("uSize", 4.6 + host.get("far") * 2.4);
      set("uPass", has && m[9]! > 0 ? m[9]! : passSeconds(host.get("far")));
      set("uHeld", frost);
      set("uSeed", host.seed % 97);
      // it looks back at wherever you have turned
      gl.uniform2f(shaft.u("uGaze"), Math.sin(roll) * Math.min(1, tilt) * 0.9, -Math.cos(roll) * Math.min(1, tilt) * 0.9);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    },

    pointer(e) {
      if (e.kind === "down") {
        held = true;
        keyFall = false;
        fall(true);
        return true;
      }
      if (e.kind === "move" && held) {
        look(-e.dx * 3.2, -e.dy * 2.2);
        return true;
      }
      if (e.kind === "up") {
        held = false;
        fall(false);
        return true;
      }
      if (e.kind === "wheel") {
        host.set("far", host.get("far") + e.wheel * 0.04, "move");
        return true;
      }
      return true;
    },

    key(key, shift) {
      const d = shift ? 0.04 : 0.14;
      if (key === "ArrowLeft" || key === "ArrowRight") {
        look(key === "ArrowLeft" ? d : -d, 0);
        return true;
      }
      if (key === "ArrowUp" || key === "ArrowDown") {
        look(0, key === "ArrowUp" ? d : -d);
        return true;
      }
      if (key === "Enter" || key === " ") {
        keyFall = !keyFall;
        fall(keyFall);
        return true;
      }
      return false;
    },

    caption() {
      const down = Math.floor(depth / 5) * 5;
      if (held || keyFall) return `Falling. ${down} fathoms, and no floor yet.`;
      return `${down} fathoms down. Hold to fall, drag to look around, let go to drift.`;
    },
    cursor: () => "grab",

    dispose() {
      if (held || keyFall) fall(false);
      gl.deleteTexture(tex);
      gl.deleteVertexArray(vao);
      lose(gl);
    },
  };
}
