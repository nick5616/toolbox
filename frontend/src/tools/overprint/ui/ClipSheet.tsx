/** Make a clip: a stretch of the open print as a video to share, previewed with its sound. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ClipRenderer } from "@/blocks/press-clip/renderer";
import { SIZES, type ClipFormat, type ClipSpec, type ClipStyle } from "@/blocks/press-clip/types";
import { Button, IconButton, Modal, SegmentedControl } from "@/components";
import { LastExport } from "@/editor/export/LastExport";
import { JobStatus, OverprintService } from "@/lib/api";
import { useJobs } from "@/state/jobs";
import type { Document } from "@bindings/modules/overprint/models";
import { bestStretch, clampStretch, clipSpec, timingOf, type Hit, type Stretch } from "../clip";
import { clock, trackIndex } from "../model";
import { openPrint, useOverprint, type Session } from "../session";
import { Between } from "./TwistDials";
import { usePressPrint } from "./usePressPrint";
import s from "./ClipSheet.module.css";

/** Where the picture stands while nothing plays. */
const POSTER_SEC = 2.6;
const BOX = { w: 300, h: 430 };

function useHits(session: Session): ReadonlyMap<string, readonly Hit[]> | null {
  const [hits, setHits] = useState<ReadonlyMap<string, readonly Hit[]> | null>(null);
  useEffect(() => {
    let gone = false;
    const doc = session.doc;
    void Promise.all(
      doc.groups.map(async (g): Promise<[string, readonly Hit[]]> => {
        try {
          return [g.id, (await OverprintService.Registration(doc as unknown as Document, g.id)).hits ?? []];
        } catch {
          // no hits: the clip shakes on the beat instead
          return [g.id, []];
        }
      }),
    ).then((all) => !gone && setHits(new Map(all)));
    return () => {
      gone = true;
    };
  }, [session]);
  return hits;
}

/** The preview: the same frames as the video, small, following the sound. */
function Preview({ spec, session, from, playing, onStop }: { spec: ClipSpec | null; session: Session; from: number; playing: boolean; onStop(): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [problem, setProblem] = useState("");
  const live = useRef({ playing, from, onStop });
  useEffect(() => {
    live.current = { playing, from, onStop };
  });
  useEffect(() => {
    if (!spec || !canvas.current) return;
    let renderer: ClipRenderer | null = null;
    let frame = 0;
    let gone = false;
    const scale = Math.min(BOX.w / spec.width, BOX.h / spec.height);
    const density = Math.min(2, window.devicePixelRatio || 1);
    const small = { ...spec, width: Math.round(spec.width * scale * density), height: Math.round(spec.height * scale * density) };
    const target = canvas.current;
    target.style.width = `${Math.round(spec.width * scale)}px`;
    target.style.height = `${Math.round(spec.height * scale)}px`;
    // a moment's pause, so dragging the ends doesn't set the print up each step
    const wait = window.setTimeout(() => {
      void Promise.all([import("@/blocks/press-clip/renderer"), import("@/blocks/press-clip/font")])
        .then(async ([r, f]) => {
          await r.loadClipFont(document.fonts, f.CLIP_FONT_URL);
          if (gone) return;
          const made = (renderer = r.createClipRenderer(small, target));
          let shown = -1;
          const tick = () => {
            const { playing: on, from: at, onStop: stop } = live.current;
            let t = Math.min(POSTER_SEC, small.seconds / 2);
            const state = useOverprint.getState();
            if (on && state.playing) {
              t = session.now() - at;
              if (t >= small.seconds) {
                stop();
                t = small.seconds - 0.001;
              }
            }
            t = Math.max(0, t);
            if (Math.abs(t - shown) > 0.005) made.frame((shown = t));
            frame = requestAnimationFrame(tick);
          };
          tick();
        })
        .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)));
    }, 180);
    return () => {
      gone = true;
      window.clearTimeout(wait);
      cancelAnimationFrame(frame);
      renderer?.dispose();
    };
  }, [spec, session]);
  return (
    <div className={s.stage} style={{ width: BOX.w, height: BOX.h }}>
      {problem ? <p>{problem}</p> : <canvas ref={canvas} aria-label="Preview of the clip" />}
    </div>
  );
}

function Progress({ id }: { id: string }) {
  const job = useJobs((x) => x.byId[id]);
  if (!job) return null;
  if (job.status === JobStatus.JobDone) {
    const out = job.outputs[0];
    return out ? <LastExport path={out.path} outputId={out.id} moduleId="overprint" label="The clip" /> : null;
  }
  if (job.status === JobStatus.JobFailed || job.status === JobStatus.JobCancelled) return <p className={s.line}>{job.error || "Stopped"}</p>;
  const done = Math.max(0, job.progress);
  return (
    <div>
      <span className={s.line}>{job.message || "Starting"}</span>
      <div className={s.row}>
        <div className={s.progress} role="progressbar" aria-label="Making the clip" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(done * 100)}>
          <i style={{ width: `${done * 100}%` }} />
        </div>
        <IconButton size="sm" icon="x" label="Cancel" onClick={() => void useJobs.getState().cancel(id)} />
      </div>
    </div>
  );
}

