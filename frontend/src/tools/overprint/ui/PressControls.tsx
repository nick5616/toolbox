/** Under the sheet: swing, the print's tempo and key, its finish, and the drum pattern. */
import { KeyPicker, TempoField } from "@/blocks/arrangement";
import type { Print } from "../model";
import { useOverprint, type Session } from "../session";
import s from "./Overprint.module.css";
import k from "./Sheet.module.css";

export const FINISHES = [
  { id: "clean", name: "Clean", line: "What you put in, kept under the ceiling." },
  { id: "club", name: "Club", line: "More bottom, more push, drums up." },
  { id: "hyperpop", name: "Hyperpop", line: "Faster, higher, brighter, crushed. On purpose." },
];

export function PressControls({ print, session }: { print: Print; session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const styles = useOverprint((x) => x.menu?.styles) ?? [];
  const kit = doc.sounds.some((x) => x.kind === "one-shot" && x.hit && x.use !== "hand");
  // the pattern's settings are the print's, so they are right after undo and reopening
  const drums = print.drums ?? { style: "follow", swing: 0, humanise: 0.3, fills: true, seed: Number(print.seed) || 1, room: 0.5, sections: [] };
  const lay = (p: Partial<typeof drums>) => void session.layDrums({ ...drums, ...p, swing: 0 });
  const cut = doc.groups.find((g) => g.tracks.some((t) => t.role === "drums")) ?? doc.groups[0];
  const swing = print.swing ?? 0;
  const grid = print.swingGrid === 8 ? 8 : 16;

  return (
    <div className={s.controlsBox}>
      <div className={k.swing} data-on={swing > 0}>
        <label>
          <b>Swing</b>
          <input type="range" min={0} max={1} step={0.05} value={swing} aria-label="Swing" onChange={(e) => session.setSwing(Number(e.target.value), grid)} />
          <span className={s.num}>{swing > 0 ? `${Math.round(swing * 100)}%` : "off"}</span>
        </label>
        <span className={k.seg} role="radiogroup" aria-label="Swing which notes">
          {([8, 16] as const).map((g) => (
            <button key={g} type="button" role="radio" aria-checked={grid === g} data-tip={g === 8 ? "Swing the eighth notes: a shuffle" : "Swing the sixteenth notes: a bounce"} onClick={() => session.setSwing(swing, g)}>
              {g}ths
            </button>
          ))}
        </span>
      </div>
      <div className={s.controls}>
        <TempoField value={print.bpm} onChange={(v) => void session.retune(v)} />
        <button type="button" className={`${s.key} ${s.small}`} data-tip="Choose the tempo that stretches least" onClick={() => void session.retune(0)}>
          Fit
        </button>
        {print.key && <KeyPicker value={print.key} onChange={(key) => void session.setKey(key)} />}
        <label className={s.group}>
          <span className={s.dim}>Finish</span>
          <select className={`${s.field} ${s.select}`} value={print.finish} data-tip={FINISHES.find((f) => f.id === print.finish)?.line} onChange={(e) => session.dial({ finish: e.target.value })}>
            {FINISHES.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <details className={s.pattern}>
        <summary>Drum pattern</summary>
        {!kit ? (
          <p className={s.hint}>
            Plays your own drum hits.{" "}
            <button type="button" className={`${s.key} ${s.small}`} disabled={!cut} onClick={() => cut && void session.cutHits(cut.id)}>
              Cut some from {cut?.name ?? "a song"}
            </button>
          </p>
        ) : (
          <div className={s.controls}>
            <select className={`${s.field} ${s.select}`} aria-label="Pattern style" value={drums.style} onChange={(e) => lay({ style: e.target.value })}>
              {styles.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
              <option value="none">No pattern</option>
            </select>
            <label className={s.group} data-tip="How often the pattern stops and thins out. All the way left it never does">
              <span className={s.dim}>Breaks</span>
              <input type="range" min={0} max={1} step={0.1} value={drums.room ?? 0} aria-valuetext={drums.room ? `${Math.round(drums.room * 100)}%` : "none"} onChange={(e) => lay({ room: Number(e.target.value) })} />
            </label>
            <label className={s.group}>
              <span className={s.dim}>Loose</span>
              <input type="range" min={0} max={1} step={0.1} value={drums.humanise} onChange={(e) => lay({ humanise: Number(e.target.value) })} />
            </label>
            <label className={s.group}>
              <input type="checkbox" checked={drums.fills} onChange={(e) => lay({ fills: e.target.checked })} />
              Fills
            </label>
            <button type="button" className={`${s.key} ${s.small}`} onClick={() => lay({ seed: Number(drums.seed) + 1 })}>
              Another take
            </button>
            <p className={s.hint}>
              {styles.find((x) => x.id === drums.style)?.line} One section, or several: press or drag along <b>Pattern</b> above the tracks.
            </p>
          </div>
        )}
      </details>
    </div>
  );
}
