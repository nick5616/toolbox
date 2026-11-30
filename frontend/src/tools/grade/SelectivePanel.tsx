/**
 * Rail ▸ Selective (docs/specs/selective-color.md): up to three selections of the open picture, each with its own
 * colour on top of the look. Click "Select" and click the picture: Object finds the thing under the click (SAM),
 * Colour takes every colour like the one clicked. Shift-click grows the last object, Alt-click takes away.
 * Each selection keeps its original colour (or the pixels as shot) and can get a pop of saturation, brightness,
 * warmth or a new hue; edge softness and "only its own colour" tidy it.
 */
import { useEffect } from "react";
import { Banner, Button, IconButton, SegmentedControl, Slider, Spinner, Switch, TextField } from "@/components";
import { MAX_SPOTS, spotActive, type Spot, type SpotKeep } from "@/grade/spots";
import { installForMap } from "./actions";
import { useGrade, type SpotTool } from "./store";
import styles from "./Grade.module.css";

const KEEP_OPTIONS = [
  { value: "color", label: "Original colour", tip: "The look's light and shade with the picture's own colour" },
  { value: "shot", label: "As shot", tip: "The picture exactly as it was, untouched by the look" },
  { value: "", label: "The look", tip: "The look as it is; use the sliders below to change this part" },
] as const;

