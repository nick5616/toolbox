/** The project shell opened from a project sheet: a terminal docked at the bottom of the forge. */
import { useFoundry } from "@/foundry/state";
import { useFoundryView } from "@/foundry/viewState";
import { PtyPane } from "./PtyPane";
import styles from "./ShellDock.module.css";

export function ShellDock() {
  const shell = useFoundryView((s) => s.shell);
  const name = useFoundry((s) => (shell ? s.projects[shell.projectId]?.name ?? "" : ""));
  if (!shell) return null;
  return (
    <section className={styles.dock} aria-label={`Shell in ${name}`}>
      <PtyPane
        key={shell.ptyId}
        ptyId={shell.ptyId}
        label={`Shell in ${name}`}
        closeLabel="Close shell"
        onClose={() => useFoundryView.getState().setShell(null)}
      />
    </section>
  );
}
