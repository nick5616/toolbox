import { FromLibraryButton } from "@/blocks/library-picker";
import { Button, EmptyState, IconButton } from "@/components";
import { FilesService, WorkbenchService } from "@/lib/api";
import { ResultRow } from "@/tools/_kit";
import type { PanelProps } from "./ActionsPanel";
import { attempt } from "./useProject";
import styles from "./Workbench.module.css";

/** Library files attached to the project, by reference (nothing is copied or moved). */
export function FilesPanel({ project, act }: PanelProps) {
  const missing = new Set(project.missing ?? []);
  const files = project.doc.files;
  const pick = async () => {
    const picked = await attempt(FilesService.PickWith("Add files to this project", null, true));
    if (picked?.length) await act((id) => WorkbenchService.AddFiles(id, picked));
  };
  return (
    <div className={styles.panel}>
      <div className={styles.bar}>
        <Button variant="primary" icon="plus" onClick={() => void pick()}>
          Add files
        </Button>
        <FromLibraryButton variant="secondary" have={files.map((f) => f.path)} onPick={(paths) => void act((id) => WorkbenchService.AddFiles(id, paths))} />
        <span className={styles.grow} />
        <span className={styles.muted}>Drop files here, or Send to Workbench from any result.</span>
      </div>
      {files.length === 0 ? (
        <EmptyState icon="folder-open" title="No files yet" body="Plans, references, exports: attach what belongs to this project. They stay where they are." />
      ) : (
        <div role="list" aria-label="Project files">
          {files.map((f) => (
            <div key={f.path} role="listitem" className={styles.bar} style={{ gap: 0 }}>
              <div className={styles.grow}>
                <ResultRow path={f.path} name={f.name} moduleId="workbench" at={f.addedAt} missing={missing.has(f.path)} />
              </div>
              <IconButton size="sm" icon="x" label={`Detach ${f.name}`} data-tip="Detach from the project (the file stays in your Library)" onClick={() => void act((id) => WorkbenchService.RemoveFiles(id, [f.path]))} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