const pct = (v: number) => `${Math.round(v * 100)}`;
const signed = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}`;

/** One line about a selection: how many clicks, and what it does. */
export function spotSummary(s: Spot): string {
  const n = s.pieces.length;
  if (n === 0) return "Nothing selected yet";
  const parts = [`${n} ${n === 1 ? "click" : "clicks"}`];
  if (s.keep === "color") parts.push("original colour");
  else if (s.keep === "shot") parts.push("as shot");
  if (s.pop > 0.001) parts.push(`pop ${pct(s.pop)}`);
  if (!s.on) parts.push("off");
  return parts.join(" · ");
}

function SpotRow({ spot, index, active }: { spot: Spot; index: number; active: boolean }) {
  const st = useGrade.getState;
  return (
    <li className={styles.spotRow} data-active={active || undefined} data-testid={`spot-${index}`}>
      <button type="button" className={styles.spotPick} aria-pressed={active} data-tip={`Work on “${spot.name}”`} onClick={() => st().setSpotActive(index)}>
        <span className={styles.spotDot} data-slot={index} aria-hidden />
        <span className={styles.spotName}>{spot.name}</span>
        <span className={styles.stopsNote}>{spotSummary(spot)}</span>
      </button>
      <Switch checked={spot.on} onChange={(on) => st().patchSpot(index, { on })} aria-label={`${spot.name} on`} tip="Turn this selection's colour on or off" />
    </li>
  );
}

function Treatments({ spot, index }: { spot: Spot; index: number }) {
  const patch = (p: Partial<Spot>) => useGrade.getState().patchSpot(index, p);
  const limitHex = spot.limit.hex || spot.limit.auto;
  return (
    <div className={styles.spotTreat}>
      <label className={styles.param}>
        <span className={styles.paramLabel}>Name</span>
        <TextField size="sm" value={spot.name} maxLength={40} aria-label="Selection name" onChange={(e) => patch({ name: e.currentTarget.value })} />
      </label>
      <div className={styles.param}>
        <span className={styles.paramLabel}>Colour</span>
        <SegmentedControl<SpotKeep> size="sm" value={spot.keep} onChange={(keep) => patch({ keep })} options={KEEP_OPTIONS.map((o) => ({ ...o }))} aria-label="What this selection keeps" fullWidth />
      </div>
      <label className={styles.param}>
        <span className={styles.paramLabel}>Pop</span>
        <Slider value={spot.pop} min={0} max={1} step={0.01} onChange={(pop) => patch({ pop })} aria-label="Pop" data-tip="More saturation and vibrance, keeping the hue" format={pct} />
      </label>
      <label className={styles.param}>
        <span className={styles.paramLabel}>Brightness</span>
        <Slider value={spot.bright} min={-1} max={1} step={0.01} onChange={(bright) => patch({ bright })} aria-label="Brightness" data-tip="Up to one stop lighter or darker" format={signed} />
      </label>
      <label className={styles.param}>
        <span className={styles.paramLabel}>Warmth</span>
        <Slider value={spot.warm} min={-1} max={1} step={0.01} onChange={(warm) => patch({ warm })} aria-label="Warmth" data-tip="Cooler to the left, warmer to the right" format={signed} />
      </label>
      <label className={styles.param}>
        <span className={styles.paramLabel}>Hue</span>
        <Slider value={spot.hue} min={-180} max={180} step={1} onChange={(hue) => patch({ hue })} aria-label="Hue" data-tip="Turns the colour round the colour wheel" format={(v) => `${Math.round(v)}°`} />
      </label>
      <label className={styles.param}>
        <span className={styles.paramLabel}>Soft edge</span>
        <Slider value={spot.soft} min={0} max={1} step={0.01} onChange={(soft) => patch({ soft })} aria-label="Edge softness" data-tip="How softly the selection blends into the rest" format={pct} />
      </label>
      <div className={styles.param}>
        <span className={styles.paramLabel}>Own colour</span>
        <div className={styles.spotLimit}>
          <Switch
            checked={spot.limit.on}
            onChange={(on) => patch({ limit: { ...spot.limit, on } })}
            label="Only its own colour"
            tip="Keep only the parts of the selection that are the selection's main colour (trims skin around a nail, say)"
          />
          {spot.limit.on && limitHex && <span className={styles.swatch} style={{ background: limitHex }} data-tip={`Keeping colours near ${limitHex}`} aria-hidden />}
        </div>
      </div>
      {spot.limit.on && (
        <label className={styles.param}>
          <span className={styles.paramLabel}>How close</span>
          <Slider value={spot.limit.tol} min={0} max={1} step={0.01} onChange={(tol) => patch({ limit: { ...spot.limit, tol } })} aria-label="How close a colour must be" format={pct} />
        </label>
      )}
    </div>
  );
}

function Pieces({ spot, index }: { spot: Spot; index: number }) {
  if (spot.pieces.length === 0) return null;
  return (
    <ul className={styles.spotPieces} aria-label="Clicks in this selection">
      {spot.pieces.map((p, k) => (
        <li key={p.id} className={styles.spotPiece}>
          {p.kind === "color" ? <span className={styles.swatch} style={{ background: p.hex || "transparent" }} aria-hidden /> : <span className={styles.spotPieceIcon} aria-hidden>◎</span>}
          <span className={styles.spotPieceText}>
            {p.minus ? "Take away " : ""}
            {p.kind === "object" ? `Object${p.points.length > 1 ? ` (${p.points.length} clicks)` : ""}` : `Colour${p.connected ? ", touching" : ", everywhere"}`}
            {p.kind === "object" && !p.mask ? " · finding…" : ""}
          </span>
          <IconButton label={`Remove click ${k + 1}`} icon="x" size="sm" onClick={() => useGrade.getState().removePiece(index, p.id)} />
        </li>
      ))}
    </ul>
  );
}

export function SelectivePanel() {
  const selected = useGrade((s) => s.selected);
  const video = useGrade((s) => s.src?.info.kind === "video");
  const spots = useGrade((s) => s.spots.spots);
  const activeIndex = useGrade((s) => s.spotActive);
  const selecting = useGrade((s) => s.selecting);
  const tool = useGrade((s) => s.spotTool);
  const tol = useGrade((s) => s.spotTol);
  const connected = useGrade((s) => s.spotConnected);
  const busy = useGrade((s) => s.spotsBusy);
  const error = useGrade((s) => s.spotsError);
  const missing = useGrade((s) => s.selectMissing);
  const st = useGrade.getState;
  const active = spots[activeIndex];
  // Closing the panel ends selecting (the picture takes clicks again for compare and the rest).
  useEffect(() => () => useGrade.getState().setSelecting(false), []);

  if (!selected) return <p className={`${styles.panel} ${styles.note}`}>Open a picture first.</p>;
  if (video) {
    return (
      <div className={styles.panel}>
        <p className={styles.note}>Selections work on pictures. For a video, use a step's Subject or People region in the Look panel.</p>
      </div>
    );
  }
  return (
    <div className={styles.panel} data-testid="selective-panel">
      <p className={styles.note}>Click parts of the picture to give them their own colour on top of the look: nails in their real red on black and white, say.</p>
      {spots.length > 0 && (
        <ul className={styles.spotList} aria-label="Selections">
          {spots.map((s, i) => (
            <SpotRow key={s.id} spot={s} index={i} active={i === activeIndex} />
          ))}
        </ul>
      )}
      <div className={styles.actions}>
        <Button
          size="sm"
          variant={spots.length === 0 ? "primary" : "secondary"}
          icon="plus"
          aria-disabled={spots.length >= MAX_SPOTS || undefined}
          data-tip={spots.length >= MAX_SPOTS ? `A picture has up to ${MAX_SPOTS} selections` : "Start a new selection and click the picture"}
          onClick={() => spots.length < MAX_SPOTS && st().addSpot()}
        >
          New selection
        </Button>
        {busy && (
          <span className={styles.stopsNote} role="status">
            <Spinner size={12} /> Working…
          </span>
        )}
      </div>
      {active && (
        <section className={styles.spotEdit} aria-label={`Selection “${active.name}”`}>
          <div className={styles.actions}>
            <Button
              size="sm"
              variant={selecting ? "primary" : "secondary"}
              icon="mouse-pointer-click"
              kbd="Esc"
              aria-pressed={selecting}
              data-testid="spot-select"
              data-tip={selecting ? "Stop clicking the picture" : "Click the picture to add to this selection"}
              onClick={() => st().setSelecting(!selecting)}
            >
              {selecting ? "Selecting" : "Select"}
            </Button>
            <SegmentedControl<SpotTool>
              size="sm"
              value={tool}
              onChange={(t) => st().setSpotTool(t)}
              aria-label="How a click selects"
              options={[
                { value: "object", label: "Object", tip: missing ? "Install the object model first (Color tool pack)" : "Selects the thing you click", disabled: !!missing },
                { value: "color", label: "Colour", tip: "Selects colours like the one you click" },
              ]}
            />
            <span style={{ flex: 1 }} />
            <IconButton label="Undo the last click" icon="undo-2" size="sm" kbd="Mod+Z" aria-disabled={active.pieces.length === 0 || undefined} onClick={() => st().undoPiece()} />
            <IconButton label={`Delete “${active.name}”`} icon="trash-2" size="sm" variant="danger" onClick={() => st().removeSpot(activeIndex)} />
          </div>
          <p className={styles.stopsNote}>
            {tool === "object" ? "Click to add an object · Shift-click to grow the last one · Alt-click to take part of it away" : "Click a colour to add it · Alt-click to take a colour away"}
          </p>
          {tool === "color" && (
            <>
              <label className={styles.param}>
                <span className={styles.paramLabel}>How close</span>
                <Slider value={tol} min={0} max={1} step={0.01} onChange={(v) => st().setSpotTol(v)} aria-label="How close a colour must be to the one clicked" format={pct} />
              </label>
              <Switch checked={connected} onChange={(v) => st().setSpotConnected(v)} label="Only where it touches the click" tip="Off: every part of the picture with that colour" />
            </>
          )}
          {missing && tool === "color" && (
            <Banner tone="info" title="Object selection isn't installed">
              <span>Click-to-select objects needs a small model (SAM 2.1 tiny).</span>{" "}
              <Button size="sm" variant="secondary" onClick={() => void installForMap(missing)}>
                Install
              </Button>
            </Banner>
          )}
          {error && (
            <Banner tone="danger" title="Couldn't make that selection">
              {error}
            </Banner>
          )}
          <Pieces spot={active} index={activeIndex} />
          <Treatments spot={active} index={activeIndex} />
          {!spotActive(active) && active.pieces.length > 0 && <p className={styles.stopsNote}>This selection changes nothing yet: pick a Colour or move a slider.</p>}
        </section>
      )}
    </div>
  );
}
