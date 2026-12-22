/** Jam A, "The creature": the sound as one living thing you take in your hands. */
import { createBody, REST, type BodyPose } from "@/blocks/looks/body";
import { createMeters } from "../meters";
import { barOfTime, barSeconds, type StemKind } from "../song";
import { at, fillCanvas, type StudyDef } from "../study";

export const jCreature: StudyDef = {
  id: "j-creature",
  tool: "jam",
  name: "The creature",
  hint: "Wheel squeezes. Drag up to lift, let go to drop. Shift-drag pulls voice from band, Alt-drag stretches, shake it. Tap an organ to mute it.",
  room: "dark",
  mount(box, { song, player }) {
    const q = new URLSearchParams(location.search);
    const { canvas, size } = fillCanvas(box, "The body of the sound");
    const body = createBody(canvas);
    const meters = createMeters(song, player);
    const pose: BodyPose = { ...REST };
    const want: BodyPose = { ...REST };
    const vel: Partial<Record<keyof BodyPose, number>> = {};
    for (const k of Object.keys(REST) as (keyof BodyPose)[]) if (q.has(k)) pose[k] = want[k] = Number(q.get(k));
    const mutes = new Set<string>();
    let drag: { x: number; y: number; how: "move" | "split" | "stretch"; moved: boolean; flips: number; lastX: number; dir: number } | null = null;
    let dropping = false;
    const toggle = (id: string) => {
      if (mutes.has(id)) mutes.delete(id);
      else mutes.add(id);
      player.mute(id as StemKind, mutes.has(id));
    };
    canvas.onwheel = (e) => {
      e.preventDefault();
      want.squeeze = Math.max(0, Math.min(1, want.squeeze + e.deltaY * 0.0012));
    };
    canvas.onpointerdown = (e) => {
      const p = at(canvas, e);
      drag = { x: p.x, y: p.y, how: e.shiftKey ? "split" : e.altKey ? "stretch" : "move", moved: false, flips: 0, lastX: p.x, dir: 0 };
      canvas.setPointerCapture(e.pointerId);
      player.play();
    };
    canvas.onpointermove = (e) => {
      const p = at(canvas, e);
      if (!drag) {
        const id = body.hit(p.x, p.y);
        canvas.style.cursor = id ? "grab" : "default";
        canvas.title = id ? (song.stems.find((s) => s.id === id)?.name ?? id) : "";
        return;
      }
      const r = body.where()?.r ?? 100;
      const dx = p.x - drag.x;
      const dy = p.y - drag.y;
      if (Math.hypot(dx, dy) > 5) drag.moved = true;
      if (!drag.moved) return;
      if (drag.how === "split") want.split = Math.min(1, Math.abs(dx) / (r * 1.6));
      else if (drag.how === "stretch") {
        want.stretch = Math.min(1, Math.hypot(dx, dy) / (r * 2));
        want.axis = Math.atan2(dy, dx);
      } else {
        want.x = dx / r;
        want.y = Math.max(-1, Math.min(1.1, dy / r));
        want.lift = Math.max(0, Math.min(1, -dy / (r * 1.2)));
      }
      // turning back and forth quickly is a shake
      const dir = Math.sign(p.x - drag.lastX);
      if (dir && dir !== drag.dir && Math.abs(p.x - drag.lastX) > 6) {
        drag.flips += 1;
        drag.dir = dir;
      }
      drag.lastX = p.x;
      if (drag.flips > 3) want.shake = Math.min(1, (drag.flips - 3) / 4);
    };
    const release = () => {
      if (!drag) return;
      if (!drag.moved) {
        const id = body.hit(drag.x, drag.y);
        if (id) toggle(id);
      } else if (want.lift > 0.25) dropping = true;
      Object.assign(want, { x: 0, y: 0, lift: 0, split: 0, stretch: 0, shake: 0 });
      drag = null;
    };
    canvas.onpointerup = release;
    canvas.onkeydown = (e) => {
      const n = Number(e.key);
      if (n >= 1 && n <= song.stems.length) toggle(song.stems[n - 1]!.id);
      else if (e.key === "s") want.squeeze = want.squeeze > 0.5 ? 0 : 1;
      else if (e.key === "l") want.lift = want.lift > 0.5 ? 0 : 1;
      else if (e.key === "p") want.split = want.split > 0.5 ? 0 : 1;
      else if (e.key === "t") want.stretch = want.stretch > 0.5 ? 0 : 1;
      else if (e.key === "d") dropping = true;
      else if (e.key === "Escape") Object.assign(want, REST);
    };
    let shaken = 0;
    return {
      resize() {
        const s = size();
        body.resize(s.w, s.h, s.dpr);
      },
      frame(dt, time) {
        const beat = barOfTime(song, player.time()) * 4;
        // everything moves with weight: a damped spring towards where the hand asks
        for (const k of ["x", "y", "squeeze", "stretch", "lift", "split", "shake"] as const) {
          const v = (vel[k] ?? 0) + ((want[k] - pose[k]) * 90 - (vel[k] ?? 0) * 13) * dt;
          vel[k] = v;
          pose[k] += v * dt;
        }
        pose.axis = want.stretch ? want.axis : pose.axis;
        pose.impact *= Math.exp(-dt * 2.4);
        // a drop waits for the downbeat
        if (dropping && (!player.playing || beat % 4 < 0.25)) {
          dropping = false;
          pose.impact = 1;
          vel.y = 9;
        }
        // and the sound follows the body
        for (const s of song.stems) {
          const low = s.kind === "bass" || s.kind === "drums";
          player.filter(s.kind, pose.squeeze * 0.2, pose.lift * (low ? 0.75 : 0.25));
          const side = s.kind === "vocals" ? 1 - pose.split * 0.1 : 1 - pose.split * 0.65;
          player.gain(s.kind, Math.max(0, side * (1 + pose.squeeze * 0.5)));
        }
        player.setRate(1 - Math.max(0, pose.stretch) * 0.45);
        if (pose.shake > 0.5 && time - shaken > barSeconds(song) / 8) {
          shaken = time;
          player.seek(player.time() - barSeconds(song) / 16);
        }
        body.render({ stems: meters(dt, mutes), pose, time: player.time(), beat, seed: song.seed });
      },
      dispose: () => body.dispose(),
    };
  },
};
