/** Favourite moments: stretches she saved. New prints are built around them. */
import { ShowInFolder } from "@/blocks/show-in-folder";
import { useLabels } from "@/lib/trackLabels";
import { songName } from "@/lib/songName";
import { barMs, inkHex, roleLabel, trackIndex } from "../model";
import { openPrint, useOverprint, type Session } from "../session";
import { HearButton } from "./HearButton";
import s from "./Overprint.module.css";

export function Moments({ session }: { session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const tracks = trackIndex(doc);
  const print = openPrint(doc);
  const names = useLabels((x) => x.by);
  return (
    <section className={`${s.paper} ${s.loose}`} aria-label="Favourite moments">
      <h3 className={s.wood}>Favourite moments</h3>
      <p className={s.hint}>Save a moment you love. New prints are built around it.</p>
      {!doc.keepsakes.length && <p className={s.hint}>None yet: on Press, choose a stretch of a recording and press its star.</p>}
      {doc.keepsakes.map((k) => {
        const at = tracks.get(k.track);
        if (!at) return null;
        const from = (barMs(at.group.grid, k.bar) + at.track.offsetMs) / 1000;
        const sec = (barMs(at.group.grid, k.bar + k.bars) + at.track.offsetMs) / 1000 - from;
        const part = names[at.track.path] || songName(at.track.path).part || roleLabel(at.track.role);
        return (
          <div key={k.id} className={s.moment} style={{ ["--ink" as string]: inkHex(at.group.ink) }}>
            <HearButton path={at.track.path} from={from} sec={sec} what={k.name} />
            <ShowInFolder path={at.track.path} />
            <input className={s.momentName} aria-label="Name of this moment" value={k.name} onChange={(e) => session.renameKeepsake(k.id, e.target.value)} />
            <span className={s.dim}>
              {part}, {at.group.name} · {Math.round(k.bars)} bars from bar {Math.round(k.bar) + 1}
            </span>
            <button type="button" className={`${s.key} ${s.small}`} disabled={!print} data-tip={print ? "At the playhead" : "Make a print first"} onClick={() => session.layFragment(k)}>
              Put on the track
            </button>
            <button type="button" className={`${s.key} ${s.small}`} aria-label={`Remove ${k.name}`} onClick={() => session.keep(k)}>
              ✕
            </button>
          </div>
        );
      })}
    </section>
  );
}
