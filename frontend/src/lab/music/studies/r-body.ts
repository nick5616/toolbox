/** The body's study page: all poses by query (?squeeze=.8&split=1&mute=drums&extra=2). */
import { createBody, REST, type BodyPose } from "@/blocks/looks/body";
import { createMeters } from "../meters";
import { barOfTime, demoSong } from "../song";
import { fillCanvas, type StudyDef } from "../study";

export const rBody: StudyDef = {
  id: "r-body",
  tool: "renderer",
  name: "Body renderer",
  hint: "?squeeze= stretch= lift= impact= split= shake= mute=drums,bass extra=2",
  room: "dark",
  mount(box, { song, player }) {
    const q = new URLSearchParams(location.search);
    const { canvas, size } = fillCanvas(box, "The body");
    const body = createBody(canvas, { flat: q.has("flat") });
    const meters = createMeters(song, player);
    const pose: BodyPose = { ...REST };
    for (const k of Object.keys(REST) as (keyof BodyPose)[]) if (q.has(k)) pose[k] = Number(q.get(k));
    const mutes = new Set((q.get("mute") ?? "").split(",").filter(Boolean));
    const extra = Number(q.get("extra") ?? 0);
    const spare = demoSong("extra", 5);
    const spareMeters = createMeters(spare, player);
    return {
      resize() {
        const s = size();
        body.resize(s.w, s.h, s.dpr);
      },
      frame(dt) {
        const t = player.time();
        const stems = meters(dt, mutes);
        stems.push(...spareMeters(dt, mutes).slice(0, extra).map((s, i) => ({ ...s, id: `x${i}`, kind: "other" as const })));
        body.render({ stems, pose, time: t, beat: barOfTime(song, t) * 4, seed: song.seed });
      },
      dispose: () => body.dispose(),
    };
  },
};
