/**
 * Tweak (SPEC §7.2): one section per layer of the look. Changing anything makes the photo's look "Edited: <name>"
 * with Save as my look and Reset. Sections: Skin, Shape, Makeup, Eyes, Hair, Face paint, Stickers, Colour,
 * Sparkle, Frame, Moods, Faces.
 */
import { useMemo, useState } from "react";
import { Button, IconButton, Modal, Select, SegmentedControl, Slider, TextField, toast } from "@/components";
import { FRAMES } from "@/glam/art/frames/index";
import { PAINTS } from "@/glam/art/paint/index";
import { STICKERS } from "@/glam/art/stickers/index";
import { BUILT_IN_LOOKS as GRADE_LOOKS } from "@/grade/builtins";
import { moodReadings, MOOD_ON } from "@/glam/track/moods";
import { MOODS, type Anchor, type FacePick, type FrameLayer, type GlamLook, type Mood, type PaintItem, type Reaction, type StickerItem, type FxItem } from "@/glam/types";
import { forgetFaces, setMood } from "../media";
import { saveAsMine } from "../actions";
import { effectiveOf, lookLabel } from "../doc";
import { useGlam } from "../store";
import {
  DEFAULT_EYES, DEFAULT_HAIR, DEFAULT_IRIS, DEFAULT_SHAPE, DEFAULT_SKIN, EYES_FIELDS, FX_FIELDS, HAIR_FIELDS, IRIS_FIELDS, MAKEUP_DEFS, MAX,
  MOOD_LABELS, PAINT_FIELDS, SHAPE_FIELDS, SKIN_FIELDS, STICKER_FIELDS, startFx, startPaint, startSticker,
} from "../tweakDefs";
import { ArtGrid, FieldsForm, Row, Section, SlotColors, human, type Fields } from "./controls";
import { togglePick } from "./Stage";
import styles from "./glam.module.css";

const NO_PICK: FacePick = { mode: "all", ids: [] };
type Edit = (fn: (l: GlamLook) => GlamLook, key?: string) => void;
const edit: Edit = (fn, key) => useGlam.getState().edit(fn, key);
const asFields = (v: unknown): Fields => (v ?? {}) as Fields;

function useEffective(): GlamLook | null {
  return useGlam((s) => {
    const d = s.docs[s.selected];
    return d ? (effectiveOf(d)?.look ?? null) : null;
  });
}

/** Removes empty layers so the look stays tidy (an empty list is no list). */
function without<K extends keyof GlamLook>(l: GlamLook, k: K): GlamLook {
  const next = { ...l };
  delete next[k];
  return next;
}

function SkinSection({ look }: { look: GlamLook }) {
  return (
    <Section id="skin" title="Skin" summary={look.skin ? "On" : "Off"} on={!!look.skin} onToggle={(b) => edit((l) => (b ? { ...l, skin: DEFAULT_SKIN } : without(l, "skin")))}>
      <FieldsForm scope="skin" fields={SKIN_FIELDS} value={asFields(look.skin)} onChange={(v, k) => edit((l) => ({ ...l, skin: v as unknown as NonNullable<GlamLook["skin"]> }), k)} />
    </Section>
  );
}

function ShapeSection({ look }: { look: GlamLook }) {
  return (
    <Section id="shape" title="Shape" summary={look.shape ? "On" : "Off"} on={!!look.shape} onToggle={(b) => edit((l) => (b ? { ...l, shape: DEFAULT_SHAPE } : without(l, "shape")))}>
      <p className={styles.hint}>This reshapes the face. Natural looks never do it.</p>
      <FieldsForm scope="shape" fields={SHAPE_FIELDS} value={asFields(look.shape)} onChange={(v, k) => edit((l) => ({ ...l, shape: v as unknown as NonNullable<GlamLook["shape"]> }), k)} />
    </Section>
  );
}

