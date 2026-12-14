/**
 * Pick up again (Phase 28 §8.2): the five most recent projects. A click opens
 * the project in its tool (`Handoff.project`, SPEC §12).
 */
import { useMemo } from "react";
import { Icon } from "@/components";
import { formatRelativeTime } from "@/lib/format";
import { useModules } from "@/state/modules";
import { useUI } from "@/state/ui";
import { fromPath } from "@/views/library/items";
import { ItemThumb } from "@/views/library/previews/ItemThumb";
import { usePlacesProjects } from "./usePlaces";
import { WidgetFrame } from "./WidgetFrame";
import styles from "./Widgets.module.css";

export const PROJECTS_SHOWN = 5;

export function ContinueWidget() {
  const projects = usePlacesProjects();
  const modules = useModules((s) => s.byId);
  const recent = useMemo(() => [...projects].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, PROJECTS_SHOWN), [projects]);
  return (
    <WidgetFrame id="continue" empty={recent.length === 0}>
      {recent.map((p) => {
        const app = modules[p.moduleId];
        const pic = p.thumb || p.render;
        return (
          <div key={p.id} className={styles.row}>
            <button
              type="button"
              className={styles.main}
              data-tip={`Open in ${app?.name ?? p.moduleId}`}
              onClick={() => useUI.getState().handOff({ moduleId: p.moduleId, inputs: [], project: { id: p.id } })}
            >
              <span className={styles.projThumb}>{pic ? <ItemThumb item={fromPath(pic)} /> : <Icon name={app?.icon || "box"} size={16} />}</span>
              <span className={styles.text}>
                <span className={styles.name}>{p.name}</span>
                <span className={styles.meta}>
                  {app?.name ?? p.moduleId}
                  {p.updatedAt ? ` · ${formatRelativeTime(p.updatedAt)}` : ""}
                </span>
              </span>
            </button>
          </div>
        );
      })}
    </WidgetFrame>
  );
}
