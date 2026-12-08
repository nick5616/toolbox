/**
 * The drawers that aren't Tweak: Photos (the photos you added, each with its own look) and Made (this session's
 * results and earlier ones). Results use the kit's ResultRow, so Reveal, Open, Save a copy and Send to are there.
 */
import { memo, useMemo } from "react";
import { FromLibraryButton } from "@/blocks/library-picker";
import { Button, IconButton, Spinner, useClickIn } from "@/components";
import { JobStatus } from "@/lib/api";
import { useThumbState } from "@/lib/thumbs";
import { useJobs, isActive } from "@/state/jobs";
import { RecentResults, ResultRow } from "../../_kit";
import { addPaths, pickFiles, photoExts } from "../actions";
import { closePhoto } from "../media";
import { lookLabel } from "../doc";
import { MODULE_ID, baseName, useGlam } from "../store";
import styles from "./glam.module.css";

const Tile = memo(function Tile({ path, selected, look }: { path: string; selected: boolean; look: string }) {
  const t = useThumbState(path, 160);
  const { close } = useClickIn();
  return (
    <div className={`${styles.photo} ${selected ? styles.photoOn : ""}`} role="listitem">
      <button
        type="button"
        className={styles.photo}
        aria-label={`${baseName(path)}${look ? `, ${look}` : ""}`}
        aria-current={selected}
        data-tip={path}
        onClick={() => {
          useGlam.getState().select(path);
          close();
        }}
      >
        <span className={styles.photoImg} style={t.status === "ok" ? { backgroundImage: `url("${t.src}")` } : undefined} />
        <span className={styles.photoName}>{baseName(path)}</span>
        <span className={styles.photoLook}>{look || "No look yet"}</span>
      </button>
      <span className={styles.photoX}>
        <IconButton
          size="sm"
          icon="x"
          label={`Remove ${baseName(path)}`}
          data-tip="Take this photo out of Glam. The file stays where it is."
          onClick={() => {
            closePhoto(path);
            useGlam.getState().removePhoto(path);
          }}
        />
      </span>
    </div>
  );
});

export function PhotosPanel() {
  const photos = useGlam((s) => s.photos);
  const selected = useGlam((s) => s.selected);
  const docs = useGlam((s) => s.docs);
  const same = useGlam((s) => s.sameForAll);
  const hasLook = (docs[selected]?.stack.length ?? 0) > 0;
  return (
    <div className={styles.drawer}>
      <div className={styles.emptyActions} style={{ justifyContent: "flex-start" }}>
        <Button size="sm" variant="secondary" icon="plus" onClick={() => void pickFiles()}>
          Add photos…
        </Button>
        <FromLibraryButton title="Choose photos from Library" exts={photoExts()} multiple onPick={(p) => void addPaths(p)} />
        <Button size="sm" variant="secondary" icon="copy" aria-disabled={!hasLook || photos.length < 2 || undefined} data-tip={hasLook ? "Give every photo the look this one wears" : "Pick a look first"} onClick={() => hasLook && same()}>
          Same look for all
        </Button>
      </div>
      <div className={styles.photoGrid} role="list" aria-label="Photos">
        {photos.map((p) => (
          <Tile key={p} path={p} selected={p === selected} look={docs[p] ? lookLabel(docs[p]) : ""} />
        ))}
      </div>
      <p className={styles.hint}>Each photo keeps its own look until you save.</p>
    </div>
  );
}

export function MadePanel() {
  const started = useGlam((s) => s.started);
  const byId = useJobs((s) => s.byId);
  const rows = useMemo(() => started.map((s) => ({ s, job: byId[s.jobId] })).filter((r) => !!r.job), [started, byId]);
  return (
    <div className={styles.drawer}>
      {rows.length > 0 && (
        <div className={styles.madeList} aria-label="This session">
          {rows.map(({ s, job }) => {
            if (!job) return null;
            if (isActive(job)) {
              return (
                <div key={s.jobId} className={styles.itemHead} role="status">
                  <Spinner size={12} />
                  <span>{s.label}… {Math.round((job.progress ?? 0) * 100)}%</span>
                </div>
              );
            }
            if (job.status !== JobStatus.JobDone) {
              return (
                <div key={s.jobId} className={styles.itemHead} role="alert">
                  <span>{s.label} didn't finish: {job.error || "it was cancelled"}</span>
                </div>
              );
            }
            return job.outputs.map((o) => <ResultRow key={o.id} path={o.path} outputId={o.id} missing={o.missing} name={o.name} sizeBytes={o.sizeBytes} at={o.createdAt} moduleId={MODULE_ID} icon={o.kind === "video" ? "film" : "image"} />);
          })}
        </div>
      )}
      <RecentResults moduleId={MODULE_ID} limit={12} label="Earlier" icon="image" />
      {rows.length === 0 && <p className={styles.hint}>Everything Glam saves shows up here with Show in folder, Open and Save a copy.</p>}
    </div>
  );
}
