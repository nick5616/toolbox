/**
 * Elimination (docs/specs/picks-elimination.md §4): every setup is a cohort,
 * halved heat by heat; the sets then merge into bigger rounds that cut less
 * each time; a final lets the target through. This is the stage of mode
 * `elim`: the start screen, a heat of cards (click the ones that go on), the
 * break cards between stages, the final and the result. The schedule, the
 * keys and the document live in elim.ts / store.ts; this file only draws them.
 */
import { Button, MenuButton, SegmentedControl, Stepper, type MenuItem } from "@/components";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from "react";
import { useElementSize } from "@/lib/useElementSize";
import { useLazyThumb } from "@/lib/thumbs";
import { OneLineBar } from "@/workspace";
import {
  DEFAULT_HEAT,
  HEAT_SIZES,
  MAX_HEAT,
  canGoToFinal,
  canSkipToMerge,
  elimGroups,
  judgeProblem,
  planFor,
  winners,
  type Elim,
  type ElimState,
  type Heat,
} from "./elim";
import { CardTools, LabelDots, MoveGhost } from "./CardTools";
import { NOT_THIS, baseName, type Doc, type Item } from "./logic";
import { PEEK_WHEEL_STEP, Peek, clampPeekZoom, peekFits, peekPlacement, pictureAt, useShiftHeld } from "./Peek";
import { usePicks } from "./store";
import { fitCards } from "./ThisOrThis";
import { StateMark, Thumb } from "./Thumb";
import { caretAt, slotFromRects, useMoveDrag } from "./useMoveDrag";
import { picksWorkspace } from "./workspace";
import styles from "./Picks.module.css";

const GAP = 8;
const num = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

/** A set's name: its setup's name, "Setup N", or "Not in a setup". */
export function setName(doc: Pick<Doc, "setups">, setup: number): string {
  if (setup < 0) return "Not in a setup";
  return doc.setups[setup]?.name || `Setup ${setup + 1}`;
}

/** "½", "⅔", "¾" … for the share a merge round j keeps (j / (j + 1)). */
export function keepFraction(j: number): string {
  const known: Record<number, string> = { 1: "half", 2: "⅔", 3: "¾", 4: "⅘", 5: "⅚" };
  return known[j] ?? `${j}/${j + 1}`;
}

/** The text of a break card for a merge round or the final. */
export function breakText(stage: "merge" | "final", round: number, journey: readonly number[], alive: number, target: number): { big: string; line: string } {
  if (stage === "final") return { big: `The final · ${num(alive)} left`, line: `Choose the ${num(Math.min(target, alive))} who go through` };
  if (round <= 1) {
    return { big: `Sets done · ${num(journey[0] ?? alive)} → ${num(alive)}`, line: "Now they meet: pairs of sets, about half go on" };
  }
  return {
    big: `Merge round ${round - 1} done · ${num(journey[round - 1] ?? alive)} → ${num(alive)}`,
    line: `Next: groups of ${2 ** round} sets, about ${keepFraction(round)} go on`,
  };
}

// ---- start screen ----

