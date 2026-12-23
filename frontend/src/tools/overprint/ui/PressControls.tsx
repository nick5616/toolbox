/** Under the sheet: the print's tempo and key, its finish, and the drum pattern. */
import { useState } from "react";
import { KeyPicker, TempoField } from "@/blocks/arrangement";
import type { Print } from "../model";
import { useOverprint, type Session } from "../session";
import { FINISHES } from "./AngleRoom";
import s from "./Overprint.module.css";

export function PressControls({ print, session }: { print: Print; session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const styles = useOverprint((x) => x.menu?.styles) ?? [];
  const [style, setStyle] = useState("follow");
  const [swing, setSwing] = useState(0);
  const [human, setHuman] = useState(0.3);
  const [fills, setFills] = useState(true);
  const [take, setTake] = useState(Number(print.seed) || 1);
  const kit = doc.sounds.some((x) => x.kind === "one-shot" && x.hit && x.use !== "hand");
  const lay = (p: Partial<{ style: string; swing: number; humanise: number; fills: boolean; seed: number }>) =>
    void session.layDrums({ style, swing, humanise: human, fills, seed: take, ...p });
  const angle = useOverprint((x) => x.menu?.angles?.find((a) => a.id === print.angle)?.name);
  const cut = doc.groups.find((g) => g.tracks.some((t) => t.role === "drums")) ?? doc.groups[0];

  return (
    <div className={s.controlsBox}>
      <div className={s.controls}>
        <TempoField value={print.bpm} onChange={(v) => void session.retune(v)} />
        <button type="button" className={`${s.key} ${s.small}`} data-tip="Choose the tempo that stretches least" onClick={() => void session.retune(0)}>
          Fit
        </button>
        {print.key && <KeyPicker value={print.key} onChange={(k) => void session.setKey(k)} />}
        <label className={s.group}>
          <span className={s.dim}>Finish</span>
          <select className={`${s.field} ${s.select}`} value={print.finish} onChange={(e) => session.dial({ finish: e.target.value })}>
            {FINISHES.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={`${s.key} ${s.small}`} data-tip="Change the angle, Keep and keepsakes" onClick={() => useOverprint.setState({ room: "angle" })}>
          Angle: {angle ?? "Straight over"}
        </button>
      </div>
      <details className={s.pattern}>
        <summary>Drum pattern</summary>
        {!kit ? (
          <p className={s.hint}>
            A pattern is played with one-shots. Add kick, snare and hat samples in Songs, or{" "}
            <button type="button" className={`${s.key} ${s.small}`} disabled={!cut} onClick={() => cut && void session.cutHits(cut.id)}>
              cut some from {cut?.name ?? "a song"}
            </button>
          </p>
        ) : (
          <div className={s.controls}>
            <select
              className={`${s.field} ${s.select}`}
              aria-label="Pattern style"
              value={style}
              onChange={(e) => {
                setStyle(e.target.value);
                lay({ style: e.target.value });
              }}
            >
              {styles.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
              <option value="none">No pattern</option>
            </select>
            <label className={s.group}>
              <span className={s.dim}>Swing</span>
              <input type="range" min={0} max={1} step={0.1} value={swing} onChange={(e) => (setSwing(Number(e.target.value)), lay({ swing: Number(e.target.value) }))} />
            </label>
            <label className={s.group}>
              <span className={s.dim}>Loose</span>
              <input type="range" min={0} max={1} step={0.1} value={human} onChange={(e) => (setHuman(Number(e.target.value)), lay({ humanise: Number(e.target.value) }))} />
            </label>
            <label className={s.group}>
              <input type="checkbox" checked={fills} onChange={(e) => (setFills(e.target.checked), lay({ fills: e.target.checked }))} />
              Fills
            </label>
            <button type="button" className={`${s.key} ${s.small}`} onClick={() => (setTake(take + 1), lay({ seed: take + 1 }))}>
              Another take
            </button>
          </div>
        )}
        <p className={s.hint}>{styles.find((x) => x.id === style)?.line}</p>
      </details>
    </div>
  );
}
