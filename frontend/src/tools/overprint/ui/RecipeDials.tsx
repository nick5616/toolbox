/** What new prints are made to: how long, how much at once, how much changes. */
import type { Doc } from "../model";
import { useOverprint, type Session } from "../session";
import s from "./Recipe.module.css";

/** As the engine has it (modules/overprint Plain). */
const PLAIN = { minutes: 3.5, busy: 0.35, variety: 0.5 };
const LENGTHS = [1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 8, 10, 15, 20, 30, 45, 60];

export const recipeOf = (doc: Doc) => (doc.recipe && doc.recipe.minutes > 0 ? doc.recipe : PLAIN);
const clock = (m: number) => (m >= 10 ? `${m} min` : `${Math.floor(m)}:${String(Math.round((m % 1) * 60)).padStart(2, "0")}`);
const changes = (v: number) => (v < 0.15 ? "one groove" : v < 0.4 ? "a little" : v < 0.65 ? "some" : v < 0.9 ? "a lot" : "never settles");

export function RecipeDials({ session, stacked = false }: { session: Session; stacked?: boolean }) {
  const r = useOverprint((x) => recipeOf(x.history.present));
  const set = (p: Partial<typeof PLAIN>) => session.setRecipe({ minutes: r.minutes, busy: r.busy, variety: r.variety, ...p });
  const at = LENGTHS.reduce((best, m, i) => (Math.abs(m - r.minutes) < Math.abs(LENGTHS[best]! - r.minutes) ? i : best), 0);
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
    </div>
  );
}
