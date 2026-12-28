/**
 * The inline choice, at the pointer: take this out, or mix this in and say how
 * it shares the place with whoever is there. One click, one step to undo.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { labelOf } from "@/lib/trackLabels";
import { useWindowKey } from "@/lib/shortcuts";
import { roleLabel, trackIndex, type Doc, type Print } from "../model";
import { useOverprint, type Session } from "../session";
import { barsText } from "./bedState";
import s from "./Bed.module.css";

export interface PillAsk {
  source: string;
  from: number;
  bars: number;
  /** Where the pointer was, in the bed's own space. */
  x: number;
  y: number;
}

/** What this track plays inside the stretch, in bars. */
const covered = (print: Print, a: { source: string; from: number; bars: number }) => print.blocks.filter((b) => b.source === a.source).reduce((n, b) => n + Math.max(0, Math.min(b.bar + b.bars, a.from + a.bars) - Math.max(b.bar, a.from)), 0);

/** Who else plays in the stretch, the most first: the stand-in while the engine names nobody. */
function around(print: Print, a: PillAsk): string[] {
  const n = new Map<string, number>();
  for (const b of print.blocks) {
    const over = Math.min(b.bar + b.bars, a.from + a.bars) - Math.max(b.bar, a.from);
    if (b.source !== a.source && over > 0 && !b.muted) n.set(b.source, (n.get(b.source) ?? 0) + over);
  }
  return [...n].sort((x, y) => y[1] - x[1]).map(([id]) => id);
}

function nameOf(doc: Doc, id: string): string {
  const p = trackIndex(doc).get(id);
  if (!p) return "it";
  const song = p.group.name.split(" – ").pop()!;
  return `${labelOf(p.track.path, roleLabel(p.track.role))} · ${song.length > 18 ? `${song.slice(0, 17)}…` : song}`;
}

export function Pill({ ask, print, session, name, onClose }: { ask: PillAsk; print: Print; session: Session; name: string; onClose(): void }) {
  const doc = useOverprint((x) => x.history.present);
  const thinking = useOverprint((x) => !!x.thinking);
  const [mixing, setMixing] = useState(false);
  const [who, setWho] = useState<string[] | null>(null);
  const [done, setDone] = useState<{ said: string; how?: "share" | "top" | "instead" } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: ask.x, top: ask.y + 14 });
  const has = covered(print, ask);
  const mine = (b: Print["blocks"][number]) => b.source === ask.source && b.bar < ask.from + ask.bars - 0.01 && b.bar + b.bars > ask.from + 0.01;
  const spared = print.blocks.some((b) => mine(b) && !!b.without?.length);
  const twisted = useOverprint((x) => !!x.press?.marks.some((m) => m.twist !== "swing" && m.source === ask.source && m.bar < ask.from + ask.bars && m.bar + m.bars > ask.from));
  const room = has < ask.bars - 0.05;

  useLayoutEffect(() => {
    const el = box.current!;
    const view = el.closest<HTMLElement>("[data-scroll]")!;
    const left = Math.max(view.scrollLeft + 4, Math.min(ask.x - 30, view.scrollLeft + view.clientWidth - el.offsetWidth - 8));
    const below = ask.y + 14;
    const fits = below + el.offsetHeight < view.scrollTop + view.clientHeight - 4;
    setPos({ left, top: fits ? below : Math.max(view.scrollTop + 2, ask.y - el.offsetHeight - 14) });
  }, [ask, mixing, who, done]);
  useEffect(() => {
    const out = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", out, true);
    return () => window.removeEventListener("pointerdown", out, true);
  }, [onClose]);
  useWindowKey("keydown", (e) => {
    if (e.key === "Escape") onClose();
  });

  const mix = async (how: "share" | "top" | "instead", others: string[] = who ?? []) => {
    const got = await session.mixIn(ask.source, ask.from, ask.bars, how, how === "top" ? [] : others);
    if (got) {
      setDone({ said: got.said, how });
      void session.hearFrom(Math.max(0, Math.floor(ask.from) - 1));
    }
  };
  const open = async () => {
    const found = await session.whoIsThere(ask.source, ask.from, ask.bars).catch(() => []);
    const list = found.length ? found : around(print, ask);
    setWho(list);
    if (!list.length) return mix("top", []);
    setMixing(true);
  };
  const out = async () => {
    const got = await session.takeOut(ask.source, ask.from, ask.bars);
    if (got) setDone({ said: got.said });
  };
  // the likeliest by name, the rest as a count, so it can be read at a glance
  const withWho = who?.length ? nameOf(doc, who[0]!) + (who.length > 1 ? ` +${who.length - 1} more` : "") : "";

  return (
    <div ref={box} className={s.pill} style={pos} role="dialog" aria-label={`${name}, ${barsText(ask.from, ask.bars)}`} onPointerDown={(e) => e.stopPropagation()}>
      <span className={s.pillWhat}>
        {name} · {barsText(ask.from, ask.bars)}
      </span>
      {thinking ? (
        <b className={s.pillSaid}>Listening…</b>
      ) : done ? (
        <>
          <b className={s.pillSaid}>{done.said}</b>
          <span className={s.pillKeys}>
            <button
              type="button"
              onClick={() => {
                session.undo();
                setDone(null);
                setMixing(false);
              }}
            >
              Undo
            </button>
            {done.how && (
              <button
                type="button"
                onClick={() => {
                  const how = done.how!;
                  session.undo();
                  setDone(null);
                  void mix(how);
                }}
              >
                Something else
              </button>
            )}
          </span>
        </>
      ) : mixing ? (
        <span className={s.pillHow}>
          <button type="button" data-first onClick={() => void mix("share")}>
            Share the space with <b>{withWho}</b>
            <small>they trade lines and tuck under each other</small>
          </button>
          <button type="button" onClick={() => void mix("top")}>
            On top
            <small>nothing else changes</small>
          </button>
          <button type="button" onClick={() => void mix("instead")}>
            Instead of <b>{withWho}</b>
            <small>they make way here</small>
          </button>
        </span>
      ) : (
        <span className={s.pillKeys}>
          {has > 0.05 && (
            <button type="button" onClick={() => void out()}>
              Take out
            </button>
          )}
          <button type="button" data-first onClick={() => void open()}>
            {room ? "Mix in" : "Mix in again"} ▸
          </button>
          {has > 0.05 && (twisted || spared) && (
            <button
              type="button"
              data-tip={spared ? "The print's twists work here again" : "Keeps every twist off this clip. Right-click it to choose which"}
              onClick={() => {
                session.editPrint((p) => ({ ...p, blocks: p.blocks.map((b) => (mine(b) ? { ...b, without: spared ? [] : ["*"] } : b)) }));
                setDone({ said: spared ? "Twists are back here" : "No twists here now" });
              }}
            >
              {spared ? "Twists back on" : "No twists here"}
            </button>
          )}
        </span>
      )}
    </div>
  );
}
