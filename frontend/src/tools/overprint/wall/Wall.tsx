/**
 * The wall (SPEC "The wall"): nine prints on a drying line under a lamp. Hover
 * to hear the best eight seconds, hold to keep listening, drag one onto another
 * to breed them, keep or tear. Behind it: the breeding table, the family tree,
 * the drawer and what it thinks you like.
 */
import { clockOf } from "../time";
import { usePressPrint } from "../ui/usePressPrint";
import { RecipeDials } from "../ui/RecipeDials";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon } from "@/components";
import { useWindowKey } from "@/lib/shortcuts";
import { type Print } from "../model";
import { useOverprint, type Session } from "../session";
import { Brood } from "./Brood";
import { Drawer } from "./Drawer";
import { PartsPanel } from "./Parts";
import { PREVIEW_SECONDS } from "./preview";
import { reducedMotion, Sheet } from "./Sheet";
import { TastePanel } from "./TastePanel";
import { Tree } from "./Tree";
import s from "./Wall.module.css";

export const WALL_PLACES = 9;

export const onWall = (p: Print): boolean => p.state === "hung" || p.state === "kept" || p.state === "";

/** What hangs: the keepers, then the newest, in the order they were printed. */
export function hanging(prints: Print[]): Print[] {
  const up = prints.filter(onWall);
  if (up.length <= WALL_PLACES) return up;
  const kept = up.filter((p) => p.state === "kept");
  const rest = up.filter((p) => p.state !== "kept").slice(-(WALL_PLACES - kept.length));
  const show = new Set([...kept, ...rest]);
  return up.filter((p) => show.has(p));
}

/** Everything a sheet needs to hang a print, for any of the wall's views. */
export function useSheet(session: Session, print: Print) {
  const doc = useOverprint((x) => x.history.present);
  const studies = useOverprint((x) => x.studies);
  const inking = useOverprint((x) => x.inking);
  const pp = usePressPrint(doc, print, studies);
  const turn = inking.indexOf(print.id);
  const when = clockOf(print);
  return {
    pp,
    preview: session.preview,
    previewKey: session.previewKey(print),
    from: print.bestBar / Math.max(1, print.bars),
    span: (when.bar(when.at(print.bestBar) + PREVIEW_SECONDS) - print.bestBar) / Math.max(1, print.bars),
    inking: turn < 0 ? undefined : turn,
    onPrinted: () => session.printed(print.id),
  };
}

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return { ref, ...size };
}

/** Five over four on a wide wall, three by three on a narrow one. */
export function layoutWall(w: number, h: number): { cols: number; sheet: number } {
  if (!w || !h) return { cols: 5, sheet: 0 };
  let best = { cols: 5, sheet: 0 };
  for (const cols of [5, 3]) {
    const rows = Math.ceil(WALL_PLACES / cols);
    const sheet = Math.floor(Math.min((w - 32) / cols - 22, (h / rows - 80) / 1.2, 280));
    if (sheet > best.sheet) best = { cols, sheet: Math.max(60, sheet) };
  }
  return best;
}

