/**
 * The blend: what every stem gives up so that the song being raised is heard.
 * A pure function of where the faders are, what each stem is and plays right
 * now, and which phrase it is (voices, basses and drums trade by phrase). It
 * keeps no memory: the same position gives the same result however she got
 * there, except for what she is holding.
 */
import type { Pull } from "./types";

export interface BlendStream {
  id: string;
  name: string;
  /** Where it really stands, 0..1: 0 when muted or closed by the crossfader. */
  fader: number;
}

export interface BlendStem {
  id: string;
  stream: string;
  name: string;
  role: string;
  /** Its own loudness in dB (its analysis plus her level), against its stream's other stems. */
  level: number;
  /** Is it sounding now? 0..1 (a voice singing, a bass playing). */
  now: number;
  /** "D minor"; "" = unknown. */
  key: string;
  /** Hers: the blend leaves it alone (it still pushes the others). */
  held: boolean;
}

export interface BlendInput {
  streams: readonly BlendStream[];
  stems: readonly BlendStem[];
  strict: boolean;
  /** Which eight bars this is. */
  phrase: number;
}

export interface Blend {
  pulls: Record<string, Pull>;
  /** Each stream's fader as it comes out, 0..1. */
  heard: Record<string, number>;
}

type Kind = "voice" | "bass" | "drums" | "music" | "full";

/** How far a fader is from silence, in dB (its curve: half way is -12). */
export const faderDb = (v: number): number => (v <= 0 ? -60 : Math.max(-60, 40 * Math.log10(v)));
export const faderAt = (db: number): number => (db <= -60 ? 0 : Math.min(1, Math.pow(10, db / 40)));

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smooth = (v: number): number => {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
};

function kindOf(role: string, alone: boolean): Kind {
  if (/vocal|voice/.test(role)) return "voice";
  if (role === "bass") return "bass";
  if (role === "drums" || role === "percussion") return "drums";
  // A song that isn't split is everything at once.
  return alone ? "full" : "music";
}

/** How strongly a stream is pulled down for standing lower than the top one: an exponent on power. */
const YIELD: Record<Kind, number> = { voice: 1.5, bass: 1.5, drums: 1.25, music: 1, full: 1.5 };
/** How much of a stem's loudness its low end carries, for the estimate. */
const LOW_SHARE: Record<Kind, number> = { voice: 0, bass: 0.7, drums: 0.4, music: 0.15, full: 0.4 };

const PITCH: Record<string, number> = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };

/** Keys more than two steps apart on the circle of fifths fight. */
export function clashes(a: string, b: string): boolean {
  const at = (k: string): number | null => {
    const [note = "", mode = ""] = k.split(" ");
    const p = PITCH[note];
    return p === undefined ? null : ((p + (mode.startsWith("min") ? 3 : 0)) * 7) % 12;
  };
  const x = at(a);
  const y = at(b);
  if (x === null || y === null) return false;
  const d = Math.abs(x - y);
  return Math.min(d, 12 - d) > 2;
}

