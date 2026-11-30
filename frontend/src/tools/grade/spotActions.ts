/**
 * Selective Color's service calls (docs/specs/selective-color.md): loading a picture's saved selections and
 * saving them through the quiet `grade-spots` job, which makes the object masks (SAM on a crop), the colour
 * pieces and the spot map, and answers with the resolved set. Host window only (replicas forward their edits).
 *
 * Saving: every edit of the pieces or edges bumps `spotsRev`; `useSpotsSync` saves (and so redraws) 150 ms
 * after the last such edit, and treatment edits (pop, keep, hue…) 800 ms after the last one, which only
 * persists them (the preview compiles treatments itself). Jobs run one at a time in order; a result is applied
 * whole when nothing was edited since its job left, otherwise its masks, colours and map are merged into the
 * newer selections by id.
 */
import { useEffect } from "react";
import { toast } from "@/components";
import { GradeService, JobStatus, MediaService, type GradeSpotSet, type Job } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { isActive, useJobs } from "@/state/jobs";
import { normalizeSpots, type SpotSet } from "@/grade/spots";
import { kindOfPath, useGrade } from "./store";

const st = () => useGrade.getState();

async function urlsFor(paths: string[]): Promise<Record<string, string>> {
  const pairs = await Promise.all(paths.filter(Boolean).map((p) => MediaService.URLFor(p).then((u) => [p, u] as const, () => null)));
  const out: Record<string, string> = {};
  for (const pr of pairs) if (pr) out[pr[0]] = pr[1];
  return out;
}

/** The files of a set the preview shows: its map and overlays. */
export const spotFiles = (set: SpotSet): string[] => [set.map, ...set.overlays].filter(Boolean);

/** Reads the open picture's saved selections (and whether object selection is installed). */
export async function loadSpots(path: string): Promise<void> {
  if (!path || kindOfPath(path) === "video") return;
  try {
    const [raw, missing] = await Promise.all([GradeService.Spots(path), GradeService.SelectMissing().catch(() => "")]);
    const set = normalizeSpots(raw);
    st().addUrls(await urlsFor(spotFiles(set)));
    if (st().selected !== path) return;
    st().setSpotsState({ selectMissing: missing });
    // Edits made while this was loading win.
    if (st().spotsPath !== path) {
      syncedTreat = treatments(set);
      st().setSpots(set, path);
    }
  } catch {
    // No saved selections.
  }
}

/** Copies what Go made (masks, crops, colours, the map) from `res` into `cur`, by ids. */
export function mergeResolved(cur: SpotSet, res: SpotSet): SpotSet {
  const spots = cur.spots.map((s) => {
    const r = res.spots.find((x) => x.id === s.id);
    if (!r) return s;
    const pieces = s.pieces.map((p) => {
      const q = r.pieces.find((x) => x.id === p.id);
      if (!q) return p;
      const same = JSON.stringify(q.points) === JSON.stringify(p.points);
      return { ...p, mask: same ? q.mask : p.mask, crop: same ? q.crop : p.crop, hex: p.hex || (p.kind === "color" && p.x === q.x && p.y === q.y ? q.hex : "") };
    });
    return { ...s, pieces, limit: { ...s.limit, auto: r.limit.auto } };
  });
  const overlays = cur.spots.map((s) => {
    const k = res.spots.findIndex((x) => x.id === s.id);
    return k >= 0 ? (res.overlays[k] ?? "") : "";
  });
  return { ...cur, spots, map: res.map, overlays, w: res.w, h: res.h };
}

/** Treatment fields (saved, not redrawn). */
const treatments = (set: SpotSet): string => JSON.stringify(set.spots.map((s) => [s.name, s.on, s.keep, s.pop, s.bright, s.warm, s.hue]));

/** Object pieces that never got a mask (their job failed) are dropped. */
const dropPending = (set: SpotSet): SpotSet => ({
  ...set,
  spots: set.spots.map((s) => ({ ...s, pieces: s.pieces.filter((p) => p.kind !== "object" || p.mask !== "") })),
});

