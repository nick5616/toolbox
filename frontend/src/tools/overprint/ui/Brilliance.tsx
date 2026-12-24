/**
 * Brilliance: ten principles nobody arranges by, because finding the places
 * where they are beautiful means comparing every bar with every other. A
 * flower of ten petals to pull, how far to go, and "Dream it up", which tries
 * forty mixtures and keeps the best.
 */
import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { create } from "zustand";
import type { Brilliance as Asked, Print } from "../model";
import { useOverprint, type Session } from "../session";
import { KeptShelf } from "./KeptShelf";
import s from "./Brilliance.module.css";

const useOpen = create<{ open: boolean }>(() => ({ open: false }));

/** Mixtures with a character. */
const TEMPLATES: { name: string; line: string; amount: number; set: Record<string, number> }[] = [
  { name: "Raised eyebrow", line: "one odd thing, done well", amount: 0.7, set: { wormholes: 0.6 } },
  { name: "Cathedral", line: "voices in a very big room", amount: 1, set: { canon: 0.8, shadow: 0.75, "the-hole": 0.6 } },
  { name: "Clockwork", line: "patterns that only meet now and then", amount: 1, set: { drift: 0.8, "five-on-four": 0.7, "never-twice": 0.6 } },
  { name: "Séance", line: "people who never met, in one room", amount: 1, set: { duet: 0.9, possessed: 0.6, shadow: 0.45 } },
  { name: "Looking glass", line: "it goes in and comes back changed", amount: 1.1, set: { mirror: 0.85, wormholes: 0.8, canon: 0.5 } },
  { name: "Insanity", line: "all of it", amount: 2, set: { wormholes: 0.7, duet: 0.7, canon: 0.7, shadow: 0.5, possessed: 0.6, drift: 0.5, "five-on-four": 0.6, "never-twice": 0.6, mirror: 0.6, "the-hole": 0.7 } },
];

const FAR = ["as arranged", "a raised eyebrow", "lucid", "unheard of", "not of this world", "insanity"];
export const farSaid = (v: number) => FAR[v < 0.03 ? 0 : v < 0.45 ? 1 : v < 0.95 ? 2 : v < 1.4 ? 3 : v < 1.85 ? 4 : 5]!;
const seed = () => 1 + Math.floor(Math.random() * 1e9);
const HUE = (i: number, n: number) => `hsl(${(200 + (i * 360) / n) % 360} 88% 66%)`;

/** A petal from the middle out to r, at an angle. */
function petal(angle: number, r: number, wide: number): string {
  const at = (a: number, d: number) => `${(100 + Math.sin(a) * d).toFixed(1)} ${(100 - Math.cos(a) * d).toFixed(1)}`;
  return `M${at(angle, 13)} C${at(angle - wide, r * 0.45 + 8)} ${at(angle - wide * 0.9, r * 0.92)} ${at(angle, r)} C${at(angle + wide * 0.9, r * 0.92)} ${at(angle + wide, r * 0.45 + 8)} ${at(angle, 13)} Z`;
}

const REACH = 90;

