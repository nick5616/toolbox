/** How many of a kind may play at once: a row of lamps. The lit ones play; press one and that many may. */
import { useMix, mix } from "../mix/board";
import { ROLE } from "../mix/Column";
import { MOST, type Kind, type Limits } from "../mix/slots";
import s from "./board.module.css";

const WORDS: Record<keyof Limits, [string, string]> = { voice: ["Vocals", "vocal"], drums: ["Drums", "drum track"], bass: ["Bass", "bass"], music: ["Music", "music track"], all: ["Everything", "track"] };
const AS: Record<Kind, string> = { voice: "lead-vocal", drums: "drums", bass: "bass", music: "music" };

export function Places({ kind }: { kind: keyof Limits }) {
  const limit = useMix((m) => m.limits[kind]);
  const on = useMix((m) => (kind === "all" ? Object.values(m.places).filter((x) => x === "on").length : m.counts[kind]));
  const strict = useMix((m) => m.strict);
  const [title, one] = WORDS[kind];
  const most = kind === "all" ? 12 : MOST;
  const role = kind === "all" ? null : ROLE(AS[kind]);
  return (
    <div className={s.places} data-kind={kind} data-strict={strict || undefined} role="group" aria-label={`${title}: how many at once`} style={{ "--hue": role?.color ?? "#cfc6ff" } as React.CSSProperties}>
      <span className={s.kind}>
        {role && (
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.500" strokeLinecap="round" strokeLinejoin="round">
            <path d={role.path} />
          </svg>
        )}
        {title}
      </span>
      <span className={s.lamps}>
        {Array.from({ length: most }, (_, i) => (
          <button
            key={i}
            type="button"
            aria-label={`${i + 1} ${one}${i ? "s" : ""} at once`.replace("basss", "basses")}
            aria-pressed={limit === i + 1}
            data-may={!limit || i < limit || undefined}
            data-lit={i < on || undefined}
            onClick={() => mix.setLimit(kind, i + 1)}
          />
        ))}
        <button type="button" className={s.any} aria-label={`Any number of ${title.toLowerCase()} at once`} aria-pressed={limit === 0} onClick={() => mix.setLimit(kind, 0)}>
          ∞
        </button>
      </span>
      <small>{strict ? "as many as you slide up" : limit ? `${limit} at once` : "any number"}</small>
    </div>
  );
}
