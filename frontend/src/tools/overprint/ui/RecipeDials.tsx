/** What new prints are made to: how long, how much at once, how much changes, how mashed up. */
import type { Doc } from "../model";
import { useOverprint, type Session } from "../session";
import { farSaid } from "./Brilliance";
import s from "./Recipe.module.css";

/** As the engine has it (modules/overprint Plain). */
const PLAIN: { minutes: number; busy: number; variety: number; from?: number; to?: number; far?: number } = { minutes: 3.5, busy: 0.35, variety: 0.5 };
const LENGTHS = [1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 8, 10, 15, 20, 30, 45, 60];

export const recipeOf = (doc: Doc) => (doc.recipe && doc.recipe.minutes > 0 ? doc.recipe : PLAIN);
const clock = (m: number) => (m >= 10 ? `${m} min` : `${Math.floor(m)}:${String(Math.round((m % 1) * 60)).padStart(2, "0")}`);
const changes = (v: number) => (v < 0.15 ? "one groove" : v < 0.4 ? "a little" : v < 0.65 ? "some" : v < 0.9 ? "a lot" : "never settles");

export function RecipeDials({ session, stacked = false }: { session: Session; stacked?: boolean }) {
  const r = useOverprint((x) => recipeOf(x.history.present));
  const set = (p: Partial<typeof PLAIN>) => session.setRecipe({ minutes: r.minutes, busy: r.busy, variety: r.variety, from: r.from ?? 0, to: r.to ?? 0, far: r.far ?? 0, ...p });
  const at = LENGTHS.reduce((best, m, i) => (Math.abs(m - r.minutes) < Math.abs(LENGTHS[best]! - r.minutes) ? i : best), 0);
  const songs = useOverprint((x) => x.history.present.groups.filter((g) => !g.hitsOnly).length);
  // the engine's own count (Recipe.atOnce)
  const most = 2 + Math.round(5 * r.busy);
  return (
    <div className={s.dials} data-stacked={stacked} role="group" aria-label="What new prints are like">
      <label data-tip="How long new prints run">
        <span>
          Length <b>{clock(r.minutes)}</b>
        </span>
        <input type="range" min={0} max={LENGTHS.length - 1} step={1} value={at} aria-valuetext={clock(r.minutes)} onChange={(e) => set({ minutes: LENGTHS[Number(e.target.value)]! })} />
      </label>
      <label data-tip="How many tracks play together when a section is full; calm ones have fewer">
        <span>
          At once <b>{most} tracks</b>
        </span>
        <input type="range" min={0} max={5} step={1} value={Math.round(r.busy * 5)} aria-valuetext={`${most} tracks`} onChange={(e) => set({ busy: Number(e.target.value) / 5 })} />
      </label>
      <label data-tip="How often the songs, the singer and the feel change">
        <span>
          Variety <b>{changes(r.variety)}</b>
        </span>
        <input type="range" min={0} max={1} step={0.05} value={r.variety} aria-valuetext={changes(r.variety)} onChange={(e) => set({ variety: Number(e.target.value) })} />
      </label>
      <label data-tip="Ideas nobody would think of, looked for on every new print: canons, mirrors, two songs that turn out to be one. All the way left is a plain arrangement, all the way right is insanity">
        <span>
          Brilliance <b>{farSaid(r.far ?? 0)}</b>
        </span>
        <input type="range" min={0} max={2} step={0.1} value={r.far ?? 0} aria-valuetext={farSaid(r.far ?? 0)} onChange={(e) => set({ far: Number(e.target.value) })} />
      </label>
      {songs > 1 && <SongsASection from={r.from ?? 0} to={r.to ?? 0} most={Math.min(12, songs)} onSet={(from, to) => set({ from, to })} />}
    </div>
  );
}

/**
 * How many songs a section has in it, fewest and most. All the way left is one
 * song at a time, each fading into the next; all the way right everybody has a
 * turn inside one section. How many play at once stays its own dial.
 */
function SongsASection({ from, to, most, onSet }: { from: number; to: number; most: number; onSet(from: number, to: number): void }) {
  const set = to > 0;
  const lo = Math.min(most, set ? from : 1);
  const hi = Math.min(most, set ? to : Math.min(3, most));
  const said = !set ? "as it comes" : hi === 1 ? "one, then the next" : lo === hi ? (hi === most ? `all ${most}` : `${hi}`) : `${lo} to ${hi}`;
  const pct = (n: number) => `${(100 * (n - 1)) / Math.max(1, most - 1)}%`;
  return (
    <div className={s.range} role="group" aria-label="Songs a section" data-auto={!set} data-tip="How mashed up it gets. Left: one song at a time, each fading into the next. Right: every song gets a turn inside one section. Calm sections have the fewest, choruses the most" onDoubleClick={() => onSet(0, 0)}>
      <span>
        Songs a section <b>{said}</b>
      </span>
      <div className={s.two} style={{ ["--a" as string]: pct(lo), ["--z" as string]: pct(hi) }}>
        <input type="range" min={1} max={most} step={1} value={lo} aria-label="Fewest songs in a section" onChange={(e) => onSet(Number(e.target.value), Math.max(hi, Number(e.target.value)))} />
        <input type="range" min={1} max={most} step={1} value={hi} aria-label="Most songs in a section" onChange={(e) => onSet(Math.min(lo, Number(e.target.value)), Number(e.target.value))} />
      </div>
    </div>
  );
}