function Flower({ kinds, value, amount, on, onSet }: { kinds: readonly { id: string; name: string }[]; value(id: string): number; amount: number; on: string; onSet(id: string, v: number): void }) {
  const box = useRef<SVGSVGElement>(null);
  const grip = useRef("");
  const read = (e: PointerEvent<SVGSVGElement>) => {
    const r = box.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 200 - 100;
    const y = ((e.clientY - r.top) / r.height) * 200 - 100;
    const far = Math.hypot(x, y);
    if (!grip.current) {
      const a = (Math.atan2(x, -y) + Math.PI * 2) % (Math.PI * 2);
      grip.current = kinds[Math.round((a / (Math.PI * 2)) * kinds.length) % kinds.length]!.id;
    }
    onSet(grip.current, Math.round(Math.max(0, Math.min(1, (far - 16) / (REACH - 16))) * 20) / 20);
  };
  return (
    <svg
      ref={box}
      viewBox="0 0 200 200"
      className={s.flower}
      aria-hidden
      onPointerDown={(e) => {
        grip.current = "";
        e.currentTarget.setPointerCapture(e.pointerId);
        read(e);
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && read(e)}
    >
      <circle cx="100" cy="100" r={REACH} className={s.ring} />
      <circle cx="100" cy="100" r={(REACH + 13) / 2} className={s.ring} />
      {kinds.map((k, i) => {
        const a = (i / kinds.length) * Math.PI * 2;
        const v = value(k.id);
        return (
          <g key={k.id} style={{ ["--ink" as string]: HUE(i, kinds.length) } as CSSProperties} data-hot={on === k.id}>
            <path d={petal(a, REACH, 0.34)} className={s.ghost} />
            {v > 0.01 && <path d={petal(a, 16 + v * (REACH - 16), 0.36)} className={s.petal} style={{ opacity: 0.35 + 0.6 * Math.min(1, v * Math.max(0.35, amount)) }} />}
          </g>
        );
      })}
      <circle cx="100" cy="100" r="11" className={s.heart} style={{ ["--far" as string]: amount / 2 } as CSSProperties} />
    </svg>
  );
}

export function Brilliance({ print, session }: { print: Print; session: Session }) {
  const kinds = useOverprint((x) => x.menu?.genius) ?? [];
  const marks = useOverprint((x) => x.press?.marks) ?? [];
  const thinking = useOverprint((x) => x.thinking);
  const running = useOverprint((x) => x.playing || x.cueing);
  const open = useOpen((x) => x.open);
  const [over, setOver] = useState("");
  const on = print.brilliance;
  const has = (id: string) => on?.set[id] ?? 0;
  const some = kinds.some((k) => has(k.id) > 0.01);
  const far = on?.amount ?? 1;
  if (!kinds.length) return null;

  const ask = (change: Partial<Asked>, key = "") => session.setBrilliance({ off: false, seed: on?.seed ?? seed(), amount: far, set: on?.set ?? {}, ...change }, key);
  const same = (set: Record<string, number>) => some && kinds.every((k) => Math.abs(has(k.id) - (set[k.id] ?? 0)) < 0.001);
  const dreaming = thinking === "dream";
  const places = (id: string) => {
    const bars = new Set(marks.filter((m) => m.twist === `br-${id}`).map((m) => Math.floor(m.bar / 4)));
    return bars.size;
  };
  const jump = async (id: string) => {
    const next = marks.filter((m) => m.twist === `br-${id}`).sort((a, b) => a.bar - b.bar);
    const now = session.nowBar();
    const at = next.find((m) => m.bar > now + 1) ?? next[0];
    if (at) await session.hearFrom(Math.max(0, Math.floor(at.bar) - 1));
  };

  return (
    <>
      <button type="button" className={s.key} aria-expanded={open} data-lit={some && !on?.off} onClick={() => useOpen.setState({ open: !open })}>
        <i aria-hidden />
        <span>Brilliance</span>
        <em>{some ? (on?.off ? "resting" : farSaid(far)) : "what nobody would think of"}</em>
      </button>
      {open && (
        <div className={s.panel} role="dialog" aria-label="Brilliance">
          <div className={s.head}>
            <h3>Brilliance</h3>
            <button type="button" className={`${s.small} ${s.hear}`} data-tip="Play or stop (Space)" onClick={() => (running ? session.stop() : void session.play())}>
              {running ? "Stop" : "Play"}
            </button>
            <button type="button" className={s.small} onClick={() => useOpen.setState({ open: false })}>
              Done
            </button>
          </div>

          <div className={s.stage} data-off={!!on?.off}>
            <Flower kinds={kinds} value={has} amount={far} on={over} onSet={(id, v) => ask({ set: { ...(on?.set ?? {}), [id]: v } }, `genius:${id}`)} />
            <div className={s.far}>
              <strong>{some ? farSaid(far) : "as arranged"}</strong>
              <label>
                <span>
                  <small>as arranged</small>
                  <small>insanity</small>
                </span>
                <input type="range" min={0} max={2} step={0.05} value={some ? far : 0} disabled={!some} aria-label="How far to go" aria-valuetext={farSaid(far)} style={{ ["--v" as string]: `${(some ? far : 0) * 50}%` }} onChange={(e) => ask({ amount: Number(e.target.value) }, "genius:all")} />
              </label>
              <button type="button" className={s.dream} disabled={!!thinking} onClick={() => void session.dream(some ? Math.max(0.6, far) : 1)}>
                {dreaming ? "Dreaming…" : some ? "Dream again" : "Dream it up"}
              </button>
              <small className={s.how}>Tries forty mixtures on this print and keeps the one that sounds best on paper</small>
            </div>
          </div>

          <div className={s.templates} role="group" aria-label="Ready mixtures">
            {TEMPLATES.map((t) => (
              <button key={t.name} type="button" aria-pressed={same(t.set)} title={t.line} onClick={() => ask({ set: t.set, amount: t.amount, seed: seed() })}>
                {t.name}
              </button>
            ))}
          </div>
          <KeptShelf
            kind="brilliance"
            label="Your own mixtures"
            save="Save this mixture"
            now={on && some ? { brilliance: on } : null}
            isOn={(k) => !!on && !!k.brilliance && k.brilliance.amount === on.amount && same(k.brilliance.set)}
            use={(k) => k.brilliance && ask(k.brilliance)}
          />

          <ul>
            {kinds.map((k, i) => {
              const v = has(k.id);
              const n = on?.off ? 0 : places(k.id);
              return (
                <li key={k.id} data-on={v > 0.01} style={{ ["--ink" as string]: HUE(i, kinds.length), ["--v" as string]: `${v * 100}%` } as CSSProperties} onPointerEnter={() => setOver(k.id)} onPointerLeave={() => setOver("")}>
                  <label>
                    <b>{k.name}</b>
                    <small>{k.line}</small>
                    <input type="range" min={0} max={1} step={0.05} value={v} aria-label={k.name} aria-valuetext={`${Math.round(v * 100)}%`} onDoubleClick={() => ask({ set: { ...(on?.set ?? {}), [k.id]: 0 } })} onChange={(e) => ask({ set: { ...(on?.set ?? {}), [k.id]: Number(e.target.value) } }, `genius:${k.id}`)} />
                  </label>
                  {v > 0.01 && !on?.off && (
                    <button type="button" className={s.small} disabled={!n} data-tip={n ? "Go to where it happens next" : "It found no place on this print where that sounds good"} onClick={() => void jump(k.id)}>
                      {n ? "Hear it" : "no place"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          <div className={s.foot}>
            <button type="button" className={s.small} aria-pressed={!!on?.off} disabled={!some} data-tip="Hear the arrangement without it, and back" onClick={() => on && session.setBrilliance({ ...on, off: !on.off })}>
              {on?.off ? "With it again" : "Without it"}
            </button>
            <button type="button" className={s.small} disabled={!some} data-tip="The same ideas in other places" onClick={() => ask({ seed: seed() })}>
              Other places
            </button>
            <button type="button" className={s.small} disabled={!some || !!on?.off || !!thinking} data-tip="Turns every idea into clips on the sheet, to move and cut" onClick={() => void session.keepBrilliance()}>
              Put it on the sheet
            </button>
            <button type="button" className={s.small} disabled={!on} onClick={() => session.setBrilliance(null)}>
              Take it off
            </button>
          </div>
        </div>
      )}
    </>
  );
}
