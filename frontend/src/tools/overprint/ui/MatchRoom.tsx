/**
 * Find a match: pick a song and the Library is ranked by what it has in common
 * with it. Songs already listened to are ranked at once; the rest wait, with
 * their cost said plainly.
 */
import type { Candidate } from "@bindings/modules/overprint/models";
import { useEffect } from "react";
import { useOverprint, type Session } from "../session";
import s from "./Overprint.module.css";

const BATCH = 6;
const KINDS: Record<string, string> = { "same-word": "Same word", "same-tune": "Same tune", "same-walk": "Same walk", answer: "Answer", "same-feet": "Same feet", "lock-and-key": "Lock and key", "same-breath": "Same breath" };

export function MatchRoom({ session, onChoose }: { session: Session; onChoose(): void }) {
  const doc = useOverprint((x) => x.history.present);
  const chosen = useOverprint((x) => x.group);
  const matches = useOverprint((x) => x.matches);
  const looking = useOverprint((x) => x.matching);
  const hearing = useOverprint((x) => x.hearing.length);
  const auditioning = useOverprint((x) => x.auditioning);
  const songs = doc.groups.filter((g) => !g.hitsOnly && g.grid.bpm > 0);
  const group = songs.find((g) => g.id === chosen)?.id ?? songs[0]?.id ?? "";

  useEffect(() => {
    if (group) void session.findMatch(group);
  }, [session, group]);

  if (!group) {
    return (
      <div className={`${s.paper} ${s.blank}`}>
        <h2 className={s.wood}>Who is it for?</h2>
        <p>Add one song. Everything in your Library gets tried on it.</p>
        <button type="button" className={`${s.key} ${s.primary}`} onClick={onChoose}>
          Add a song
        </button>
      </div>
    );
  }
  const ready = matches?.ready ?? [];
  const waiting = matches?.waiting ?? [];
  const files = (c: Candidate) => c.files ?? [];
  return (
    <div className={s.match}>
      <div className={s.matchHead}>
        <h2 className={s.wood}>A match for</h2>
        <select className={s.select} aria-label="The song to match" value={group} onChange={(e) => useOverprint.setState({ group: e.target.value })}>
          {songs.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <p>{looking ? "Holding them up to each other…" : ready.length ? "Rarest reasons first. Press a thread to hear the two meet." : "Nothing in the Library has been heard yet that isn't already on the sheet."}</p>
      </div>
      <ol className={s.found} aria-label="Matches">
        {ready.slice(0, 20).map((c, i) => (
          <li key={c.key} className={`${s.paper} ${s.foundOne}`}>
            <span className={s.rank}>{i + 1}</span>
            <div className={s.foundName}>
              <b>{c.name}</b>
              <span className={s.dim}>
                {Math.round(c.bpm)} BPM{c.songKey ? ` · ${c.songKey}` : ""} · {(c.parts ?? []).length} part{(c.parts ?? []).length === 1 ? "" : "s"}
              </span>
            </div>
            <button type="button" className={`${s.key} ${s.primary}`} data-tip="A new sheet with both songs and a first print" onClick={() => void session.startSheet(group, files(c), c.threads?.[0]?.why ?? "")}>
              Start a sheet
            </button>
            <ul className={s.threadList}>
              {(c.threads ?? []).length === 0 && <li className={s.dim}>Nothing in common yet.</li>}
              {(c.threads ?? []).map((t) => {
                const key = `${c.key}|${t.why}`;
                return (
                  <li key={key}>
                    <button type="button" aria-pressed={auditioning === key} aria-label={`Hear them meet: ${t.why}`} onClick={() => void session.meet(group, files(c), t.why, key)}>
                      <span className={s.stamp}>{KINDS[t.kind] ?? t.kind}</span>
                      <span>{t.why}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>
      {waiting.length > 0 && (
        <div className={`${s.paper} ${s.waiting}`}>
          <div className={s.matchHead}>
            <span>{matches?.cost}</span>
            <button type="button" className={s.key} disabled={hearing > 0} onClick={() => void session.hearLibrary(waiting.slice(0, BATCH).map(files))}>
              {hearing > 0 ? `Listening, ${hearing} to go` : waiting.length > BATCH ? `Listen to the next ${BATCH}` : "Listen to them"}
            </button>
          </div>
          <ul>
            {waiting.slice(0, 40).map((c) => (
              <li key={c.key}>{c.name}</li>
            ))}
          </ul>
        </div>
      )}
      {matches?.more && <p className={s.dim}>The Library is large: only the first 1500 sound files were looked at.</p>}
    </div>
  );
}
