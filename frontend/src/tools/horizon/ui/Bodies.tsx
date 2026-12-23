/**
 * Your sounds as bodies. Before there is a horizon they float over the silk:
 * push one in and it joins, push it out and it rests. After, they sit on the
 * table under the painting.
 */
import { useEffect, useState } from "react";
import { SoundBody } from "@/blocks/bodies";
import { pickFromLibrary } from "@/blocks/library-picker";
import { Button, Icon } from "@/components";
import { cx } from "@/components/cx";
import { AUDIO_EXTS } from "../files";
import { activePath, gathering, locked, resting, setResting as setRestingOf, type Part } from "../model";
import { preview, stopPreview, knock } from "../preview";
import type { Session } from "../session";
import { useHorizon } from "../store";
import s from "./horizon.module.css";

/** Loudness of a playing part, sampled a few times a second for its breathing. */
function useLevel(session: Session, id: string, playing: boolean): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!playing) return setLevel(0);
    const t = window.setInterval(() => setLevel(Math.min(1, session.levels(id) * 3)), 90);
    return () => window.clearInterval(t);
  }, [session, id, playing]);
  return level;
}

export function Body({ session, part, size, stage }: { session: Session; part: Part; size: number; stage: boolean }) {
  const doc = useHorizon((x) => x.doc);
  const info = useHorizon((x) => x.bodies[part.path]);
  const playing = useHorizon((x) => x.playing);
  const chosen = useHorizon((x) => x.sel?.part === part.id);
  const soloed = useHorizon((x) => x.solo.includes(part.id));
  const rest = resting(doc, part.id);
  const level = useLevel(session, part.id, playing && !rest);
  const lock = locked(doc, part.id);
  const missing = info?.missing === true;

  const click = () => {
    const st = useHorizon.getState();
    session.wake();
    if (stage) {
      st.edit((d) => setRestingOf(d, part.id, !rest));
      knock(rest ? 0.3 : 0.8);
    }
    st.select({ part: part.id, block: activePath(st.doc).blocks.find((b) => b.source === part.id)?.id ?? null });
  };

  return (
    <div className={cx(s.sound, chosen && s.soundOn, rest && s.soundRest)} data-part={part.id}>
      <SoundBody
        body={info?.body ?? null}
        name={part.name}
        size={size}
        theme={stage ? "light" : "dark"}
        level={level}
        playing={playing && !rest}
        muted={rest}
        missing={missing}
        selected={chosen}
        onClick={click}
        onPreview={(ms) => void preview(part.path, ms)}
        onPreviewEnd={stopPreview}
        onKeyDown={(e) => {
          if (e.key.toLowerCase() === "m") {
            e.preventDefault();
            useHorizon.getState().edit((d) => setRestingOf(d, part.id, !resting(d, part.id)));
          }
        }}
      />
      <span className={s.soundName}>{part.name}</span>
      <span className={s.soundMarks} aria-label={[rest ? "resting" : "", soloed ? "solo" : "", lock ? "locked" : ""].filter(Boolean).join(", ") || undefined}>
        {rest && <em>resting</em>}
        {soloed && <em>solo</em>}
        {lock && <Icon name="lock" size={11} />}
      </span>
      {missing && (
        <Button size="sm" onClick={() => void session.relink(part.id)}>
          Relink
        </Button>
      )}
    </div>
  );
}

function Arriving() {
  const arriving = useHorizon((x) => x.arriving);
  return (
    <>
      {arriving.map((a) => (
        <div key={a.path} className={s.sound} role="status">
          <SoundBody body={null} name={a.path.split(/[\\/]/).pop() ?? a.path} size={56} progress={Math.max(0.04, Math.min(0.98, a.progress))} theme="dark" />
          <span className={s.soundName}>listening…</span>
          <span className={s.soundMarks}>{a.progress > 0 ? `${Math.round(Math.min(1, a.progress) * 100)}%` : "…"}</span>
        </div>
      ))}
    </>
  );
}

/** The bodies over the silk, before a horizon is drawn. */
export function Stage({ session }: { session: Session }) {
  const doc = useHorizon((x) => x.doc);
  const redraw = useHorizon((x) => x.redraw);
  if (!gathering(doc) || redraw || !doc.parts.length) return null;
  return (
    <div className={s.stage} role="group" aria-label="Sounds gathered" onPointerDown={(e) => e.stopPropagation()}>
      {doc.parts.map((p, i) => (
        <div key={p.id} className={s.float} style={{ animationDelay: `${-i * 1.7}s` }}>
          <Body session={session} part={p} size={doc.parts.length > 6 ? 60 : 78} stage />
        </div>
      ))}
    </div>
  );
}

/** The table under the painting. */
export function Table({ session, children }: { session: Session; children?: React.ReactNode }) {
  const parts = useHorizon((x) => x.doc.parts);
  const gather = useHorizon((x) => gathering(x.doc));
  return (
    <div className={s.table}>
      {children}
      <div className={s.shelf} data-scrolls="" role="group" aria-label="Sounds">
        {!gather && parts.map((p) => <Body key={p.id} session={session} part={p} size={56} stage={false} />)}
        <Arriving />
      </div>
      <div className={s.adders}>
        <Button size="sm" variant="ghost" icon="plus" onClick={() => void session.choose()} data-tip="Add sounds from your computer (or drop them anywhere)">
          Sounds
        </Button>
        <FromLibrary session={session} />
      </div>
    </div>
  );
}

export function FromLibrary({ session, primary }: { session: Session; primary?: boolean }) {
  return (
    <Button
      size="sm"
      variant={primary ? "secondary" : "ghost"}
      icon="history"
      onClick={() => void pickFromLibrary({ title: "Sounds from the Library", exts: AUDIO_EXTS, multiple: true }).then((p) => session.add(p))}
      data-tip="Sounds Toolbox already made"
    >
      From Library
    </Button>
  );
}
