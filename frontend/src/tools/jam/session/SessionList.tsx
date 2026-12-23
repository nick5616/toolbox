/** Every take: its little exposure, name, length, and whether it will be kept. */
import { useEffect, useMemo, useState } from "react";
import { Icon, IconButton, toast } from "@/components";
import { JamService, type Jam } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useJam } from "../store";
import { discard, useGone } from "./deletions";
import { Exposure } from "./Exposure";
import s from "./session.module.css";

const DAY = 86_400_000;

export const clock = (ms: number): string => {
  const t = Math.floor(ms / 1000);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

export function useSessions(): Jam.SessionInfo[] {
  const stamp = useJam((j) => j.stamp);
  const project = useJam((j) => j.projectId);
  const [list, setList] = useState<Jam.SessionInfo[]>([]);
  useEffect(() => {
    let live = true;
    void JamService.Sessions("")
      .then((all) => {
        if (live) setList((all ?? []).filter((x) => !x.open && (!project || !x.project || x.project === project || x.kept)));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [stamp, project]);
  const gone = useGone((g) => g.ids);
  return useMemo(() => list.filter((x) => !gone.includes(x.id)), [list, gone]);
}

const due = (s: Jam.SessionInfo): string => {
  if (s.kept) return "Kept";
  const days = Math.max(1, Math.ceil((s.startedAt + s.lengthMs + 7 * DAY - Date.now()) / DAY));
  return days === 1 ? "Deleted tomorrow" : `Deleted in ${days} days`;
};

export function SessionList({ sessions, selected, onOpen }: { sessions: Jam.SessionInfo[]; selected?: string; onOpen: (id: string) => void }) {
  const [naming, setNaming] = useState("");
  const bump = () => useJam.setState((j) => ({ stamp: j.stamp + 1 }));
  const run = (p: Promise<unknown>) => void p.then(bump).catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }));
  return (
    <nav className={s.sessions} aria-label="Takes">
      <h2 className={s.railTitle}>Takes</h2>
      {sessions.length === 0 && <p className={s.quiet}>Touch anything and it is recorded. No button.</p>}
      <ul>
        {sessions.map((x) => (
          <li key={x.id} data-selected={x.id === selected || undefined}>
            <button type="button" className={s.take} onClick={() => onOpen(x.id)} aria-label={`Open ${x.name}, ${clock(x.lengthMs)}. ${due(x)}`} aria-current={x.id === selected || undefined}>
              <Exposure session={x} />
              <span className={s.takeName}>{x.name}</span>
              <span className={s.takeMeta}>
                {clock(x.lengthMs)} · {x.recovered ? <span data-tip="Toolbox closed in the middle of this take; this is what had reached the disk">Recovered · </span> : ""}
                {x.kept ? <Icon name="check" size={11} /> : null} {due(x)}
              </span>
            </button>
            <div className={s.takeTools}>
              {naming === x.id ? (
                <input
                  className={s.takeRename}
                  autoFocus
                  aria-label="Name this take"
                  defaultValue={x.name}
                  onBlur={(e) => {
                    const name = e.currentTarget.value.trim();
                    setNaming("");
                    if (name && name !== x.name) run(JamService.RenameSession(x.id, name));
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setNaming("");
                  }}
                />
              ) : (
                <>
                  <IconButton icon="pencil" size="sm" variant="ghost" label={`Rename ${x.name}`} onClick={() => setNaming(x.id)} />
                  {!x.kept && <IconButton icon="pin" size="sm" variant="ghost" label={`Keep ${x.name} (files it in your Library)`} onClick={() => run(JamService.KeepSession(x.id))} />}
                  <IconButton icon="trash-2" size="sm" variant="ghost" label={`Delete ${x.name}`} onClick={() => discard(x.id, x.name)} />
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </nav>
  );
}