function StartScreen({ doc }: { doc: Doc }) {
  const [target, setTarget] = useState(Math.max(1, doc.target));
  const [leaveOut, setLeaveOut] = useState(true);
  const [heatSize, setHeatSize] = useState<number>(DEFAULT_HEAT);
  const going = !!doc.elim && doc.elim.done === 0;
  const replica = picksWorkspace.isReplica();
  const { sizes, plan } = useMemo(() => {
    const g = elimGroups(doc, leaveOut).groups.map((x) => x.length);
    const total = g.reduce((a, b) => a + b, 0);
    return { sizes: g, plan: total > 0 ? planFor(g, Math.min(Math.max(1, target), total)) : [] };
  }, [doc, leaveOut, target]);
  const total = sizes.reduce((a, b) => a + b, 0);
  const s = usePicks.getState();
  const start = () => {
    if (replica || total === 0) return;
    s.newElim({ target: Math.min(Math.max(1, target), total), heatSize, leaveOutRejected: leaveOut });
  };
  const cancel = () => {
    if (doc.elim) usePicks.setState({ elimNew: false });
    else s.stopElim();
  };
  const after = plan[1] ?? total;
  const tail = plan.slice(1);
  const line1 =
    sizes.length === 0
      ? "There are no pictures to go through."
      : after >= total
        ? `${plural(sizes.length, "set")}: none needs halving, so everything goes straight to merging`
        : `${plural(sizes.length, "set")}, each halved until it's down to its share: ${num(total)} → about ${num(after)}`;
  const line2 =
    tail.length < 2
      ? `Then the final: ${tail.map(num).join(" → ") || num(target)}`
      : `Then the sets merge into bigger rounds, cutting less each time: ${tail.map(num).join(" → ")}`;
  return (
    <div className={styles.elimStart} data-testid="elim-start">
      <form
        className={styles.elimForm}
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
      >
        <h2 className={styles.elimFormTitle}>Eliminate</h2>
        <label className={styles.elimField}>
          <span>Picks at the end</span>
          <Stepper value={Math.min(target, Math.max(1, total))} min={1} max={Math.max(1, total)} onChange={setTarget} aria-label="Picks at the end" data-tip="How many pictures go through to be your picks" />
        </label>
        <label className={styles.elimCheck}>
          <input type="checkbox" checked={leaveOut} onChange={(e) => setLeaveOut(e.target.checked)} />
          <span>Leave out rejected pictures</span>
        </label>
        <div className={styles.elimField}>
          <span>Cards per heat</span>
          <SegmentedControl
            size="sm"
            aria-label="Cards per heat"
            value={String(heatSize)}
            onChange={(v) => setHeatSize(Number(v))}
            options={HEAT_SIZES.map((n) => ({ value: String(n), label: String(n), tip: `Judge up to ${n} pictures at a time` }))}
          />
        </div>
        <div className={styles.elimPlan} data-testid="elim-plan">
          <p data-testid="elim-plan-sets">{line1}</p>
          <p data-testid="elim-plan-merge">{line2}</p>
        </div>
        {going && (
          <p className={styles.hint} data-testid="elim-restart-note">
            Starting again drops the elimination in progress.
          </p>
        )}
        {replica && <p className={styles.hint}>Start the elimination in the window that has the tool.</p>}
        <div className={styles.actions}>
          {!replica && (
            <Button type="submit" variant="primary" kbd="Enter" disabled={total === 0} data-tip={total === 0 ? "There are no pictures to go through" : "Start the elimination"}>
              Start
            </Button>
          )}
          <Button variant="ghost" onClick={cancel}>
            Cancel
          </Button>
        </div>
      </form>
    </div>
  );
}

// ---- break cards ----

function BreakCard({ elim, state }: { elim: Elim; state: ElimState }) {
  const s = usePicks.getState();
  const stage = state.stage === "final" ? "final" : "merge";
  const t = breakText(stage, state.mergeRound, state.journey, state.alive.length, elim.target);
  const toFinal = stage === "merge" && canGoToFinal(elim);
  return (
    <div className={styles.elimBreak} data-testid="elim-break" data-break={stage === "final" ? "final" : `merge:${state.mergeRound}`}>
      <p className={styles.elimBreakBig}>{t.big}</p>
      <p className={styles.elimBreakLine}>{t.line}</p>
      <div className={styles.actions}>
        <Button variant="primary" kbd="Enter" onClick={() => s.elimContinue()}>
          Continue
        </Button>
        {toFinal && (
          <Button variant="secondary" kbd="Shift+F" data-tip="Skip the rest of the merging: the next round is the final" onClick={() => s.elimToFinal()}>
            Go to the final
          </Button>
        )}
      </div>
    </div>
  );
}

// ---- result ----

