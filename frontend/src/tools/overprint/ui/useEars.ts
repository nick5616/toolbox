/** What the ears have right now, looked at a few times a second. */
import { useEffect, useState } from "react";
import { useJobs } from "@/state/jobs";
import { ears, type Ears } from "../known";
import { useOverprint, type Session } from "../session";

/** A change that is in the engine sooner than this isn't worth announcing. */
const SLOW_MS = 400;

export function useEars(session: Session): Ears {
  const [now, setNow] = useState<Ears>({ state: "quiet" });
  useEffect(() => {
    let since = 0;
    const look = () => {
      const x = useOverprint.getState();
      const jobs = useJobs.getState().byId;
      const progress = x.warping.length ? x.warping.reduce((a, id) => a + (jobs[id]?.progress ?? 0), 0) / x.warping.length : 0;
      const waiting = x.press?.waiting && x.warping.length ? x.press.waiting : 0;
      let next = ears({ playing: x.playing, sec: x.playing ? session.now() : 0, feeding: x.feeding, waiting, progress, spans: x.change.spans, heard: x.change.heard });
      if (next.state === "making" && !waiting) {
        since ||= Date.now();
        if (Date.now() - since < SLOW_MS) return;
      } else since = 0;
      setNow((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : (next = { ...next })));
    };
    look();
    const timer = window.setInterval(look, 120);
    return () => window.clearInterval(timer);
  }, [session]);
  return now;
}
