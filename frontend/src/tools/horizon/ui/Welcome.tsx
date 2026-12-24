/** Bare silk: one line, and a way to choose files for those who don't drop. */
import { Button } from "@/components";
import type { Session } from "../session";
import { useHorizon } from "../store";
import s from "./horizon.module.css";

export function Welcome({ session }: { session: Session }) {
  const bare = useHorizon((x) => x.ready && !x.doc.parts.length && !x.doc.horizon.length && !x.arriving.length && !x.redraw);
  if (!bare) return null;
  return (
    <div className={s.welcome}>
      <h1>Bare silk.</h1>
      <p>Drop your sounds on it, or draw a horizon across it.</p>
      <div onPointerDown={(e) => e.stopPropagation()}>
        <Button variant="primary" icon="plus" onClick={() => void session.choose()}>
          Add sounds
        </Button>{" "}
        <Button variant="secondary" icon="folder-open" onClick={() => void session.chooseFolder()}>
          Add a folder
        </Button>
      </div>
    </div>
  );
}