function Result({ doc, elim, state }: { doc: Doc; elim: Elim; state: ElimState | null }) {
  const s = usePicks.getState();
  const win = winners(elim);
  const notThis = useMemo(() => elim.groups.flat().filter((i) => doc.items[i]?.state === NOT_THIS).length, [elim, doc.items]);
  const journey = state?.journey ?? [];
  return (
    <div className={styles.elimResult} data-testid="elim-result">
      <p className={styles.elimBreakBig}>{num(win.length)} through</p>
      <div className={styles.elimWinners} data-testid="elim-winners">
        {win.map((i) => {
          const it = doc.items[i];
          return it ? <Thumb key={i} item={it} size={96} onClick={() => openInLoupe(i)} /> : null;
        })}
      </div>
      {journey.length > 0 && <p className={styles.elimBreakLine}>{journey.map(num).join(" → ")}</p>}
      <p className={styles.hint} data-testid="elim-result-note">
        Picked {num(win.length)} · {num(notThis)} {notThis === 1 ? "is" : "are"} now &apos;not this one&apos; · Ctrl+Z takes it back
      </p>
      <div className={styles.actions}>
        <Button variant="primary" onClick={() => s.stopElim()}>
          Back to the loupe
        </Button>
        <Button variant="secondary" kbd="U" onClick={() => s.elimUndo()}>
          Reopen the final
        </Button>
        <Button variant="ghost" onClick={() => usePicks.setState({ elimNew: true })}>
          Start another
        </Button>
      </div>
    </div>
  );
}

/** Opens the loupe on a picture; the elimination's progress stays in the document. */
function openInLoupe(i: number) {
  usePicks.getState().stopElim();
  usePicks.setState({ cursor: i, mode: "loupe", noting: false });
}

// ---- a heat ----

interface Hover {
  /** Index into heat.items. */
  idx: number;
  /** The pointer within the card's picture box (0..1) and within the picture itself. */
  bx: number;
  by: number;
  fx: number;
  fy: number;
  /** The card's centre, in the stage's coordinates. */
  cx: number;
  /** Set by the keyboard (the peek follows the focused card). */
  kbd?: boolean;
}

function HeatCard({
  item,
  i,
  idx,
  w,
  h,
  kept,
  focused,
  lens,
  list,
  dragging,
  onDown,
  onMove,
  onLeave,
}: {
  item: Item;
  /** The picture's index in the document. */
  i: number;
  idx: number;
  w: number;
  h: number;
  kept: boolean;
  focused: boolean;
  lens: Hover | null;
  /** The heat's cards in your order (what the inspector walks). */
  list: number[];
  /** This card is one of those being dragged. */
  dragging: boolean;
  onDown: (e: PointerEvent<HTMLDivElement>) => void;
  onMove: (e: MouseEvent<HTMLDivElement>, idx: number, item: Item) => void;
  onLeave: () => void;
}) {
  const [ref, src] = useLazyThumb<HTMLDivElement>(item.path, 512);
  const name = item.camera || baseName(item.path);
  // The card is a checkbox; its tools sit beside it (never inside a control) at its top edge.
  return (
    <div
      className={styles.elimCardWrap}
      style={{ width: w, height: h }}
      data-card=""
      data-item={i}
      data-dragging={dragging ? "" : undefined}
      onPointerEnter={() => usePicks.getState().setHover(i)}
      onPointerLeave={() => usePicks.getState().setHover(-1)}
    >
      <HeatCardBody
        refEl={ref}
        item={item}
        i={i}
        idx={idx}
        kept={kept}
        focused={focused}
        lens={lens}
        src={src}
        name={name}
        onDown={onDown}
        onMove={onMove}
        onLeave={onLeave}
      />
      <CardTools item={i} list={list} />
    </div>
  );
}

