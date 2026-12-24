/**
 * "Ableton project", for an export sheet. The set is filled from a Live set of
 * the person's own, asked for once and shared by every music tool, or from one
 * that came with Live when the app finds it.
 */
import { useEffect, useState } from "react";
import { FilesService, HorizonService } from "@/lib/api";
import { toAppError } from "@/lib/errors";

export const ASK_TITLE = "Pick any Live set of yours with a sound on an audio track";

export function LiveSetChoice({ on, onChange }: { on: boolean | null; onChange(v: boolean): void }) {
  const [template, setTemplate] = useState<{ creator: string; problem: string } | null>(null);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    void HorizonService.AbletonTemplate().then(setTemplate, () => setTemplate({ creator: "", problem: "" }));
  }, []);
  const ready = !!template?.creator;
  // on unless she unticked it, once there is something to fill
  useEffect(() => {
    if (ready && on === null) onChange(true);
  }, [ready, on, onChange]);

  const choose = async () => {
    setAsking(true);
    setProblem("");
    try {
      const path = ((await FilesService.PickWith(ASK_TITLE, [".als"], false)) ?? [])[0];
      if (!path) return;
      setTemplate(await HorizonService.ChooseAbletonTemplate(path));
      onChange(true);
    } catch (e) {
      setProblem(toAppError(e).message);
    } finally {
      setAsking(false);
    }
  };

  const line = problem || template?.problem || (template && !ready ? `The first time, you'll be asked to pick any Live set of yours with a sound on an audio track.` : "");
  return (
    <div>
      <label data-tip="A folder with a Live set and every sound it uses: one track per stem, clips as on the bed. New: not yet opened in your Live.">
        <input type="checkbox" checked={!!on && ready} disabled={!template || asking} onChange={(e) => (ready ? onChange(e.target.checked) : void choose())} />
        Ableton project (new)
      </label>
      {line && (
        <p role={problem ? "alert" : undefined} style={{ margin: "var(--space-1) 0 0", color: problem ? "var(--danger)" : "var(--fg-muted)", fontSize: "var(--text-sm)" }}>
          {line}
        </p>
      )}
    </div>
  );
}
