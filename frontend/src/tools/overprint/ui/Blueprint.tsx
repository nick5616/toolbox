/**
 * The shared blueprint over the open print: every block by number. Edits go to
 * the print; the pictures and the sources come from the module.
 */
import { useEffect, useState } from "react";
import { Blueprint as Plan, fitView, type View } from "@/blocks/arrangement";
import { OverprintService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import type { Layout } from "@bindings/modules/overprint/models";
import { toast } from "@/components";
import { clockOf } from "../time";
import type { Print, Doc } from "../model";
import { useOverprint, type Session } from "../session";
import s from "./Overprint.module.css";

export function Blueprint({ doc, print, session }: { doc: Doc; print: Print; session: Session }) {
  const [layout, setLayout] = useState<Layout | null>(null);
  const [selection, select] = useState<string[]>([]);
  const [view, setView] = useState<View>(() => fitView(print.bars));
  const [head, setHead] = useState(0);
  const studies = useOverprint((x) => x.studies);
  const sources = [...new Set(print.blocks.map((b) => b.source))].sort().join(",");

  useEffect(() => {
    let live = true;
    OverprintService.Layout(doc as never, print.id)
      .then((l) => live && setLayout(l))
      .catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }));
    return () => {
      live = false;
    };
    // only what changes the sources or their timing needs asking again
  }, [print.id, print.bpm, print.key, sources, studies]);

  useEffect(() => {
    const t = window.setInterval(() => {
      if (useOverprint.getState().playing) setHead(clockOf(print).bar(session.now()));
    }, 100);
    return () => window.clearInterval(t);
  }, [session, print]);

  if (!layout) return <div className={`${s.paper} ${s.bed}`} role="status" style={{ padding: 12 }}>Drawing the blueprint…</div>;
  const have = new Set((layout.score.sources ?? []).map((x) => x.id));
  const score = { ...layout.score, bars: print.bars, sections: print.sections, blocks: print.blocks.filter((b) => have.has(b.source)) };
  return (
    <div className={s.blueprint}>
      <Plan
        score={score}
        bodies={layout.bodies as never}
        selection={selection}
        onSelect={select}
        onChange={(blocks, phase) => {
          if (phase === "start") return;
          const rest = print.blocks.filter((b) => !have.has(b.source));
          const all = [...rest, ...blocks];
          session.replacePrint({ ...print, blocks: all, bars: Math.max(print.bars, ...all.map((b) => Math.ceil(b.bar + b.bars))) });
        }}
        playheadBar={head}
        onSeek={(bar) => {
          setHead(bar);
          session.seek(clockOf(print).at(bar));
        }}
        locked={print.locked}
        view={view}
        onView={setView}
      />
    </div>
  );
}
