/**
 * Jam as a mixer of any number of songs (docs/specs/phase-29-round5.md, J).
 * The contract between the board (store.ts, mix/slots.ts) and the mixer the
 * hands are on (mix/*.tsx). Frozen while both are being built.
 *
 * A stream is any set of stems with one fader, one transport and one effect
 * chain: usually a song. A channel's `side` is its stream's id.
 */
import type { Limits, Slots } from "./slots";

export interface Stream {
  id: string;
  /** The song's name, or what she called it. */
  name: string;
  /** "#rrggbb". */
  color: string;
  /** Where its fader is, 0..1. */
  fader: number;
  muted: boolean;
  /** The song's key when she corrected it ("" = as it was heard). */
  key: string;
  /** Not kept on the beat: she moves it herself. */
  free: boolean;
  /** Moved against the others by hand, seconds. */
  nudge: number;
}

/** Whose drums it follows: its own ("drives"), the driver's, nobody's, or it is still finding the beat. */
export type SyncState = "drives" | "locked" | "free" | "finding";

/** What the blend is doing to one stem right now. */
export interface Pull {
  /** dB taken off (0 or below) to make room. */
  db: number;
  /** Bass taken out of the way as well, 0..1. */
  low: number;
  /** Plain words: "makes room for Vocals · Creep". */
  why: string;
}

export interface MixState {
  streams: Stream[];
  /** Strictly add/subtract: a fader moves nothing but itself. */
  strict: boolean;
  /** How many of each kind may play at once (0 = any number). */
  limits: Limits;
  /** By channel id: playing, waiting for a place, resting, or not wanted. */
  places: Slots["state"];
  /** How many of each kind play now. */
  counts: Slots["playing"];
  /** By stream id. */
  sync: Record<string, SyncState>;
  /** By channel id; missing = nothing. */
  pulls: Record<string, Pull>;
  /** A stream's fader as it comes out after the others' pulls, 0..1, for the ghost. */
  heard: Record<string, number>;
  /** What comes in next, in order. */
  queue: Queued[];
  /** By stream or channel id. */
  chains: Record<string, Fx[]>;
  keyMatch: KeyMatch;
  /** The stream whose key the others follow ("" = the first), or "key:G major" once that song has left: the set stays in its key. */
  keyHost: string;
  /** By channel id; missing = with its song. */
  tunes: Record<string, Tune>;
  /** Channels whose copy in the new key is still being made: they play as before until then. */
  tuning: string[];
  /** Streams on their way out: they go when they are silent, unless she takes hold of them. */
  leaving: string[];
}

export interface Queued {
  id: string;
  name: string;
  paths: string[];
  /** Loaded, on the beat and in tempo. */
  ready: boolean;
}

/** One device in a stream's or a stem's own chain. */
export interface Fx {
  id: string;
  /** A device in blocks/dsp. */
  device: string;
  off: boolean;
  params: Record<string, number>;
}

/** How the songs follow the host's key: each in its own, up to three semitones, or all the way. */
export type KeyMatch = "" | "close" | "exact";

/** One stem's own tuning (modules/jam Tune). */
export interface Tune {
  /** "" with its song, "own" as recorded, "hand" at `semitones`. */
  key: string;
  semitones: number;
  /** Formants when the pitch moves: "keep", "follow", "" = voices keep. */
  voice: string;
  /** Formants moved by themselves, semitones. */
  tone: number;
}

/** Methods the board (`jamBoard()`) gains. Every one is recorded in the take. */
export interface MixBoard {
  /** Live while dragging; the others make room unless `strict`. */
  setFader(stream: string, value: number): void;
  setStrict(on: boolean): void;
  setLimit(kind: keyof Limits, n: number): void;
  setWant(channel: string, value: number): void;
  setSync(stream: string, on: boolean): void;
  nudge(stream: string, sec: number): void;
  /** Takes hold of a stem or stream the blend has moved: from now on it is hers. */
  hold(target: string): void;
  release(target: string): void;
  addStream(name?: string): string;
  removeStream(id: string): void;
  /** Takes whole songs off the stage, with a way back. */
  clearStreams(ids: string[]): void;
  renameStream(id: string, name: string): void;
  /** Moves a stem without a gap; "new" makes a stream of its own. */
  moveChannel(channel: string, stream: string | "new"): void;
  /** Where a stream is in its song, seconds and bars. */
  streamAt(id: string): { sec: number; bar: number; bars: number; part: string };
  /** Jumps a stream to a bar of its song, on the snap. */
  jumpStream(id: string, bar: number): void;
  nextPart(id: string, dir?: 1 | -1): void;
  playStream(id: string, on: boolean): void;
  addFx(target: string, device: string): string;
  setFx(target: string, id: string, p: Partial<Pick<Fx, "off" | "params">>): void;
  moveFx(target: string, id: string, to: number): void;
  removeFx(target: string, id: string): void;
  setKeys(host: string, match: KeyMatch): void;
  /** Corrects the key a stream's song was heard in ("" = as heard). */
  setStreamKey(id: string, key: string): void;
  setTune(channel: string, p: Partial<Tune>): void;
  queueSongs(paths: string[]): Promise<void>;
  /** Brings the next song in over so many bars (0 = on the next bar line); with `swap` the one there longest fades out as it rises, and goes. */
  bringIn(id: string, bars: number, swap: boolean): void;
  unqueue(id: string): void;
}
