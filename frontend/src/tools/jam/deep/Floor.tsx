/** The instruments standing on the stage, several at once, each in its own frame. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { effect } from "@/blocks/cabinet/registry";
import { IconButton } from "@/components";
import { usePlaced } from "../stage/Deep";
import { useJam } from "../store";
import { change, putAway, restore, useFloor, type Placed } from "./floorState";
import { instrument } from "./instruments";
import { Picture } from "./Picture";
import { PlainInstrument } from "./Plain";
import s from "./deep.module.css";

/** Rows and columns that give `n` pictures the most room. */
function gridFor(n: number, w: number, h: number): number {
  let best = 1;
  let score = 0;
  for (let cols = 1; cols <= n; cols++) {
    const cw = w / cols;
    const ch = h / Math.ceil(n / cols) - 50;
    const fit = Math.min(cw, ch * 1.6);
    if (fit > score) {
      score = fit;
      best = cols;
    }
  }
  return best;
}

function Frame({ item, big, alone }: { item: Placed; big: boolean; alone: boolean }) {
  const inst = instrument(item.id)!;
  const [line, setLine] = useState("");
  return (
    <section className={s.frame} data-instrument={item.id} aria-label={inst.name}>
      <header className={s.bar}>
        <h3 data-tip={inst.job}>{inst.name}</h3>
        <span className={s.job}>{inst.job}</span>
        <IconButton icon="sliders-horizontal" size="sm" label={item.plain ? "Back to the picture" : "Ordinary controls"} pressed={item.plain} onClick={() => change(item.id, { plain: !item.plain })} />
        {!alone && <IconButton icon={big ? "minimize-2" : "maximize-2"} size="sm" label={big ? "Share the stage again" : "Give it the whole stage"} onClick={() => useFloor.setState({ big: big ? "" : item.id })} />}
        <IconButton icon="chevron-down" size="sm" label="Step back (it keeps working)" onClick={() => change(item.id, { back: true })} />
        <IconButton icon="x" size="sm" label="Put it away (back to rest)" onClick={() => putAway(item.id)} />
      </header>
      {item.plain ? <PlainInstrument inst={inst} /> : <Picture inst={inst} onSay={setLine} />}
      {!item.plain && (
        <p className={s.say} data-tip={line}>
          {line}
        </p>
      )}
    </section>
  );
}

export function Floor() {
  const project = useJam((j) => j.projectId);
  const { items, big } = useFloor();
  const open = usePlaced((p) => p.open);
  const beside = !!effect(open);
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  useEffect(() => restore(project), [project]);
  const front = items.filter((p) => !p.back);
  const back = items.filter((p) => p.back);
  const shown = big && front.some((p) => p.id === big) ? front.filter((p) => p.id === big) : front.slice(-4);
  const any = shown.length > 0;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [any]);
  return (
    <>
      {any && (
        <div ref={ref} className={s.floor} data-beside={beside || undefined} style={{ gridTemplateColumns: `repeat(${gridFor(shown.length, size.w, size.h)}, minmax(0, 1fr))` }}>
          {shown.map((p) => (
            <Frame key={p.id} item={p} big={big === p.id} alone={front.length === 1} />
          ))}
        </div>
      )}
      {(back.length > 0 || front.length > shown.length) && (
        <ul className={s.waiting} aria-label="Instruments waiting at the back">
          {items
            .filter((p) => !shown.some((q) => q.id === p.id))
            .map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  data-tip="Bring it forward"
                  onClick={() => {
                    // to the front of the queue
                    useFloor.setState((f) => ({ big: "", items: [...f.items.filter((x) => x.id !== p.id), { ...p, back: false }] }));
                  }}
                >
                  {instrument(p.id)!.name}
                </button>
              </li>
            ))}
        </ul>
      )}
    </>
  );
}
