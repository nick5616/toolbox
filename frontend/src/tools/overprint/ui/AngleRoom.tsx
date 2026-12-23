/** Choosing what a print is going to be: an angle, how much of each song survives, and how hard it's finished. */
import { useEffect } from "react";
import { inkHex, roleLabel, trackIndex } from "../model";
import { useOverprint, type Session } from "../session";
import { Emblem } from "./emblems";
import s from "./Overprint.module.css";

export const FINISHES = [
  { id: "clean", name: "Clean", line: "What you put in, kept under the ceiling." },
  { id: "club", name: "Club", line: "More bottom, more push, drums up." },
  { id: "hyperpop", name: "Hyperpop", line: "Faster, higher, brighter, crushed. On purpose." },
];

export function AngleRoom({ session }: { session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const menu = useOverprint((x) => x.menu);
  const listening = useOverprint((x) => x.listening.length > 0);
  useEffect(() => () => session.endAudition(), [session]);
  const tracks = trackIndex(doc);
  const chosen = menu?.angles?.find((a) => a.id === doc.angle) ?? menu?.angles?.[0];
  const keep = Math.round(doc.keep * 100);

  return (
    <div className={s.angleRoom}>
      <div className={s.angles} role="radiogroup" aria-label="Angle">
        {(menu?.angles ?? []).map((a) => (
          <button
            key={a.id || "plain"}
            type="button"
            role="radio"
            aria-checked={doc.angle === a.id}
            className={`${s.paper} ${s.angle}`}
            onClick={() => session.dial({ angle: a.id })}
          >
            <span className={s.emblem}>
              <Emblem angle={a.id} />
            </span>
            <b>{a.name}</b>
            <small>{a.promise}</small>
          </button>
        ))}
      </div>
      <aside className={`${s.paper} ${s.dials}`} aria-label="Dials">
        <h3 className={s.wood}>{chosen?.name}</h3>
        {/* records use every stem whole: Keep only rations the strange angles */}
        {doc.angle !== "" && (
        <label className={s.dial}>
          <span>
            Keep <b className={s.num}>{keep} %</b>
          </span>
          <input type="range" min={5} max={100} step={5} value={keep} onChange={(e) => session.dial({ keep: Number(e.target.value) / 100 })} />
          <small className={s.hint}>At most this much of each song is heard. {keep < 40 ? "The originals are never played through." : "Turned up this far, it starts to be the song again."}</small>
        </label>
        )}
        <div className={s.dial} role="radiogroup" aria-label="Finish">
          <span>Finish</span>
          <span className={s.row}>
            {FINISHES.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={doc.finish === f.id} aria-pressed={doc.finish === f.id} className={s.key} data-tip={f.line} onClick={() => session.dial({ finish: f.id })}>
                {f.name}
              </button>
            ))}
          </span>
          <small className={s.hint}>{FINISHES.find((f) => f.id === doc.finish)?.line}</small>
        </div>
        <label className={s.dial}>
          <span>Lends its shape</span>
          <select className={`${s.field} ${s.select}`} value={doc.hostId} onChange={(e) => session.dial({ hostId: e.target.value })}>
            <option value="">No song: the angle decides</option>
            {doc.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <div className={s.dial}>
          <span>Keepsakes</span>
          {!doc.keepsakes.length && <small className={s.hint}>None. On the press bed, choose a stretch and press “Keep this”: up to three are always heard.</small>}
          {doc.keepsakes.map((k) => (
            <span key={k.id} className={s.keepsake} style={{ ["--ink" as string]: inkHex(tracks.get(k.track)?.group.ink ?? "pink") }}>
              <span>
                {tracks.get(k.track)?.group.name} · {roleLabel(tracks.get(k.track)?.track.role ?? "")}, bar {Math.round(k.bar) + 1}, {k.bars}
              </span>
              <button type="button" className={`${s.key} ${s.small}`} aria-label={`Forget ${k.name}`} onClick={() => session.keep(k)}>
                ✕
              </button>
            </span>
          ))}
        </div>
        <button type="button" className={`${s.key} ${s.primary}`} disabled={listening || !doc.groups.length} onClick={() => void session.pull()}>
          Pull a print
        </button>
      </aside>
    </div>
  );
}
