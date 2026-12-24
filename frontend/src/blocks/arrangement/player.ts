/**
 * LanePlayer: one plain transport over the live mixer, for tools that think in
 * bars. It makes its engine at the first play, keeps playing while the plan
 * changes, and only one player in a window sounds at a time.
 */
import { speakers } from "@/lib/volume";
import * as React from "react";
import { useAppWindow } from "@/desktop/window/context";
import { fetchAll } from "@/viz/analysis";
import { MediaService } from "@/lib/api";
import { createLiveEngine, type Engine } from "../live-audio/engine";
import type { Levels, SoundPlan } from "../live-audio/types";
import { laneMatches, normalizePlan, stepPlan, stripsOf, type PlanInput, type Strips } from "./planDiff";
import { barSeconds } from "./fmt";

export type { PlanInput } from "./planDiff";

export interface LoopRegion {
  from: number;
  to: number;
}

export interface PlayerState {
  playing: boolean;
  /** Sounds are being read. */
  loading: boolean;
  /** A plan with something in it is here. */
  ready: boolean;
  /** A plain sentence, or "". */
  error: string;
  soundOff: boolean;
  loop: LoopRegion | null;
  /** A hover preview is sounding. */
  previewing: boolean;
  tempoBpm: number;
  /** The plan's length. */
  bars: number;
  muted: readonly string[];
  soloed: readonly string[];
}

export interface LanePlayerOptions {
  /** A sound's path to a URL the window can fetch (default: the media server). */
  urlFor?: (path: string) => Promise<string>;
  /** Players with the same window id take turns. */
  windowId?: string;
  /** For tests. */
  createEngine?: () => Promise<Engine>;
  /** For tests: the wait between the two halves of a change. */
  settle?: (ms: number) => Promise<void>;
}

export interface AuditionOptions {
  path: string;
  /** Where its best second starts (arrange.Body.bestMs). */
  fromMs?: number;
  seconds?: number;
  gainDb?: number;
}

/** Changes closer together than this are sent once. */
export const DEBOUNCE_MS = 40;
const MAX_WAIT_MS = 120;
const SETTLE_MS = 30;
/** After a jump, reports of where the mixer was are not believed for this long. */
const DEAF_MS = 150;
/** The mixer fades out for 10 ms on stop; playing again sooner would cut in. */
const STOP_MS = 25;

const players = new Set<LanePlayer>();

const plain = (e: unknown): string => (e instanceof Error && e.message ? e.message : "Sound couldn't play");

export class LanePlayer {
  private engine: Engine | null = null;
  private making: Promise<Engine> | null = null;
  private unbind: Array<() => void> = [];
  private wanted: SoundPlan | null = null;
  /** The plan as the mixer last got it, and its JSON as asked for. */
  private sent: SoundPlan | null = null;
  private sentText = "";
  private strips: Strips = {};
  private main: { plan: SoundPlan | null; bar: number; playing: boolean } | null = null;
  private previewEnd = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private since = 0;
  private chain: Promise<void> = Promise.resolve();
  private updatedAt = 0;
  private stoppedAt = 0;
  private listeners = new Set<() => void>();
  private heads = new Set<(bar: number) => void>();
  private head = 0;
  private deafUntil = 0;
  private audio: AudioContext | null = null;
  private voice: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private sounds = new Map<string, Promise<AudioBuffer>>();
  private wish = 0;
  private gen = 0;
  private state: PlayerState = {
    playing: false, loading: false, ready: false, error: "", soundOff: false, loop: null, previewing: false,
    tempoBpm: 120, bars: 0, muted: [], soloed: [],
  };

  constructor(private opts: LanePlayerOptions = {}) {
    players.add(this);
  }

  // ---------- state ----------

  getState = (): PlayerState => this.state;

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  /** The playhead in bars, about 60 times a second while sounding, without React. */
  subscribePlayhead = (cb: (bar: number) => void): (() => void) => {
    this.heads.add(cb);
    cb(this.head);
    return () => this.heads.delete(cb);
  };

  bar = (): number => this.head;

  /** What is coming out now, for pictures. */
  level = (id = "master"): Levels => this.engine?.levels(id) ?? { rms: 0, peak: 0, low: 0, mid: 0, high: 0 };

  private set(patch: Partial<PlayerState>): void {
    let changed = false;
    for (const k of Object.keys(patch) as (keyof PlayerState)[]) changed ||= patch[k] !== this.state[k];
    if (!changed) return;
    this.state = { ...this.state, ...patch };
    for (const cb of [...this.listeners]) cb();
  }

