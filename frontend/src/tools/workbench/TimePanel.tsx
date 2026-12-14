import { useEffect, useState } from "react";
import { Badge, Button, IconButton, SegmentedControl, Select, TextField } from "@/components";
import { FocusService, FocusStrength, WorkbenchService, type FocusProfile } from "@/lib/api";
import { openTool } from "@/lib/openTool";
import type { PanelProps } from "./ActionsPanel";
import { dateTimeText, formatClock, formatDuration, sessionMs, sessionRunning } from "./logic";
import { attempt } from "./useProject";
import styles from "./Workbench.module.css";

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

const LENGTHS = [
  { value: "25", label: "25 min" },
  { value: "50", label: "50 min" },
  { value: "90", label: "90 min" },
] as const;

/** Start a Focus Lock session for the project; the time is recorded as a session. */
function FocusStart({ project, act }: PanelProps) {
  const [profiles, setProfiles] = useState<FocusProfile[]>([]);
  const [profileId, setProfileId] = useState("");
  const [strength, setStrength] = useState<FocusStrength>(FocusStrength.StrengthFirm);
  const [minutes, setMinutes] = useState<"25" | "50" | "90">("50");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    void Promise.all([attempt(FocusService.Profiles()), attempt(FocusService.Settings())]).then(([ps, settings]) => {
      if (!live) return;
      const list = ps ?? [];
      setProfiles(list);
      const last = settings?.lastProfileId ?? "";
      setProfileId(list.some((p) => p.id === last) ? last : (list[0]?.id ?? ""));
      if (settings?.defaultStrength) setStrength(settings.defaultStrength);
      setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, []);

  const start = async () => {
    setBusy(true);
    const s = await attempt(FocusService.Start({ profileId, minutes: Number(minutes), until: 0, strength, extra: [], onStart: "", runId: "", stepId: "" }));
    if (s) await act((id) => WorkbenchService.RecordFocus(id, s.id, s.startedAt, s.endsAt));
    setBusy(false);
  };

  if (loaded && profiles.length === 0) {
    return (
      <div className={styles.focusBox}>
        <span className={styles.grow}>Focus Lock keeps other programs closed while you work. Make a profile first.</span>
        <Button size="sm" variant="secondary" onClick={() => void openTool("focus")}>
          Open Focus Lock
        </Button>
      </div>
    );
  }
  return (
    <div className={styles.focusBox}>
      <span className={styles.muted}>Focus session for {project.name}</span>
      <SegmentedControl aria-label="Session length" size="sm" value={minutes} onChange={setMinutes} options={LENGTHS} />
      {profiles.length > 1 && (
        <Select
          size="sm"
          aria-label="Focus profile"
          value={profileId}
          onChange={setProfileId}
          options={profiles.map((p) => ({ value: p.id, label: p.name }))}
        />
      )}
      <span className={styles.grow} />
      <Button size="sm" variant="primary" icon="focus" loading={busy} disabled={!loaded || !profileId} onClick={() => void start()}>
        Start Focus session
      </Button>
    </div>
  );
}

/** The project's clock: its own timer, Focus sessions and manual entries. */
export function TimePanel({ project, act }: PanelProps) {
  const sessions = project.doc.sessions;
  const timerAt = project.doc.timerStartedAt;
  const anyRunning = timerAt > 0 || sessions.some((s) => sessionRunning(s, Date.now()));
  const now = useNow(anyRunning);
  const [note, setNote] = useState("");
  const [minutes, setMinutes] = useState("");
  const total = project.doc.sessions.reduce((n, s) => n + sessionMs(s, now), 0) + (timerAt > 0 ? Math.max(0, now - timerAt) : 0);
  const typed = Number(minutes);
  const typedOk = minutes.trim() !== "" && Number.isInteger(typed) && typed >= 1 && typed <= 1440;

  return (
    <div className={styles.panel}>
      <div className={styles.timeRow}>
        <span className={styles.clock} data-running={timerAt > 0} aria-live="off" data-testid="clock">
          {timerAt > 0 ? formatClock(now - timerAt) : formatDuration(total)}
        </span>
        {timerAt > 0 ? (
          <>
            <TextField size="sm" aria-label="What did you work on?" placeholder="What did you work on?" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button
              variant="primary"
              icon="square"
              onClick={() =>
                void act((id) => WorkbenchService.StopTimer(id, note)).then((ok) => {
                  if (ok) setNote("");
                })
              }
            >
              Stop timer
            </Button>
          </>
        ) : (
          <Button variant="primary" icon="play" onClick={() => void act((id) => WorkbenchService.StartTimer(id))}>
            Start timer
          </Button>
        )}
        {timerAt > 0 && <span className={styles.total}>{formatDuration(total)} in all</span>}
      </div>
      <FocusStart project={project} act={act} />
      <div className={styles.addRow}>
        <TextField
          size="sm"
          aria-label="Minutes worked"
          placeholder="Add time you forgot to track (minutes)"
          inputMode="numeric"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
        />
        <Button
          size="sm"
          disabled={!typedOk}
          onClick={() =>
            void act((id) => WorkbenchService.AddSession(id, typed, "")).then((ok) => {
              if (ok) setMinutes("");
            })
          }
        >
          Add time
        </Button>
      </div>
      {sessions.length === 0 ? (
        <p className={styles.hint}>No sessions yet. Time you track here adds up on the project's card.</p>
      ) : (
        <div role="list" aria-label="Sessions">
          {[...sessions].reverse().map((s) => {
            const running = sessionRunning(s, now);
            return (
              <div key={s.id} role="listitem" className={styles.sessionRow}>
                <Badge tone={s.source === "focus" ? "accent" : "neutral"}>{s.source === "focus" ? "Focus" : s.source === "timer" ? "Timer" : "Added"}</Badge>
                <span>
                  {dateTimeText(s.startedAt)}
                  {s.note ? ` · ${s.note}` : ""}
                </span>
                <span>{running ? `${formatDuration(sessionMs(s, now))} so far` : formatDuration(sessionMs(s, now))}</span>
                {running && (
                  <Button size="sm" variant="ghost" onClick={() => void act((id) => WorkbenchService.EndSession(id, s.id))}>
                    End now
                  </Button>
                )}
                <IconButton size="sm" icon="x" label="Remove this session" onClick={() => void act((id) => WorkbenchService.RemoveSession(id, s.id))} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
