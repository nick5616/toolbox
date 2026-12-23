/** The held gestures, shared by the tiles and the keys: push Tension, freeze an instant. */
import { jamBoard, useJam } from "../store";

/** Seconds a key takes to push the lever all the way. */
const RAMP_SEC = 3;
let ramp = 0;
let pushing = false;

export function holdTension(): void {
  if (pushing) return;
  pushing = true;
  const from = Math.max(1, jamBoard().held("master", "tension"));
  const t0 = performance.now();
  const push = () => {
    const v = Math.min(100, Math.round(from + (performance.now() - t0) / (RAMP_SEC * 10)));
    if (v !== jamBoard().held("master", "tension")) jamBoard().set("master", "tension", v);
    if (v < 100 && pushing) ramp = window.setTimeout(push, 40);
  };
  push();
}

export function releaseTension(): void {
  window.clearTimeout(ramp);
  pushing = false;
  if (useJam.getState().channels.length) jamBoard().releaseTension();
}

export const holdFreeze = (on: boolean): void => {
  if (jamBoard().held("master", "freeze.hold") >= 0.5 !== on) jamBoard().set("master", "freeze.hold", on ? 1 : 0);
};
