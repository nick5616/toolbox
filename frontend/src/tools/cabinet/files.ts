/** Reading a file of your own: where the engine fetches it, and what the window learns from it first. */
import { ArrangeService, JobStatus, MediaService } from "@/lib/api";
import { useJobs } from "@/state/jobs";
import { fetchAll } from "@/viz/analysis";
import type { SoundChord } from "@/blocks/live-audio/types";
import { envelope, type Envelope } from "./listen";
import { builtinUrl, RATE, type Stereo } from "./loops";
import type { FileSource } from "./plan";

export const AUDIO_EXTS = ["wav", "mp3", "flac", "m4a", "aac", "ogg", "opus", "aif", "aiff", "wma", "mp4", "mov", "mkv", "webm"];

export const isAudioPath = (p: string): boolean => AUDIO_EXTS.includes(p.split(".").pop()?.toLowerCase() ?? "");

/** For LiveEngine.load: built-ins are computed here, files come from the media server. */
export async function urlFor(path: string): Promise<string> {
  return builtinUrl(path) ?? (await MediaService.URLFor(path));
}

async function decode(path: string): Promise<Stereo> {
  // media URLs answer a few MiB at a time: one plain fetch would cut a long file short
  const bytes = await fetchAll(await urlFor(path));
  const ctx = new OfflineAudioContext(2, 1, RATE);
  const audio = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const L = audio.getChannelData(0);
  return { L, R: audio.numberOfChannels > 1 ? audio.getChannelData(1) : L };
}

export const baseName = (p: string): string => p.split(/[\\/]+/).filter(Boolean).pop() ?? p;

/** A file name as a song title: no extension, no video id, no "(Lyrics)". */
export function title(path: string): string {
  const name = baseName(path).replace(/\.[A-Za-z0-9]{2,5}$/, "");
  const clean = name
    .replace(/\s*\[[A-Za-z0-9_-]{11}\]/g, "")
    .replace(/\s*\((official[^)]*|lyrics?[^)]*|audio|visuali[sz]er)\)/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return clean || name;
}

/** Decodes the file once: its length and loudness over time. It can play right after this. */
export async function readFile(path: string): Promise<{ file: FileSource; env: Envelope }> {
  const sound = await decode(path);
  const env = envelope(sound, RATE);
  if (!(env.seconds > 0.05)) throw new Error("no sound");
  return { file: { path, name: title(path), seconds: sound.L.length / RATE, bpm: 0, downbeat: 0, key: "", chords: [] }, env };
}

/** One chord a bar from the analysis' per-beat labels ("Dm", "Bb"), timed from the first downbeat. */
export function barChords(labels: readonly string[], bpm: number, downbeat: number): SoundChord[] {
  const roots: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const out: SoundChord[] = [];
  let last = "";
  for (let beat = 0; beat < labels.length; beat += 4) {
    const label = labels[beat] ?? "";
    const m = /^([A-G])([#b]?)(m(?!aj))?/.exec(label);
    if (!m || label === last) continue;
    last = label;
    const root = 48 + roots[m[1]!]! + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
    out.push({ sec: downbeat + (beat * 60) / bpm, notes: [root, root + (m[3] ? 3 : 4), root + 7, root + 12] });
  }
  return out;
}

function finished(ids: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    let off = () => {};
    const look = () => {
      const jobs = ids.map((id) => useJobs.getState().byId[id]);
      if (jobs.some((j) => !j || j.status === JobStatus.JobQueued || j.status === JobStatus.JobRunning)) return;
      off();
      if (jobs.every((j) => j!.status === JobStatus.JobDone)) resolve();
      else reject(new Error("listening failed"));
    };
    off = useJobs.subscribe(look);
    look();
  });
}

/** The app's own ears: the beat grid, key and chords (a job; cached after the first time). */
export async function analyse(path: string): Promise<Pick<FileSource, "bpm" | "downbeat" | "key" | "chords">> {
  let t = await ArrangeService.Track(path);
  if (!t) {
    const jobs = (await ArrangeService.Prepare([{ path, role: "" as never, words: [] }], { bpm: 0, group: false, force: false })) ?? [];
    await finished(jobs.map((j) => j.id));
    t = await ArrangeService.Track(path);
  }
  if (!t) throw new Error("nothing came back");
  const bpm = Math.round(t.grid.bpm * 100) / 100;
  const downbeat = t.grid.firstMs / 1000;
  return { bpm, downbeat, key: t.key, chords: bpm > 0 ? barChords(t.chords ?? [], bpm, downbeat) : [] };
}
