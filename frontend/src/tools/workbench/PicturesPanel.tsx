import { useState } from "react";
import { FromLibraryButton } from "@/blocks/library-picker";
import { Button, EmptyState, IconButton, Modal, SegmentedControl, Stepper, toast } from "@/components";
import { Field } from "@/components/Field";
import { ResultRow } from "@/tools/_kit";
import { FilesService, WorkbenchService, WorkbenchTimelapseFormat, type WorkbenchPicture, type WorkbenchTimelapseOptions } from "@/lib/api";
import { useLazyThumb } from "@/lib/thumbs";
import { announceWhenDone, useJob } from "@/state/jobs";
import type { PanelProps } from "./ActionsPanel";
import { baseName, dateText } from "./logic";
import { attempt } from "./useProject";
import styles from "./Workbench.module.css";

export const PICTURE_EXTS = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".heif"] as const;

function Pic({ pic, missing, act }: { pic: WorkbenchPicture; missing: boolean; act: PanelProps["act"] }) {
  const [ref, src] = useLazyThumb<HTMLDivElement>(pic.path, 360);
  const [caption, setCaption] = useState(pic.caption);
  return (
    <figure className={styles.pic} data-missing={missing} data-testid="wall-picture" style={{ margin: 0 }}>
      <div ref={ref} className={styles.picImg} style={src ? { backgroundImage: `url("${src}")` } : undefined} data-tip={baseName(pic.path)} />
      <span className={styles.picTools}>
        <IconButton size="sm" icon="x" label="Take off the wall" onClick={() => void act((id) => WorkbenchService.RemovePictures(id, [pic.id]))} />
      </span>
      <span>{missing ? "File is missing" : dateText(pic.at)}</span>
      <input
        className={styles.caption}
        aria-label={`Caption for ${baseName(pic.path)}`}
        placeholder="Caption"
        value={caption}
        onChange={(e) => setCaption(e.target.value)}
        onBlur={() => {
          if (caption !== pic.caption) void act((id) => WorkbenchService.SetCaption(id, pic.id, caption));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </figure>
  );
}

function TimelapseDialog({ projectId, count, onClose, onStarted }: { projectId: string; count: number; onClose: () => void; onStarted: (jobId: string) => void }) {
  const [o, setO] = useState<WorkbenchTimelapseOptions>({ name: "", format: WorkbenchTimelapseFormat.FormatGIF, fps: 6, width: 720 });
  const make = async () => {
    const jobs = await attempt(WorkbenchService.MakeTimelapse(projectId, o));
    const job = jobs?.[0];
    if (!job) return;
    announceWhenDone(job.id);
    toast({ title: "Making your timelapse", description: "It will show here when it's done.", tone: "success", duration: 2500 });
    onStarted(job.id);
    onClose();
  };
  return (
    <Modal title="Make a timelapse" confirmLabel="Make timelapse" onConfirm={() => void make()} onClose={onClose}>
      <div className={styles.formStack}>
        <p className={styles.hint}>
          {count} pictures, oldest first. They are fitted into one frame; your originals aren't changed.
        </p>
        <Field label="Make">
          <SegmentedControl
            aria-label="Format"
            value={o.format}
            onChange={(format) => setO({ ...o, format })}
            options={[
              { value: WorkbenchTimelapseFormat.FormatGIF, label: "GIF", tip: "A looping picture, easy to share" },
              { value: WorkbenchTimelapseFormat.FormatMP4, label: "MP4", tip: "A video, smaller and sharper" },
            ]}
          />
        </Field>
        <Field label="Pictures per second">{(c) => <Stepper {...c} value={o.fps} min={1} max={30} onChange={(fps) => setO({ ...o, fps })} />}</Field>
        <Field label="Width (px)">{(c) => <Stepper {...c} value={o.width} min={240} max={1920} step={60} onChange={(width) => setO({ ...o, width })} />}</Field>
      </div>
    </Modal>
  );
}

function LastTimelapse({ jobId }: { jobId: string }) {
  const job = useJob(jobId);
  if (!job) return null;
  const out = job.outputs[0];
  if (job.status === "done" && out) return <ResultRow path={out.path} outputId={out.id} sizeBytes={out.sizeBytes} icon="film" moduleId="workbench" meta="Timelapse in Library › Workbench" />;
  if (job.status === "failed") return <p className={styles.warn}>The timelapse didn't work: {job.error}</p>;
  if (job.status === "cancelled") return null;
  return <p className={styles.muted}>Making the timelapse… {job.message}</p>;
}

/** Progress pictures over time, and one-click timelapse. */
export function PicturesPanel({ project, act }: PanelProps) {
  const [open, setOpen] = useState(false);
  const [jobId, setJobId] = useState("");
  const wall = project.doc.wall;
  const missing = new Set(project.missing ?? []);
  const have = wall.filter((w) => !missing.has(w.path)).length;
  const pick = async () => {
    const picked = await attempt(FilesService.PickWith("Add progress pictures", [...PICTURE_EXTS], true));
    if (picked?.length) await act((id) => WorkbenchService.AddPictures(id, picked));
  };
  return (
    <div className={styles.panel}>
      <div className={styles.bar}>
        <Button variant="primary" icon="plus" onClick={() => void pick()}>
          Add pictures
        </Button>
        <FromLibraryButton variant="secondary" exts={PICTURE_EXTS} have={wall.map((w) => w.path)} onPick={(paths) => void act((id) => WorkbenchService.AddPictures(id, paths))} />
        <span className={styles.grow} />
        <Button icon="film" disabled={have < 2} data-tip={have < 2 ? "Put at least two pictures on the wall" : "Turn the wall into a GIF or video"} onClick={() => setOpen(true)}>
          Make a timelapse
        </Button>
      </div>
      {jobId && <LastTimelapse jobId={jobId} />}
      {wall.length === 0 ? (
        <EmptyState icon="images" title="No progress pictures yet" body="Add a picture each time something changes. They line up by date." />
      ) : (
        <div className={styles.pics}>
          {wall.map((p) => (
            <Pic key={p.id} pic={p} missing={missing.has(p.path)} act={act} />
          ))}
        </div>
      )}
      {open && <TimelapseDialog projectId={project.id} count={have} onClose={() => setOpen(false)} onStarted={setJobId} />}
    </div>
  );
}
