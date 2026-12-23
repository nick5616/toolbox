/**
 * The path splits: the song so far runs in from the left and parts into three
 * painted stretches that go off into mist. Rest on one to hear it from four
 * bars back; step into it and it is the song.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { renderInkStill, type InkScene } from "@/blocks/looks/ink";
import { Button } from "@/components";
import { cx } from "@/components/cx";
import { useElementSize } from "@/lib/useElementSize";
import { blocksOf, trialDoc } from "../model";
import { bodiesByPath, tone } from "../pictures";
import { inkScene } from "../scene";
import type { Session } from "../session";
import { useHorizon } from "../store";
import { branchSong, closeForks, hearBranch, openForks, walk } from "./open";
import type { Branch } from "./source";
import s from "./forks.module.css";

const TITLES: Record<string, string> = { stay: "Stay", turn: "Turn", leap: "Leap" };

/**
 * A stretch is painted taller than its row and stands on the row's foot, so its
 * sky (which is clear) lies over the row above and no summit is cut off.
 */
const TALL = 1.4;
/** Room for the words, beside the painting and never over it. */
const tagWidth = (pane: number) => Math.round(Math.min(230, Math.max(150, pane * 0.3)));

/** One still painting of a stretch of a would-be song. */
function Painting({ scene, from, to, width, height }: { scene: InkScene; from: number; to: number; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || width < 8 || height < 8) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const still = renderInkStill(scene, { width: Math.round(width * dpr), height: Math.round(height * dpr), view: { from, to }, tone: tone() });
    c.width = still.width;
    c.height = still.height;
    c.getContext("2d")?.drawImage(still, 0, 0);
  }, [scene, from, to, width, height]);
  return <canvas ref={ref} className={s.painting} style={{ width, height }} aria-hidden="true" />;
}

function Walker({ session, from, to }: { session: Session; from: number; to: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const el = ref.current;
      if (el) el.style.left = `${Math.max(0, Math.min(1, (session.barNow() - from) / (to - from))) * 100}%`;
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [session, from, to]);
  return <span ref={ref} className={s.walker} />;
}

export default function Forks({ session }: { session: Session }) {
  const forking = useHorizon((x) => x.forking);
  return forking ? <Split session={session} /> : null;
}

