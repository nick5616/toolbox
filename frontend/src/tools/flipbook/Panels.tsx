/**
 * The panels under the Desk: Inks, Paper, Layers, Onion, Stamps and Settings,
 * each a popover from a button on the panel bar. (Export is F5's sheet.)
 */
import { useEffect, useRef, useState } from "react";
import { PALETTES, type Palette } from "@/flipbook/palettes";
import { PAPERS } from "@/flipbook/papers";
import { SPEED_STEPS, type FlipView, type LayerId } from "@/flipbook/types";
import { applyPalette, clearLayer, setFps, setFramePaper, setInkColor, setLayerProps, setLoop, setPaper, setShown, setView } from "./actions";
import { engine } from "./engine";
import { useFlipbook, type PanelId } from "./store";
import { useStamps } from "./stamps";
import { Button, Popover, Slider, Swatch, Tray } from "./ui";
import { Confirm } from "./ui/Confirm";
import styles from "./panels.module.css";

const NAMES: Record<Exclude<PanelId, "">, { title: string; icon?: string; glyph?: "onion"; tip: string }> = {
  inks: { title: "Inks", icon: "palette", tip: "Inks: palettes, colours and how many show" },
  paper: { title: "Paper", icon: "file", tip: "Paper colour for the flipbook and for this frame" },
  layers: { title: "Layers", icon: "layers", tip: "Layers: names, show, lock and clear" },
  onion: { title: "Onion skin", glyph: "onion", tip: "Onion skin and tracing guide" },
  stamps: { title: "Stamps", icon: "sticker", tip: "Stamps: built-in and yours" },
  settings: { title: "Settings", icon: "settings-2", tip: "Speed, loop and how new frames start" },
};

function InksPanel() {
  const inks = useFlipbook((s) => s.doc?.inks ?? []);
  const shown = useFlipbook((s) => s.doc?.shown ?? 8);
  const [ask, setAsk] = useState<Palette | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const editing = useRef(0);
  return (
    <div className={styles.stack}>
      <p className={styles.note}>Changing an ink recolours it on every frame.</p>
      <div className={styles.swatches}>
        {inks.slice(0, shown).map((c, i) => (
          <Swatch
            key={i}
            color={c}
            small
            tip={`Ink ${i + 1} (${c}): click to change its colour`}
            onClick={() => {
              editing.current = i + 1;
              if (picker.current) {
                picker.current.value = c;
                picker.current.click();
              }
            }}
          />
        ))}
        <input ref={picker} type="color" className={styles.hidden} aria-label="Ink colour" tabIndex={-1} onChange={(e) => setInkColor(editing.current, e.target.value)} />
      </div>
      <div className={styles.row}>
        <Button tip="Show 8 inks" pressed={shown === 8} onClick={() => setShown(8)}>
          8 inks
        </Button>
        <Button tip="Show all 16 inks" pressed={shown === 16} onClick={() => setShown(16)}>
          16 inks
        </Button>
      </div>
      <h4 className={styles.h}>Palettes</h4>
      <div className={styles.list}>
        {PALETTES.map((p) => (
          <Button key={p.id} tip={`Replace the inks with ${p.name} (you can undo it)`} onClick={() => setAsk(p)} className={styles.palette}>
            <span className={styles.strip} aria-hidden="true">
              {p.inks.slice(0, 8).map((c, i) => (
                <i key={i} style={{ background: c }} />
              ))}
            </span>
            {p.name}
          </Button>
        ))}
      </div>
      {ask ? (
        <Confirm
          title={`Replace your inks with ${ask.name}?`}
          body="Every frame takes the new colours. You can undo it."
          confirmLabel="Replace inks"
          onConfirm={() => {
            applyPalette(ask);
            setAsk(null);
          }}
          onCancel={() => setAsk(null)}
        />
      ) : null}
    </div>
  );
}

function PaperPanel() {
  const paper = useFlipbook((s) => s.doc?.paper ?? "#ffffff");
  const framePaper = useFlipbook((s) => s.doc?.frames[s.frameIndex]?.paper ?? "");
  return (
    <div className={styles.stack}>
      <h4 className={styles.h}>Flipbook paper</h4>
      <div className={styles.swatches}>
        {PAPERS.map((p) => (
          <Swatch key={p.id} color={p.color} small tip={`${p.name} paper`} selected={paper.toLowerCase() === p.color} onClick={() => setPaper(p.color)} />
        ))}
        <label className={styles.custom} data-tip="Any colour">
          <span>Any colour</span>
          <input type="color" aria-label="Paper colour" value={paper} onChange={(e) => setPaper(e.target.value)} />
        </label>
      </div>
      <h4 className={styles.h}>This frame only</h4>
      <div className={styles.swatches}>
        {PAPERS.map((p) => (
          <Swatch key={p.id} color={p.color} small tip={`${p.name} for this frame`} selected={framePaper.toLowerCase() === p.color} onClick={() => void setFramePaper(p.color)} />
        ))}
        <Button tip="Go back to the flipbook's paper on the selected frames" disabled={!framePaper} reason="This frame uses the flipbook's paper" onClick={() => void setFramePaper("")}>
          Use flipbook paper
        </Button>
      </div>
    </div>
  );
}