export function ClipSheet({ session, onClose }: { session: Session; onClose(): void }) {
  const doc = useOverprint((x) => x.history.present);
  const studies = useOverprint((x) => x.studies);
  const sung = useOverprint((x) => x.sungWords);
  const playing = useOverprint((x) => x.playing || x.cueing);
  const print = openPrint(doc);
  const press = usePressPrint(doc, print, studies);
  const hits = useHits(session);
  const [format, setFormat] = useState<ClipFormat>("tall");
  const [style, setStyle] = useState<ClipStyle>("paper");
  const [fps, setFps] = useState<30 | 60>(30);
  const [withWords, setWithWords] = useState(true);
  const [name, setName] = useState(print?.name.replace(/^Mix: /, "") ?? "");
  const [chosen, setChosen] = useState<Stretch | null>(null);
  const [job, setJob] = useState("");
  const [making, setMaking] = useState(false);
  const [mine, setMine] = useState(false);
  const best = useMemo(() => (print ? bestStretch(doc, print) : null), [doc, print]);
  const stretch = chosen ?? best;

  useEffect(() => void session.pullWords(), [session]);
  useEffect(() => () => session.stop(), [session]);

  const voices = [...trackIndex(doc).values()].some((p) => sung[p.track.path]?.length);
  const spec = useMemo(() => {
    if (!print || !press || !stretch || !hits) return null;
    return clipSpec({ doc, print, press, studies, hits, words: withWords ? sung : {}, stretch, style, ...SIZES[format], fps, name: name.trim() || print.name });
  }, [doc, print, press, studies, hits, sung, withWords, stretch, style, format, fps, name]);

  if (!print || !stretch) return null;
  const timing = timingOf(print, stretch, fps);
  const seconds = timing.frames / fps;

  const stop = () => {
    setMine(false);
    session.stop();
  };
  const listen = () => {
    if (mine && playing) return stop();
    setMine(true);
    void session.play(timing.from);
  };
  const move = (from: number, to: number) => {
    stop();
    setChosen(clampStretch(print, { from, to }, from !== stretch.from && to === stretch.to ? "from" : "to"));
  };
  const make = async () => {
    if (!spec || making) return;
    stop();
    setMaking(true);
    setJob(await session.makeClip(JSON.stringify(spec), spec.name, { format, fps, from: timing.from, frames: timing.frames }));
    setMaking(false);
  };

  return (
    <Modal title="A clip to share" wide confirmLabel="Make the clip" confirmDisabled={!spec || making || !spec.plates.length} onConfirm={() => void make()} onClose={onClose}>
      <div className={s.sheet}>
        <div>
          <Preview spec={spec} session={session} from={timing.from} playing={mine} onStop={stop} />
          <Button size="sm" icon={mine && playing ? "square" : "play"} onClick={listen}>
            {mine && playing ? "Stop" : "Play it"}
          </Button>
        </div>
        <div className={s.choices}>
          <SegmentedControl<ClipFormat> aria-label="Shape" value={format} onChange={setFormat} options={[{ value: "tall", label: "Tall" }, { value: "square", label: "Square" }, { value: "wide", label: "Wide" }]} />
          <SegmentedControl<ClipStyle> aria-label="Look" value={style} onChange={setStyle} options={[{ value: "paper", label: "Paper" }, { value: "night", label: "Night" }]} />
          <div>
            <p className={s.line}>
              {Math.round(seconds)} seconds, {clock(timing.from)} to {clock(timing.from + seconds)}
            </p>
            <Between print={print} from={stretch.from} to={stretch.to} onSet={move} />
            {chosen && (
              <button type="button" className={s.link} onClick={() => (stop(), setChosen(null))}>
                Back to the best moment
              </button>
            )}
          </div>
          <label className={s.name}>
            Name
            <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className={s.tick}>
            <input type="checkbox" checked={withWords && voices} disabled={!voices} onChange={(e) => setWithWords(e.target.checked)} />
            {voices ? "The words, set big as they're sung" : "No words read from these voices yet"}
          </label>
          <label className={s.tick}>
            <input type="checkbox" checked={fps === 60} onChange={(e) => setFps(e.target.checked ? 60 : 30)} />
            60 frames a second (takes twice as long)
          </label>
          {job && <Progress id={job} />}
        </div>
      </div>
    </Modal>
  );
}