function MakeupSection({ look }: { look: GlamLook }) {
  const m = asFields(look.makeup);
  const setItem = (key: string, v: unknown, k?: string) =>
    edit((l) => {
      const cur = { ...asFields(l.makeup) };
      if (v === undefined) delete cur[key];
      else cur[key] = v;
      const keep = Object.keys(cur).length > 0;
      return keep ? { ...l, makeup: cur as unknown as NonNullable<GlamLook["makeup"]> } : without(l, "makeup");
    }, k);
  const count = Object.keys(m).length;
  return (
    <Section id="makeup" title="Makeup" summary={count ? `${count} on` : "Off"}>
      {MAKEUP_DEFS.map((d) => {
        const v = m[d.key];
        const on = v !== undefined;
        return (
          <div key={d.key} className={styles.item}>
            <div className={styles.itemHead}>
              <span>{d.label}</span>
              <button type="button" role="switch" aria-checked={on} aria-label={`${d.label} on or off`} className={`${styles.chip} ${on ? styles.chipOn : ""}`} style={{ height: 22 }} onClick={() => setItem(d.key, on ? undefined : d.start)}>
                {on ? "On" : "Off"}
              </button>
            </div>
            {on && (
              <>
                {d.key === "shadow" && <ShadowColors value={asFields(v)} onChange={(next) => setItem(d.key, next, "makeup.shadow.colors")} />}
                <FieldsForm scope={`makeup.${d.key}`} fields={d.fields} value={asFields(v)} onChange={(next, k) => setItem(d.key, next, k)} />
              </>
            )}
          </div>
        );
      })}
    </Section>
  );
}

function ShadowColors({ value, onChange }: { value: Fields; onChange: (v: Fields) => void }) {
  const colors = (Array.isArray(value.colors) ? (value.colors as string[]) : ["#c68ad8"]).slice(0, 3);
  const set = (next: string[]) => onChange({ ...value, colors: next });
  return (
    <Row label="Colours">
      <div className={styles.swatches}>
        <SlotColors label="Shadow colour" slots={colors.length} value={colors} defaults={colors} onChange={set} />
        {colors.length < 3 && (
          <button type="button" className={styles.chip} style={{ height: 22 }} onClick={() => set([...colors, "#ff9fc5"])}>
            Add
          </button>
        )}
        {colors.length > 1 && (
          <button type="button" className={styles.chip} style={{ height: 22 }} onClick={() => set(colors.slice(0, -1))}>
            Remove
          </button>
        )}
      </div>
    </Row>
  );
}

function EyesSection({ look }: { look: GlamLook }) {
  const eyes = look.eyes;
  const iris = asFields(eyes?.iris);
  return (
    <Section id="eyes" title="Eyes" summary={eyes ? "On" : "Off"} on={!!eyes} onToggle={(b) => edit((l) => (b ? { ...l, eyes: DEFAULT_EYES } : without(l, "eyes")))}>
      <div className={styles.item}>
        <div className={styles.itemHead}>
          <span>Eye colour</span>
          <button type="button" role="switch" aria-checked={!!eyes?.iris} aria-label="Eye colour on or off" className={`${styles.chip} ${eyes?.iris ? styles.chipOn : ""}`} style={{ height: 22 }} onClick={() => edit((l) => {
            const e = { ...(l.eyes ?? DEFAULT_EYES) };
            if (e.iris) delete e.iris;
            else e.iris = DEFAULT_IRIS;
            return { ...l, eyes: e };
          })}>
            {eyes?.iris ? "On" : "Off"}
          </button>
        </div>
        {eyes?.iris && <FieldsForm scope="eyes.iris" fields={IRIS_FIELDS} value={iris} onChange={(v, k) => edit((l) => ({ ...l, eyes: { ...(l.eyes ?? DEFAULT_EYES), iris: v as unknown as NonNullable<NonNullable<GlamLook["eyes"]>["iris"]> } }), k)} />}
      </div>
      <FieldsForm scope="eyes" fields={EYES_FIELDS} value={asFields(eyes)} onChange={(v, k) => edit((l) => ({ ...l, eyes: { ...(l.eyes ?? DEFAULT_EYES), sparkle: Number(v.sparkle ?? 0), brighten: Number(v.brighten ?? 0) } }), k)} />
    </Section>
  );
}

