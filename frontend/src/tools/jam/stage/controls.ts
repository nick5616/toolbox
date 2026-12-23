/**
 * The stage's own controls, added to the registry when this file is imported
 * (before any sound plan is made): what hands do to the body, and every knob of
 * the Cabinet effects that can stand on the stage. All of them are the board's
 * ordinary controls, so every touch is logged as a move and replays exactly.
 */
import { EFFECTS } from "@/blocks/cabinet/registry";
import { registerControl, type ControlDef } from "../controls";

export type HandControl = "squeeze" | "stretch" | "lift" | "apart" | "shake";
export const HAND_CONTROLS: HandControl[] = ["squeeze", "stretch", "lift", "apart", "shake"];

/** The mixer insert each gesture turns (all on the master). */
export const BODY_INSERT: Record<HandControl, { insert: string; device: string; param: string; meter: number }> = {
  squeeze: { insert: "body-squeeze", device: "squeeze", param: "amount", meter: 0 },
  stretch: { insert: "body-smear", device: "smear", param: "amount", meter: 0 },
  shake: { insert: "body-shed", device: "shed", param: "amount", meter: 0 },
  lift: { insert: "body-lift", device: "lift", param: "amount", meter: 0 },
  apart: { insert: "body-lift", device: "lift", param: "apart", meter: 1 },
};

const FAMILY: Record<HandControl, ControlDef["family"]> = { squeeze: "level", stretch: "time", shake: "time", lift: "filter", apart: "mix" };
const LABEL: Record<HandControl, string> = { squeeze: "squeeze", stretch: "stretch", shake: "shake", lift: "lift", apart: "pull apart" };
const TIP: Record<HandControl, string> = {
  squeeze: "Denser and louder inside; it pushes back when you let go.",
  stretch: "Slows down and smears.",
  shake: "Sheds fragments that fall back in time.",
  lift: "Loses its low end and floats.",
  apart: "Voice to one side, band to the other.",
};

for (const id of HAND_CONTROLS) {
  const spec = BODY_INSERT[id];
  registerControl({
    id: `body.${id}`,
    label: LABEL[id],
    on: ["master"],
    kind: "knob",
    family: FAMILY[id],
    min: 0,
    max: 1,
    neutral: 0,
    unit: "%",
    insert: { id: spec.insert, device: spec.device, param: spec.param, params: {}, off: true },
    tip: TIP[id],
  });
}
registerControl({ id: "body.land", label: "drop", on: ["master"], kind: "jump", family: "level", min: 0, max: 1, neutral: 0, unit: "%", engine: "master/body-lift!land", tip: "Lands with everything on the downbeat." });

export const fxId = (effect: string): string => `fx-${effect}`;

for (const e of EFFECTS) {
  const id = fxId(e.id);
  for (const p of e.dsp.params) {
    registerControl({
      id: `${id}.${p.id}`,
      label: `${e.name} ${p.label.toLowerCase()}`,
      on: ["master"],
      kind: p.scale === "toggle" || p.scale === "choice" ? "step" : "knob",
      family: "space",
      min: p.min,
      max: p.max,
      neutral: p.def,
      unit: p.scale === "toggle" ? "onoff" : "%",
      insert: { id, device: e.dsp.id, param: p.id, params: {}, off: true },
      tip: p.tip ?? "",
    });
  }
  for (const t of e.dsp.triggers ?? []) {
    registerControl({ id: `${id}!${t.id}`, label: `${e.name} ${t.label.toLowerCase()}`, on: ["master"], kind: "jump", family: "space", min: 0, max: 1, neutral: 0, unit: "%", engine: `master/${id}!${t.id}`, tip: t.tip ?? "" });
  }
}
