/**
 * Keep it going: the hands of the DJ who takes over (autopilot.ts chooses).
 * It looks once a bar while the music plays, has at most one song ready, and
 * stands back for a whole turn when she does something herself.
 */
import { LEAD, moveAt, pick, TURN_BARS, type Candidate, type Now, type Turn } from "./autopilot";
import type { Queued } from "./mix/types";

/** What it shows. */
export interface Going {
  on: boolean;
  turn: Turn;
  /** The song that comes next ("" = none). */
  next: string;
  /** Bars until it starts to come in (-1 = not known yet). */
  bars: number;
  ready: boolean;
  /** She did something: it is letting her have a turn. */
  waiting: boolean;
  /** Nothing else to play. */
  alone: boolean;
}

/** What it needs of the board. */
export interface Desk {
  going(): Going;
  show(p: Partial<Going>): void;
  playing(): boolean;
  /** The bar the session is in. */
  bar(): number;
  /** The song in front ("" = none). */
  leader(): string;
  place(stream: string): { bar: number; bars: number };
  parts(stream: string): number[];
  /** Songs are still on their way in or out. */
  fading(): boolean;
  fadeBars(): number;
  queue(): Queued[];
  /** Her songs that aren't on the stage, with what is known about each. */
  songs(skip: ReadonlySet<string>): Promise<Candidate[]>;
  history(): readonly string[];
  now(): Now;
  /** Gets a song ready to come in; throws if it can't be played. */
  ready(paths: string[]): Promise<void>;
  /** Brings it in at a bar; the stream it stands in ("" = it couldn't). */
  bring(song: { id: string; name: string; paths: string[] }, fade: number, atBar: number): Promise<string>;
}

interface Next {
  /** Its place in her queue ("" = picked from her songs). */
  queued: string;
  name: string;
  paths: string[];
  ready: boolean;
}

export const songKey = (paths: readonly string[]): string => [...paths].sort()[0] ?? "";

export class AutoDj {
  private turn: { stream: string; start: number } | null = null;
  private next: Next | null = null;
  private choosing = false;
  private moving = false;
  private seed = 1;
  private run = 0;
  /** Counts what she did, to know if she did something while a song was on its way. */
  private hers = 0;
  /** Songs that failed: not tried again. */
  private readonly failed = new Set<string>();

  constructor(private readonly desk: Desk) {}

  start(seed = Math.floor(Math.random() * 2 ** 31)): void {
    this.reset();
    this.seed = seed;
    this.desk.show({ on: true });
    this.look();
  }

  stop(): void {
    this.reset();
    this.desk.show({ on: false });
  }

  /** A new stage, or off: nothing of the last turn holds. */
  reset(): void {
    this.run++;
    this.turn = null;
    this.next = null;
    this.choosing = this.moving = false;
    this.desk.show({ next: "", bars: -1, ready: false, waiting: false, alone: false });
  }

  /** She did something: her turn now, a whole one. */
  touched(): void {
    if (!this.desk.going().on || !this.desk.playing()) return;
    this.hers++;
    if (this.turn) this.turn.start = this.desk.bar();
    this.desk.show({ waiting: true });
    this.look();
  }

  /** The session's clock goes back to nothing: the turn starts over. */
  clockReset(): void {
    this.turn = null;
  }

  /** A rewind: the song's turn is that much longer. */
  rewound(bars: number): void {
    if (this.turn) this.turn.start += bars;
    this.look();
  }

  /** Once a bar (and when something changes). */
  look(): void {
    const desk = this.desk;
    if (!desk.going().on || !desk.playing() || this.moving) return;
    const lead = desk.leader();
    if (!lead) return;
    const now = desk.bar();
    if (this.turn?.stream !== lead) this.turn = { stream: lead, start: now };
    this.line();
    const next = this.next;
    if (!next) return void desk.show({ next: "", bars: -1, ready: false });
    const at = this.due(now);
    desk.show({ next: next.name, bars: at - now, ready: next.ready });
    if (next.ready && at - now <= LEAD && !desk.fading()) void this.move(next, at);
  }

  private due(now: number): number {
    const lead = this.turn!.stream;
    const place = this.desk.place(lead);
    return moveAt({ start: this.turn!.start, now, stay: TURN_BARS[this.desk.going().turn], fade: this.desk.fadeBars(), local: place.bar, loop: place.bars, sections: this.desk.parts(lead) });
  }

  /** Settles what comes next: her queue first, always. */
  private line(): void {
    const queue = this.desk.queue();
    const first = queue.find((q) => !this.failed.has(songKey(q.paths)));
    if (this.next?.queued && !queue.some((q) => q.id === this.next!.queued)) this.next = null;
    if (first) {
      if (this.next?.queued !== first.id) this.next = { queued: first.id, name: first.name, paths: first.paths, ready: false };
      // it is being listened to already; then it is only looked over
      if (first.ready && !this.next.ready && !this.choosing) void this.check(this.next);
      this.desk.show({ alone: false });
    } else if (!this.next && !this.choosing) void this.choose();
  }

  private async check(next: Next): Promise<void> {
    const run = this.run;
    this.choosing = true;
    try {
      await this.desk.ready(next.paths);
      next.ready = true;
    } catch {
      this.failed.add(songKey(next.paths));
      if (this.next === next) this.next = null;
    }
    if (run !== this.run) return;
    this.choosing = false;
    this.look();
  }

  private async choose(): Promise<void> {
    const run = this.run;
    this.choosing = true;
    const songs = await this.desk.songs(this.failed);
    if (run !== this.run) return;
    // she queued one meanwhile
    if (this.next) {
      this.choosing = false;
      return this.look();
    }
    const c = pick(songs, this.desk.now(), this.desk.history(), this.seed);
    this.desk.show({ alone: !c });
    if (!c) {
      this.choosing = false;
      return;
    }
    const next: Next = { queued: "", name: c.name, paths: c.paths, ready: false };
    this.next = next;
    this.look();
    await this.check(next);
  }

  private async move(next: Next, at: number): Promise<void> {
    const run = this.run;
    const hers = this.hers;
    this.moving = true;
    this.desk.show({ bars: 0 });
    let stream = "";
    try {
      stream = await this.desk.bring({ id: next.queued, name: next.name, paths: next.paths }, this.desk.fadeBars(), at);
    } catch (e) {
      console.warn("keep it going", e);
    }
    if (run !== this.run) return;
    this.moving = false;
    this.next = null;
    if (!stream) this.failed.add(songKey(next.paths));
    else {
      const hands = hers !== this.hers;
      this.turn = { stream, start: hands ? this.desk.bar() : at };
      this.desk.show({ waiting: hands, next: "", bars: -1, ready: false });
    }
  }
}
