/** A track's own effect chain, folded out under its lane: add, order, bypass, turn, copy. */
import { copyOfChain, newFxId, type Choice, type Fx } from "@/blocks/rack/chain";
import { Rack as SharedRack } from "@/blocks/rack/Rack";
import { PLAIN_MIX, trackIndex } from "../model";
import { openPrint, useOverprint } from "../session";
import { useBed } from "./bedState";
import s from "./Bed.module.css";

export function Rack({ source, name, colour }: { source: string; name: string; colour: string }) {
  const { session, print, doc, menu } = useBed();
  const busy = useOverprint((x) => x.thinking);
  const chain = (print.mix.find((m) => m.source === source)?.effects ?? []).map((x): Fx => ({ id: x.id, device: x.device, off: x.off, params: (x.params ?? {}) as Record<string, number> }));

  const copyTo = (targets: string[]) => {
    const p = openPrint(session.doc);
    if (!p) return;
    const mix = new Map(p.mix.map((m) => [m.source, m]));
    for (const id of targets) {
      const was = mix.get(id) ?? { ...PLAIN_MIX, source: id };
      mix.set(id, { ...was, effects: copyOfChain(chain) });
    }
    session.editPrint((q) => ({ ...q, mix: [...mix.values()] }));
  };
  const others = (): Choice[] => {
    const at = trackIndex(doc);
    const mine = at.get(source)?.group.id;
    const all = [...at.values()].filter((x) => x.track.id !== source);
    return [
      { label: "The rest of this song", run: () => copyTo(all.filter((x) => x.group.id === mine).map((x) => x.track.id)) },
      { label: `Every ${at.get(source)?.track.role.replace("-", " ") ?? "track like it"}`, run: () => copyTo(all.filter((x) => x.track.role === at.get(source)?.track.role).map((x) => x.track.id)) },
      { label: "Every track", run: () => copyTo(all.map((x) => x.track.id)) },
    ];
  };

  return (
    <SharedRack
      name={name}
      colour={colour}
      chain={chain}
      css={{ rack: s.rack, unit: s.unit, unitHead: s.unitHead, knobs: s.knobs }}
      busy={!!busy}
      // every change is its own step; a knob turned is one step however far it goes
      onChange={(next, turned) => session.setMix(source, { effects: next }, turned ? `fx:${turned.fx}:${turned.param}` : `fx:${newFxId()}`)}
      copyTo={others}
      menu={(label, title, choices) => (
        <button type="button" className={s.tool} aria-haspopup="menu" onClick={(e) => menu({ x: e.clientX, y: e.clientY }, choices, title)}>
          {label}
        </button>
      )}
    />
  );
}
