/** The same song as a plan: the shared blueprint, laid over the painting. */
import { useEffect, useMemo, useState } from "react";
import type * as Arrange from "@bindings/core/arrange";
import { Blueprint, type Break } from "@/blocks/arrangement";
import { HorizonService } from "@/lib/api";
import { activePath, songBars, standAlone, withPath, type Block, type Doc } from "../model";
import { scoreOf } from "../score";
import type { Session } from "../session";
import { bodiesByPath } from "../pictures";
import { useHorizon } from "../store";
import s from "./horizon.module.css";

/** Where the piece breaks a craft-floor promise, asked once the hand is still. */
function useBreaks(doc: Doc): Break[] {
  const [breaks, setBreaks] = useState<Break[]>([]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      void HorizonService.Breaks(doc).then(
        (b) => live && setBreaks((b ?? []) as Break[]),
        () => live && setBreaks([]),
      );
    }, 300);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [doc]);
  return breaks;
}

export function Plan({ session }: { session: Session }) {
  const doc = useHorizon((x) => x.doc);
  const bodies = useHorizon((x) => x.bodies);
  const solo = useHorizon((x) => x.solo);
  const sel = useHorizon((x) => x.sel);
  const bar = useHorizon((x) => x.bar);
  const view = useHorizon((x) => x.view);
  const st = useHorizon.getState;
  const breaks = useBreaks(doc);
  // soloing is how it is heard, never written into the stretches
  const score = useMemo(() => scoreOf(doc), [doc]);
  const byPath = bodiesByPath(bodies);
  const names = useMemo(() => Object.fromEntries(doc.parts.map((p) => [p.id, p.name])), [doc.parts]);
  const locked = activePath(doc).locked;

  const change = (next: Arrange.Block[], phase: "start" | "move" | "end") => {
    if (phase === "start") st().begin();
    st().edit((d) => {
      const own = withPath(d, () => standAlone(d, d.activeId));
      const was = new Map(activePath(own).blocks.map((b) => [b.id, b]));
      const gain = new Map(d.parts.map((p) => [p.id, p.gainDb]));
      const blocks = next.map((b) => ({ ...was.get(b.id), ...b, gainDb: b.gainDb - (gain.get(b.source) ?? 0) }) as Block);
      return withPath(own, (p) => ({ ...p, blocks, bars: Math.max(p.bars, ...blocks.map((b) => b.bar + b.bars)) }));
    });
    if (phase === "end") st().end();
  };

  return (
    <div className={s.plan} data-solo={solo.length || undefined}>
      <Blueprint
        score={score}
        bodies={Object.fromEntries(doc.parts.map((p) => [p.id, byPath[p.path]]))}
        names={names}
        breaks={breaks}
        selection={sel?.block ? [sel.block] : []}
        onSelect={(ids) => {
          const b = score.blocks?.find((x) => x.id === ids[0]);
          st().select(b ? { part: b.source, block: b.id } : null);
        }}
        onChange={change}
        playheadBar={bar}
        onSeek={(b) => session.walk(b)}
        locked={locked}
        onLock={(ids, on) => st().edit((d) => withPath(d, (p) => ({ ...p, locked: on ? [...new Set([...p.locked, ...ids])] : p.locked.filter((x) => !ids.includes(x)) })))}
        view={{ from: Math.max(0, view.from), to: Math.min(songBars(doc), view.to) }}
        onView={(v) => st().set({ view: v })}
      />
    </div>
  );
}
