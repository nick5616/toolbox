/** Take it with you: the sound, its parts, and the pictures. */
import { useEffect, useRef, useState } from "react";
import { Button, IconButton, toast } from "@/components";
import { LastExport } from "@/editor/export/LastExport";
import { FilesService, HorizonService, JobStatus, type Job } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useJobs } from "@/state/jobs";
import { makeLoop, printCover, printScroll } from "../pictures";
import type { Session } from "../session";
import { useHorizon, type FileResult } from "../store";
import s from "./horizon.module.css";

const MIXES: Array<[string, string]> = [
  ["wav", "WAV, 24-bit"],
  ["flac", "FLAC"],
  ["mp3", "MP3, 320k"],
];

function Check({ label, note, on, set }: { label: string; note?: string; on: boolean; set(v: boolean): void }) {
  return (
    <label className={s.check}>
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      <span>
        {label} {note && <small>{note}</small>}
      </span>
    </label>
  );
}

/** The experimental Live Set: it fills a set saved from your own Live 12, once. */
function LiveSet({ on, set }: { on: boolean; set(v: boolean): void }) {
  const [t, setT] = useState<{ creator: string; problem: string } | null>(null);
  useEffect(() => {
    void HorizonService.AbletonTemplate().then(setT, () => setT(null));
  }, []);
  const choose = async () => {
    try {
      const path = ((await FilesService.PickWith("A set saved from your Live 12, with one sound on an audio track", [".als"], false)) ?? [])[0];
      if (path) {
        setT(await HorizonService.ChooseAbletonTemplate(path));
        set(true);
      }
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };
  const ready = !!t?.creator;
  return (
    <>
      <Check label="Ableton Live Set" note="experimental" on={on && ready} set={(v) => (ready ? set(v) : void choose())} />
      {(on || !ready) && (
        <p className={s.line}>
          {t?.problem || (ready ? `Filled from your ${t.creator.replace("Ableton ", "")} set. The stem folder is still the one to rely on.` : "Save a set in Live 12 once, with any sound on an audio track, and point at it.")}{" "}
          <button type="button" className={s.link} onClick={() => void choose()}>
            {ready ? "Choose another" : "Choose it"}
          </button>
        </p>
      )}
    </>
  );
}

const addResult = (r: FileResult) => useHorizon.getState().set({ results: [r, ...useHorizon.getState().results.filter((x) => x.path !== r.path)].slice(0, 12) });

/** Follows export and video jobs into the result list. */
function follow(session: Session, jobs: Job[]) {
  for (const j of jobs) {
    // The copy Submit returns says "queued"; if the job has already reported
    // itself, that would put a running export back in the queue.
    if (!useJobs.getState().byId[j.id]) useJobs.getState().upsert(j);
    useHorizon.getState().set({ jobs: [...useHorizon.getState().jobs, j.id] });
    session.watchJob(j.id, {
      onDone: (job) => {
        useHorizon.getState().set({ jobs: useHorizon.getState().jobs.filter((x) => x !== job.id) });
        if (job.status === JobStatus.JobFailed) return toast({ title: job.error || "The export didn't finish", tone: "danger" });
        if (job.status !== JobStatus.JobDone) return;
        const out = job.outputs;
        const first = out.find((o) => / unmastered\b/.test(o.name) === false) ?? out[0];
        if (!first) return;
        addResult({ path: first.path, outputId: first.id, label: out.length > 1 ? `${first.name} and ${out.length - 1} more` : first.name });
      },
    });
  }
}

function Progress({ id }: { id: string }) {
  const job = useJobs((x) => x.byId[id]);
  if (!job) return null;
  const done = Math.max(0, job.progress);
  return (
    <div>
      <span className={s.line}>{job.message || (job.status === JobStatus.JobQueued ? "Next in line, after what Horizon is already making" : "Starting")}</span>
      <div className={s.row}>
        <div className={s.progress} style={{ flex: 1 }} role="progressbar" aria-label="Exporting the sound" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(done * 100)}>
          <i style={{ width: `${done * 100}%` }} />
        </div>
        <IconButton size="sm" icon="x" label="Cancel" onClick={() => void useJobs.getState().cancel(id)} />
      </div>
    </div>
  );
}