function HairSection({ look }: { look: GlamLook }) {
  return (
    <Section id="hair" title="Hair" summary={look.hair ? "On" : "Off"} on={!!look.hair} onToggle={(b) => edit((l) => (b ? { ...l, hair: DEFAULT_HAIR } : without(l, "hair")))}>
      <FieldsForm scope="hair" fields={HAIR_FIELDS} value={asFields(look.hair)} onChange={(v, k) => edit((l) => ({ ...l, hair: v as unknown as NonNullable<GlamLook["hair"]> }), k)} />
    </Section>
  );
}

function PaintSection({ look }: { look: GlamLook }) {
  const items = look.paint ?? [];
  const [adding, setAdding] = useState(false);
  const setItems = (next: PaintItem[], k?: string) => edit((l) => (next.length ? { ...l, paint: next } : without(l, "paint")), k);
  return (
    <Section id="paint" title="Face paint" summary={items.length ? `${items.length}` : "None"}>
      {items.map((it, i) => {
        const art = PAINTS.find((p) => p.id === it.design);
        return (
          <div key={`${it.design}-${i}`} className={styles.item}>
            <div className={styles.itemHead}>
              <span>{art?.label ?? human(it.design)}</span>
              <IconButton size="sm" icon="x" label={`Remove ${art?.label ?? it.design}`} onClick={() => setItems(items.filter((_, j) => j !== i))} />
            </div>
            <Row label="Colours">
              <SlotColors label="Paint colour" slots={Math.max(1, art?.slots ?? it.colors.length)} value={it.colors} defaults={art?.defaults ?? it.colors} onChange={(c) => setItems(items.map((x, j) => (j === i ? { ...x, colors: c.slice(0, 3) } : x)), `paint.${i}.colors`)} />
            </Row>
            <FieldsForm scope={`paint.${i}`} fields={PAINT_FIELDS} value={asFields(it)} onChange={(v, k) => setItems(items.map((x, j) => (j === i ? (v as unknown as PaintItem) : x)), k)} />
          </div>
        );
      })}
      {items.length < MAX.paint &&
        (adding ? (
          <ArtGrid label="Face paint designs" items={PAINTS} drawOf={(a) => (ctx, w) => a.draw(ctx, w, a.defaults, 1)} onPick={(a) => { setItems([...items, startPaint(a.id, a.defaults)]); setAdding(false); }} />
        ) : (
          <Button size="sm" variant="secondary" icon="plus" onClick={() => setAdding(true)}>
            Add face paint
          </Button>
        ))}
    </Section>
  );
}

function StickerSection({ look }: { look: GlamLook }) {
  const items = look.stickers ?? [];
  const [adding, setAdding] = useState(false);
  const setItems = (next: StickerItem[], k?: string) => edit((l) => (next.length ? { ...l, stickers: next } : without(l, "stickers")), k);
  return (
    <Section id="stickers" title="Stickers" summary={items.length ? `${items.length}` : "None"}>
      {items.map((it, i) => {
        const art = STICKERS.find((s) => s.id === it.art);
        return (
          <div key={`${it.art}-${i}`} className={styles.item}>
            <div className={styles.itemHead}>
              <span>{art?.label ?? human(it.art)}</span>
              <IconButton size="sm" icon="x" label={`Remove ${art?.label ?? it.art}`} onClick={() => setItems(items.filter((_, j) => j !== i))} />
            </div>
            <Row label="Colours">
              <SlotColors label="Sticker colour" slots={art?.slots ?? 0} value={it.colors} defaults={art?.defaults ?? []} onChange={(c) => setItems(items.map((x, j) => (j === i ? { ...x, colors: c } : x)), `stickers.${i}.colors`)} />
            </Row>
            <FieldsForm scope={`stickers.${i}`} fields={STICKER_FIELDS} value={asFields(it)} onChange={(v, k) => setItems(items.map((x, j) => (j === i ? (v as unknown as StickerItem) : x)), k)} />
          </div>
        );
      })}
      {items.length < MAX.stickers &&
        (adding ? (
          <ArtGrid label="Stickers" items={STICKERS} drawOf={(a) => (ctx, w) => a.draw(ctx, w, a.defaults, 1)} onPick={(a) => { setItems([...items, startSticker(a.id)]); setAdding(false); }} />
        ) : (
          <Button size="sm" variant="secondary" icon="plus" onClick={() => setAdding(true)}>
            Add a sticker
          </Button>
        ))}
    </Section>
  );
}

