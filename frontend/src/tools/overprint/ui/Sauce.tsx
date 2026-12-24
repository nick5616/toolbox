/** Sauce it up: a shelf of small touches poured over the print. All of it wipes off. */
import { useState, type CSSProperties } from "react";
import { create } from "zustand";
import type { Print, Sauce as Poured } from "../model";
import { useOverprint, type Session } from "../session";
import { KeptShelf } from "./KeptShelf";
import s from "./Sauce.module.css";

const useShelf = create<{ open: boolean }>(() => ({ open: false }));

/** Bottles that are already mixed. */
const BLENDS: { name: string; tint: string; set: Record<string, number> }[] = [
  { name: "Mild", tint: "#ffbe1a", set: { drip: 0.35, slap: 0.3, gloss: 0.35, bounce: 0.2 } },
  { name: "Club", tint: "#2fc1c8", set: { bounce: 0.75, slap: 0.6, gravy: 0.55, heat: 0.35, swell: 0.4 } },
  { name: "Dreamy", tint: "#8d5fc0", set: { steam: 0.65, swirl: 0.5, swell: 0.6, drip: 0.6, gloss: 0.45 } },
  { name: "Filthy", tint: "#e8402a", set: { heat: 0.85, gravy: 0.75, chop: 0.6, slap: 0.7, bounce: 0.45 } },
  { name: "Sticky", tint: "#ff4394", set: { chop: 0.55, drip: 0.7, swirl: 0.3, bounce: 0.35, swell: 0.4 } },
];

const howMuch = (v: number) => (v < 0.02 ? "bone dry" : v < 0.6 ? "a dab" : v < 1.05 ? "saucy" : v < 1.55 ? "extra saucy" : "drowning in it");
const seed = () => 1 + Math.floor(Math.random() * 1e9);

