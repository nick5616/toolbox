/**
 * The Mixer: as many streams as she likes, side by side as vessels of light. Sliding one
 * up takes light out of the others (they make room), unless "Strictly
 * add/subtract" is ticked.
 */
import { useSeen } from "@/desktop/window/frames";
import { useReduced } from "../decks/hooks";
import { Button } from "@/components";
import { useWindowKey } from "@/lib/shortcuts";
import { useCallback, useEffect, useRef, useState } from "react";
import { Meter } from "../decks/Fader";
import { jamBoard, useJam, type Channel } from "../store";
import { mix, mixState, useMembers, useMix } from "./board";
import { Chain } from "./Chain";
import { Column, ROLE } from "./Column";
import { Coming, RewindButton } from "./KeepGoing";
import { Keys, KeysButton } from "./Keys";
import { Queue } from "./Queue";
import { useSleeves } from "./sleeves";
import { perf, startWater, vessels, type Water } from "./water";
import s from "./mix.module.css";

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || (t.tagName === "INPUT" && (t as HTMLInputElement).type === "text"));

/** When the set began: the first time anything played in this window. */
let began = 0;
function SetClock() {
  const playing = useJam((j) => j.playing);
  const [, tick] = useState(0);
  if (playing && !began) began = Date.now();
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, []);
  const sec = began ? Math.floor((Date.now() - began) / 1000) : 0;
  return (
    <span className={s.clock} role="timer" aria-label="Set clock">
      {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")}
    </span>
  );
}

export function Mixer({ dropId, record }: { dropId: string; record: React.ReactNode }) {
  const streams = useMix((m) => m.streams);
  const strict = useMix((m) => m.strict);
  const going = useJam((j) => j.going.on);
  const members = useMembers();
  const channels = useJam((j) => j.channels);
  const playing = useJam((j) => j.playing);
  const busy = useJam((j) => j.busy);
  const still = useReduced();
  const [open, setOpen] = useState<string[]>([]);
  const [chosen, setChosen] = useState("");
  const [keys, setKeys] = useState(false);
  const [chain, setChain] = useState<{ target: string; title: string } | null>(null);
  const [drag, setDrag] = useState<{ c: Channel; over: string } | null>(null);
  const floating = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const water = useRef<Water | null>(null);
  const seen = useSeen();
  const stillRef = useRef(still);
  stillRef.current = still;
  const changed = useCallback(() => water.current?.measure(), []);

  useEffect(() => {
    water.current = startWater(canvas.current!, () => stillRef.current, seen);
    const watch = new ResizeObserver(() => water.current?.measure());
    watch.observe(row.current!);
    watch.observe(canvas.current!);
    if (import.meta.env.DEV || window.location.port) Object.assign(window, { __mix: { mix, state: mixState, perf, vessels } });
    return () => {
      watch.disconnect();
      water.current?.stop();
    };
  }, []);
  // anything that appears, grows or leaves moves the boxes
  useEffect(() => void water.current?.measure());

  const stemsOf = new Map<string, Channel[]>();
  const where = new Map(members.split(" ").map((x) => x.split(":") as [string, string]));
  for (const c of channels) {
    const id = where.get(c.id) ?? "";
    stemsOf.set(id, [...(stemsOf.get(id) ?? []), c]);
  }

  useSleeves(
    streams.map((x) => ({ id: x.id, files: (stemsOf.get(x.id) ?? []).map((c) => c.path) })),
    changed,
  );

  useWindowKey("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    const n = Number(e.key);
    if (n >= 1 && n <= 9) {
      const id = streams[n - 1]?.id;
      if (!id) return;
      e.preventDefault();
      setChosen(id);
      const el = vessels.get(`stream:${id}`)?.el;
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const x = streams.find((v) => v.id === chosen);
      if (!x) return;
      e.preventDefault();
      mix.setFader(x.id, x.fader + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 0.008 : 0.04));
    } else if (e.key === "Escape" && (chain || keys)) {
      e.preventDefault();
      if (chain) setChain(null);
      else setKeys(false);
    }
  });

  const onDrag = (c: Channel, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const from = where.get(c.id) ?? "";
    let over = "";
    const move = (x: number, y: number) => {
      if (floating.current) floating.current.style.transform = `translate(${x + 10}px, ${y - 14}px)`;
      const hit = document.elementFromPoint(x, y)?.closest("[data-drop]")?.getAttribute("data-drop") ?? "";
      over = hit === from ? "" : hit;
      setDrag({ c, over });
    };
    const onMove = (ev: PointerEvent) => move(ev.clientX, ev.clientY);
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setDrag(null);
      if (ev.type === "pointerup" && over) mix.moveChannel(c.id, over);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    move(e.clientX, e.clientY);
  };

  return (
    <div className={s.mixer} data-dragging={drag ? "" : undefined} data-over={drag?.over || undefined}>
      <div className={s.body}>
        <div className={s.pool}>
          <canvas ref={canvas} className={s.water} aria-hidden="true" />
          <div
            ref={row}
            className={s.row}
            onScroll={changed}
            onWheel={(e) => {
              // a plain wheel walks along the streams, except over a fader, which it moves
              if (!(e.target as HTMLElement).closest("[role=slider]")) e.currentTarget.scrollLeft += e.deltaY;
            }}
          >
            {streams.map((x, i) => (
              <Column
                key={x.id}
                stream={x}
                channels={stemsOf.get(x.id) ?? []}
                number={i + 1}
                chosen={chosen === x.id}
                open={open.includes(x.id)}
                onChoose={() => setChosen(x.id)}
                onOpen={() => setOpen((o) => (o.includes(x.id) ? o.filter((y) => y !== x.id) : [...o, x.id]))}
                onChain={(target, title) => setChain({ target, title })}
                onDrag={onDrag}
                changed={changed}
              />
            ))}
            {drag && (
              <div className={s.well} data-drop="new" data-lit={drag.over === "new" || undefined}>
                New stream
              </div>
            )}
            {!streams.length && (
              <p className={s.empty} role="status">
                {busy ? "Something is surfacing…" : "Drop songs on Next, then bring them in"}
              </p>
            )}
          </div>
          {chain && <Chain target={chain.target} title={chain.title} onClose={() => setChain(null)} />}
          {keys && !chain && <Keys stemsOf={stemsOf} onClose={() => setKeys(false)} />}
        </div>
        <Queue dropId={dropId} />
      </div>
      <footer className={s.master}>
        <Button variant="primary" size="sm" icon={playing ? "square" : "play"} onClick={() => jamBoard().toggleTransport()} data-tip="Space">
          {playing ? "Stop" : "Play"}
        </Button>
        <RewindButton />
        <SetClock />
        {record}
        <Coming />
        <label className={s.strict} data-on={strict || undefined}>
          <input type="checkbox" checked={strict} onChange={(e) => mix.setStrict(e.target.checked)} />
          Strictly add/subtract
        </label>
        <KeysButton open={keys && !chain} onClick={() => (setChain(null), setKeys(!!chain || !keys))} />
        {!going && <span className={s.said}>{strict ? "A fader moves only itself" : "Slide one up and the others make room"}</span>}
        <span className={s.out}>
          <Meter target="master" label="Everything" axis="x" />
        </span>
      </footer>
      {drag && (
        <div ref={floating} className={s.floating} style={{ "--hue": ROLE(drag.c.role).color } as React.CSSProperties}>
          {drag.c.name}
        </div>
      )}
    </div>
  );
}
