/** A track's own effect chain, folded out under its lane: add, order, bypass, turn, copy. */
import { PlainKnob } from "@/blocks/cabinet/PlainKnob";
import { formatParam, fromNorm, toNorm } from "@/blocks/cabinet/params";
import { DEVICES, device } from "@/blocks/dsp/registry";
import { trackIndex } from "../model";
import { openPrint, useOverprint } from "../session";
import { useBed, type Item } from "./bed";
import s from "./Bed.module.css";

interface Fx {
  id: string;
  device: string;
  off: boolean;
  params: Record<string, number>;
}

let count = 0;
const newId = () => `fx${Date.now().toString(36)}${count++}`;

export function Rack({ source, name, colour }: { source: string; name: string; colour: string }) {
  const { session, print, doc, menu } = useBed();
  const busy = useOverprint((x) => x.thinking);
  const chain = (print.mix.find((m) => m.source === source)?.effects ?? []).map((x): Fx => ({ id: x.id, device: x.device, off: x.off, params: (x.params ?? {}) as Record<string, number> }));
  // every change is its own step; a knob turned is one step however far it goes
  const set = (next: Fx[], key = `fx:${newId()}`) => session.setMix(source, { effects: next }, key);

  const add = (): Item[] =>
    [...DEVICES.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((d) => ({ label: d.name, run: () => set([...chain, { id: newId(), device: d.id, off: false, params: {} }]) }));

  const copyTo = (targets: string[]) => {
    const p = openPrint(session.doc);
    if (!p) return;
    const mix = new Map(p.mix.map((m) => [m.source, m]));
    for (const id of targets) {
      const was = mix.get(id) ?? { source: id, gainDb: 0, groove: "", presence: null, effects: [] };
      mix.set(id, { ...was, effects: chain.map((x) => ({ ...x, id: newId(), params: { ...x.params } })) });
    }
    session.editPrint((q) => ({ ...q, mix: [...mix.values()] }));
  };
  const others = (): Item[] => {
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
    <div className={s.rack} style={{ ["--ink" as string]: colour }} role="group" aria-label={`Effects on ${name}`} data-busy={!!busy}>
      <b>{name}</b>
      {chain.map((x, i) => {
        const d = device(x.device);
        const move = (by: number) => {
          const next = [...chain];
          next.splice(i + by, 0, ...next.splice(i, 1));
          set(next);
        };
        return (
          <div key={x.id} className={s.unit} data-off={x.off}>
            <div className={s.unitHead}>
              <button type="button" aria-pressed={!x.off} title={x.off ? "Bypassed: click to hear it" : "On: click to bypass"} onClick={() => set(chain.map((y) => (y.id === x.id ? { ...y, off: !y.off } : y)))}>
                <i aria-hidden /> {d?.name ?? x.device}
              </button>
              <button type="button" aria-label="Move earlier" disabled={i === 0} onClick={() => move(-1)}>
                ◂
              </button>
              <button type="button" aria-label="Move later" disabled={i === chain.length - 1} onClick={() => move(1)}>
                ▸
              </button>
              <button type="button" aria-label={`Remove ${d?.name ?? x.device}`} onClick={() => set(chain.filter((y) => y.id !== x.id))}>
                ✕
              </button>
            </div>
            <div className={s.knobs}>
              {d?.params.map((p) => {
                const v = x.params[p.id] ?? p.def;
                return (
                  <PlainKnob
                    key={p.id}
                    label={p.label}
                    tip={p.tip}
                    value={toNorm(p, v)}
                    text={formatParam(p, v)}
                    onChange={(n, phase) => {
                      const next = fromNorm(p, n);
                      if (phase === "move" && next !== v) set(chain.map((y) => (y.id === x.id ? { ...y, params: { ...y.params, [p.id]: next } } : y)), `fx:${x.id}:${p.id}`);
                    }}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
      <button type="button" className={s.tool} aria-haspopup="menu" onClick={(e) => menu({ x: e.clientX, y: e.clientY }, add, "Add an effect")}>
        + Effect
      </button>
      {chain.length > 0 && (
        <button type="button" className={s.tool} aria-haspopup="menu" onClick={(e) => menu({ x: e.clientX, y: e.clientY }, others, "Copy this chain to")}>
          Copy chain to…
        </button>
      )}
    </div>
  );
}
