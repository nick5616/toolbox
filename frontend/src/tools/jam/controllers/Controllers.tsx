/**
 * Controllers on the stage: connects when there is something to connect for,
 * says what Learn is waiting for, and which knobs haven't caught up.
 */
import { useEffect } from "react";
import { Button } from "@/components";
import { panic } from "../stage/Creature";
import { useJam } from "../store";
import { sayTarget } from "./board";
import { Panel } from "./Panel";
import { connect, holdControllers, setLearning, useControllers } from "./store";
import s from "./controllers.module.css";

export function Controllers({ open, onClose }: { open: boolean; onClose: () => void }) {
  const has = useJam((j) => j.bindings.length > 0);
  const learning = useControllers((c) => c.learning);
  const waiting = useControllers((c) => c.waiting);
  const bindings = useJam((j) => j.bindings);
  useEffect(() => holdControllers(panic), []);
  // MIDI is only asked for by somebody who has used it before (or opens the panel).
  useEffect(() => {
    if (has) void connect();
  }, [has]);
  const behind = bindings.find((b) => waiting[b.id]);
  return (
    <>
      {learning && (
        <div className={s.banner} data-beside={open || undefined} role="status">
          <span>{learning.step === "touch" ? "Learn: touch a control on screen." : `Now move a knob or press a pad for ${sayTarget(learning.target, learning.control)}.`}</span>
          <Button size="sm" variant="ghost" onClick={() => setLearning(false)}>
            Done
          </Button>
        </div>
      )}
      {!learning && behind && (
        <div className={s.banner} data-beside={open || undefined} role="status">
          <span>
            Turn {waiting[behind.id]!.hw > waiting[behind.id]!.want ? "down" : "up"} to pick up {sayTarget(behind.target, behind.control)}.
          </span>
        </div>
      )}
      {open && <Panel onClose={onClose} />}
    </>
  );
}