export function blend(input: BlendInput): Blend {
  const heard: Record<string, number> = {};
  for (const s of input.streams) heard[s.id] = s.fader;
  const pulls: Record<string, Pull> = {};
  if (input.strict) return { pulls, heard };

  const streams = new Map(input.streams.map((s) => [s.id, s]));
  const count = new Map<string, number>();
  for (const s of input.stems) count.set(s.stream, (count.get(s.stream) ?? 0) + 1);
  const stems = input.stems
    .filter((s) => (streams.get(s.stream)?.fader ?? 0) > 0)
    .map((s) => ({ s, kind: kindOf(s.role, count.get(s.stream) === 1), f: streams.get(s.stream)!.fader, duck: 0, low: 0, why: "" }));
  if (!stems.length) return { pulls, heard };
  const top = Math.max(...stems.map((x) => x.f));
  const lead = stems.find((x) => x.f === top)!;

  // Whose turn it is goes round the streams that have such a part, faders aside,
  // so sliding never reshuffles it.
  const turns = new Map<Kind, string[]>();
  for (const s of input.stems) {
    const k = kindOf(s.role, count.get(s.stream) === 1);
    const list = turns.get(k) ?? [];
    if (!list.includes(s.stream)) list.push(s.stream);
    turns.set(k, list);
  }
  const weight = (x: (typeof stems)[number]): number => {
    const list = turns.get(x.kind)!;
    const span = x.kind === "bass" || x.kind === "drums" ? 2 : 1;
    const at = Math.floor(input.phrase / span);
    const rank = (((list.indexOf(x.s.stream) - at) % list.length) + list.length) % list.length;
    return x.f ** 3 * 0.55 ** rank;
  };
  const who = (x: (typeof stems)[number]): string => `${x.s.name} · ${streams.get(x.s.stream)!.name}`;

  for (const me of stems) {
    const rivals = stems.filter((o) => o.s.stream !== me.s.stream && o.s.now > 0);
    const mine = weight(me);
    if (me.kind === "voice") {
      for (const o of rivals) {
        if (o.kind !== "voice" && o.kind !== "full") continue;
        const theirs = o.kind === "full" ? o.f ** 3 * 0.8 : weight(o);
        const d = 14 * o.s.now * smooth((theirs / (mine + theirs) - 0.4) / 0.35);
        if (d > me.duck) [me.duck, me.why] = [d, `makes room for ${who(o)}`];
      }
    } else if (me.kind === "bass" || me.kind === "drums") {
      // One at a time, crossfaded by band: the loser gives up its low end first.
      const power = me.kind === "bass" ? 4 : 3;
      let others = 0;
      let best: (typeof stems)[number] | null = null;
      let strongest = 0;
      for (const o of rivals) {
        if (o.kind !== me.kind && o.kind !== "full") continue;
        const v = ((o.kind === "full" ? o.f ** 3 * 0.8 : weight(o)) * o.s.now) ** power;
        others += v;
        if (v > strongest) [strongest, best] = [v, o];
      }
      if (best) {
        const lost = others / (mine ** power + others);
        me.low = lost;
        me.duck = (me.kind === "bass" ? 12 : 9) * lost * lost;
        if (lost > 0.02) me.why = me.kind === "bass" ? `the low end is ${who(best)}'s` : `the kick is ${who(best)}'s`;
      }
    } else {
      // Pads and the rest give way least; a whole song gives way like everything it holds.
      for (const o of rivals) {
        const theirs = o.f ** 3;
        const share = theirs / (me.f ** 3 + theirs);
        const clash = me.kind === "music" && (o.kind === "music" || o.kind === "full") && clashes(me.s.key, o.s.key);
        const depth = (me.kind === "full" ? 12 : clash ? 10 : 5) * o.s.now;
        const d = depth * smooth((share - (clash || me.kind === "full" ? 0.35 : 0.5)) / 0.4);
        if (d > me.duck) {
          me.duck = d;
          me.why = clash ? `keys clash with ${who(o)}` : `makes room for ${who(o)}`;
          if (me.kind === "full") me.low = smooth((share - 0.45) / 0.3);
        }
      }
    }
  }

  // Equal loudness: the whole comes out about as loud as the top fader alone would.
  const share = new Map<string, number>();
  for (const x of stems) share.set(x.s.stream, (share.get(x.s.stream) ?? 0) + 10 ** (x.s.level / 10));
  const power = (f: number): number => 10 ** (faderDb(f) / 10);
  const given = stems.map((x) => {
    const room = x.s.held ? 1 : (x.f / top) ** YIELD[x.kind];
    const kept = x.s.held ? 1 : 10 ** (-x.duck / 10) * (1 - LOW_SHARE[x.kind] * x.low);
    return { x, room, out: (10 ** (x.s.level / 10) / share.get(x.s.stream)!) * power(x.f) * room * kept };
  });
  const whole = given.reduce((n, g) => n + g.out, 0);
  const trim = Math.max(0.03, Math.min(1, power(top) / Math.max(1e-12, whole)));

  const sum = new Map<string, { in: number; out: number }>();
  for (const { x, room } of given) {
    const gave = x.s.held ? 0 : Math.max(-60, -x.duck + 10 * Math.log10(Math.max(1e-6, room * trim)));
    const low = x.s.held ? 0 : x.low;
    if (gave < -0.05 || low > 0.02) {
      const why = x.why || (x.f < top ? `makes room for ${streams.get(lead.s.stream)!.name}` : "keeps the whole mix level");
      pulls[x.s.id] = { db: Math.min(0, gave), low, why };
    }
    const t = sum.get(x.s.stream) ?? { in: 0, out: 0 };
    const own = 10 ** (x.s.level / 10);
    t.in += own;
    t.out += own * 10 ** (gave / 10);
    sum.set(x.s.stream, t);
  }
  for (const [id, t] of sum) heard[id] = streams.get(id)!.fader * faderAt(10 * Math.log10(t.out / t.in));
  return { pulls, heard };
}
