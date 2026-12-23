/** Every take: its little exposure, name, length, and whether it will be kept. */
import { useEffect, useState } from "react";
import { Icon, IconButton, toast } from "@/components";
import { JamService, type Jam } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useJam } from "../store";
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
  return list;
}

const due = (s: Jam.SessionInfo): string => {
  if (s.kept) return "Kept";
  const days = Math.max(1, Math.ceil((s.startedAt + s.lengthMs + 7 * DAY - Date.now()) / DAY));
  return days === 1 ? "Deleted tomorrow" : `Deleted in ${days} days`;
};

export function SessionList({ sessions, selected, onOpen }: { sessions: Jam.SessionInfo[]; selected?: string; onOpen: (id: string) => void }) {
  const remove = async (x: Jam.SessionInfo) => {
    try {
      await JamService.DeleteSession(x.id);
      useJam.setState((j) => ({ stamp: j.stamp + 1 }));
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };
  const [asking, setAsking] = useState("");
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
                {clock(x.lengthMs)} · {x.recovered ? "Recovered · " : ""}
                {x.kept ? <Icon name="check" size={11} /> : null} {due(x)}
              </span>
            </button>
            {asking === x.id ? (
              <button type="button" className={s.confirm} autoFocus onBlur={() => setAsking("")} onClick={() => void remove(x)}>
                {x.kept ? "Forget it? Library files stay" : "Delete for good?"}
              </button>
            ) : (
              <IconButton className={s.takeDelete} icon="trash-2" size="sm" variant="ghost" label={`Delete ${x.name}`} onClick={() => setAsking(x.id)} />
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
