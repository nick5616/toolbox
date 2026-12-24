/** A sound's own effects, on the whole way through the song: a strip of paper under the painting. */
import { useEffect, useRef } from "react";
import { pigmentOf } from "@/blocks/looks/ink";
import type { Choice, Fx } from "@/blocks/rack/chain";
import { Rack } from "@/blocks/rack/Rack";
import { IconButton, MenuButton } from "@/components";
import { chainOf, copyChain, setChain } from "../chains";
import { setLeaveAs, type Part } from "../model";
import { useHorizon } from "../store";
import s from "./chain.module.css";

/** Wheel and arrow turns of a knob count as one step until the hand rests this long. */
const REST_MS = 600;

export const hueOf = (p: Part): string => `rgb(${pigmentOf(p.color).mid.map((v) => Math.round(v <= 1 ? v * 255 : v)).join(" ")})`;

/** Opens a part's rack, or puts it away. */
export function toggleRack(partId: string): void {
  const st = useHorizon.getState();
  st.set({ chainFor: st.chainFor === partId ? null : partId });
}

/**
 * The button that says how many effects a sound has, and opens its rack.
 * Quiet when it has none.
 */
export function ChainMark({ part, className }: { part: Part; className?: string }) {
  const open = useHorizon((x) => x.chainFor === part.id);
  const chain = chainOf(part);
  const on = part.leaveAs ? 0 : chain.filter((x) => !x.off).length;
  const words = !chain.length ? "no effects" : `${chain.length} ${chain.length === 1 ? "effect" : "effects"}${on ? "" : ", off"}`;
  return (
    <button
      type="button"
      className={className ? `${s.mark} ${className}` : s.mark}
      data-has={chain.length ? "" : undefined}
      data-off={chain.length && !on ? "" : undefined}
      aria-pressed={open}
      aria-label={`Effects on ${part.name}: ${words}`}
      data-tip={chain.length ? `${words} on it all the way through` : "Give it effects of its own"}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => toggleRack(part.id)}
    >
      fx{chain.length > 0 && <b>{chain.length}</b>}
    </button>
  );
}

/** One turn of a knob is one step of undo, however far it goes. */
function useTurnSteps() {
  const timer = useRef(0);
  const held = useRef(false);
  const rest = () => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    held.current = false;
    useHorizon.getState().end();
  };
  useEffect(() => () => rest(), []);
  return {
    onTurn(phase: "start" | "end") {
      if (phase === "end") return rest();
      rest();
      held.current = true;
      useHorizon.getState().begin();
    },
    /** A turn without a hand on the knob (wheel, arrows). */
    moved() {
      if (held.current) return;
      window.clearTimeout(timer.current);
      useHorizon.getState().begin();
      timer.current = window.setTimeout(rest, REST_MS);
    },
    settle() {
      if (timer.current) rest();
    },
  };
}

export function ChainRack() {
  const id = useHorizon((x) => x.chainFor);
  const part = useHorizon((x) => x.doc.parts.find((p) => p.id === x.chainFor));
  const parts = useHorizon((x) => x.doc.parts);
  const steps = useTurnSteps();
  if (!id || !part) return null;
  const st = useHorizon.getState;
  const chain = chainOf(part);

  const change = (next: Fx[], turned?: { fx: string; param: string }) => {
    if (turned) steps.moved();
    else steps.settle();
    st().edit((d) => setChain(d, part.id, next));
  };
  const copyTo = (): Choice[] => {
    const others = parts.filter((p) => p.id !== part.id);
    const to = (list: Part[]) => () => {
      steps.settle();
      st().edit((d) => copyChain(d, part.id, new Set(list.map((p) => p.id))));
    };
    if (!others.length) return [];
    const alike = others.filter((p) => p.role === part.role);
    return [
      { label: "Every sound", run: to(others) },
      ...(alike.length ? [{ label: `Every ${part.role.replace("-", " ")}`, run: to(alike) }] : []),
      ...others.map((p) => ({ label: p.name, run: to([p]) })),
    ];
  };

  return (
    <section className={s.strip} data-scrolls="">
      <Rack
        name={part.name}
        colour={hueOf(part)}
        chain={chain}
        css={{ rack: s.rack, unit: s.unit, unitHead: s.unitHead, knobs: s.knobs }}
        onChange={change}
        onTurn={steps.onTurn}
        copyTo={copyTo}
        menu={(label, title, choices) => (
          <MenuButton size="sm" variant="ghost" label={label} tip={title} emptyLabel="No other sounds yet" items={() => choices().map((c) => ({ id: c.label, label: c.label, onSelect: c.run }))} />
        )}
      >
        {part.leaveAs ? (
          <span className={s.note}>
            Left as is, so these are off.{" "}
            <button type="button" onClick={() => st().edit((d) => setLeaveAs(d, part.id, false))}>
              Let them play
            </button>
          </span>
        ) : (
          !chain.length && <span className={s.note}>Its own effects, on the whole way through.</span>
        )}
      </Rack>
      <IconButton size="sm" icon="x" label="Put the rack away" className={s.away} onClick={() => st().set({ chainFor: null })} />
    </section>
  );
}
