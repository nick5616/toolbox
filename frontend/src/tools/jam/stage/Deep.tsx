/**
 * The Deep End's place on the stage. Cabinet's effects stand on the whole mix
 * here: a stand for each, its picture opened one at a time, knobs hidden until
 * asked for. Every touch goes through the board, so it is logged like any move.
 * Anything in ../deep (the Deep End's own instruments) is shown above.
 */
import { useEffect, useMemo, type ComponentType } from "react";
import { create } from "zustand";
import { createEffectController, type EffectController } from "@/blocks/cabinet/controller";
import { EffectPanel } from "@/blocks/cabinet/EffectPanel";
import { effect, EFFECTS } from "@/blocks/cabinet/registry";
import { IconButton } from "@/components";
import { jamBoard, useJam } from "../store";
import { fxId } from "./controls";
import s from "./stage.module.css";

// Read at once, not lazily: an instrument's controls must be registered before the mixer is built.
const slot = import.meta.glob<{ default: ComponentType; Floor?: ComponentType; SHELVED?: ReadonlySet<string> }>("../deep/index.tsx", { eager: true });

/** Which effect's picture is open (what stands on the stage is in the document). */
export const usePlaced = create<{ open: string }>(() => ({ open: "" }));
const controllers = new Map<string, EffectController>();
/** Set while a controller is being brought up to date: it must not send that back. */
let following = false;

const standing = () => useJam.getState().deep.filter((p) => p.id.startsWith("fx-") && effect(p.id.slice(3)));

/** Keeps an effect's settings with the stage. */
function keep(id: string, params: Record<string, number>): void {
  const deep = useJam.getState().deep;
  const at = fxId(id);
  if (!deep.some((p) => p.id === at)) return;
  jamBoard().setDeep(deep.map((p) => (p.id === at ? { ...p, params } : p)));
}

/** Panic, a morph or a take being replayed moved the board: the open pictures follow. */
function follow(): void {
  const { values, pending } = useJam.getState();
  following = true;
  for (const [id, c] of controllers) {
    const at = (name: string) => pending[`master/${fxId(id)}.${name}`] ?? values[`master/${fxId(id)}.${name}`];
    const changed: Record<string, number> = {};
    for (const p of c.effect.dsp.params) {
      const v = at(p.id) ?? p.def;
      // only what the board has said something about, or had and let go of
      if (at(p.id) !== undefined && Math.abs(v - c.get(p.id)) > 1e-9) changed[p.id] = v;
    }
    if (Object.keys(changed).length) c.apply(changed, "", c.values().seed);
    const off = at("off");
    if (off !== undefined && c.values().off !== off >= 0.5) c.setOff(off >= 0.5);
  }
  following = false;
}

function controllerFor(id: string): EffectController | null {
  const def = effect(id);
  if (!def) return null;
  let c = controllers.get(id);
  if (c) return c;
  const insert = fxId(id);
  // as the board has it, so opening one sends nothing; a new one is asleep
  const values = useJam.getState().values;
  const at = (control: string) => values[`master/${insert}.${control}`];
  const params: Record<string, number> = {};
  for (const p of def.dsp.params) {
    const v = at(p.id);
    if (v !== undefined) params[p.id] = v;
  }
  c = createEffectController(
    def,
    { params, off: at("off") !== 0 },
    {
      send(control, value) {
        if (following) return;
        jamBoard().set("master", control.startsWith("!") ? `${insert}${control}` : `${insert}.${control}`, value);
      },
      levels() {
        const l = jamBoard().engine?.levels("master") ?? { rms: 0, peak: 0, low: 0, mid: 0, high: 0 };
        return { in: l, out: l };
      },
      meters: () => jamBoard().engine?.meters(`master/${insert}`) ?? null,
      changed(v, gesture) {
        if (gesture && !following && !useJam.getState().pass) keep(id, { ...v.params, off: v.off ? 1 : 0 });
      },
      clock() {
        const st = jamBoard().engine?.state();
        return { t: st?.sec ?? 0, playing: useJam.getState().playing, beat: st?.beat ?? 0, bpm: st?.bpm || useJam.getState().tempoBpm };
      },
    },
  );
  controllers.set(id, c);
  return c;
}

