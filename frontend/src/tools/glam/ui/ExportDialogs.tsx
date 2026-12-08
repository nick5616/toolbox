/**
 * The export dialogs behind Save ▾ (SPEC §7.5): Look grid…, Make it move…, Before / after… and Photo strip….
 * Each submits one `glam` job through `GlamService.Enqueue` with the options from `exports.ts`.
 */
import { useMemo, useState } from "react";
import { Modal, SegmentedControl, Slider, Switch, TextField } from "@/components";
import { COLLECTION_INFO, looksIn } from "@/glam/looks";
import type { GlamLook } from "@/glam/types";
import { submit } from "../actions";
import { effectiveOf } from "../doc";
import { compareOptions, gridOptions, moveOptions, stripOptions } from "../exports";
import { baseName, useGlam } from "../store";
import { Row } from "./controls";
import styles from "./glam.module.css";

export type DialogKind = "grid" | "move" | "compare" | "strip";

const CURRENT = "__current__";

function GridDialog({ onClose }: { onClose: () => void }) {
  const doc = useGlam((s) => s.docs[s.selected]);
  const selected = useGlam((s) => s.selected);
  const format = useGlam((s) => s.format);
  const mine = useGlam((s) => s.mine);
  const [picked, setPicked] = useState<string[]>([CURRENT]);
  const [cols, setCols] = useState("3");
  const [labels, setLabels] = useState(true);
  const [q, setQ] = useState("");
  const current = doc ? effectiveOf(doc)?.look : undefined;
  const groups = useMemo(
    () => [
      ...COLLECTION_INFO.map((c) => ({ id: c.id as string, label: c.label, looks: looksIn(c.id) })),
      { id: "mine", label: "Mine", looks: mine.map((m) => m.look) },
    ],
    [mine],
  );
  const lookOf = (id: string): GlamLook | undefined => (id === CURRENT ? current : groups.flatMap((g) => g.looks).find((l) => l.id === id));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 16 ? p : [...p, id]));
  const chosen = picked.map(lookOf).filter((l): l is GlamLook => !!l);
  const ok = chosen.length >= 4 && chosen.length <= 16;
  const needle = q.trim().toLowerCase();
  return (
    <Modal
      wide
      title="Look grid"
      confirmLabel="Make the grid"
      confirmDisabled={!ok}
      onClose={onClose}
      onConfirm={() => {
        const opts = doc ? gridOptions(doc, format, { looks: chosen, cols: Number(cols), labels }) : null;
        if (!opts) return;
        void submit([selected], opts, "Look grid").then((done) => done && onClose());
      }}
    >
      <div className={styles.dialogBody}>
        <p className={styles.hint}>One photo in 4 to 16 looks, as one picture. {chosen.length} chosen.</p>
        <Row label="Columns">
          <SegmentedControl size="sm" aria-label="Columns" value={cols} onChange={setCols} options={[{ value: "2", label: "2" }, { value: "3", label: "3" }, { value: "4", label: "4" }]} />
        </Row>
        <Row label="Names">
          <Switch aria-label="Names under each tile" checked={labels} onChange={setLabels} label="Under each tile" />
        </Row>
        <TextField size="sm" aria-label="Find a look" placeholder="Find a look" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className={styles.checkList} role="group" aria-label="Looks in the grid">
          {current && (
            <label className={styles.checkItem}>
              <input type="checkbox" checked={picked.includes(CURRENT)} onChange={() => toggle(CURRENT)} />
              The look on this photo now
            </label>
          )}
          {groups.map((g) => {
            const list = g.looks.filter((l) => !needle || l.name.toLowerCase().includes(needle));
            if (list.length === 0) return null;
            return (
              <div key={g.id}>
                <div className={styles.checkGroup}>{g.label}</div>
                {list.map((l) => (
                  <label key={l.id} className={styles.checkItem}>
                    <input type="checkbox" checked={picked.includes(l.id)} onChange={() => toggle(l.id)} />
                    {l.name}
                  </label>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}

function MoveDialog({ onClose }: { onClose: () => void }) {
  const doc = useGlam((s) => s.docs[s.selected]);
  const selected = useGlam((s) => s.selected);
  const format = useGlam((s) => s.format);
  const [seconds, setSeconds] = useState(5);
  const [gif, setGif] = useState(true);
  return (
    <Modal
      title="Make it move"
      confirmLabel="Make it move"
      onClose={onClose}
      onConfirm={() => {
        const opts = doc ? moveOptions(doc, format, seconds, gif) : null;
        if (!opts) return;
        void submit([selected], opts, "Moving photo").then((done) => done && onClose());
      }}
    >
      <div className={styles.dialogBody}>
        <p className={styles.hint}>A short seamless loop where sparkles, stickers and jelly wobble move. Saved as a video.</p>
        <Row label="Length">
          <Slider aria-label="Seconds" value={seconds} min={2} max={10} step={1} onChange={setSeconds} format={(v) => `${v} s`} />
        </Row>
        <Row label="Also a GIF">
          <Switch aria-label="Also make a GIF" checked={gif} onChange={setGif} />
        </Row>
      </div>
    </Modal>
  );
}

function CompareDialog({ onClose }: { onClose: () => void }) {
  const doc = useGlam((s) => s.docs[s.selected]);
  const selected = useGlam((s) => s.selected);
  const format = useGlam((s) => s.format);
  const [layout, setLayout] = useState<"side" | "split">("side");
  return (
    <Modal
      title="Before / after"
      confirmLabel="Make it"
      onClose={onClose}
      onConfirm={() => {
        const opts = doc ? compareOptions(doc, format, layout) : null;
        if (!opts) return;
        void submit([selected], opts, "Before / after").then((done) => done && onClose());
      }}
    >
      <div className={styles.dialogBody}>
        <SegmentedControl
          aria-label="Layout"
          value={layout}
          onChange={setLayout}
          options={[
            { value: "side", label: "Side by side" },
            { value: "split", label: "Diagonal split" },
          ]}
        />
      </div>
    </Modal>
  );
}

function StripDialog({ onClose }: { onClose: () => void }) {
  const photos = useGlam((s) => s.photos);
  const selected = useGlam((s) => s.selected);
  const doc = useGlam((s) => s.docs[s.selected]);
  const format = useGlam((s) => s.format);
  const [picked, setPicked] = useState<string[]>([selected]);
  const [text, setText] = useState("{date}");
  const toggle = (p: string) => setPicked((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : cur.length >= 4 ? cur : [...cur, p]));
  const ok = picked.length >= 2 && picked.length <= 4;
  return (
    <Modal
      title="Photo strip"
      confirmLabel="Make the strip"
      confirmDisabled={!ok}
      onClose={onClose}
      onConfirm={() => {
        const opts = doc ? stripOptions(doc, format, text) : null;
        if (!opts) return;
        void submit(picked, opts, "Photo strip").then((done) => done && onClose());
      }}
    >
      <div className={styles.dialogBody}>
        <p className={styles.hint}>2 to 4 photos in one 2 × 6 inch strip. All of them wear the look on the photo you're on. {picked.length} chosen.</p>
        <div className={styles.checkList} role="group" aria-label="Photos in the strip">
          {photos.map((p) => (
            <label key={p} className={styles.checkItem}>
              <input type="checkbox" checked={picked.includes(p)} onChange={() => toggle(p)} />
              {baseName(p)}
            </label>
          ))}
        </div>
        <Row label="Text" tip="At the bottom of the strip. {date} becomes the photo's date.">
          <TextField size="sm" aria-label="Strip text" maxLength={40} value={text} onChange={(e) => setText(e.target.value)} />
        </Row>
      </div>
    </Modal>
  );
}

export function ExportDialog({ kind, onClose }: { kind: DialogKind; onClose: () => void }) {
  if (kind === "grid") return <GridDialog onClose={onClose} />;
  if (kind === "move") return <MoveDialog onClose={onClose} />;
  if (kind === "compare") return <CompareDialog onClose={onClose} />;
  return <StripDialog onClose={onClose} />;
}
