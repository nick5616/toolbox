import { useEffect, useMemo, useState } from "react";
import { Button, IconButton } from "@/components";
import { Field } from "@/components/Field";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Select } from "@/components/Select";
import { Slider } from "@/components/Slider";
import { Switch } from "@/components/Switch";
import { GradeService, type GradeServiceRecipe, type SelectiveStepOptions } from "@/lib/api";
import { builtInLook, builtInLooks } from "@/tools/grade/builtins";
import { toService } from "@/tools/grade/recipe";
import { SAVED_PREFIX } from "./grade";
import { bool, num, oneOf, str, ui } from "./phase14";
import { parseObject, registerSteps, type StepEditorProps } from "./registry";
import styles from "./phase14.module.css";

// Selective Color's step "Keep a colour" ("selective-color", docs/specs/selective-color.md): a look (Noir by
// default) with up to three colours kept, or each picture's own selections when it has them. Picking a look
// stores its recipe in the hidden `recipe` option, like Color Grader's step.

/** Mirrors modules/grade DefaultSelectiveStep(). */
export const DEFAULT_SELECTIVE_STEP: SelectiveStepOptions = {
  look: "noir",
  wild: 0.5,
  format: "same",
  colors: [{ hex: "#c8102e", tol: 0.35 }],
  keep: "color",
  pop: 0.4,
  useSaved: true,
};

const FORMATS = ["same", "jpg", "png", "webp"] as const;
const KEEPS = ["color", "shot"] as const;
const HEX = /^#[0-9a-f]{6}$/i;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function parseSelectiveStep(json: string): SelectiveStepOptions {
  const r = parseObject(json);
  const d = DEFAULT_SELECTIVE_STEP;
  const colors = (Array.isArray(r.colors) ? r.colors : [])
    .filter((c): c is Record<string, unknown> => !!c && typeof c === "object" && HEX.test(str((c as Record<string, unknown>).hex, "")))
    .slice(0, 3)
    .map((c) => ({ hex: str(c.hex, "#c8102e").toLowerCase(), tol: clamp01(num(c.tol, 0.35)) }));
  const out: SelectiveStepOptions = {
    look: str(r.look, d.look),
    wild: clamp01(num(r.wild, d.wild)),
    format: oneOf(r.format, FORMATS, "same"),
    colors: colors.length > 0 ? colors : (d.colors ?? []),
    keep: oneOf(r.keep, KEEPS, "color"),
    pop: clamp01(num(r.pop, d.pop)),
    useSaved: bool(r.useSaved, d.useSaved),
  };
  const rec = r.recipe as GradeServiceRecipe | undefined;
  if (rec && typeof rec === "object" && typeof rec.name === "string" && Array.isArray(rec.ops)) out.recipe = rec;
  return out;
}

const TIER_LABEL: Record<string, string> = { film: "Film", bold: "Bold", bonkers: "Bonkers" };

function SelectiveEditor({ value, onChange }: StepEditorProps<SelectiveStepOptions>) {
  const [saved, setSaved] = useState<GradeServiceRecipe[]>([]);
  useEffect(() => {
    let live = true;
    GradeService.Looks()
      .then((l) => live && setSaved(l ?? []))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const options = useMemo(() => {
    const built = builtInLooks().map((l) => ({ value: l.id, label: `${TIER_LABEL[l.recipe.tier] ?? "Look"} · ${l.recipe.name}` }));
    const mine = saved.map((r) => ({ value: `${SAVED_PREFIX}${r.name}`, label: `Mine · ${r.name}` }));
    const all = [...built, ...mine];
    return all.some((o) => o.value === value.look) ? all : [{ value: value.look, label: value.look }, ...all];
  }, [saved, value.look]);

  const set = (patch: Partial<SelectiveStepOptions>) => onChange({ ...value, ...patch });
  const colors = value.colors ?? [];
  const setColor = (i: number, patch: Partial<{ hex: string; tol: number }>) => set({ colors: colors.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
  const pick = (look: string) => {
    let recipe: GradeServiceRecipe | undefined;
    if (look.startsWith(SAVED_PREFIX)) recipe = saved.find((r) => `${SAVED_PREFIX}${r.name}` === look);
    else {
      const b = builtInLook(look);
      if (b) recipe = toService(b.recipe);
    }
    const next: SelectiveStepOptions = { ...value, look };
    if (recipe) next.recipe = recipe;
    else delete next.recipe;
    onChange(next);
  };

  return (
    <div className={styles.stack}>
      <Field label="Look">{(c) => <Select {...c} value={value.look} options={options} aria-label="Look" onChange={pick} />}</Field>
      <Field label={`Wildness · ${Math.round(value.wild * 100)}%`}>
        {() => <Slider value={value.wild} min={0} max={1} step={0.05} onChange={(wild) => set({ wild })} aria-label="Wildness" format={(v) => `${Math.round(v * 100)}%`} />}
      </Field>
      <Field label="Colours to keep" hint="Every part of the picture with a colour like these keeps it">
        {() => (
          <div className={styles.stack}>
            {colors.map((c, i) => (
              <div key={i} className={styles.row}>
                <input type="color" value={c.hex} aria-label={`Colour ${i + 1}`} onChange={(e) => setColor(i, { hex: e.target.value.toLowerCase() })} />
                <Slider value={c.tol} min={0} max={1} step={0.01} onChange={(tol) => setColor(i, { tol })} aria-label={`How close to colour ${i + 1}`} format={(v) => `${Math.round(v * 100)}`} />
                <IconButton label={`Remove colour ${i + 1}`} icon="x" size="sm" aria-disabled={colors.length <= 1 || undefined} onClick={() => colors.length > 1 && set({ colors: colors.filter((_, k) => k !== i) })} />
              </div>
            ))}
            {colors.length < 3 && (
              <Button size="sm" variant="secondary" icon="plus" onClick={() => set({ colors: [...colors, { hex: "#1f6feb", tol: 0.35 }] })}>
                Add a colour
              </Button>
            )}
          </div>
        )}
      </Field>
      <Field label="They keep">
        {() => (
          <SegmentedControl
            size="sm"
            value={value.keep}
            onChange={(keep) => set({ keep })}
            aria-label="What the kept colours keep"
            options={[
              { value: "color", label: "Original colour", tip: "The look's light and shade with the picture's own colour" },
              { value: "shot", label: "As shot", tip: "The picture exactly as it was" },
            ]}
          />
        )}
      </Field>
      <Field label={`Pop · ${Math.round(value.pop * 100)}`}>
        {() => <Slider value={value.pop} min={0} max={1} step={0.01} onChange={(pop) => set({ pop })} aria-label="Pop" format={(v) => `${Math.round(v * 100)}`} />}
      </Field>
      <Switch checked={value.useSaved} onChange={(useSaved) => set({ useSaved })} label="Use a picture's own selections when it has them" tip="Selections made by clicking in Selective Color win over the colours above" />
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
    </div>
  );
}

registerSteps([ui<SelectiveStepOptions>("selective-color", parseSelectiveStep, SelectiveEditor)]);
