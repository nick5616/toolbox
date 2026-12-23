/**
 * "What next?": three moves that would fit now, from the board as it stands and
 * where in the phrase it is. A small local rule list, not a planner: every one
 * is an ordinary recorded move, and ignoring them is fine.
 */
export interface Step {
  target: string;
  id: string;
  value: number;
  /** When it happens: on the next bar line or phrase (8 bars), or at once. */
  on: "now" | "bar" | "phrase";
  /** Taken back this many bars later (0 = stays). */
  bars: number;
}

export interface Suggestion {
  id: string;
  /** What to tap. */
  title: string;
  why: string;
  /** The tile it lights. */
  tile: "tension" | "trade" | "memory" | "density" | "groove" | "geode" | "sections" | "board";
  steps: Step[];
}

export interface SuggestInput {
  channels: ReadonlyArray<{ id: string; name: string; role: string; side: string }>;
  /** Whole bars since the start of the song. */
  bar: number;
  /** A control's value now, counting what waits. */
  value(target: string, id: string): number;
}

const PHRASE = 8;
const step = (target: string, id: string, value: number, on: Step["on"] = "bar", bars = 0): Step => ({ target, id, value, on, bars });

export function suggest(input: SuggestInput): Suggestion[] {
  const { channels, value } = input;
  const bar = Math.max(0, Math.floor(input.bar));
  const into = bar % PHRASE;
  const ending = into >= PHRASE - 3;
  const audible = channels.filter((c) => value(c.id, "mute") < 0.5 && value(c.id, "gain") > -50);
  const drums = audible.find((c) => c.role === "drums");
  const voice = audible.find((c) => c.role.includes("vocal"));
  const music = audible.find((c) => c.role === "music" || c.role === "instrumental");
  const sides = new Set(audible.map((c) => c.side));
  const out: Array<Suggestion & { score: number }> = [];
  const add = (score: number, s: Suggestion) => out.push({ ...s, score });

  const muted = channels.find((c) => value(c.id, "mute") >= 0.5);
  if (muted) add(ending ? 9 : 7, { id: "return", title: `Bring ${muted.name} back`, why: "It's been gone long enough to be missed.", tile: "board", steps: [step(muted.id, "mute", 0, ending ? "phrase" : "bar")] });
  const filtered = channels.find((c) => Math.abs(value(c.id, "filter")) > 0.15);
  if (filtered) add(ending ? 8 : 5, { id: "open", title: `Open ${filtered.name} up`, why: "Its filter is still closed.", tile: "board", steps: [step(filtered.id, "filter", 0, "bar")] });
  if (ending) {
    if (value("master", "tension") === 0) add(8, { id: "tension", title: "Build into the next phrase", why: "The phrase is nearly over.", tile: "tension", steps: [step("master", "tension", 82, "bar"), step("master", "tension", 0, "phrase")] });
    if (drums) add(7, { id: "kick", title: "Take the kick out for a bar", why: "A hole just before the downbeat.", tile: "board", steps: [{ ...step(drums.id, "eq.low", -36, "bar", 1) }] });
    if (voice) add(5, { id: "echo", title: `Echo ${voice.name} over the line`, why: "Let the last word hang into the next phrase.", tile: "board", steps: [step(voice.id, "echo", 1, "bar", 1)] });
  }
  if (sides.size > 1 && value("master", "trade") < 0.5) add(into < 2 ? 7 : 5, { id: "trade", title: "Trade the sides' highs", why: "Both sides are playing; one can have the top.", tile: "trade", steps: [step("master", "trade", 1, "bar")] });
  if (value("master", "trade") >= 0.5) add(ending ? 6 : 4, { id: "untrade", title: "Give both sides back", why: "The trade has had its turn.", tile: "trade", steps: [step("master", "trade", 0, "phrase")] });
  if (bar >= PHRASE && value("master", "memory") === 0) add(into < 4 ? 6 : 4, { id: "memory", title: "Let 8 bars ago back underneath", why: "What you played is still there.", tile: "memory", steps: [step("master", "memory", 0.6, "bar", 4)] });
  if (drums && value(drums.id, "density") === 0) add(into >= 2 && into < 5 ? 6 : 3, { id: "thin", title: "Thin the drums for 4 bars", why: "Room for the rest.", tile: "density", steps: [step(drums.id, "density", -0.6, "bar", 4)] });
  if (drums && music && value(music.id, "groove") === 0) add(into < 2 ? 5 : 4, { id: "groove", title: `Give ${music.name} the drums' rhythm`, why: "It will move with them.", tile: "groove", steps: [step(music.id, "groove.from", channels.indexOf(drums), "now"), step(music.id, "groove", 0.85, "bar", 4)] });
  if (voice && value(voice.id, "geode.crack") === 0) add(into < 4 ? 5 : 2, { id: "crystal", title: `Crack ${voice.name} open`, why: "Crystals in the song's own key.", tile: "geode", steps: [step(voice.id, "geode.crack", 0.6, "bar", 4)] });
  if (drums && audible.length > 2 && into < 2 && bar >= 4) add(6, { id: "drop", title: "Just the drums for 2 bars", why: "Everything lands harder afterwards.", tile: "board", steps: [step(drums.id, "solo", 1, "bar", 2)] });
  if (value("master", "xfade") !== 0) add(ending ? 6 : 3, { id: "centre", title: "Crossfader back to the middle", why: "One side is being sat on.", tile: "board", steps: [step("master", "xfade", 0, "bar")] });

  // Always something: small moves that fit any bar.
  if (voice && value(voice.id, "filter") === 0) add(2, { id: "dip", title: `Dip ${voice.name} under for 2 bars`, why: "It comes back brighter.", tile: "board", steps: [step(voice.id, "filter", -0.65, "bar", 2)] });
  const low = audible.find((c) => c.role === "bass");
  if (low) add(2, { id: "bass", title: `Drop ${low.name} for a bar`, why: "A breath at the bottom.", tile: "board", steps: [step(low.id, "mute", 1, "bar", 1)] });
  if (value("master", "tension") === 0) add(1, { id: "lift", title: "A short lift", why: "Two bars of Tension, then down.", tile: "tension", steps: [step("master", "tension", 45, "bar", 2)] });
  if (value("master", "freeze.hold") < 0.5) add(1, { id: "hold", title: "Freeze this for a bar", why: "Hold the chord under what comes next.", tile: "board", steps: [step("master", "freeze.hold", 1, "bar", 1)] });

  // A little turn of the deal every bar, so the same three don't sit there all song.
  return out
    .map((s, i) => ({ ...s, score: s.score + (((bar >> 1) * 5 + i * 3) % 7) * 0.25 }))
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
    .slice(0, 3)
    .map(({ score: _, ...s }) => s);
}
