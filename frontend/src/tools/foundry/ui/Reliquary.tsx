/**
 * The Reliquary (SPEC §8.2): your repos folder and its projects. Armed projects are lit; unarmed ones are dim and a
 * folder that isn't a git repo (or is gone) says so. Clicking a project filters the queue; the sliders button opens
 * its sheet. `compact` is the icon-only rail used when the window is narrow.
 */
import { useMemo } from "react";
import { Button, IconButton } from "@/components";
import { FoundryService, type FoundryProject } from "@/lib/api";
import { useDisplayPath } from "@/lib/displayPath";
import { useFoundry } from "@/foundry/state";
import { projectCounts } from "@/foundry/selectors";
import { useFoundryView } from "@/foundry/viewState";
import { act, baseName } from "./act";
import styles from "./reliquary.module.css";

/** One word on why a project can't take items. */
export function projectNote(p: FoundryProject): string {
  if (p.missing) return "missing";
  if (!p.scan.isGit) return "not a git repo";
  return "";
}

export function Reliquary({ compact }: { compact?: boolean }) {
  const order = useFoundry((s) => s.projectOrder);
  const projects = useFoundry((s) => s.projects);
  const items = useFoundry((s) => s.items);
  const reposFolder = useFoundry((s) => s.settings?.reposFolder ?? "");
  const filter = useFoundry((s) => s.projectFilter);
  const setFilter = useFoundry((s) => s.setProjectFilter);
  const setProjectId = useFoundryView((s) => s.setProjectId);
  const shown = useDisplayPath();
  const counts = useMemo(() => projectCounts(Object.values(items)), [items]);
  const visible = order.map((id) => projects[id]).filter((p): p is FoundryProject => !!p && !p.hidden);

  const change = () => void act("Couldn't set the repos folder", () => FoundryService.ChooseReposFolder());
  const rescan = () => void act("Couldn't rescan", () => FoundryService.Rescan(""));

  return (
    <nav className={styles.reliquary} data-compact={!!compact} aria-label="Projects">
      {!compact && (
        <div className={styles.head}>
          <span className={styles.folder} data-tip={reposFolder ? shown(reposFolder) : "No repos folder yet"}>
            {reposFolder ? baseName(shown(reposFolder)) : "No folder"}
          </span>
          <Button size="sm" variant="ghost" data-tip="Choose a different repos folder" onClick={change}>
            Change…
          </Button>
        </div>
      )}
      <ul className={styles.list}>
        {visible.map((p) => {
          const c = counts[p.id];
          const note = projectNote(p);
          const on = filter === p.id;
          return (
            <li key={p.id} className={styles.row} data-armed={p.armed} data-note={!!note} data-on={on}>
              <button
                type="button"
                className={styles.project}
                aria-pressed={on}
                aria-label={`${p.name}${p.armed ? ", armed" : ", not armed"}${note ? `, ${note}` : ""}${c?.needs ? `, ${c.needs} need you` : ""}`}
                data-tip={`${p.name}${note ? ` (${note})` : p.armed ? " (armed)" : " (not armed)"}: click to ${on ? "show all projects" : "show only this project"}`}
                onClick={() => setFilter(on ? "" : p.id)}
                onDoubleClick={() => setProjectId(p.id)}
              >
                <span className={styles.lamp} data-armed={p.armed} aria-hidden="true" />
                {compact ? (
                  <span className={styles.initial} aria-hidden="true">
                    {p.name.slice(0, 2)}
                  </span>
                ) : (
                  <span className={styles.text}>
                    <span className={styles.name}>{p.name}</span>
                    {note && <span className={styles.note}>{note}</span>}
                  </span>
                )}
                {c && c.open > 0 && !compact && <span className={styles.count}>{c.open}</span>}
                {c && c.needs > 0 && <span className={styles.needs} aria-hidden="true" data-tip={`${c.needs} need you`} />}
              </button>
              {!compact && <IconButton size="sm" icon="sliders-horizontal" label={`Open ${p.name}'s settings`} className={styles.gear} onClick={() => setProjectId(p.id)} />}
            </li>
          );
        })}
        {visible.length === 0 && !compact && <li className={styles.none}>No folders found in your repos folder.</li>}
      </ul>
      <div className={styles.foot}>
        <Button size="sm" variant="secondary" icon="refresh-cw" data-tip="Read every repo again (no AI, no tokens)" onClick={rescan}>
          {compact ? "" : "Rescan"}
        </Button>
      </div>
    </nav>
  );
}
