import { inkHex, type Group } from "../model";
import { seatOf, SEATS } from "../sections";
import { useOverprint, type Session } from "../session";
import { useCovers } from "@/lib/covers";
import { coverOf } from "./usePressPrint";
import s from "./Bed.module.css";

/** The song over its lanes: bring its parts in, and pin what every new print must use. */
export function SongHead({ group, session, folded, onFold }: { group: Group; session: Session; folded: boolean; onFold(): void }) {
  const thinking = useOverprint((x) => x.thinking === `song:${group.id}`);
  const parts = SEATS.filter((p) => group.tracks.some((t) => seatOf(t.role) === p.id));
  const cover = useCovers((x) => coverOf(group, x.by));
  const pinned = parts.length > 0 && parts.every((p) => group.must.includes(p.id));
  return (
    <div className={s.songHead} style={{ ["--ink" as string]: inkHex(group.ink) }}>
      {cover && <img src={cover} alt="" />}
      <button type="button" className={s.fold} aria-expanded={!folded} title={`${group.name}: ${folded ? "open" : "fold away"}`} onClick={onFold}>
        {folded ? "▸" : "▾"} <b>{group.name}</b>
      </button>
      <button type="button" className={s.more2} disabled={thinking} title="Gives this song more room, from what the print hasn’t used of it" onClick={() => void session.moreOf(group.id)}>
        + More of this song
      </button>
      <span>
        {thinking ? "Bringing it in…" : "Bring in the"}
        {parts.map((p) => (
          <button key={p.id} type="button" className={s.tool} disabled={thinking} aria-label={`Bring in the ${p.label.toLowerCase()} of ${group.name}`} onClick={() => void session.bringSong(group.id, [p.id])}>
            {p.label.toLowerCase()}
          </button>
        ))}
      </span>
      <button type="button" className={s.pin} aria-pressed={pinned} title="Every new print has to use this song" onClick={() => session.editGroup(group.id, { must: pinned ? [] : parts.map((p) => p.id) })}>
        {pinned ? "📌 Always used" : "Always use"}
      </button>
    </div>
  );
}
