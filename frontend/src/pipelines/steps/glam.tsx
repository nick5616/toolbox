import { useEffect, useMemo, useState } from "react";
import { Field } from "@/components/Field";
import { Select } from "@/components/Select";
import { Slider } from "@/components/Slider";
import { Switch } from "@/components/Switch";
import { COLLECTION_INFO, builtInLook, looksIn } from "@/glam/looks";
import type { CollectionId } from "@/glam/types";
import { GlamService, type GlamSavedLook, type GlamStepOptions } from "@/lib/api";
import { bool, num, oneOf, str, ui } from "./phase14";
import { parseObject, registerSteps, type StepEditorProps } from "./registry";
import styles from "./phase14.module.css";

// Glam's step "Give photos a Glam look" ("glam"), Phase 25 SPEC §9. Picking a look also stores its JSON in the
// hidden `lookJson`, so the step renders the same look even if a saved look is renamed or deleted later.

export type GlamStep = GlamStepOptions;

/** Mirrors modules/glam DefaultStepOptions(). */
export const DEFAULT_GLAM_STEP: GlamStep = {
  look: "",
  lookJson: "",
  amount: 1,
  mix: true,
  mixCollections: ["kawaii", "moods", "y2k"],
  seed: 0,
  faces: "all",
  format: "same",
  move: false,
  moveSeconds: 4,
};

const FACES = ["all", "largest"] as const;
const FORMATS = ["same", "jpg", "png", "webp"] as const;
const MINE = "mine";

export function parseGlamStep(json: string): GlamStep {
  const r = parseObject(json);
  const d = DEFAULT_GLAM_STEP;
  const amount = num(r.amount, d.amount);
  const seed = Math.round(num(r.seed, d.seed));
  const secs = Math.round(num(r.moveSeconds, d.moveSeconds));
  const cols = Array.isArray(r.mixCollections) ? r.mixCollections.filter((c): c is string => typeof c === "string") : d.mixCollections;
  return {
    ...r,
    look: str(r.look, d.look),
    lookJson: str(r.lookJson, d.lookJson),
    amount: amount >= 0 && amount <= 1.5 ? amount : d.amount,
    mix: bool(r.mix, d.mix),
    mixCollections: cols,
    seed: seed >= 0 && seed <= 0xffffffff ? seed : d.seed,
    faces: oneOf(r.faces, FACES, d.faces as (typeof FACES)[number]),
    format: oneOf(r.format, FORMATS, d.format as (typeof FORMATS)[number]),
    move: bool(r.move, d.move),
    moveSeconds: secs >= 2 && secs <= 10 ? secs : d.moveSeconds,
  };
}

function GlamEditor({ value, onChange }: StepEditorProps<GlamStep>) {
  const [saved, setSaved] = useState<GlamSavedLook[]>([]);
  useEffect(() => {
    let live = true;
    GlamService.Looks()
      .then((l) => live && setSaved(l ?? []))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const [browsing, setBrowsing] = useState<string>(() => builtInLook(value.look)?.collection ?? (value.look ? MINE : (COLLECTION_INFO[0]?.id ?? MINE)));

  const collectionOptions = useMemo(() => [...COLLECTION_INFO.map((c) => ({ value: c.id as string, label: c.label })), { value: MINE, label: "Mine" }], []);
  const lookOptions = useMemo(() => {
    const list =
      browsing === MINE
        ? saved.map((s) => ({ value: s.id, label: s.name, blurb: "Your saved look" }))
        : looksIn(browsing as CollectionId).map((l) => ({ value: l.id, label: l.name, blurb: l.blurb }));
    const head = [{ value: "", label: "Choose a look…", blurb: "" }];
    // A look from another collection (or one since deleted) stays shown.
    if (value.look && !list.some((o) => o.value === value.look)) head.push({ value: value.look, label: builtInLook(value.look)?.name ?? value.look, blurb: "" });
    return [...head, ...list];
  }, [browsing, saved, value.look]);
  const blurb = lookOptions.find((o) => o.value === value.look)?.blurb ?? "";
  const info = COLLECTION_INFO.find((c) => c.id === browsing);

  const set = (patch: Partial<GlamStep>) => onChange({ ...value, ...patch });
  const pick = (id: string) => {
    if (!id) return set({ look: "", lookJson: "" });
    const b = builtInLook(id);
    const json = b ? JSON.stringify(b) : (saved.find((s) => s.id === id)?.lookJson ?? "");
    set({ look: id, lookJson: json });
  };
  const chosen = value.mixCollections ?? [];
  const toggleCollection = (id: string, on: boolean) => set({ mixCollections: on ? [...chosen.filter((c) => c !== id), id] : chosen.filter((c) => c !== id) });

  return (
    <div className={styles.stack}>
      <Switch checked={value.mix} onChange={(mix) => set({ mix })} label="Mix: a different look for each photo" tip="Each photo gets its own look from the collections you pick" />
      {value.mix ? (
        <Field label="Mix from" hint="A run's {collections} parameter (comma-separated collection ids) replaces this list.">
          {() => (
            <div className={styles.stack} role="group" aria-label="Mix from">
              {COLLECTION_INFO.map((c) => (
                <Switch key={c.id} checked={chosen.includes(c.id)} onChange={(on) => toggleCollection(c.id, on)} label={c.label} tip={c.blurb} />
              ))}
            </div>
          )}
        </Field>
      ) : null}
      <Field label="Collection" hint={value.mix ? "Turn Mix off to choose one look for every photo." : info?.blurb}>
        {(c) => <Select {...c} value={browsing} options={collectionOptions} aria-label="Collection" disabled={value.mix} onChange={setBrowsing} />}
      </Field>
      <Field label="Look" hint={blurb || undefined}>
        {(c) => (
          <Select {...c} value={value.look} options={lookOptions.map(({ value: v, label }) => ({ value: v, label }))} aria-label="Look" disabled={value.mix} onChange={pick} />
        )}
      </Field>
      <Field label={`Amount · ${Math.round(value.amount * 100)}%`} hint="100% is the look as designed">
        {() => <Slider value={value.amount} min={0} max={1.5} step={0.05} onChange={(amount) => set({ amount })} aria-label="Amount" data-tip="How strongly the look shows" format={(v) => `${Math.round(v * 100)}%`} />}
      </Field>
      <Field label="Faces">
        {(c) => (
          <Select
            {...c}
            value={value.faces}
            aria-label="Faces"
            options={[
              { value: "all", label: "Every face" },
              { value: "largest", label: "The largest face" },
            ]}
            onChange={(faces) => set({ faces })}
          />
        )}
      </Field>
      <Field label="Pictures as">
        {(c) => (
          <Select
            {...c}
            value={value.format}
            aria-label="Picture format"
            options={[
              { value: "same", label: "Same as the input" },
              { value: "jpg", label: "JPEG" },
              { value: "png", label: "PNG" },
              { value: "webp", label: "WebP" },
            ]}
            onChange={(format) => set({ format })}
          />
        )}
      </Field>
      <Switch checked={value.move} onChange={(move) => set({ move })} label="Make it move" tip="Save a short looping video instead of a still" />
      {value.move ? (
        <Field label={`Length · ${value.moveSeconds} s`}>
          {() => <Slider value={value.moveSeconds} min={2} max={10} step={1} onChange={(moveSeconds) => set({ moveSeconds })} aria-label="Seconds" format={(v) => `${v} s`} />}
        </Field>
      ) : null}
    </div>
  );
}

registerSteps([ui<GlamStep>("glam", parseGlamStep, GlamEditor)]);
