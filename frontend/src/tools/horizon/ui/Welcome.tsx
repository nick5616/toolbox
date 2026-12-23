/** Bare silk: what to do, in two lines and three buttons. */
import { Button } from "@/components";
import type { Session } from "../session";
import { useHorizon } from "../store";
import { FromLibrary } from "./Bodies";
import s from "./horizon.module.css";

export function Welcome({ session }: { session: Session }) {
  const bare = useHorizon((x) => x.ready && !x.doc.parts.length && !x.doc.horizon.length && !x.arriving.length && !x.redraw);
  if (!bare) return null;
  return (
    <div className={s.welcome}>
      <h1>Bare silk.</h1>
      <p>Drop a few sounds on it. They will play together. Or drag across and draw the horizon first: sounds can come later.</p>
      <div onPointerDown={(e) => e.stopPropagation()}>
        <Button variant="primary" icon="plus" onClick={() => void session.choose()}>
          Add sounds
        </Button>
        <FromLibrary session={session} primary />
        <Button icon="sparkles" onClick={() => void session.builtins()} data-tip="Four made here: drums, bass, chords, a whistle">
          Lend me some
        </Button>
      </div>
    </div>
  );
}