export function Wall({ session }: { session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const busy = useOverprint((x) => x.wallBusy);
  const brood = useOverprint((x) => x.brood);
  const taste = useOverprint((x) => x.taste);
  const unheard = useOverprint((x) => x.unheard.length + x.listening.length);
  const [, tick] = useState(0);
  const [point, setPoint] = useState("");
  const [over, setOver] = useState<{ target: string; from: string }>({ target: "", from: "" });
  const [marked, setMarked] = useState("");
  const [panel, setPanel] = useState<"" | "drawer" | "tree" | "taste" | "parts">("");
  const board = useSize();
  const preview = session.preview;
  const shown = useMemo(() => hanging(doc.prints), [doc.prints]);
  const drawer = doc.prints.filter((p) => p.state === "torn" || p.state === "drawer");
  const usable = doc.groups.some((g) => !g.hitsOnly && g.grid.bpm > 0);
  const { cols, sheet } = layoutWall(board.w, board.h);

  useEffect(() => {
    preview.onChange = () => tick((n) => n + 1);
    void session.releaseEngine();
    void session.loadTaste();
    return () => {
      preview.onChange = () => {};
      session.leaveWall();
    };
  }, [preview, session]);

  // a wall that has never been printed is printed now
  const bare = shown.length < 2 && doc.prints.length < 2;
  useEffect(() => {
    if (bare && usable && !unheard) void session.nineMore(true);
  }, [bare, usable, unheard, session]);

  // previews are made ahead, one at a time, while the ink is still going on
  useEffect(() => {
    for (const p of shown) void preview.make(session.previewKey(p), p.id).catch(() => {});
  });

  useWindowKey("keydown", (e) => {
    preview.unlock();
    if (e.key === "Escape" && !e.defaultPrevented) {
      preview.stop();
      setPanel("");
      setMarked("");
      if (brood) session.closeBrood();
    }
  });

  const breed = (a: string, b: string) => {
    setMarked("");
    void session.breed(a, b);
  };
  const keys = (p: Print, i: number) => (e: ReactKeyboardEvent) => {
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" ? cols : e.key === "ArrowUp" ? -cols : 0;
    if (step) {
      e.preventDefault();
      board.ref.current?.querySelectorAll<HTMLElement>("[data-sheet] > button")[Math.max(0, Math.min(shown.length - 1, i + step))]?.focus();
    } else if (key === "k") void session.choose(p.id, p.state === "kept" ? "hang" : "keep");
    else if (key === "t") void session.choose(p.id, "tear");
    else if (key === "b") {
      if (marked && marked !== p.id) breed(marked, p.id);
      else setMarked(marked ? "" : p.id);
    }
  };

  const shownId = preview.playing?.id || point;
  const about = shown.find((p) => p.id === shownId);
  const rows = Array.from({ length: Math.ceil(WALL_PLACES / cols) }, (_, r) => r);
  const empty = WALL_PLACES - shown.length;
  const printing = busy === "wall";

  return (
    <div className={s.wall} data-still={reducedMotion()} onPointerDown={() => preview.unlock()}>
      <div ref={board.ref} className={s.board} role="list" aria-label="Prints on the wall">
        {sheet > 0 &&
          rows.map((r) => (
            <div key={r} className={s.line} role="presentation">
              <svg className={s.twine} viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden>
                <path d="M0 1.5 Q 50 9 100 1.5" vectorEffect="non-scaling-stroke" />
              </svg>
              {Array.from({ length: Math.min(cols, WALL_PLACES - r * cols) }, (_, c) => {
                const i = r * cols + c;
                const p = shown[i];
                const sag = 6 * (1 - Math.pow((2 * (c + 0.5)) / Math.min(cols, WALL_PLACES - r * cols) - 1, 2));
                return (
                  <div key={p?.id ?? `empty-${i}`} className={s.place} role="listitem" style={{ width: sheet + 8, marginTop: sag }}>
                    {p ? (
                      <Hung
                        print={p}
                        session={session}
                        width={sheet}
                        over={over.target === p.id}
                        marked={marked === p.id}
                        onDrag={(target, from) => setOver({ target, from })}
                        onDropOn={(t) => breed(p.id, t)}
                        onPoint={(on) => setPoint((was) => (on ? p.id : was === p.id ? "" : was))}
                        onKey={keys(p, i)}
                      />
                    ) : (
                      <div className={s.blankSheet} data-wet={printing} style={{ width: sheet, height: sheet * 1.2, animationDelay: `${(i % 9) * 90}ms` }}>
                        {!printing && i === shown.length && (
                          <button type="button" className={s.pull} disabled={!usable} onClick={() => void session.nineMore(true)}>
                            <b>{empty === WALL_PLACES ? "Print nine" : `Print ${empty} more`}</b>
                            <span>{usable ? "from these songs" : unheard ? "still listening" : "add songs first"}</span>
                          </button>
                        )}
                        {!printing && !shown.length && i === 1 && usable && (
                          <button type="button" className={s.pull} onClick={() => setPanel("parts")}>
                            <b>Say what you like first</b>
                            <span>hear every verse and chorus</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
      </div>

      <div className={s.ledge}>
        <div className={s.label} aria-live="polite">
          {over.target ? (
            <>
              <b>Breed them</b>
              <span>
                “{shown.find((p) => p.id === over.from)?.name}” with “{shown.find((p) => p.id === over.target)?.name}”. Four children.
              </span>
            </>
          ) : marked ? (
            <>
              <b>“{shown.find((p) => p.id === marked)?.name}” is waiting</b>
              <span>Press B on another print. Escape to call it off.</span>
            </>
          ) : about ? (
            <>
              <b>
                {about.name}
                <small>
                  {Math.round(about.bpm)} BPM{about.key ? ` · ${about.key}` : ""}
                  {about.outside ? " · from outside your taste" : ""}
                  {preview.mixing ? " · mixing it, one moment" : preview.playing?.held ? " · held" : ""}
                </small>
              </b>
              <span>{about.reason}</span>
            </>
          ) : (
            <>
              <b>{preview.muted ? "Click once for sound" : "Point at one to hear it"}</b>
              <span>Hold to keep listening. Drag one onto another to breed. K keeps, T tears.</span>
            </>
          )}
        </div>
        <div className={s.tools}>
          <RecipeDials session={session} />
          <label className={s.mutation} data-tip="Mutation: how wild the children get">
            <span>Wild {doc.mutation}</span>
            <input type="range" min={0} max={100} step={5} value={doc.mutation} aria-label="Mutation" onChange={(e) => session.setMutation(Number(e.target.value))} />
          </label>
          <button type="button" className={s.tool} data-tip="Hear every verse and chorus of every stem, and say what you like" disabled={!doc.groups.length} onClick={() => setPanel("parts")}>
            <Icon name="heart" size={14} /> Parts {doc.likes?.length || ""}
          </button>
          <button type="button" className={s.tool} aria-pressed={panel === "drawer"} data-tip="Torn and put away" onClick={() => setPanel(panel === "drawer" ? "" : "drawer")}>
            <Icon name="archive" size={14} /> Drawer {drawer.length || ""}
          </button>
          <button type="button" className={s.tool} data-tip="Where every print came from" disabled={!doc.prints.length} onClick={() => setPanel("tree")}>
            <Icon name="workflow" size={14} /> Family
          </button>
          <button type="button" className={s.tool} aria-pressed={panel === "taste"} data-tip="What it thinks you like" onClick={() => setPanel(panel === "taste" ? "" : "taste")}>
            <Icon name="sparkles" size={14} /> Taste
          </button>
          <button type="button" className={`${s.tool} ${s.more}`} disabled={!usable || printing} data-tip="Kept prints stay up; the rest go in the drawer" onClick={() => void session.nineMore()}>
            {printing ? "Inking…" : "Nine more"}
          </button>
        </div>
      </div>

      {panel === "parts" && (
        <PartsPanel
          session={session}
          printing={printing}
          onClose={() => setPanel("")}
          onPrint={() => {
            setPanel("");
            void session.nineMore();
          }}
        />
      )}
      {panel === "drawer" && <Drawer prints={drawer} session={session} onClose={() => setPanel("")} />}
      {panel === "taste" && <TastePanel taste={taste} session={session} onClose={() => setPanel("")} />}
      {panel === "tree" && <Tree session={session} onClose={() => setPanel("")} onBreed={breed} />}
      {brood && <Brood session={session} brood={brood} />}
    </div>
  );
}

interface HungProps {
  print: Print;
  session: Session;
  width: number;
  over: boolean;
  marked: boolean;
  onDrag(target: string, from: string): void;
  onDropOn(target: string): void;
  onPoint(on: boolean): void;
  onKey(e: ReactKeyboardEvent): void;
}

function Hung({ print, session, width, ...on }: HungProps) {
  const sheet = useSheet(session, print);
  const kept = print.state === "kept";
  return (
    <>
      <Sheet
        id={print.id}
        width={width}
        kept={kept}
        {...sheet}
        {...on}
        label={`${print.name}${kept ? ", kept" : ""}. ${print.reason} Enter opens it, space holds the sound, K keeps, T tears, B breeds.`}
        onOpen={() => session.hang(print.id)}
      />
      <div className={s.caption} style={{ width: width + 8 }}>
        <button type="button" className={s.verdict} aria-pressed={kept} aria-label={`Keep ${print.name}`} data-tip={kept ? "Kept: it stays up (K)" : "Keep it up (K)"} onClick={() => void session.choose(print.id, kept ? "hang" : "keep")}>
          <Icon name="pin" size={12} />
        </button>
        <span className={s.name}>{print.name}</span>
        <button type="button" className={s.verdict} aria-label={`Tear ${print.name}`} data-tip="Tear it off (T)" onClick={() => void session.choose(print.id, "tear")}>
          <Icon name="x" size={12} />
        </button>
      </div>
    </>
  );
}
