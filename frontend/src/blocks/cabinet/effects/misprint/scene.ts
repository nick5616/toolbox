/**
 * The Misprint picture. The print is the sound itself: a hand goes round once
 * in eight seconds and lays down what it hears, lows innermost. The teal plate
 * prints the same from as long ago as the second copy is late, moved sideways
 * by that time and up or down by its pitch.
 */
import { printDelay, printNote } from "../../../dsp/misprint/dsp";
import { FULL_VS, lose, program, webgl } from "../../gl";
import type { CaptionScene } from "../../SceneCanvas";
import type { SceneHost } from "../../types";
import { SHEET_FS } from "./shaders";

const STEPS = 512;

export function createMisprintScene(canvas: HTMLCanvasElement, host: SceneHost): CaptionScene {
  const gl = webgl(canvas, false);
  const sheet = program(gl, FULL_VS, SHEET_FS);
  const vao = gl.createVertexArray()!;
  const data = new Uint8Array(STEPS * 4);
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, STEPS, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  let W = 900;
  let H = 380;
  let k = 1;
  // where the two plates sit, following the knobs with a little weight
  let offX = 0;
  let offY = 0;
  let vx = 0;
  let vy = 0;
  let grab: { plate: number; x: number; y: number; shift: number; pitch: number } | null = null;
  let hover = 0;
  let keys = 0;
  let jamming = 0;
  let cx = 450;
  let cy = 190;
  let R = 150;

  const offset = (shift: number, pitch: number): [number, number] => [shift * R * 1.25, -(pitch / 12) * H * 0.2];
  const plateAt = (x: number, y: number): number => {
    const d1 = Math.hypot(x - (cx - offX / 2), y - (cy - offY / 2));
    const d2 = Math.hypot(x - (cx + offX / 2), y - (cy + offY / 2));
    if (Math.min(d1, d2) > R * 1.3) return 0;
    // on top of each other: the side of the pointer says which
    if (Math.abs(d1 - d2) < 14) return x < cx ? -1 : 1;
    return d1 < d2 ? -1 : 1;
  };
  const caption = () => {
    const pitch = host.get("pitch");
    const shift = host.get("shift");
    const note = printNote(shift);
    const late = note ? `${note} late` : `${Math.round(printDelay(shift, 120) * 1000)} ms late`;
    const st = Math.abs(pitch) < 0.05 ? "same pitch" : `${pitch > 0 ? "+" : ""}${Math.round(pitch * 10) / 10} semitones`;
    return `Second plate: ${late}, ${st}.`;
  };

  return {
    resize(width, height, dpr) {
      W = width;
      H = height;
      k = Math.min(dpr, Math.sqrt(1_600_000 / (width * height)));
      canvas.width = Math.max(2, Math.round(width * k));
      canvas.height = Math.max(2, Math.round(height * k));
      R = Math.min(height * 0.395, width * 0.3);
      cx = width * 0.54;
      cy = height * 0.5;
    },

    frame(f) {
      const m = f.meters;
      const has = m.length >= 8;
      const still = host.reducedMotion;
      for (let i = 0; i < STEPS; i++) {
        const sec = (i / (STEPS - 1)) * 10;
        data[i * 4] = Math.min(255, f.ago("low", sec) * 520);
        data[i * 4 + 1] = Math.min(255, f.ago("mid", sec) * 850);
        data[i * 4 + 2] = Math.min(255, f.ago("high", sec) * 1300);
        data[i * 4 + 3] = Math.min(255, f.ago("rms", sec) * 640);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, STEPS, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);

      const shift = host.get("shift");
      const pitch = host.get("pitch");
      const [tx, ty] = offset(shift, pitch);
      if (still || grab) {
        offX = tx;
        offY = ty;
        vx = vy = 0;
      } else {
        const h = Math.min(0.02, f.dt / 3);
        for (let i = 0; i < 3; i++) {
          vx += ((tx - offX) * 170 - vx * 17) * h;
          vy += ((ty - offY) * 170 - vy * 17) * h;
          offX += vx * h;
          offY += vy * h;
        }
      }
      jamming = has ? m[7]! : 0;
      const delay = has && m[4]! > 0 ? m[4]! : printDelay(shift, f.bpm);
      const dots = host.get("dots");

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.bindVertexArray(vao);
      sheet.use();
      gl.uniform1i(sheet.u("uSound"), 0);
      gl.uniform2f(sheet.u("uRes"), W, H);
      gl.uniform1f(sheet.u("uK"), k);
      gl.uniform1f(sheet.u("uNow"), still ? 7.2 : f.t);
      gl.uniform1f(sheet.u("uSeed"), host.seed % 211);
      gl.uniform1f(sheet.u("uCell"), Math.max(4.2, R / 36) + dots ** 1.4 * R * 0.075);
      gl.uniform1f(sheet.u("uSpread"), 0.9 + host.get("ink") * 0.55);
      gl.uniform1f(sheet.u("uDelay"), Math.min(2, delay));
      gl.uniform1f(sheet.u("uPlate"), Math.min(1, host.get("plate") * 1.05));
      gl.uniform1f(sheet.u("uJam"), still ? 0 : jamming);
      gl.uniform1f(sheet.u("uHover"), grab ? grab.plate : hover || (keys > 0 ? 1 : 0));
      const kick = jamming && !still ? ((jamming * 37) % 11) - 5 : 0;
      gl.uniform2f(sheet.u("uCentre"), cx + kick, cy);
      gl.uniform2f(sheet.u("uOff"), offX + kick * 2, offY - kick);
      gl.uniform1f(sheet.u("uR"), R * (1 + f.in.low * 0.02));
      gl.uniform1f(sheet.u("uScale2"), 2 ** (-(has ? m[5]! : pitch) / 60));
      gl.uniform4f(sheet.u("uNowLv"), Math.min(1, f.in.low * 2), Math.min(1, f.in.mid * 3), Math.min(1, f.in.high * 5), Math.min(1, f.out.rms * 2.6));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      if (keys > 0) keys -= f.dt;
    },

    pointer(e) {
      const x = e.x * W;
      const y = e.y * H;
      if (e.kind === "down") {
        const plate = plateAt(x, y);
        if (!plate) return false;
        grab = { plate, x, y, shift: host.get("shift"), pitch: host.get("pitch") };
        host.set("shift", grab.shift, "start");
        host.set("pitch", grab.pitch, "start");
        return true;
      }
      if (e.kind === "move" && grab) {
        // pulling the pink plate one way is pushing the teal one the other
        const dx = (x - grab.x) * grab.plate;
        const dy = (y - grab.y) * grab.plate;
        host.set("shift", grab.shift + dx / (R * 1.25), "move");
        let pitch = grab.pitch - (dy / (H * 0.2)) * 12;
        if (!e.shift) pitch = Math.round(pitch);
        host.set("pitch", pitch, "move");
        return true;
      }
      if (e.kind === "up") {
        if (grab) {
          host.set("shift", host.get("shift"), "end");
          host.set("pitch", host.get("pitch"), "end");
        }
        grab = null;
        return true;
      }
      if (e.kind === "wheel") {
        host.set("dots", host.get("dots") - e.wheel * 0.05, "move");
        return true;
      }
      hover = plateAt(x, y);
      return hover !== 0;
    },

    key(key, shift) {
      if (key === "ArrowLeft" || key === "ArrowRight") {
        host.set("shift", host.get("shift") + (key === "ArrowRight" ? 1 : -1) * (shift ? 0.01 : 0.05), "move");
        keys = 6;
        return true;
      }
      if (key === "ArrowUp" || key === "ArrowDown") {
        const d = key === "ArrowUp" ? 1 : -1;
        host.set("pitch", shift ? host.get("pitch") + d * 0.1 : Math.round(host.get("pitch")) + d, "move");
        keys = 6;
        return true;
      }
      if (key === "Enter" || key === " ") {
        host.set("shift", 0, "move");
        host.set("pitch", 0, "move");
        return true;
      }
      return false;
    },

    caption() {
      if (jamming) return "Paper jam. The same eighth, lower every time.";
      if (grab || hover || keys > 0) return `${caption()} Sideways is time, up and down is pitch.`;
      return `${caption()} Drag either plate.`;
    },
    cursor: () => (hover ? "grab" : "default"),

    dispose() {
      gl.deleteTexture(tex);
      gl.deleteVertexArray(vao);
      lose(gl);
    },
  };
}
