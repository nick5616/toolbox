/** Ghosts (other songs' shapes under yours) and Linger. */
import { toast } from "@/components";
import { FilesService, HorizonService, JobStatus } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useJobs } from "@/state/jobs";
import type { GhostRef } from "@bindings/modules/horizon/models";
import { activePath, gathering, normPath, songBars, standAlone, withPath, type Doc } from "../model";
import { knock } from "../preview";
import type { Session } from "../session";
import { useHorizon } from "../store";

export type { GhostRef };

const say = (e: unknown, what: string) => toast({ title: `${what}: ${toAppError(e).message}`, tone: "danger" });

/** Traces a song. A song not heard before is listened to first. */
export async function addGhost(session: Session, name: string, paths: string[]): Promise<void> {
  try {
    const made = await HorizonService.MakeGhost(name, paths);
    if (made.ghost) {
      const ghost = made.ghost;
      useHorizon.getState().edit((d) => ({ ...d, ghosts: [...d.ghosts, ghost] }));
      knock(0.3);
      return;
    }
    const jobs = made.jobs ?? [];
    if (!jobs.length) return;
    toast({ title: `Listening to ${name || "that song"}…` });
    let left = jobs.length;
    for (const j of jobs) {
      useJobs.getState().upsert(j);
      session.watchJob(j.id, {
        onDone: (done) => {
          if (done.status !== JobStatus.JobDone) toast({ title: `Couldn't listen: ${done.error || "it didn't say why"}`, tone: "danger" });
          else if (--left === 0) void addGhost(session, name, paths);
        },
      });
    }
  } catch (e) {
    say(e, "No ghost");
  }
}

export async function addGhostFile(session: Session): Promise<void> {
  let got: string[] = [];
  try {
    got = (await FilesService.PickWith("A finished song (or its stems)", [".wav", ".mp3", ".flac", ".m4a", ".aif", ".aiff", ".ogg"], true)) ?? [];
  } catch {
    return;
  }
  if (got.length) await addGhost(session, "", got);
}

export const removeGhost = (id: string): void => useHorizon.getState().edit((d) => ({ ...d, ghosts: d.ghosts.filter((g) => g.id !== id) }));

export const setGhost = (id: string, patch: Partial<GhostRef>): void => useHorizon.getState().edit((d) => ({ ...d, ghosts: d.ghosts.map((g) => (g.id === id ? { ...g, ...patch } : g)) }));

const lengthFor = (d: Doc, g: GhostRef): number => (gathering(d) ? Math.round(g.bars / 4) * 4 : songBars(d));

/** The horizon follows the ghost, and the land grows under it. */
export async function lean(session: Session, g: GhostRef): Promise<void> {
  const d = useHorizon.getState().doc;
  if (!d.parts.length) {
    toast({ title: "Add a sound or two first", tone: "warn" });
    return;
  }
  const stroke = (await HorizonService.LeanOnGhost(g, lengthFor(d, g))) ?? [];
  await session.grow(stroke);
}

/** From a bar on, the opposite of what the ghost does. Pressed again, peace. */
export async function betray(session: Session, g: GhostRef, at: number): Promise<void> {
  const d = useHorizon.getState().doc;
  const from = g.betrayed >= 0 ? -1 : Math.max(0, Math.round(at / 4) * 4);
  try {
    const view = await HorizonService.BetrayGhost(g, from, lengthFor(d, g));
    setGhost(g.id, { betrayed: view.ref.betrayed });
    if (d.parts.length && !gathering(d)) await session.grow(view.stroke ?? []);
  } catch (e) {
    say(e, "Couldn't betray it");
  }
}

/** Holds the idea at a bar twice as long while its Bloom slowly changes. */
export async function linger(session: Session, at: number): Promise<void> {
  const st = useHorizon.getState;
  const d = st().doc;
  if (gathering(d)) return;
  try {
    const got = await HorizonService.Linger(d, at, d.seed + 1);
    const path = normPath(got.path);
    st().edit((x) => ({
      ...x,
      lingered: true,
      seed: x.seed + 1,
      paths: [...x.paths.filter((p) => p.id !== path.id), path.id === activePath(x).id ? { ...path, id: `${path.id}-l${x.seed}` } : path],
      activeId: path.id === activePath(x).id ? `${path.id}-l${x.seed}` : path.id,
      horizon: got.horizon ?? x.horizon,
      pin: got.pin ? { ...got.pin, parts: got.pin.parts ?? [] } : null,
    }));
    st().edit((x) => withPath(x, () => standAlone(x, x.activeId)));
    st().set({ grewAt: performance.now(), grewFrom: got.at, view: { from: -0.5, to: songBars(st().doc) + 0.5 }, sel: null });
    knock(0.6);
    session.walk(Math.max(0, got.at - 8));
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "warn" });
  }
}

/** Offered once in a piece's life, after the land has changed. */
export async function maybeOfferLinger(): Promise<void> {
  const d = useHorizon.getState().doc;
  if (d.lingered || gathering(d)) return;
  const yes = await HorizonService.OffersLinger(d).catch(() => false);
  if (yes && useHorizon.getState().doc === d) useHorizon.getState().set({ lingerOffer: true });
}

/** What the ghosts have to say about each other, in one dry line. */
export async function disagreement(refs: GhostRef[]): Promise<string> {
  if (!refs.length) return "";
  const stats = await HorizonService.GhostStats(refs);
  const lines = stats.lines ?? [];
  if (refs.length > 1) return lines[0] ?? "For once, they agree.";
  const one = stats.songs?.[0];
  return one ? `${one.turns} turns, and it holds one idea for up to ${Math.round(one.longest)} bars. Lay a second one over it and watch them argue.` : "";
}