function ColourSection({ look }: { look: GlamLook }) {
  const c = look.color;
  const picked = GRADE_LOOKS.find((g) => g.id === c?.look);
  const options = useMemo(() => [{ value: "", label: "None" }, ...GRADE_LOOKS.map((g) => ({ value: g.id, label: g.recipe.name }))], []);
  return (
    <Section id="colour" title="Colour" summary={c?.recipe ? "Custom" : picked ? picked.recipe.name : "Off"}>
      <Row label="Colour look" tip="One of the Color Grader's looks, over the whole picture">
        <Select
          size="sm"
          aria-label="Colour look"
          value={c?.look ?? ""}
          options={options}
          onChange={(id) => edit((l) => (id ? { ...l, color: { look: id, wild: l.color?.wild ?? 0 } } : without(l, "color")))}
        />
      </Row>
      {c && (
        <Row label="Wild">
          <Slider aria-label="Wild" value={Math.round((c.wild ?? 0) * 100)} min={0} max={100} step={1} format={(v) => `${v}`} onChange={(v) => edit((l) => (l.color ? { ...l, color: { ...l.color, wild: v / 100 } } : l), "color.wild")} />
        </Row>
      )}
    </Section>
  );
}

function SparkleSection({ look }: { look: GlamLook }) {
  const items = look.fx ?? [];
  const setItems = (next: FxItem[], k?: string) => edit((l) => (next.length ? { ...l, fx: next } : without(l, "fx")), k);
  return (
    <Section id="sparkle" title="Sparkle" summary={items.length ? `${items.length}` : "None"}>
      {items.map((it, i) => (
        <div key={`${it.kind}-${i}`} className={styles.item}>
          <div className={styles.itemHead}>
            <span>{human(it.kind)}</span>
            <IconButton size="sm" icon="x" label={`Remove ${human(it.kind)}`} onClick={() => setItems(items.filter((_, j) => j !== i))} />
          </div>
          <FieldsForm scope={`fx.${i}`} fields={FX_FIELDS} value={asFields(it)} onChange={(v, k) => setItems(items.map((x, j) => (j === i ? (v as unknown as FxItem) : x)), k)} />
        </div>
      ))}
      {items.length < MAX.fx && (
        <Button size="sm" variant="secondary" icon="plus" onClick={() => setItems([...items, startFx()])}>
          Add sparkles
        </Button>
      )}
    </Section>
  );
}

function FrameSection({ look }: { look: GlamLook }) {
  const f = look.frame;
  const art = FRAMES.find((x) => x.id === f?.kind);
  const set = (next: FrameLayer, k?: string) => edit((l) => ({ ...l, frame: next }), k);
  return (
    <Section id="frame" title="Frame" summary={f ? (art?.label ?? human(f.kind)) : "Off"} on={!!f} onToggle={(b) => edit((l) => (b ? { ...l, frame: { kind: FRAMES[0]?.id ?? "polaroid" } } : without(l, "frame")))}>
      <ArtGrid wide label="Frames" items={FRAMES} value={f?.kind} drawOf={(a) => (ctx, w, h) => a.draw(ctx, w, h, a.defaults, "")} onPick={(a) => set({ ...(f ?? { kind: a.id }), kind: a.id })} />
      {f && (
        <>
          <Row label="Colours">
            <SlotColors label="Frame colour" slots={art?.slots ?? 0} value={f.colors} defaults={art?.defaults ?? []} onChange={(c) => set({ ...f, colors: c }, "frame.colors")} />
          </Row>
          <Row label="Text" tip="Up to 40 characters. {date} becomes the photo's date.">
            <TextField size="sm" aria-label="Frame text" maxLength={40} value={f.text ?? ""} placeholder="{date}" onChange={(e) => set({ ...f, text: e.target.value || undefined } as FrameLayer, "frame.text")} />
          </Row>
        </>
      )}
    </Section>
  );
}

