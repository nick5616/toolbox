/**
 * Ask on the scroll: a suggestion is one more path, heard before it's taken.
 * The sentence box ("starts lonely, gets angry, ends calm") draws a horizon,
 * with or without a model.
 */
import { useMemo, useState } from "react";
import { AskPanel, type AskAdapter } from "@/blocks/ask";
import { Button } from "@/components";
import { HorizonService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { gathering, normPath, songBars, standAlone, type Doc, type Path } from "./model";
import { knock } from "./preview";
import type { Session } from "./session";
import { useHorizon } from "./store";
import s from "./ui/horizon.module.css";

/** A sketch from a sentence is about two minutes at a walking pace. */
export const SENTENCE_BARS = 64;

interface Suggested {
  path: Path;
  from: number;
}

const withPath = (d: Doc, path: Path): Doc => {
  const all = { ...d, paths: [...d.paths, path], activeId: path.id };
  return { ...all, paths: all.paths.map((p) => (p.id === path.id ? standAlone(all, p.id) : p)) };
};

function Sentence({ session }: { session: Session }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const draw = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setSaid("");
    try {
      const d = useHorizon.getState().doc;
      const bars = gathering(d) ? SENTENCE_BARS : songBars(d);
      const got = await HorizonService.AskStroke(text, bars);
      await session.grow((got.points ?? []).map((p) => ({ bar: p.bar, height: p.height, density: p.density })));
      setSaid(`Drawn: ${got.note}. Undo takes it back.`);
    } catch (e) {
      setSaid(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className={s.sentence}
      onSubmit={(e) => {
        e.preventDefault();
        void draw();
      }}
    >
      <label htmlFor="hz-sentence">Say how it goes, and the horizon draws itself</label>
      <input id="hz-sentence" value={text} maxLength={200} placeholder="starts lonely, gets angry, ends calm" onChange={(e) => setText(e.target.value)} />
      <Button type="submit" size="sm" icon="brush" loading={busy} disabled={!text.trim()} data-tip="Works without Ask and without a model">
        Draw it
      </Button>
      {said && <p role="status">{said}</p>}
    </form>
  );
}

export function AskSlip({ session }: { session: Session }) {
  const open = useHorizon((x) => x.askOpen);
  const adapter = useMemo<AskAdapter<Suggested>>(
    () => ({
      state: () => HorizonService.AskState(),
      enable: (on) => HorizonService.AskEnable(on),
      ideas: (wish) => {
        const call = HorizonService.AskIdeas(useHorizon.getState().doc, wish);
        return Object.assign(
          call.then((o) => ({ edits: o.edits ?? [], skipped: o.skipped ?? [], value: { path: normPath(o.path), from: o.from } })),
          { cancel: () => void call.cancel() },
        );
      },
      hear: (v) => {
        if (!v) return session.unhear();
        session.hear(withPath(useHorizon.getState().doc, v.path), v.from, v.path.bars);
      },
      take: (v) => {
        const st = useHorizon.getState();
        session.unhear(true);
        st.edit((d) => ({ ...withPath(d, v.path), askUsed: true }));
        st.set({ grewAt: performance.now(), grewFrom: v.from, view: { from: -0.5, to: v.path.bars + 0.5 } });
        knock(0.9);
        void HorizonService.RecordChoice("ask", useHorizon.getState().doc, v.path, []);
      },
    }),
    [session],
  );
  if (!open) return null;
  const close = () => useHorizon.getState().set({ askOpen: false });
  return (
    <div className={s.askHost}>
      <AskPanel adapter={adapter} onClose={close}>
        <Sentence session={session} />
      </AskPanel>
    </div>
  );
}