function LayersPanel() {
  const layers = useFlipbook((s) => s.doc?.layers ?? []);
  const current = useFlipbook((s) => s.view.layer);
  const [ask, setAsk] = useState<LayerId | null>(null);
  return (
    <div className={styles.stack}>
      {[...layers].reverse().map((l) => (
        <div key={l.id} className={styles.layer}>
          <Button tip={`Draw on ${l.name}`} role="radio" aria-checked={current === l.id} pressed={current === l.id} onClick={() => setView({ layer: l.id })}>
            Draw
          </Button>
          <input className={styles.name} aria-label={`Name of the ${l.id === "a" ? "top" : l.id === "b" ? "middle" : "bottom"} layer`} data-tip="Rename this layer" value={l.name} maxLength={24} onChange={(e) => setLayerProps(l.id, { name: e.target.value })} />
          <Button icon={l.hidden ? "eye-off" : "eye"} tip={l.hidden ? `Show ${l.name}` : `Hide ${l.name}`} pressed={l.hidden} onClick={() => setLayerProps(l.id, { hidden: !l.hidden })} />
          <Button icon={l.locked ? "lock" : "lock-open"} tip={l.locked ? `Unlock ${l.name}` : `Lock ${l.name}`} pressed={l.locked} onClick={() => setLayerProps(l.id, { locked: !l.locked })} />
          <Button tip={`Clear ${l.name} on this frame`} icon="eraser" onClick={() => void clearLayer(l.id, "frame")} />
          <Button tip={`Clear ${l.name} on all frames`} icon="trash-2" variant="danger" onClick={() => setAsk(l.id)} />
        </div>
      ))}
      {ask ? (
        <Confirm
          title="Clear this layer on all frames?"
          body="Every drawing on this layer, on every frame, is erased. You can undo it."
          confirmLabel="Clear on all frames"
          danger
          onConfirm={() => {
            void clearLayer(ask, "all");
            setAsk(null);
          }}
          onCancel={() => setAsk(null)}
        />
      ) : null}
    </div>
  );
}

function OnionPanel() {
  const onion = useFlipbook((s) => s.view.onion);
  const guide = useFlipbook((s) => s.view.guideOpacity);
  const on = useFlipbook((s) => s.onionOn);
  const set = (p: Partial<FlipView["onion"]>) => setView({ onion: { ...onion, ...p } });
  return (
    <div className={styles.stack}>
      <Button tip="Show onion skin on the Desk" kbd="O" pressed={on} onClick={() => useFlipbook.getState().patch({ onionOn: !on })}>
        Onion skin {on ? "on" : "off"}
      </Button>
      <Slider label="Frames before" value={onion.before} min={0} max={3} onChange={(v) => set({ before: v as 0 | 1 | 2 | 3 })} tip="Up to 3 earlier frames, tinted warm" />
      <Slider label="Frames after" value={onion.after} min={0} max={2} onChange={(v) => set({ after: v as 0 | 1 | 2 })} tip="Up to 2 later frames, tinted cool" />
      <Slider label="Opacity" value={Math.round(onion.opacity * 100)} min={5} max={100} onChange={(v) => set({ opacity: v / 100 })} format={(v) => `${v}%`} />
      <div className={styles.row}>
        <Button tip="Tint earlier frames warm and later ones cool" pressed={onion.tint} onClick={() => set({ tint: !onion.tint })}>
          Tint
        </Button>
        <Button tip="Include photos in the ghost frames" pressed={onion.photos} onClick={() => set({ photos: !onion.photos })}>
          Include photos
        </Button>
      </div>
      <Slider label="Tracing guide" value={Math.round(guide * 100)} min={0} max={100} onChange={(v) => setView({ guideOpacity: v / 100 })} format={(v) => `${v}%`} tip="How strongly a frame's tracing guide shows on the Desk" />
    </div>
  );
}

