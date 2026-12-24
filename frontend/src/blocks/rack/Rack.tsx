/**
 * A chain laid out to be handled: add, order, bypass, turn, remove, copy. It
 * only shows what it is given and says what was asked; the tool keeps the chain
 * and dresses it with its own classes.
 */
import type { CSSProperties, ReactNode } from "react";
import { PlainKnob } from "@/blocks/cabinet/PlainKnob";
import { formatParam, fromNorm, toNorm } from "@/blocks/cabinet/params";
import { device } from "@/blocks/dsp/registry";
import { deviceChoices, type Choice, type Fx } from "./chain";

export interface RackClasses {
  rack?: string;
  unit?: string;
  unitHead?: string;
  knobs?: string;
}

export interface RackProps {
  name: string;
  colour: string;
  chain: readonly Fx[];
  css: RackClasses;
  busy?: boolean;
  /** turned: only this knob moved. */
  onChange(next: Fx[], turned?: { fx: string; param: string }): void;
  /** A hand takes hold of a knob, or lets go of it. */
  onTurn?(phase: "start" | "end"): void;
  /** A button that opens a menu of choices, in the tool's own way. */
  menu(label: string, title: string, choices: () => Choice[]): ReactNode;
  /** Where the chain can be copied to. */
  copyTo(): Choice[];
  /** Said after the name. */
  children?: ReactNode;
}

export function Rack({ name, colour, chain, css, busy, onChange, onTurn, menu, copyTo, children }: RackProps) {
  return (
    <div className={css.rack} style={{ "--ink": colour } as CSSProperties} role="group" aria-label={`Effects on ${name}`} data-busy={!!busy}>
      <b>{name}</b>
      {children}
      {chain.map((x, i) => {
        const d = device(x.device);
        const move = (by: number) => {
          const next = [...chain];
          next.splice(i + by, 0, ...next.splice(i, 1));
          onChange(next);
        };
        return (
          <div key={x.id} className={css.unit} data-off={x.off}>
            <div className={css.unitHead}>
              <button type="button" aria-pressed={!x.off} title={x.off ? "Bypassed: click to hear it" : "On: click to bypass"} onClick={() => onChange(chain.map((y) => (y.id === x.id ? { ...y, off: !y.off } : y)))}>
                <i aria-hidden /> {d?.name ?? x.device}
              </button>
              <button type="button" aria-label="Move earlier" disabled={i === 0} onClick={() => move(-1)}>
                ◂
              </button>
              <button type="button" aria-label="Move later" disabled={i === chain.length - 1} onClick={() => move(1)}>
                ▸
              </button>
              <button type="button" aria-label={`Remove ${d?.name ?? x.device}`} onClick={() => onChange(chain.filter((y) => y.id !== x.id))}>
                ✕
              </button>
            </div>
            <div className={css.knobs}>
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
                      if (phase !== "move") return onTurn?.(phase);
                      const next = fromNorm(p, n);
                      if (next !== v) onChange(chain.map((y) => (y.id === x.id ? { ...y, params: { ...y.params, [p.id]: next } } : y)), { fx: x.id, param: p.id });
                    }}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
      {menu("+ Effect", "Add an effect", () => deviceChoices((fx) => onChange([...chain, fx])))}
      {chain.length > 0 && menu("Copy chain to…", "Copy this chain to", copyTo)}
    </div>
  );
}
