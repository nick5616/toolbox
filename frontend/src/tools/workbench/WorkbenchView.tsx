import { useCallback, useState } from "react";
import { toast } from "@/components";
import { WorkbenchService } from "@/lib/api";
import { useCommands } from "@/lib/commands";
import { useToolHandoff } from "@/lib/embed";
import type { ToolViewProps } from "@/tools";
import { ProjectScreen } from "./ProjectScreen";
import { attempt, useCards } from "./useProject";
import { Wall } from "./Wall";
import styles from "./Workbench.module.css";

/**
 * Workbench (Phase 28 Part B §B2.3): hobby projects. A wall of lit cards; open
 * one for its next actions, log, files, time, numbers and progress wall.
 */
export default function WorkbenchView({ moduleId }: ToolViewProps) {
  const { cards, loading, reload } = useCards();
  const [openId, setOpenId] = useState<string | null>(null);
  // Files sent here: added to the open project, or held until one is chosen.
  const [incoming, setIncoming] = useState<string[]>([]);
  const [pending, setPending] = useState<string[]>([]);

  useToolHandoff(moduleId, (h) => {
    if (h.project?.id) {
      setOpenId(h.project.id);
      return;
    }
    if (h.inputs.length === 0) return;
    if (openId) setIncoming(h.inputs);
    else setPending((cur) => [...new Set([...cur, ...h.inputs])]);
  });

  const open = useCallback(
    async (id: string) => {
      if (pending.length > 0) {
        const added = await attempt(WorkbenchService.AddFiles(id, pending));
        if (added) toast({ title: `Added ${pending.length} ${pending.length === 1 ? "file" : "files"} to ${added.name}`, tone: "success", duration: 2500 });
        setPending([]);
      }
      setOpenId(id);
    },
    [pending],
  );

  const create = useCallback(
    async (name: string, goal: string) => {
      const p = await attempt(WorkbenchService.Create(name, goal));
      if (p) await open(p.id);
    },
    [open],
  );

  const back = useCallback(() => {
    setOpenId(null);
    void reload();
  }, [reload]);
  const changed = useCallback(() => void reload(), [reload]);
  const takeIncoming = useCallback(() => setIncoming([]), []);

  useCommands(
    [{ id: "workbench.projects", title: "Workbench: all projects", section: "Workbench", icon: "hammer", enabled: () => openId !== null, run: back }],
    [openId, back],
  );

  return (
    <div className={styles.root} data-testid="workbench">
      {openId ? (
        <ProjectScreen id={openId} onBack={back} onChanged={changed} incoming={incoming} onIncomingTaken={takeIncoming} />
      ) : (
        <Wall cards={cards} loading={loading} onOpen={(id) => void open(id)} onCreate={create} pending={pending} onCancelPending={() => setPending([])} />
      )}
    </div>
  );
}