function Split({ session }: { session: Session }) {
  const forking = useHorizon((x) => x.forking)!;
  const doc = useHorizon((x) => x.doc);
  const bodies = useHorizon((x) => x.bodies);
  const playing = useHorizon((x) => x.playing);
  const bar = useHorizon((x) => x.bar);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(el);
  const [focus, setFocus] = useState<number | null>(null);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const byPath = useMemo(() => bodiesByPath(bodies), [bodies]);
  const { atBar, branches, kind } = forking;

  const w = size.width || 800;
  const h = size.height || 500;
  const splitX = Math.round(w * 0.36);
  const rowH = Math.round((h - 62) / 3);
  const paneW = Math.round(w - splitX - w * 0.04);

  // the song so far, up to the split
  const back = Math.min(atBar, 20);
  const soFar = useMemo(() => inkScene(trialDoc(doc, blocksOf(doc).filter((b) => b.bar < atBar).map((b) => ({ ...b, bars: Math.min(b.bars, atBar - b.bar) })), atBar), byPath), [doc, byPath, atBar]);
  const scenes = useMemo(
    () =>
      branches?.map((b) => {
        const scene = inkScene(trialDoc(doc, branchSong(doc, b), b.path.bars), byPath);
        delete scene.pin;
        delete scene.plots;
        delete scene.paths;
        return scene;
      }) ?? null,
    [branches, doc, byPath],
  );

  useEffect(() => {
    el?.focus();
    return () => session.unhear();
  }, [session, el]);
  useEffect(() => setFocus(null), [branches]);

  const choose = (i: number, hear = true) => {
    const b = branches?.[i];
    if (!b) return;
    setFocus(i);
    if (hear) hearBranch(session, b);
  };
  const again = () => openForks(session, atBar, kind, forking.seed + 3);

  const key = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (k === "Escape") closeForks(session);
    else if (k === "ArrowDown" || k === "ArrowUp") {
      const n = branches?.length ?? 3;
      const next = focus === null ? (k === "ArrowDown" ? 0 : n - 1) : (focus + (k === "ArrowDown" ? 1 : n - 1)) % n;
      buttons.current[next]?.focus();
    } else if ((k === "ArrowRight" || k === "Enter") && focus !== null && branches?.[focus]) walk(session, branches[focus] as Branch);
    else if (k === "ArrowLeft") closeForks(session);
    else if (k.toLowerCase() === "a" && !e.ctrlKey && !e.metaKey) again();
    else if (k === "1" || k === "2" || k === "3") buttons.current[Number(k) - 1]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const waterY = h * 0.8;
  return (
    <div ref={setEl} className={s.forks} role="group" aria-label="The path splits" tabIndex={-1} onKeyDown={key} onPointerDown={(e) => e.stopPropagation()}>
      <div className={s.soFar} style={{ width: splitX + 40 }}>
        <Painting scene={soFar} from={atBar - back} to={atBar + (back * 40) / Math.max(1, splitX)} width={splitX + 40} height={h} />
      </div>

      <svg className={s.roads} width={w} height={h} aria-hidden="true">
        {[0, 1, 2].map((i) => {
          const y = 40 + rowH * i + rowH * 0.8;
          return branches && !branches[i] ? null : <path key={i} className={cx(s.road, focus === i && s.roadOn)} d={`M ${splitX - 70} ${waterY} C ${splitX - 10} ${waterY}, ${splitX - 16} ${y}, ${splitX + 56} ${y}`} />;
        })}
        <circle cx={splitX - 70} cy={waterY} r="9" className={s.knot} />
      </svg>

      <div className={s.head}>
        <h2>{kind === "forks" ? `The path splits at bar ${atBar + 1}.` : `Three ways to end from bar ${atBar + 1}.`}</h2>
        <Button size="sm" variant="ghost" icon="sparkles" onClick={again} data-tip="Three others (A)">
          Again
        </Button>
        <Button size="sm" variant="ghost" onClick={() => openForks(session, atBar, kind === "forks" ? "endings" : "forks")} data-tip={kind === "forks" ? "Three complete endings from here" : "Back to next stretches"}>
          {kind === "forks" ? "Three endings" : "Three ways on"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => closeForks(session)} data-tip="Keep the song as it is (Esc)">
          Not yet
        </Button>
      </div>

      {Array.from({ length: branches?.length ?? 3 }, (_, i) => {
        const b = branches?.[i];
        const title = b ? (TITLES[b.path.kind] ?? `Ending ${i + 1}`) : "";
        const from = b ? b.from : 0;
        const hearing = playing && focus === i && session.hearing;
        return (
          <div key={b?.path.id ?? i} className={cx(s.pane, focus === i && s.paneOn, focus !== null && focus !== i && s.paneOff)} style={{ left: splitX + 6 * i, top: 40 + rowH * i, width: paneW, height: rowH, animationDelay: `${i * 140}ms` }}>
            {b && scenes ? (
              <button
                ref={(el) => {
                  buttons.current[i] = el;
                }}
                type="button"
                className={s.way}
                data-tip-off=""
                aria-label={`${title}: ${b.path.reason} ${Math.round(b.path.bars - b.path.atBar)} bars. Press Enter to walk in.`}
                onPointerEnter={() => choose(i)}
                onFocus={() => focus !== i && choose(i)}
                onClick={() => walk(session, b)}
              >
                <span className={s.land} style={{ width: paneW - tagWidth(paneW), height: rowH * TALL }}>
                  <Painting scene={scenes[i] as InkScene} from={from} to={b.path.bars + 0.5} width={paneW - tagWidth(paneW)} height={Math.round(rowH * TALL)} />
                  {hearing && <Walker session={session} from={from} to={b.path.bars + 0.5} />}
                </span>
                {hearing && bar < b.path.atBar && <span className={s.lead}>…four bars back</span>}
                <span className={s.tag} style={{ width: tagWidth(paneW) - 12 }}>
                  <strong>{title}</strong>
                  <em>{b.path.reason}</em>
                  <small>{Math.round(b.path.bars - b.path.atBar)} bars</small>
                </span>
              </button>
            ) : (
              <span className={s.wet} role="status">
                {i === 1 ? "Mixing three inks…" : ""}
              </span>
            )}
          </div>
        );
      })}
      <p className={s.foot}>Rest on a path to hear it. Click or → to walk in. The others stay as trails.</p>
    </div>
  );
}