function StampsPanel() {
  const user = useStamps((s) => s.user);
  const current = useFlipbook((s) => s.stampId);
  useEffect(() => void useStamps.getState().load(), []);
  const pick = (id: string) => {
    useFlipbook.getState().patch({ stampId: id });
    setView({ tool: "stamp" });
  };
  const grid = (list: readonly { id: string; name: string; bmp: { w: number; h: number; data: Uint8Array }; user?: boolean }[]) =>
    list.map((s) => (
      <div key={s.id} className={styles.stampCell}>
        <button type="button" className={styles.stamp} aria-label={`${s.name} stamp`} aria-pressed={current === s.id} data-tip={s.name} onClick={() => pick(s.id)}>
          <StampThumb bmp={s.bmp} />
        </button>
        {s.user ? <Button icon="x" tip={`Delete the ${s.name} stamp`} variant="ghost" onClick={() => void useStamps.getState().remove(s.id)} /> : null}
      </div>
    ));
  return (
    <div className={styles.stack}>
      <div className={styles.stamps}>{grid(engine.BUILTIN_STAMPS)}</div>
      <h4 className={styles.h}>Your stamps</h4>
      {user.length ? <div className={styles.stamps}>{grid(user)}</div> : <p className={styles.note}>Select something on the Desk, then choose Make stamp.</p>}
    </div>
  );
}

function StampThumb({ bmp }: { bmp: { w: number; h: number; data: Uint8Array } }) {
  const cells: { x: number; y: number; v: number }[] = [];
  for (let y = 0; y < bmp.h; y++) for (let x = 0; x < bmp.w; x++) if (bmp.data[y * bmp.w + x]) cells.push({ x, y, v: bmp.data[y * bmp.w + x] as number });
  const inks = useFlipbook.getState().doc?.inks ?? [];
  return (
    <svg viewBox={`0 0 ${bmp.w} ${bmp.h}`} width={32} height={32} shapeRendering="crispEdges" aria-hidden="true">
      {cells.map((c) => (
        <rect key={`${c.x},${c.y}`} x={c.x} y={c.y} width="1" height="1" fill={c.v === 1 && !inks[0] ? "currentColor" : (inks[c.v - 1] ?? "currentColor")} />
      ))}
    </svg>
  );
}

function SettingsPanel() {
  const doc = useFlipbook((s) => s.doc);
  const view = useFlipbook((s) => s.view);
  if (!doc) return null;
  return (
    <div className={styles.stack}>
      <label className={styles.field}>
        <span>Speed</span>
        <select value={doc.fps} aria-label="Speed in frames per second" onChange={(e) => setFps(Number(e.target.value))}>
          {SPEED_STEPS.map((f) => (
            <option key={f} value={f}>
              {f} frames per second
            </option>
          ))}
        </select>
      </label>
      <Button tip="Play again from the start when it ends" pressed={doc.loop} onClick={() => setLoop(!doc.loop)}>
        Loop
      </Button>
      <label className={styles.field}>
        <span>New frames start as</span>
        <select value={view.newFrame} aria-label="New frames start as" onChange={(e) => setView({ newFrame: e.target.value as FlipView["newFrame"] })}>
          <option value="blank">Blank</option>
          <option value="copy">Copy of this frame</option>
          <option value="copy-top">Copy of the Top layer only</option>
        </select>
      </label>
      <p className={styles.note}>
        Size {doc.width} × {doc.height} (fixed when the flipbook was made). {doc.frames.length} frame{doc.frames.length === 1 ? "" : "s"}.
      </p>
    </div>
  );
}

const BODY: Record<Exclude<PanelId, "">, () => React.JSX.Element | null> = {
  inks: InksPanel,
  paper: PaperPanel,
  layers: LayersPanel,
  onion: OnionPanel,
  stamps: StampsPanel,
  settings: SettingsPanel,
};
const WIDTH: Record<Exclude<PanelId, "">, number> = { inks: 280, paper: 300, layers: 380, onion: 280, stamps: 260, settings: 280 };

/** The bar of panel buttons; the open panel is a popover anchored to its button. */
export function PanelBar({ compact }: { compact?: boolean }) {
  const panel = useFlipbook((s) => s.panel);
  const patch = useFlipbook.getState().patch;
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const ids = Object.keys(NAMES) as Exclude<PanelId, "">[];
  const Body = panel ? BODY[panel] : null;
  return (
    <>
    <Tray label="Panels" className={compact ? styles.barCompact : styles.bar}>
      {ids.map((id) => {
        const n = NAMES[id];
        return (
          <Button
            key={id}
            {...(n.glyph ? { glyph: n.glyph } : n.icon ? { icon: n.icon } : {})}
            tip={n.tip}
            pressed={panel === id}
            aria-haspopup="dialog"
            onClick={(e) => {
              setAnchor(e.currentTarget);
              patch({ panel: panel === id ? "" : id });
            }}
          />
        );
      })}
    </Tray>
      {Body && panel ? (
        <Popover open title={NAMES[panel].title} anchor={anchor} onClose={() => patch({ panel: "" })} width={WIDTH[panel]} maxHeight={460}>
          <Body />
        </Popover>
      ) : null}
    </>
  );
}