export function place(id: string): void {
  const at = fxId(id);
  const deep = useJam.getState().deep;
  if (!deep.some((p) => p.id === at)) jamBoard().setDeep([...deep, { id: at, device: id, targets: ["master"], params: { off: 0 }, x: 0.5, y: 0.5, seed: 1, plain: false }]);
  usePlaced.setState({ open: id });
  const c = controllerFor(id);
  const first = c?.effect.presets[0];
  if (!c || !first) return;
  c.setOff(false);
  c.usePreset(first);
}

function remove(id: string): void {
  controllers.get(id)?.setOff(true);
  controllers.delete(id);
  jamBoard().setDeep(useJam.getState().deep.filter((p) => p.id !== fxId(id)));
  usePlaced.setState({ open: "" });
}

/** Ids of the Cabinet effects standing on the stage. */
export const useStanding = () => {
  const deep = useJam((j) => j.deep);
  return useMemo(() => standing().map((p) => p.id.slice(3)), [deep]);
};

/** The stands on the stage floor, and the one that is open. */
export function Standing() {
  const project = useJam((j) => j.projectId);
  const ids = useStanding();
  const open = usePlaced((p) => p.open);
  useEffect(() => {
    controllers.clear();
    usePlaced.setState({ open: "" });
  }, [project]);
  useEffect(() => useJam.subscribe((n, w) => (n.values !== w.values || n.pending !== w.pending ? follow() : undefined)), []);
  const c = useMemo(() => (open ? controllerFor(open) : null), [open]);
  const Floor = slot["../deep/index.tsx"]?.Floor;
  if (!ids.length) return Floor ? <Floor /> : null;
  return (
    <>
      {Floor && <Floor />}
      <ul className={s.stands} aria-label="Effects standing on the stage">
        {ids.map((id) => {
          const def = effect(id)!;
          return (
            <li key={id}>
              <button type="button" className={s.stand} style={def.skin as React.CSSProperties} aria-expanded={open === id} data-tip={def.line} onClick={() => usePlaced.setState({ open: open === id ? "" : id })}>
                <span aria-hidden="true" className={s.standGlow} />
                {def.name}
              </button>
            </li>
          );
        })}
      </ul>
      {c && (
        <div className={s.fx}>
          <EffectPanel
            key={open}
            controller={c}
            knobs="hidden"
            className={s.fxPanel}
            actions={
              <>
                <IconButton icon="trash-2" size="sm" label={`Take ${c.effect.name} off the stage`} onClick={() => remove(open)} />
                <IconButton icon="x" size="sm" label="Close (it keeps playing)" onClick={() => usePlaced.setState({ open: "" })} />
              </>
            }
          />
        </div>
      )}
    </>
  );
}

export default function Deep() {
  const ids = useStanding();
  // read when drawn: ../deep imports from this file, so it may not be there yet at load
  const Extra = slot["../deep/index.tsx"]?.default;
  const shelved = slot["../deep/index.tsx"]?.SHELVED;
  return (
    <div className={s.deep}>
      {Extra && <Extra />}
      <p className={s.quiet}>Stand one on the stage. It works on everything.</p>
      <ul className={s.shelf}>
        {EFFECTS.filter((e) => !shelved?.has(e.id)).map((e) => (
          <li key={e.id}>
            <button
              type="button"
              style={e.skin as React.CSSProperties}
              aria-pressed={ids.includes(e.id)}
              onClick={() => {
                if (ids.includes(e.id)) usePlaced.setState({ open: e.id });
                else place(e.id);
              }}
            >
              <strong>{e.name}</strong>
              <span>{e.line}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