  private moveHead(bar: number): void {
    if (bar === this.head) return;
    this.head = bar;
    for (const cb of this.heads) cb(bar);
  }

  private get barSec(): number {
    return barSeconds((this.sent ?? this.wanted)?.tempoBpm ?? this.state.tempoBpm);
  }

  // ---------- the engine ----------

  private async ensure(): Promise<Engine> {
    if (this.engine) return this.engine;
    const gen = this.gen;
    this.making ??= (this.opts.createEngine ?? createLiveEngine)().then((engine) => {
      if (gen !== this.gen) {
        void engine.dispose();
        throw new Error("Sound was closed");
      }
      this.engine = engine;
      this.unbind = [
        engine.onState((s) => this.onEngine(s.playing, s.sec)),
        engine.onError((m) => this.set({ error: m })),
      ];
      return engine;
    });
    try {
      return await this.making;
    } finally {
      this.making = null;
    }
  }

  private onEngine(playing: boolean, sec: number): void {
    if (!this.state.playing || !playing || Date.now() < this.deafUntil) return;
    const bar = sec / this.barSec;
    this.moveHead(bar);
    if (this.state.previewing && bar >= this.previewEnd) {
      void this.endPreview();
      return;
    }
    if (!this.state.loop && this.sent && sec >= this.sent.seconds - 0.001) {
      this.pause();
      this.seek(0);
    }
  }

  private urlFor = (path: string): Promise<string> => (this.opts.urlFor ?? ((p: string) => MediaService.URLFor(p)))(path);

  /** Gets `wanted` to the mixer: a load the first time, then changes. */
  private sync(): Promise<void> {
    const run = this.chain.then(async () => {
      const engine = this.engine;
      const next = this.wanted;
      if (!engine || !next) return;
      const text = JSON.stringify(next);
      if (text === this.sentText) return;
      const before = this.sent;
      const oldBar = this.head;
      this.set({ loading: true });
      try {
        if (!before) {
          this.strips = stripsOf(next);
          await engine.load(next, this.urlFor);
          this.sent = next;
          this.applyMix(next);
          if (this.state.loop) this.sendLoop();
          if (oldBar) engine.seek(oldBar * barSeconds(next.tempoBpm));
          this.deafUntil = Date.now() + DEAF_MS;
        } else {
          // The mixer is still crossfading the last change: let it finish.
          const early = this.updatedAt + SETTLE_MS - Date.now();
          if (early > 0 && this.state.playing) await this.wait(early);
          const step = stepPlan(before, next, this.strips);
          if (step.prime) {
            await engine.update(step.prime);
            this.applyMix(step.prime);
            if (this.state.playing) await this.wait(SETTLE_MS);
          }
          // Stopped, there is nothing to fade: leftovers go.
          const full = this.state.playing ? step.full : next;
          if (!this.state.playing) this.strips = stripsOf(next);
          await engine.update(full);
          this.updatedAt = Date.now();
          for (const s of step.sets) engine.set(s.target, s.control, s.value, 0.03);
          this.sent = full;
          this.applyMix(full);
          if (next.tempoBpm !== before.tempoBpm) {
            // The same bar is at another time now.
            engine.seek(oldBar * barSeconds(next.tempoBpm));
            if (this.state.loop) this.sendLoop();
          }
        }
        this.sentText = text;
        this.set({ loading: false, error: "" });
      } catch (e) {
        this.set({ loading: false, error: plain(e) });
        throw e;
      }
    });
    this.chain = run.catch(() => {});
    return run;
  }

  private wait(ms: number): Promise<void> {
    return this.opts.settle ? this.opts.settle(ms) : new Promise<void>((r) => setTimeout(r, ms));
  }

  // ---------- plan ----------