let seq = 0;
let applied = 0;
/** The treatments last loaded or sent: edits that come back to them need no save. */
let syncedTreat = "";
/** The spotsRev last sent. */
let sentRev = 0;

function follow(job: Job, done: (j: Job) => void): void {
  useJobs.getState().upsert(job);
  const check = (j: Job | undefined) => !!j && !isActive(j);
  const now = useJobs.getState().byId[job.id];
  if (check(now)) {
    done(now as Job);
    return;
  }
  const stop = useJobs.subscribe((s) => {
    const j = s.byId[job.id];
    if (!check(j)) return;
    stop();
    done(j as Job);
  });
}

/** Saves the open picture's selections now; the answer updates the store. */
export async function saveSpots(): Promise<void> {
  const s = st();
  const path = s.spotsPath || s.selected;
  if (!path || kindOfPath(path) === "video") return;
  const mine = ++seq;
  const rev = s.spotsRev;
  syncedTreat = treatments(s.spots);
  sentRev = rev;
  st().setSpotsState({ busy: true });
  let job: Job;
  try {
    job = await GradeService.SaveSpots(path, s.spots as unknown as GradeSpotSet);
  } catch (e) {
    if (mine === seq) st().setSpotsState({ busy: false, error: toAppError(e).message });
    return;
  }
  follow(job, (j) => {
    void (async () => {
      if (mine === seq) st().setSpotsState({ busy: false });
      if (st().selected !== path) return;
      if (j.status !== JobStatus.JobDone) {
        if (j.status === JobStatus.JobCancelled) return;
        const msg = j.error || "Couldn't make the selection";
        st().setSpotsState({ error: msg });
        if (mine === seq) st().setSpots(dropPending(st().spots), path);
        toast({ title: msg, description: j.errorHint || undefined, tone: "danger" });
        return;
      }
      let res: SpotSet;
      try {
        res = normalizeSpots(JSON.parse(j.resultJson || "{}") as unknown);
      } catch {
        return;
      }
      st().addUrls(await urlsFor(spotFiles(res)));
      if (mine < applied || st().selected !== path) return;
      applied = mine;
      const now = st();
      now.setSpots(now.spotsRev === rev && JSON.stringify(now.spots.spots.map((x) => x.id)) === JSON.stringify(res.spots.map((x) => x.id)) ? res : mergeResolved(now.spots, res), path);
    })();
  });
}


/**
 * Saves edits not sent yet and waits for the selections job (an export reads the saved selections). Gives up
 * waiting after a minute.
 */
export async function flushSpots(): Promise<void> {
  const s = st();
  if (s.spotsPath && s.spotsPath === s.selected && (s.spotsRev !== sentRev || treatments(s.spots) !== syncedTreat)) await saveSpots();
  if (!st().spotsBusy) return;
  await new Promise<void>((resolve) => {
    const t = setTimeout(done, 60_000);
    const stop = useGrade.subscribe((x) => !x.spotsBusy && done());
    function done() {
      clearTimeout(t);
      stop();
      resolve();
    }
  });
}

/** Saves the selections after edits (mount once, in the window that hosts the store). */
export function useSpotsSync(): void {
  useEffect(() => {
    let geomTimer: ReturnType<typeof setTimeout> | undefined;
    let treatTimer: ReturnType<typeof setTimeout> | undefined;
    let lastRev = st().spotsRev;
    let lastTreat = treatments(st().spots);
    const stop = useGrade.subscribe((s) => {
      if (s.spotsRev !== lastRev) {
        lastRev = s.spotsRev;
        lastTreat = treatments(s.spots);
        clearTimeout(geomTimer);
        clearTimeout(treatTimer);
        geomTimer = setTimeout(() => void saveSpots(), 150);
        return;
      }
      const t = treatments(s.spots);
      if (t === lastTreat) return;
      lastTreat = t;
      if (t !== syncedTreat && s.spotsPath === s.selected) {
        clearTimeout(treatTimer);
        treatTimer = setTimeout(() => void saveSpots(), 800);
      }
    });
    return () => {
      stop();
      clearTimeout(geomTimer);
      clearTimeout(treatTimer);
    };
  }, []);
}