function HeatCardBody({
  refEl,
  item,
  i,
  idx,
  kept,
  focused,
  lens,
  src,
  name,
  onDown,
  onMove,
  onLeave,
}: {
  refEl: RefObject<HTMLDivElement | null>;
  item: Item;
  i: number;
  idx: number;
  kept: boolean;
  focused: boolean;
  lens: Hover | null;
  src: string;
  name: string;
  onDown: (e: PointerEvent<HTMLDivElement>) => void;
  onMove: (e: MouseEvent<HTMLDivElement>, idx: number, item: Item) => void;
  onLeave: () => void;
}) {
  return (
    <div
      ref={refEl}
      className={styles.elimCard}
      role="checkbox"
      aria-checked={kept}
      aria-label={`${name}, ${kept ? "in" : "out"}`}
      tabIndex={focused ? 0 : -1}
      data-kept={kept ? "" : undefined}
      data-out={kept ? undefined : ""}
      data-focused={focused ? "" : undefined}
      data-elim-card=""
      data-idx={idx}
      data-testid="elim-card"
      onPointerDown={onDown}
      onClick={() => {
        usePicks.setState({ elimFocus: idx });
        usePicks.getState().elimToggle(i);
      }}
      onDoubleClick={() => openInLoupe(i)}
      onMouseEnter={(e) => onMove(e, idx, item)}
      onMouseMove={(e) => onMove(e, idx, item)}
      onMouseLeave={onLeave}
    >
      <div className={styles.elimImgBox} data-elim-img="">
        {src ? (
          <img
            className={styles.elimImg}
            src={src}
            alt=""
            draggable={false}
            style={lens ? { transform: "scale(2)", transformOrigin: `${lens.bx * 100}% ${lens.by * 100}%` } : undefined}
          />
        ) : null}
        <span className={styles.elimBadge} data-kept={kept ? "" : undefined}>
          {kept ? "✓" : "Out"}
        </span>
        <StateMark state={item.state} />
        <span className={styles.elimDots}>
          <LabelDots item={i} />
        </span>
      </div>
      <span className={styles.elimName}>{name}</span>
    </div>
  );
}

/** The one-line note that follows the end of a set round ("Window light: 42 → 21"), shown for 3 s. */
function useRoundNote(doc: Doc, state: ElimState): string {
  const [note, setNote] = useState("");
  const start = useRef<Map<number, { alive: number; round: number }>>(new Map());
  useEffect(() => {
    let text = "";
    for (const g of state.groups) {
      const prev = start.current.get(g.g);
      if (prev && g.round > prev.round) text = `${setName(doc, g.setup)}: ${num(prev.alive)} → ${num(g.alive)}`;
      if (!prev || !g.midRound || g.round !== prev.round) start.current.set(g.g, { alive: g.alive, round: g.round });
    }
    if (!text) return;
    setNote(text);
    const t = window.setTimeout(() => setNote(""), 3000);
    return () => window.clearTimeout(t);
  }, [state, doc]);
  return note;
}

const BAR_WIDTHS = { where: 230, heat: 80, quota: 150, kept: 80, allin: 90, allout: 100, undo: 84, stop: 84, more: 64 };

/** Whether `a` holds the same pictures as `b` (any order). */
function sameCards(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(b);
  return a.every((i) => set.has(i));
}

/** The rectangles of the heat's cards, in drawing order. */
function cardRects(grid: HTMLElement): DOMRect[] {
  return Array.from(grid.querySelectorAll<HTMLElement>("[data-elim-card]")).map((el) => el.getBoundingClientRect());
}

/** Where the insertion caret goes inside the heat's grid for a drop at `slot`. */
function caretFor(grid: HTMLElement, slot: number): { left: number; top: number; height: number } | null {
  const g = grid.getBoundingClientRect();
  return caretAt(cardRects(grid), slot, g, GAP);
}