  /** The piece to play. While playing, the change is heard without a gap. */
  setPlan(plan: PlanInput | null): void {
    const next = plan ? normalizePlan(plan) : null;
    if (this.state.previewing && this.main) {
      this.main.plan = next;
      return;
    }
    this.want(next);
    if (!this.engine || !this.sent) return;
    const now = Date.now();
    if (this.timer) clearTimeout(this.timer);
    else this.since = now;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.sync().catch(() => {});
    }, Math.max(0, Math.min(DEBOUNCE_MS, this.since + MAX_WAIT_MS - now)));
  }

  private want(next: SoundPlan | null): void {
    // Nothing to play is silence over the lanes that were there.
    this.wanted = next ?? (this.sent ? { ...this.sent, lanes: [], master: [], seconds: 0 } : null);
    this.set({
      ready: !!next && next.lanes.length > 0,
      tempoBpm: next?.tempoBpm ?? this.state.tempoBpm,
      bars: next ? next.seconds / barSeconds(next.tempoBpm) : 0,
    });
  }

  private flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    return this.sync();
  }

  // ---------- transport ----------

  private takeOver(): void {
    for (const p of players) if (p !== this && p.opts.windowId === this.opts.windowId) p.quiet();
  }

  /** Stops whatever this player is sounding. */
  quiet(): void {
    this.stopAudition();
    if (this.state.previewing) void this.endPreview(false);
    this.pause();
  }

  async play(fromBar?: number): Promise<void> {
    if (this.state.soundOff || !this.wanted) return;
    const wish = ++this.wish;
    this.takeOver();
    if (fromBar !== undefined) this.moveHead(Math.max(0, fromBar));
    else if (this.state.bars > 0 && this.head >= this.state.bars - 1e-3 && !this.state.loop) this.moveHead(0);
    this.set({ playing: true });
    try {
      const engine = await this.ensure();
      await this.flush();
      const early = this.stoppedAt + STOP_MS - Date.now();
      if (early > 0) await this.wait(early);
      if (wish !== this.wish || this.sent === null) return;
      this.deafUntil = Date.now() + DEAF_MS;
      await engine.play(this.head * barSeconds(this.sent.tempoBpm));
    } catch (e) {
      if (wish === this.wish) this.set({ playing: false, previewing: false, error: plain(e) });
    }
  }

  pause(): void {
    this.wish++;
    if (!this.state.playing) return;
    this.engine?.stop();
    this.stoppedAt = Date.now();
    this.set({ playing: false });
  }

  toggle = (): Promise<void> => {
    if (this.state.previewing) {
      this.hold();
      return Promise.resolve();
    }
    if (this.state.playing) {
      this.pause();
      return Promise.resolve();
    }
    return this.play();
  };

  seek = (bar: number): void => {
    this.moveHead(Math.max(0, bar));
    this.deafUntil = Date.now() + DEAF_MS;
    this.engine?.seek(this.head * this.barSec);
  };

  private sendLoop(): void {
    const r = this.state.loop;
    this.engine?.set("master", "loop", r ? (r.to - r.from) * this.barSec : 0);
  }

  /** Repeats a region (null: off). Playing outside it, the playhead moves to its start. */
  loop(region: LoopRegion | null): void {
    const next = region && region.to - region.from > 1 / 64 ? { from: Math.max(0, region.from), to: region.to } : null;
    const before = this.state.loop;
    this.set({ loop: next });
    if (!next) {
      this.sendLoop();
      return;
    }
    // The mixer anchors a loop where it is: jump first when the start moved.
    this.sendLoop();
    const outside = this.head < next.from - 1e-3 || this.head >= next.to - 1e-3;
    if (outside || before?.from !== next.from) {
      const inside = !outside;
      this.seek(next.from);
      if (inside) this.sendLoop();
    }
  }

  setSoundOff(off: boolean): void {
    if (off) this.quiet();
    this.set({ soundOff: off });
  }

  // ---------- mute and solo ----------

  private applyMix(plan: SoundPlan): void {
    const e = this.engine;
    if (!e) return;
    for (const l of plan.lanes) {
      e.set(l.id, "mute", this.state.muted.some((k) => laneMatches(l.id, k)) ? 1 : 0);
      e.set(l.id, "solo", this.state.soloed.some((k) => laneMatches(l.id, k)) ? 1 : 0);
    }
  }

  private mix(key: "muted" | "soloed", id: string, on: boolean): void {
    const rest = this.state[key].filter((k) => k !== id);
    this.set({ [key]: on ? [...rest, id] : rest } as Partial<PlayerState>);
    if (this.sent) this.applyMix(this.sent);
  }
  /** `key` is a plan lane id, a part or a source id. Heard at once. */
  setMute = (key: string, on: boolean): void => this.mix("muted", key, on);
  setSolo = (key: string, on: boolean): void => this.mix("soloed", key, on);

  // ---------- hearing a moment ----------

  /** Plays one source's best second, quietly, over whatever is playing. */
  async audition({ path, fromMs = 0, seconds = 1, gainDb = -10 }: AuditionOptions): Promise<void> {
    if (this.state.soundOff) return;
    this.stopAudition();
    for (const p of players) if (p !== this && p.opts.windowId === this.opts.windowId) p.quiet();
    const mine = this.voiceWish;
    try {
      const engine = await this.ensure();
      this.audio ??= engine.context ?? new AudioContext();
      const ctx = this.audio;
      let sound = this.sounds.get(path);
      if (!sound) {
        sound = this.urlFor(path)
          .then((url) => fetchAll(url))
          .then((bytes) => ctx.decodeAudioData(bytes.slice().buffer as ArrayBuffer));
        this.sounds.set(path, sound);
        sound.catch(() => this.sounds.delete(path));
        if (this.sounds.size > 12) this.sounds.delete(this.sounds.keys().next().value!);
      }
      const buffer = await sound;
      if (mine !== this.voiceWish) return;
      if (ctx.state === "suspended") await ctx.resume();
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = buffer;
      const from = Math.min(Math.max(0, fromMs / 1000), Math.max(0, buffer.duration - 0.05));
      const length = Math.min(seconds, buffer.duration - from);
      const level = Math.pow(10, gainDb / 20);
      const t = ctx.currentTime;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(level, t + 0.02);
      gain.gain.setValueAtTime(level, t + Math.max(0.02, length - 0.06));
      gain.gain.linearRampToValueAtTime(0, t + length);
      source.connect(gain).connect(speakers(ctx));
      source.start(t, from, length);
      this.voice = { source, gain };
    } catch (e) {
      this.set({ error: plain(e) });
    }
  }

  private voiceWish = 0;

  stopAudition(): void {
    this.voiceWish++;
    const v = this.voice;
    this.voice = null;
    if (!v || !this.audio) return;
    const t = this.audio.currentTime;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(v.gain.gain.value, t);
    v.gain.gain.linearRampToValueAtTime(0, t + 0.02);
    v.source.stop(t + 0.03);
  }

  /**
   * Plays `seconds` of a plan from a bar (hovering a print), then goes back to
   * what was there. `hold()` keeps it instead.
   */
  async preview(plan: PlanInput, fromBar = 0, seconds = 8): Promise<void> {
    if (this.state.soundOff) return;
    this.stopAudition();
    this.main ??= { plan: this.wanted, bar: this.head, playing: this.state.playing };
    const next = normalizePlan(plan);
    this.set({ previewing: true, loop: null });
    this.sendLoop();
    this.previewEnd = fromBar + seconds / barSeconds(next.tempoBpm);
    this.want(next);
    this.moveHead(fromBar);
    if (this.state.playing && this.sent) {
      try {
        await this.flush();
        this.seek(fromBar);
      } catch {
        await this.endPreview();
      }
      return;
    }
    await this.play(fromBar);
  }

  /** The preview goes on as the piece being played. */
  hold(): void {
    if (!this.state.previewing) return;
    this.main = null;
    this.set({ previewing: false });
  }

  async endPreview(resume = true): Promise<void> {
    const back = this.main;
    if (!this.state.previewing || !back) return;
    this.main = null;
    this.pause();
    this.set({ previewing: false });
    this.want(back.plan);
    this.moveHead(back.bar);
    if (back.playing && resume) await this.play(back.bar);
    else {
      this.seek(back.bar);
      if (this.engine) await this.flush().catch(() => {});
    }
  }

  // ---------- letting go ----------

  /** Gives the audio back. The player can be used again. */
  release(): void {
    this.gen++;
    this.wish++;
    this.stopAudition();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const u of this.unbind) u();
    this.unbind = [];
    const engine = this.engine;
    this.engine = null;
    this.sent = null;
    this.sentText = "";
    if (this.main) this.wanted = this.main.plan;
    this.main = null;
    const own = this.audio !== engine?.context ? this.audio : null;
    this.audio = null;
    this.sounds.clear();
    void engine?.dispose();
    void own?.close();
    this.set({ playing: false, loading: false, previewing: false });
  }
}

/** The window's player. Its audio is given back when the window sleeps or closes. */
export function useLanePlayer(options: Omit<LanePlayerOptions, "windowId"> = {}): LanePlayer {
  const win = useAppWindow();
  const opts = React.useRef(options);
  opts.current = options;
  const [player] = React.useState(
    () =>
      new LanePlayer({
        windowId: win?.id ?? "",
        urlFor: (p) => (opts.current.urlFor ?? ((x: string) => MediaService.URLFor(x)))(p),
        createEngine: options.createEngine,
        settle: options.settle,
      }),
  );
  React.useEffect(() => {
    players.add(player);
    const hide = () => player.release();
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("pagehide", hide);
      player.release();
      players.delete(player);
    };
  }, [player]);
  return player;
}

export function useLanePlayerState(player: LanePlayer): PlayerState {
  return React.useSyncExternalStore(player.subscribe, player.getState, player.getState);
}