/** The bottle, filled as far as there is sauce on the print. */
function Bottle({ level, inks, squeeze }: { level: number; inks: string[]; squeeze: boolean }) {
  const top = 74 - 46 * Math.max(0, Math.min(1, level));
  const tint = inks[0] ?? "#e8402a";
  return (
    <svg viewBox="0 0 60 92" className={s.bottle} data-squeeze={squeeze} aria-hidden>
      <defs>
        <clipPath id="op-sauce-body">
          <path d="M22 26 C10 30 8 38 8 46 V78 Q8 88 18 88 H42 Q52 88 52 78 V46 C52 38 50 30 38 26 Z" />
        </clipPath>
        <linearGradient id="op-sauce-fill" x1="0" x2="1" y1="0" y2="1">
          {(inks.length > 1 ? inks : [tint, tint]).map((c, i, all) => (
            <stop key={i} offset={i / (all.length - 1)} stopColor={c} />
          ))}
        </linearGradient>
      </defs>
      <path d="M28 4 H32 L36 18 H24 Z" fill="#f6f2e7" stroke="#15121b" strokeWidth="2" strokeLinejoin="round" />
      <rect x="20" y="17" width="20" height="9" rx="2" fill={tint} stroke="#15121b" strokeWidth="2" />
      <g clipPath="url(#op-sauce-body)">
        <rect x="6" y="24" width="48" height="66" fill="#f6f2e7" />
        <path className={s.fill} style={{ transform: `translateY(${top}px)` }} d="M-20 4 Q-10 -2 0 4 T20 4 T40 4 T60 4 T80 4 V90 H-20 Z" fill="url(#op-sauce-fill)" />
      </g>
      <path d="M22 26 C10 30 8 38 8 46 V78 Q8 88 18 88 H42 Q52 88 52 78 V46 C52 38 50 30 38 26 Z" fill="none" stroke="#15121b" strokeWidth="2" />
      <path d="M15 42 V74" stroke="#fff" strokeOpacity="0.75" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export function Sauce({ print, session }: { print: Print; session: Session }) {
  const kinds = useOverprint((x) => x.menu?.sauces) ?? [];
  const marks = useOverprint((x) => x.press?.marks) ?? [];
  const thinking = useOverprint((x) => x.thinking);
  const running = useOverprint((x) => x.playing || x.cueing);
  const open = useShelf((x) => x.open);
  const [squeeze, setSqueeze] = useState(false);
  const on = print.sauce;
  const wet = !!on && !on.off;
  const has = (id: string) => on?.set[id] ?? 0;
  const inks = kinds.filter((k) => has(k.id) > 0.01).sort((a, b) => has(b.id) - has(a.id)).map((k) => k.ink);
  const total = on ? Math.min(1, (inks.reduce((a, _, i) => a + 0.34 / (1 + i * 0.4), 0) * on.amount) / 1.1) : 0;
  if (!kinds.length) return null;

  const pour = (change: Partial<Poured>, key = "") => session.setSauce({ off: false, seed: on?.seed ?? seed(), amount: on?.amount ?? 1, set: on?.set ?? {}, ...change }, key);
  const go = (set: Record<string, number>) => {
    pour({ set, seed: seed(), amount: on && on.amount > 0.02 ? on.amount : 1 });
    setSqueeze(true);
    window.setTimeout(() => setSqueeze(false), 650);
  };
  const secret = () => {
    const pick = [...kinds].sort(() => Math.random() - 0.5).slice(0, 3 + Math.floor(Math.random() * 4));
    go(Object.fromEntries(pick.map((k) => [k.id, Math.round((0.25 + Math.random() * 0.65) * 20) / 20])));
  };
  const same = (set: Record<string, number>) => !!on && kinds.every((k) => Math.abs(has(k.id) - (set[k.id] ?? 0)) < 0.001);

  return (
    <div className={s.root}>
      <button type="button" className={s.key} aria-expanded={open} data-wet={wet && inks.length > 0} onClick={() => useShelf.setState({ open: !open })}>
        <span>Sauce it up</span>
        <svg viewBox="0 0 200 26" preserveAspectRatio="none" className={s.drips} aria-hidden>
          <path d="M0 0 H200 V5 C194 5 193 9 190 9 S186 5 181 5 S176 20 171 20 S166 6 160 6 S152 12 147 12 S141 5 134 5 S127 24 121 24 S115 6 108 6 S100 10 95 10 S89 5 82 5 S76 17 70 17 S64 5 57 5 S49 13 44 13 S39 5 32 5 S27 22 21 22 S15 6 9 6 S4 8 0 6 Z" />
        </svg>
        <i className={s.drop} aria-hidden />
      </button>
      {open && (
        <div className={s.shelf} role="dialog" aria-label="Sauce it up">
          <div className={s.head}>
            <Bottle level={wet ? total : 0} inks={inks} squeeze={squeeze} />
            <div className={s.title}>
              <h3>Sauce it up</h3>
              <label className={s.all}>
                <span>
                  How saucy <em>{!on || !inks.length ? "bone dry" : howMuch(on.amount)}</em>
                </span>
                <input type="range" min={0} max={2} step={0.05} aria-label="How saucy" disabled={!inks.length} value={on?.amount ?? 1} style={{ ["--v" as string]: `${(on?.amount ?? 1) * 50}%` }} onChange={(e) => pour({ amount: Number(e.target.value) }, "sauce:all")} />
              </label>
            </div>
            <div className={s.ways}>
              <button type="button" className={s.small} onClick={() => useShelf.setState({ open: false })}>
                Done
              </button>
              <button type="button" className={`${s.small} ${s.hear}`} data-tip="Play or stop (Space)" onClick={() => (running ? session.stop() : void session.play())}>
                {running ? "Stop" : "Play"}
              </button>
            </div>
          </div>

          <div className={s.blends} role="group" aria-label="Ready mixed">
            {BLENDS.map((b) => (
              <button key={b.name} type="button" aria-pressed={same(b.set)} style={{ ["--tint" as string]: b.tint }} onClick={() => go(b.set)}>
                {b.name}
              </button>
            ))}
            <button type="button" className={s.secret} data-tip="A new recipe every time" onClick={secret}>
              Secret sauce
            </button>
          </div>

          <KeptShelf
            kind="sauce"
            label="Your own sauces"
            save="Bottle this one"
            now={on && inks.length ? { sauce: on } : null}
            isOn={(k) => !!on && !!k.sauce && k.sauce.amount === on.amount && same(k.sauce.set)}
            use={(k) => {
              if (!k.sauce) return;
              pour(k.sauce);
              setSqueeze(true);
              window.setTimeout(() => setSqueeze(false), 650);
            }}
          />

          <ul>
            {kinds.map((k) => {
              const v = has(k.id);
              const times = marks.filter((m) => m.twist === `sauce-${k.id}`).length;
              const set = (x: number) => pour({ set: { ...(on?.set ?? {}), [k.id]: x } }, `sauce:${k.id}`);
              return (
                <li key={k.id} data-on={v > 0.01} style={{ ["--ink" as string]: k.ink, ["--v" as string]: `${v * 100}%` } as CSSProperties}>
                  <label>
                    <b>{k.name}</b>
                    <small>{wet && times > 0 ? `${k.line} · ${times} ${times === 1 ? "time" : "times"}` : k.line}</small>
                    <input type="range" min={0} max={1} step={0.05} aria-label={k.name} aria-valuetext={`${Math.round(v * 100)}%`} value={v} onDoubleClick={() => set(0)} onChange={(e) => set(Number(e.target.value))} />
                  </label>
                </li>
              );
            })}
          </ul>

          <div className={s.foot}>
            <button type="button" className={s.small} aria-pressed={!!on?.off} disabled={!inks.length} data-tip="Hear it without, and back" onClick={() => on && session.setSauce({ ...on, off: !on.off })}>
              {on?.off ? "Pour it back" : "Taste it dry"}
            </button>
            <button type="button" className={s.small} disabled={!inks.length} data-tip="The same sauce, other words and other fills" onClick={() => pour({ seed: seed() })}>
              Stir
            </button>
            <button type="button" className={s.small} disabled={!!thinking} data-tip="Brings something of the next section in early wherever a change is abrupt" onClick={() => void session.smooth("", "")}>
              {thinking === "smooth" ? "Smoothing…" : "Smooth the changes"}
            </button>
            <button type="button" className={s.small} disabled={!on} onClick={() => session.setSauce(null)}>
              Wipe it off
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