function HeatView({ doc, elim, state, heat }: { doc: Doc; elim: Elim; state: ElimState; heat: Heat }) {
  const kept = usePicks((s) => s.elimKept);
  const focus = usePicks((s) => s.elimFocus);
  const peekOn = usePicks((s) => s.peek);
  const peekZoom = usePicks((s) => s.peekZoom);
  const zoomFace = usePicks((s) => s.zoomFace);
  const shift = useShiftHeld();
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(stage);
  const gridRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const skipFocusFx = useRef(true);
  const note = useRoundNote(doc, state);
  const isFinal = heat.stage === "final";
  const n = heat.items.length;
  // The cards in your order (the store's elimShown), as long as it is this heat's.
  const shownRaw = usePicks((s) => s.elimShown);
  const shown = useMemo(() => (sameCards(shownRaw, heat.items) ? shownRaw : heat.items), [shownRaw, heat.items]);
  const overflow = n > MAX_HEAT;
  // clientWidth/Height include the stage's padding; the grid gets what's inside it.
  const pad = useMemo(() => {
    if (!stage || typeof getComputedStyle !== "function") return { x: 0, y: 0 };
    const cs = getComputedStyle(stage);
    const px = (v: string) => Number.parseFloat(v) || 0;
    return { x: px(cs.paddingLeft) + px(cs.paddingRight), y: px(cs.paddingTop) + px(cs.paddingBottom) };
  }, [stage]);
  const sw = size.width ? Math.max(1, size.width - pad.x) : 800;
  const sh = size.height ? Math.max(1, size.height - pad.y) : 500;
  const fit = useMemo(() => fitCards(sw, sh * Math.max(1, Math.ceil(n / MAX_HEAT)), n), [sw, sh, n]);
  const keptSet = useMemo(() => new Set(kept), [kept]);
  const { drag, start: startDrag } = useMoveDrag({
    list: shown,
    itemsFor: (i) => [i],
    locate: (x, y) => (gridRef.current ? slotFromRects(cardRects(gridRef.current), x, y) : null),
  });
  const problem = judgeProblem(elim, heat, kept);
  const quota = heat.quota;
  const near = quota > 0 && Math.abs(kept.length - quota) <= quota * 0.25;
  const key = `${heat.stage}:${heat.round}:${heat.cohort}:${heat.index}:${heat.items[0] ?? ""}`;

  // The UI tells the store how many columns the grid has (for the arrow keys).
  useEffect(() => {
    if (usePicks.getState().elimCols !== fit.cols) usePicks.setState({ elimCols: fit.cols });
  }, [fit.cols]);

  // A new heat: no peek until the pointer moves again.
  useEffect(() => {
    setHover(null);
    skipFocusFx.current = true;
  }, [key]);

  // The keyboard moves the focus: the peek follows it.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (skipFocusFx.current) {
      skipFocusFx.current = false;
      return;
    }
    const el = gridRef.current?.querySelector<HTMLElement>(`[data-idx="${focus}"]`);
    if (!el || !stage) return;
    const r = el.getBoundingClientRect();
    const st = stage.getBoundingClientRect();
    setHover({ idx: focus, bx: 0.5, by: 0.5, fx: 0.5, fy: 0.5, cx: r.left + r.width / 2 - st.left, kbd: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  // The wheel over a card zooms the peek (Ctrl+wheel in a scrolling final).
  useEffect(() => {
    if (!stage) return;
    const onWheel = (e: WheelEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest?.("[data-elim-card]")) return;
      const st = usePicks.getState();
      if (!st.peek) return;
      if (overflow && !e.ctrlKey) return;
      e.preventDefault();
      st.setPeekZoom(clampPeekZoom(e.deltaY < 0 ? st.peekZoom * PEEK_WHEEL_STEP : st.peekZoom / PEEK_WHEEL_STEP));
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [stage, overflow]);

  const onMove = (e: MouseEvent<HTMLDivElement>, idx: number, item: Item) => {
    const box = e.currentTarget.querySelector<HTMLElement>("[data-elim-img]")?.getBoundingClientRect() ?? e.currentTarget.getBoundingClientRect();
    const st = stage?.getBoundingClientRect();
    const px = e.clientX - box.left;
    const py = e.clientY - box.top;
    const ok = box.width > 0 && box.height > 0;
    const ar = item.w > 0 && item.h > 0 ? item.w / item.h : 1.5;
    const pic = ok ? pictureAt(px, py, box.width, box.height, ar) : { fx: 0.5, fy: 0.5 };
    const bx = ok ? Math.min(1, Math.max(0, px / box.width)) : 0.5;
    const by = ok ? Math.min(1, Math.max(0, py / box.height)) : 0.5;
    const cx = box.left + box.width / 2 - (st?.left ?? 0);
    setHover((cur) => (cur && !cur.kbd && cur.idx === idx && cur.fx === pic.fx && cur.fy === pic.fy && cur.cx === cx ? cur : { idx, bx, by, ...pic, cx }));
  };

  // ---- the header ----
  const where = (() => {
    if (heat.stage === "sets") {
      const g = state.groups[heat.cohort];
      const label = `Set: ${g ? setName(doc, g.setup) : "?"} · round ${heat.round}`;
      const items = (): MenuItem[] =>
        state.groups.map((x) => ({
          id: String(x.g),
          label: `${setName(doc, x.setup)} · ${num(x.alive)} / ${num(x.size)} → ${num(x.share)}${x.settled ? " · settled" : x.g === heat.cohort ? " · now" : ""}`,
          icon: x.settled ? "check" : x.g === heat.cohort ? "layers" : undefined,
          disabled: x.settled,
          tip: x.settled ? "This set is down to its share" : `Judge ${setName(doc, x.setup)} next (${num(x.alive)} left of ${num(x.size)})`,
          onSelect: () => usePicks.getState().elimChoose(x.g),
        }));
      return <MenuButton key="where" label={label} icon="layers" size="sm" variant="secondary" items={items} tip="Choose which set to judge next" />;
    }
    if (heat.stage === "merge") {
      const items = (): MenuItem[] =>
        state.cohorts.map((gs, i) => {
          const alive = gs.reduce((a, g) => a + (state.groups[g]?.alive ?? 0), 0);
          const names = gs.map((g) => setName(doc, state.groups[g]?.setup ?? -1)).join(", ");
          return {
            id: String(i),
            label: `Cohort ${i + 1} · ${num(alive)} in · ${names}`,
            icon: i === heat.cohort ? "layers" : undefined,
            tip: `Judge cohort ${i + 1} next`,
            onSelect: () => usePicks.getState().elimChoose(i),
          };
        });
      return (
        <span key="where" className={styles.elimWhere}>
          <span className={styles.elimWhereText}>
            Merge round {heat.round} · cohort {heat.cohort + 1} of {state.cohorts.length}
          </span>
          <MenuButton label="Cohorts" icon="layers" size="sm" variant="ghost" items={items} tip="Choose which cohort to judge next" />
        </span>
      );
    }
    return (
      <span key="where" className={styles.elimWhere}>
        <span className={styles.elimWhereText}>Final</span>
      </span>
    );
  })();

  const skipOk = canSkipToMerge(elim);
  const finalOk = !isFinal && canGoToFinal(elim);
  const moreItems = (): MenuItem[] => [
    { id: "skip", label: "Skip to merging (M)", icon: "step-forward", disabled: !skipOk, tip: skipOk ? "Count every set as down to its share and start merging" : "Finish the set you're in first, or you're past the sets", onSelect: () => usePicks.getState().elimSkipToMerge() },
    { id: "final", label: "Go to the final (Shift+F)", icon: "flag", disabled: !finalOk, tip: finalOk ? "The next round is the final" : "Only at the start of a merge round", onSelect: () => usePicks.getState().elimToFinal() },
    ...HEAT_SIZES.map((x) => ({
      id: `cards${x}`,
      label: `Cards per heat: ${x}${x === elim.heatSize ? " ✓" : ""}`,
      icon: x === elim.heatSize ? "check" : undefined,
      tip: `Judge up to ${x} pictures at a time, from the next heat on`,
      onSelect: () => usePicks.getState().setElimHeatSize(x),
    })),
  ];
  const canUndo = elim.entries.length > 0;
  const primaryLabel = isFinal ? `Let these ${num(kept.length)} through` : `Keep these ${num(kept.length)} →`;
  const chose = isFinal && kept.length !== elim.target;

  const barItems = [
    where,
    <Button key="allin" size="sm" variant="ghost" kbd="I" data-tip="Keep every card in this heat" onClick={() => usePicks.getState().elimAll(true)}>
      All in
    </Button>,
    <Button key="allout" size="sm" variant="ghost" kbd="O" data-tip="Cut every card in this heat" onClick={() => usePicks.getState().elimAll(false)}>
      All out
    </Button>,
    <Button key="undo" size="sm" variant="ghost" icon="undo-2" kbd="U" disabled={!canUndo} data-tip={canUndo ? "Take back the last heat" : "Nothing to take back yet"} onClick={() => usePicks.getState().elimUndo()}>
      Undo
    </Button>,
    <Button key="stop" size="sm" variant="secondary" kbd="Esc" data-tip="Stop for now; the elimination keeps every heat and carries on where you left off" onClick={() => usePicks.getState().stopElim()}>
      Stop
    </Button>,
    <MenuButton key="more" label="More" icon="ellipsis" size="sm" variant="ghost" items={moreItems} tip="Skip to merging, go to the final, cards per heat" />,
  ];
  const labels: Record<string, string> = { allin: "All in", allout: "All out", undo: "Undo", stop: "Stop" };

  // ---- the peek ----
  const peekItem = hover ? doc.items[shown[hover.idx] ?? -1] : undefined;
  const box = hover ? peekPlacement(sw, sh, hover.cx) : null;
  const lens = !!box && !peekFits(box);
  const showPeek = peekOn && !!hover && !!peekItem && !!box && !lens && !drag;
  const caret = drag && gridRef.current ? caretFor(gridRef.current, drag.slot) : null;

  return (
    <div className={styles.elim} data-testid="elim">
      <div className={styles.elimHead}>
        <div className={styles.elimBar}>
          <OneLineBar
            widths={BAR_WIDTHS}
            aria-label="Elimination"
            overflow={(keys) =>
              keys.flatMap((k) => {
                if (k === "more") return moreItems().map((m) => ({ id: m.id, label: m.label, icon: m.icon, tip: m.tip, onSelect: m.onSelect }));
                const label = labels[k];
                if (!label) return [];
                return [
                  {
                    id: k,
                    label,
                    onSelect: () => {
                      const st = usePicks.getState();
                      if (k === "allin") st.elimAll(true);
                      else if (k === "allout") st.elimAll(false);
                      else if (k === "undo" && canUndo) st.elimUndo();
                      else if (k === "stop") st.stopElim();
                    },
                  },
                ];
              })
            }
          >
            {barItems}
          </OneLineBar>
        </div>
        <Button
          variant="primary"
          size="sm"
          kbd="Enter"
          disabled={problem !== ""}
          data-tip={problem !== "" ? problem : isFinal ? "These go through; everyone else in the elimination is out" : "These go on; the rest are out"}
          onClick={() => usePicks.getState().submitHeat()}
          data-testid="elim-submit"
        >
          {primaryLabel}
        </Button>
      </div>
      <p className={styles.elimHelp} data-testid="elim-help">
        {isFinal ? "Choose who goes through. Drag a card to move it in your order." : "Click the ones that go on; the rest are out. Drag a card into your order; F favorites, V looks closer. Hover to peek — the wheel zooms, Shift shows it all."}
      </p>
      <div className={styles.elimStrip} data-testid="elim-progress">
        {isFinal && (
          <span className={styles.elimCount}>
            <span className={styles.elimMeta} data-testid="elim-quota">
              Let{" "}
              <Stepper value={Math.min(elim.target, state.alive.length)} min={1} max={Math.max(1, state.alive.length)} onChange={(v) => usePicks.getState().setElimTarget(v)} aria-label="Let this many through" data-tip="How many pictures go through" /> through
            </span>{" "}
            ·{" "}
            <span className={styles.elimKept} data-near={chose ? undefined : ""} data-testid="elim-kept" data-tip={chose ? `You chose to let ${num(Math.min(elim.target, state.alive.length))} through; ${num(kept.length)} are in` : "Exactly as many as you chose"}>
              {num(kept.length)} kept
            </span>
          </span>
        )}
        {!isFinal && (
          <span className={styles.elimCount}>
            {heat.count > 1 && (
              <>
                <span className={styles.elimMeta} data-testid="elim-heat">
                  Heat {heat.index} of {heat.count}
                </span>{" "}
                ·{" "}
              </>
            )}
            <span className={styles.elimMeta} data-testid="elim-quota">
              Keep about {num(quota)} of {num(n)}
            </span>{" "}
            ·{" "}
            <span className={styles.elimKept} data-near={near ? "" : undefined} data-testid="elim-kept" data-tip="How many are in; the quota is a guide, not a limit">
              {num(kept.length)} kept
            </span>
          </span>
        )}
        <span className={styles.elimStripText}>
          {state.stage === "sets"
            ? `${num(state.journey[0] ?? 0)} → ${num(state.alive.length)} left · ${plural(state.groups.length, "set")} · ${num(state.groups.filter((g) => g.settled).length)} settled`
            : `${state.journey.map(num).join(" → ")} left · merge round ${state.mergeRound}`}
        </span>
        {note && (
          <span className={styles.elimNote} role="status" data-testid="elim-note">
            {note}
          </span>
        )}
      </div>
      <div className={styles.elimStage} ref={setStage} data-scroll={overflow ? "" : undefined} data-testid="elim-stage">
        <div
          className={styles.elimGrid}
          ref={gridRef}
          style={{ width: fit.cols * fit.width + (fit.cols - 1) * GAP }}
          role="group"
          aria-label={`${isFinal ? "Final" : `Heat ${heat.index} of ${heat.count}`}, ${n} pictures`}
          data-testid="elim-grid"
          data-cols={fit.cols}
          data-card-w={fit.width}
        >
          {shown.map((i, idx) => {
            const it = doc.items[i];
            if (!it) return null;
            return (
              <HeatCard
                key={i}
                item={it}
                i={i}
                idx={idx}
                w={fit.width}
                h={fit.height}
                kept={keptSet.has(i)}
                focused={idx === focus}
                lens={lens && peekOn && hover?.idx === idx ? hover : null}
                list={shown}
                dragging={!!drag && drag.items.includes(i)}
                onDown={startDrag(i)}
                onMove={onMove}
                onLeave={() => setHover((cur) => (cur?.kbd ? cur : null))}
              />
            );
          })}
          {caret && <span className={styles.moveCaret} style={caret} data-testid="move-caret" aria-hidden />}
        </div>
        {drag && <MoveGhost drag={drag} />}
        {showPeek && peekItem && box && hover && (
          <Peek item={peekItem} fx={hover.fx} fy={hover.fy} zoom={peekZoom} box={box} kept={keptSet.has(shown[hover.idx] ?? -1)} face={zoomFace} whole={shift} />
        )}
      </div>
    </div>
  );
}

/** The stage of mode `elim`. */
export function Elimination() {
  const doc = usePicks((s) => s.doc);
  const elimNew = usePicks((s) => s.elimNew);
  const heat = usePicks((s) => s.elimHeat);
  const state = usePicks((s) => s.elimState);
  if (!doc) return null;
  const elim = doc.elim ?? null;
  if (elimNew || !elim) return <StartScreen doc={doc} />;
  if (!state) return null;
  if (elim.done > 0 || state.stage === "done") return <Result doc={doc} elim={elim} state={state} />;
  if (!heat) return <BreakCard elim={elim} state={state} />;
  return <HeatView doc={doc} elim={elim} state={state} heat={heat} />;
}