export function ExportSheet({ session }: { session: Session }) {
  const doc = useHorizon((x) => x.doc);
  const jobs = useHorizon((x) => x.jobs);
  const results = useHorizon((x) => x.results);
  const [mix, setMix] = useState<string[]>(["wav"]);
  const [stems, setStems] = useState(true);
  const [bySource, setBySource] = useState(false);
  const [dry, setDry] = useState(false);
  const [flac, setFlac] = useState(false);
  const [midi, setMidi] = useState(false);
  const [sheet, setSheet] = useState(true);
  const [ableton, setAbleton] = useState(false);
  const [making, setMaking] = useState<{ what: string; at: number } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const heard = doc.paths.some((p) => p.blocks.length > 0) && doc.parts.length > 0;

  const piece = async () => {
    await session.flush();
    const id = useHorizon.getState().projectId;
    if (!id) throw new Error("Nothing to save yet");
    return id;
  };
  const make = async (what: string, f: (id: string) => Promise<void>) => {
    if (making) return;
    setMaking({ what, at: 0 });
    try {
      await f(await piece());
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      setMaking(null);
    }
  };

  const sound = () =>
    make("sound", async (id) => {
      follow(session, (await HorizonService.ExportPiece(id, { mix, stems, sourceStems: bySource, dryStems: dry, stemFormat: flac ? "flac" : "wav", midi, sheet, ableton })) ?? []);
    });
  const print = (kind: "scroll" | "cover") =>
    make(kind, async (id) => {
      const { doc: d, bodies } = useHorizon.getState();
      const o = await (kind === "scroll" ? printScroll : printCover)(id, d, bodies);
      addResult({ path: o.path, outputId: o.id, label: o.name });
    });
  const loop = () =>
    make("loop", async (id) => {
      const { doc: d, bodies } = useHorizon.getState();
      abort.current = new AbortController();
      follow(session, await makeLoop(id, d, bodies, (at) => setMaking({ what: "loop", at }), abort.current.signal));
    });

  return (
    <div className={s.sheet} role="region" aria-label="Export" data-scrolls="">
      <div className={s.sheetHead}>
        <h2>Take it with you</h2>
        <IconButton
          icon="x"
          label="Back to the painting"
          onClick={() => {
            abort.current?.abort();
            useHorizon.getState().set({ overlay: null });
          }}
        />
      </div>
      <div className={s.cards}>
        <section className={s.card}>
          <h3>The sound</h3>
          {MIXES.map(([id, name]) => (
            <Check key={id} label={`Mix, ${name}`} on={mix.includes(id)} set={(v) => setMix(v ? [...mix, id] : mix.filter((x) => x !== id))} />
          ))}
          <p className={s.line}>An unmastered mix always comes too. It is the stems, added up.</p>
          <Check label="Stems, one per part" on={stems} set={setStems} />
          <Check label="Stems, one per source" on={bySource} set={setBySource} />
          <Check label="Dry stems" note="without effects or moves" on={dry} set={setDry} />
          <Check label="Stems as FLAC" on={flac} set={setFlac} />
          <Check label="MIDI" note="what Toolbox knows as notes" on={midi} set={setMidi} />
          <Check label="Session sheet" note="tempo, key, who plays when" on={sheet} set={setSheet} />
          <LiveSet on={ableton} set={setAbleton} />
          <Button variant="primary" icon="download" disabled={!heard || !!making} loading={making?.what === "sound"} onClick={() => void sound()}>
            Export
          </Button>
          {!heard && <p className={s.line}>A sketch makes no sound yet. The pictures still work.</p>}
        </section>
        <section className={s.card}>
          <h3>The pictures</h3>
          <p className={s.line}>The long print is the whole song. The cover looks at your pinned moment.</p>
          <Button icon="image" disabled={!!making} loading={making?.what === "scroll"} onClick={() => void print("scroll")}>
            Long print (PNG)
          </Button>
          <Button icon="image" disabled={!!making} loading={making?.what === "cover"} onClick={() => void print("cover")}>
            Square cover (PNG)
          </Button>
          <Button icon="film" disabled={!!making} loading={making?.what === "loop"} onClick={() => void loop()}>
            Slow loop (MP4)
          </Button>
          {making?.what === "loop" && (
            <div className={s.row}>
              <div className={s.progress} style={{ flex: 1 }} role="progressbar" aria-label="Painting the frames" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(making.at * 100)}>
                <i style={{ width: `${making.at * 100}%` }} />
              </div>
              <IconButton size="sm" icon="x" label="Stop painting" onClick={() => abort.current?.abort()} />
            </div>
          )}
        </section>
        {(jobs.length > 0 || results.length > 0) && (
          <section className={`${s.card} ${s.made}`} aria-label="Made">
            <h3>Made</h3>
            {jobs.map((id) => (
              <Progress key={id} id={id} />
            ))}
            {results.map((r) => (
              <LastExport key={r.path} path={r.path} outputId={r.outputId || undefined} moduleId="horizon" label={r.label} name={r.label} />
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