function MoodsSection({ look }: { look: GlamLook }) {
  const path = useGlam((s) => s.selected);
  const faces = useGlam((s) => s.media[path]?.faces?.faces ?? null);
  const reactions = look.reactions ?? [];
  const [when, setWhen] = useState<Mood>("smile");
  const [art, setArt] = useState("heart");
  const setReactions = (next: Reaction[]) => edit((l) => (next.length ? { ...l, reactions: next } : without(l, "reactions")));
  return (
    <Section id="moods" title="Moods" summary={reactions.length ? `${reactions.length} reactions` : "Faces' moods"}>
      {faces && faces.length > 0 ? (
        faces.map((f, i) => {
          const r = moodReadings(f);
          return (
            <div key={i} className={styles.moodRow}>
              <span className={styles.subHead}>Face {i + 1}</span>
              <div className={styles.moodChips} role="group" aria-label={`Moods of face ${i + 1}`}>
                {MOODS.map((m) => {
                  const set = typeof f.moods[m] === "boolean";
                  const on = set ? f.moods[m] === true : r[m] >= MOOD_ON;
                  return (
                    <button
                      key={m}
                      type="button"
                      className={`${styles.moodChip} ${on ? styles.moodChipOn : ""} ${set ? styles.moodChipSet : ""}`}
                      aria-pressed={on}
                      data-tip={set ? `${MOOD_LABELS[m]} is switched by hand. Click to go back to automatic.` : `${MOOD_LABELS[m]}: ${Math.round(r[m] * 100)} %. Click to count it as ${on ? "off" : "on"}.`}
                      onClick={() => void setMood(path, i, m, set ? null : !on).catch(() => toast({ title: "The mood couldn't be saved", tone: "danger" }))}
                    >
                      {MOOD_LABELS[m]}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })
      ) : (
        <p className={styles.hint}>No faces in this photo, so there are no moods to read.</p>
      )}
      <span className={styles.subHead}>Reactions in this look</span>
      {reactions.length === 0 && <p className={styles.hint}>A reaction shows a sticker only on faces whose mood is on.</p>}
      {reactions.map((r, i) => (
        <div key={i} className={styles.itemHead}>
          <span>
            {MOOD_LABELS[r.when]} → {r.sticker ? human(r.sticker.art) : r.fx ? human(r.fx.kind) : "nothing"}
          </span>
          <IconButton size="sm" icon="x" label={`Remove the ${MOOD_LABELS[r.when]} reaction`} onClick={() => setReactions(reactions.filter((_, j) => j !== i))} />
        </div>
      ))}
      {reactions.length < MAX.reactions && (
        <Row label="Add one">
          <div className={styles.swatches}>
            <Select size="sm" aria-label="When" value={when} onChange={(m) => setWhen(m as Mood)} options={MOODS.map((m) => ({ value: m, label: MOOD_LABELS[m] }))} />
            <Select size="sm" aria-label="Show" value={art} onChange={setArt} options={STICKERS.map((s) => ({ value: s.id, label: s.label }))} />
            <Button size="sm" variant="secondary" icon="plus" onClick={() => setReactions([...reactions, { when, sticker: startSticker(art, "head-top" as Anchor) }])}>
              Add
            </Button>
          </div>
        </Row>
      )}
    </Section>
  );
}

function FacesSection() {
  const path = useGlam((s) => s.selected);
  const pick = useGlam((s) => s.docs[s.selected]?.pick ?? NO_PICK);
  const count = useGlam((s) => s.media[s.selected]?.faces?.faces.length ?? 0);
  const setPick = useGlam((s) => s.setPick);
  const mode = pick.mode;
  return (
    <Section id="faces" title="Faces" summary={count === 0 ? "None found" : `${count} found`}>
      {count === 0 ? (
        <p className={styles.hint}>No face found. Faces must be at least 48 px wide and mostly facing the camera. Colour, sparkles and frames still apply.</p>
      ) : (
        <>
          <Row label="Who gets it">
            <SegmentedControl
              size="sm"
              aria-label="Which faces get the look"
              value={mode}
              onChange={(m) => setPick(m === "picked" ? { mode: "picked", ids: pick.ids.length ? pick.ids : [0] } : { mode: m, ids: [] })}
              options={[
                { value: "all", label: "All" },
                { value: "largest", label: "Largest" },
                { value: "picked", label: "Pick" },
              ]}
            />
          </Row>
          {mode === "picked" && (
            <div className={styles.moodChips} role="group" aria-label="Pick faces">
              {Array.from({ length: count }, (_, i) => (
                <button key={i} type="button" className={`${styles.moodChip} ${pick.ids.includes(i) ? styles.moodChipOn : ""}`} aria-pressed={pick.ids.includes(i)} onClick={() => setPick(togglePick(pick, i))}>
                  Face {i + 1}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <Button size="sm" variant="secondary" icon="eraser" data-tip="Deletes what Glam found in this photo. It is found again next time the photo is opened." onClick={() => void forgetFaces(path).then(() => toast({ title: "Forgot this photo's faces", tone: "success" })).catch(() => toast({ title: "Couldn't forget the faces", tone: "danger" }))}>
        Forget this photo's faces
      </Button>
    </Section>
  );
}

function SaveLookDialog({ onClose }: { onClose: () => void }) {
  const doc = useGlam((s) => s.docs[s.selected]);
  const mine = useGlam((s) => s.mine);
  const base = doc?.stack[doc.stack.length - 1]?.name ?? "My look";
  const [name, setName] = useState(`${base} (mine)`.slice(0, 40));
  const taken = mine.some((m) => m.name.toLowerCase() === name.trim().toLowerCase());
  return (
    <Modal
      title="Save as my look"
      confirmLabel={taken ? "Replace" : "Save"}
      confirmDisabled={name.trim().length === 0}
      onConfirm={() => {
        void saveAsMine(name).then((ok) => {
          if (ok) {
            useGlam.getState().setRail("mine");
            onClose();
          }
        });
      }}
      onClose={onClose}
    >
      <div className={styles.dialogBody}>
        <TextField aria-label="Look name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoFocus />
        {taken && <p className={styles.hint}>You already have a look with this name. Saving replaces it.</p>}
      </div>
    </Modal>
  );
}

export function TweakPanel() {
  const look = useEffective();
  const doc = useGlam((s) => s.docs[s.selected]);
  const [saving, setSaving] = useState(false);
  if (!look || !doc) return <p className={styles.hint}>Pick a look first, then change any part of it here.</p>;
  const edited = !!doc.edited;
  return (
    <div className={styles.drawer}>
      <div className={styles.editedBar}>
        <span>{edited ? lookLabel(doc) : look.name}</span>
        <Button size="sm" variant="primary" icon="save" onClick={() => setSaving(true)} data-tip="Keep this look in Mine">
          Save as my look
        </Button>
        {edited && (
          <Button size="sm" variant="secondary" icon="rotate-ccw" onClick={() => useGlam.getState().reset()} data-tip="Go back to the look as it was">
            Reset
          </Button>
        )}
      </div>
      <SkinSection look={look} />
      <ShapeSection look={look} />
      <MakeupSection look={look} />
      <EyesSection look={look} />
      <HairSection look={look} />
      <PaintSection look={look} />
      <StickerSection look={look} />
      <ColourSection look={look} />
      <SparkleSection look={look} />
      <FrameSection look={look} />
      <MoodsSection look={look} />
      <FacesSection />
      {saving && <SaveLookDialog onClose={() => setSaving(false)} />}
    </div>
  );
}
