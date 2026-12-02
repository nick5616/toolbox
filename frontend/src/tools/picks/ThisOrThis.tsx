/**
 * "This or this?": the picture being placed on the left, a ranked one on the
 * right. Pictures first compete within their own setup, then each setup's
 * best meet the other setups'. Each answer halves (or gallops through) where
 * it can still go; the ladder above shows the ranking being built, the part
 * still open and where the right-hand picture stands.
 */
import { Button, EmptyState, Icon, MenuButton, SegmentedControl, Stepper, type MenuItem } from "@/components";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useElementSize } from "@/lib/useElementSize";
import { loadThumb, useLazyThumb } from "@/lib/thumbs";
import { baseName, pickedCount, type Item } from "./logic";
import { MAX_POOL, carriedCount, carriedFor, defaultEach, estimateQuestions, groupName, liveRank, setupGroups, type Question } from "./rank";
import { CardTools, LabelDots } from "./CardTools";
import { StateMark } from "./Thumb";
import { usePicks } from "./store";
import { ZoomPane } from "./ZoomPane";
import styles from "./Picks.module.css";

const num = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

/** Where the picture can still go: "somewhere from #12 to #40", "at #7", or "… or below the top 10". */
export function openText(q: Question): string {
  if (q.below > 0) return q.from > q.below ? `below the top ${num(q.below)}` : `somewhere from #${num(q.from)} to #${num(q.below)}, or below the top ${num(q.below)}`;
  return q.from === q.to ? `at #${num(q.from)}` : `somewhere from #${num(q.from)} to #${num(q.to)}`;
}

/** "questions" for "This or this?", "rounds" when several pictures are put in order at once. */
const asks = (pool: number, n: number) => (pool > 2 ? (n === 1 ? "round" : "rounds") : n === 1 ? "question" : "questions");

const FIXED_POOLS = [2, 3, 5, 8, 12] as const;
type PoolChoice = "2" | "3" | "5" | "8" | "12" | "whole" | "other";

/** Which segment a pool size selects: a fixed size, "Whole setup" (the largest pool), or "Other…" (a custom number). */
export function poolChoice(pool: number): PoolChoice {
  if (pool >= MAX_POOL) return "whole";
  return (FIXED_POOLS as readonly number[]).includes(pool) ? (String(pool) as PoolChoice) : "other";
}

/** "Pictures at a time": 2 is "This or this?", more is a round you put in order by dragging, up to a whole setup. */
export function PoolPicker() {
  const pool = usePicks((s) => s.rankPool);
  const [custom, setCustom] = useState(false);
  const choice = poolChoice(pool);
  const value: PoolChoice = custom ? "other" : choice;
  const set = (n: number) => usePicks.getState().setRankPool(n);
  return (
    <span className={styles.poolPicker} data-testid="pool-picker">
      <SegmentedControl
        size="sm"
        aria-label="Pictures at a time"
        value={value}
        onChange={(v) => {
          if (v === "other") {
            setCustom(true);
            return;
          }
          setCustom(false);
          set(v === "whole" ? MAX_POOL : Number(v));
        }}
        options={[
          ...FIXED_POOLS.map((n) => ({
            value: String(n) as PoolChoice,
            label: String(n),
            tip: n === 2 ? 'Two at a time: "This or this?"' : `${n} at a time: drag ${n} pictures into order`,
          })),
          { value: "whole" as const, label: "Whole setup", tip: `Put a whole setup in order in one go (up to ${MAX_POOL} at a time)` },
          { value: "other" as const, label: choice === "other" ? String(pool) : "Other…", tip: `Any number from 2 to ${MAX_POOL} at a time` },
        ]}
      />
      {value === "other" && (
        <Stepper
          value={Math.max(2, Math.min(MAX_POOL, pool))}
          min={2}
          max={MAX_POOL}
          onChange={set}
          aria-label="Pictures at a time (number)"
          data-tip={`How many pictures each round shows, 2 to ${MAX_POOL}`}
        />
      )}
    </span>
  );
}

const COACH_KEY = "picks.rankCoach.v1";

function coachSeen(): boolean {
  try {
    return window.localStorage.getItem(COACH_KEY) !== null;
  } catch {
    return false;
  }
}

/** The first time a ranking is opened: three steps, dismissed for good ("Got it", or once the first answer is in: `answered`). */
export function RankCoach({ answered = false }: { answered?: boolean }) {
  const [seen, setSeen] = useState(coachSeen);
  useEffect(() => {
    if (answered && !seen) {
      try {
        window.localStorage.setItem(COACH_KEY, "1");
      } catch {
        /* private mode */
      }
      setSeen(true);
    }
  }, [answered, seen]);
  if (seen || answered) return null;
  const close = () => {
    try {
      window.localStorage.setItem(COACH_KEY, "1");
    } catch {
      /* private mode: it just shows again next time */
    }
    setSeen(true);
  };
  const steps: [string, string][] = [
    ["layers", "Choose how many pictures to see at a time."],
    ["hand", "Drag them into order, best first."],
    ["list-ordered", "Each setup's ranking is built from your rounds; then the setups meet each other."],
  ];
  return (
    <div className={styles.coach} role="note" data-testid="rank-coach">
      <ol className={styles.coachSteps}>
        {steps.map(([icon, text], i) => (
          <li key={i} className={styles.coachStep}>
            <Icon name={icon} size={16} />
            <span>{text}</span>
          </li>
        ))}
      </ol>
      <Button size="sm" variant="secondary" onClick={close} data-testid="rank-coach-close">
        Got it
      </Button>
    </div>
  );
}

const GAP = 8;

/** Card size that lets `n` cards fit a `w` × `h` stage: the column count with the biggest cards. */
export function fitCards(w: number, h: number, n: number, gap = GAP, label = 20, aspect = 1.5): { cols: number; width: number; height: number } {
  let best = { cols: 1, width: 40, height: Math.round(40 / aspect) + label };
  if (w <= 0 || h <= 0 || n <= 0) return best;
  let bestW = -1;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cw = (w - gap * (cols - 1)) / cols;
    const imgH = (h - gap * (rows - 1)) / rows - label;
    const width = Math.floor(Math.min(cw, imgH * aspect));
    if (width > bestW) {
      bestW = width;
      best = { cols, width: Math.max(40, width), height: Math.max(40, width) / aspect + label };
    }
  }
  best.height = Math.floor(best.height);
  return best;
}

/** The two ways to rank: every place exact, or each setup's best K exact (with the rest of the setup below them). */
export function RankChooser({ compact = false }: { compact?: boolean }) {
  const doc = usePicks((s) => s.doc);
  const items = doc?.items;
  const setups = doc?.setups;
  const sizes = useMemo(() => (items && setups ? setupGroups({ items, setups }).map((g) => g.length) : []), [items, setups]);
  const [each, setEach] = useState(0);
  const pool = usePicks((s) => s.rankPool);
  if (!doc || doc.items.length === 0 || sizes.length === 0) return null;
  const total = doc.items.length;
  const largest = sizes.reduce((m, x) => Math.max(m, x), 0);
  const k = each > 0 ? Math.min(each, largest) : defaultEach(doc.target, sizes);
  const grouped = sizes.length > 1;
  const carried = carriedCount(carriedFor(doc));
  const all = estimateQuestions(sizes, 0, pool);
  const some = estimateQuestions(sizes, k, pool);
  const start = (exact: number) => usePicks.getState().startRank(exact);
  return (
    <div className={compact ? styles.rankChoiceCompact : styles.rankChoice} data-testid="rank-chooser">
      {!compact && (
        <p className={styles.rankChoiceIntro}>
          {grouped
            ? `Pictures first compete within their own setup (${plural(sizes.length, "setup")}), then each setup's best meet the other setups'. ${pool > 2 ? `You drag ${pool} pictures at a time into order, and each round narrows where a picture can still go.` : "You say which of two is better, and each answer halves where a picture can still go."}`
            : "Every picture meets a few of the others, two at a time: you say which is better, and each answer halves where it can still go."}{" "}
          It starts where pictures like it ended up, so your picks, rejects and stars save questions. Stop whenever you like; every answer is kept.
        </p>
      )}
      {!grouped && doc.analyzed === 0 && (
        <p className={styles.hint} data-testid="rank-no-setups">
          The setups aren't found yet, so this ranks every picture together. Wait for the analysis to rank within setups first.
        </p>
      )}
      <span className={styles.actions} data-testid="rank-pool">
        <span className={styles.hint}>Pictures at a time</span>
        <PoolPicker />
        <span className={styles.hint}>{pool > 2 ? `You drag ${pool} pictures into order each round (a setup of ${pool} or fewer in one go)` : 'Two at a time: "This or this?"'}</span>
      </span>
      {carried > 0 && (
        <p className={styles.hint} data-testid="rank-carried">
          {plural(carried, "picture")} {carried === 1 ? "was" : "were"} ranked before
          {doc.rank && !liveRank(doc.rank) ? " (this session's earlier ranking or an earlier session)" : " in an earlier session"}: what those answers settled is used, not asked again.
        </p>
      )}
      <button type="button" className={styles.rankOption} onClick={() => start(0)} data-testid="rank-all">
        <span className={styles.rankOptionTitle}>Every picture, in exact order</span>
        <span className={styles.rankOptionBody}>
          {grouped ? `Each setup from its #1 down, then all ${num(total)} against each other.` : `#1 to #${num(total)}, every place settled.`} About {num(all)} {asks(pool, all)}.
        </span>
      </button>
      {k < largest && (
        <div className={styles.rankOptionStatic} data-testid="rank-top">
          <span className={styles.rankOptionTitle}>{grouped ? `The best ${num(k)} of each setup, in exact order` : `The top ${num(k)} in exact order`}</span>
          <span className={styles.rankOptionBody}>
            {grouped
              ? `Every picture still meets its setup's #${num(k)}; those that don't beat it go below, in the order they came. Then each setup's best ${num(k)} meet the other setups'.`
              : `Every picture still meets the #${num(k)}; those that don't beat it go below, in the order they came.`}{" "}
            About {num(some)} {asks(pool, some)}.
          </span>
          <span className={styles.actions}>
            <Stepper
              value={k}
              min={1}
              max={Math.max(1, largest - 1)}
              onChange={setEach}
              aria-label={grouped ? "Exact places in each setup" : "Exact places"}
              data-tip={grouped ? "How many places of each setup get an exact order" : "How many top places get an exact order"}
            />
            <Button size="sm" variant="primary" onClick={() => start(k)} data-testid="rank-top-start">
              Start
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}

/** The ranking so far as a bar: the part still open, and the picture it's compared with. */
export function Ladder({ q, where = "" }: { q: Question; where?: string }) {
  const slots = q.size + 1;
  const line = q.below > 0 ? (q.below / slots) * 100 : -1;
  const left = ((q.from - 1) / slots) * 100;
  const width = ((q.to - q.from + 1) / slots) * 100;
  const probe = ((q.againstRank - 0.5) / slots) * 100;
  return (
    <div className={styles.ladder} role="img" aria-label={`Ranking of ${q.size}${where ? ` ${where}` : ""}: this picture goes ${openText(q)}`} data-testid="rank-ladder">
      <span className={styles.ladderEnd}>Best</span>
      <div className={styles.ladderTrack}>
        <div className={styles.ladderOpen} style={{ left: `${left}%`, width: `max(3px, ${width}%)` }} />
        {line >= 0 && <div className={styles.ladderLine} style={{ left: `${line}%` }} data-tip={`The exact top ${num(q.below)} ends here`} />}
        <div className={styles.ladderProbe} style={{ left: `${probe}%` }} />
      </div>
      <span className={styles.ladderEnd}>#{num(q.size)}</span>
      <span className={styles.ladderText} data-testid="rank-open">
        It goes {openText(q)}
        {where ? ` ${where}` : ""}
      </span>
    </div>
  );
}

/** Warms the next pictures the search may show (both halves' middles). */
function usePreload(q: Question | null) {
  const paths = usePicks((s) => {
    const r = liveRank(s.doc?.rank);
    if (!q || !r || !s.doc) return "";
    const list = q.stage === "merge" ? r.ranked : (r.inGroup[q.setup] ?? []);
    const lo = q.from - 1;
    const hi = q.to - 1;
    const k = q.againstRank - 1;
    const near = [(lo + k) >> 1, (k + 1 + hi) >> 1].map((x) => list[x]).filter((x): x is number => x !== undefined);
    return near.map((i) => s.doc?.items[i]?.path ?? "").join("\n");
  });
  useEffect(() => {
    for (const p of paths.split("\n")) if (p) void loadThumb(p, 1024).catch(() => undefined);
  }, [paths]);
}

/** One picture of a round. */
function RoundCard({
  item,
  index,
  list,
  rank,
  place,
  free,
  isNew,
  merge,
  selected,
  dragging,
  w,
  h,
  onPointerDown,
  onFocus,
}: {
  item: Item;
  /** The picture's index in the document. */
  index: number;
  /** The round's pictures in their places (what the inspector walks). */
  list: number[];
  rank: number;
  place: number;
  free: boolean;
  isNew: boolean;
  merge: boolean;
  selected: boolean;
  dragging: boolean;
  w: number;
  h: number;
  onPointerDown: (e: PointerEvent<HTMLDivElement>) => void;
  onFocus: () => void;
}) {
  const [ref, src] = useLazyThumb<HTMLDivElement>(item.path, 1024);
  const name = item.camera || baseName(item.path);
  const where = merge ? "overall" : "in setup";
  const tip = free ? `${name}: drag it to where it belongs (best first)` : `${name}: ranked #${num(rank)} ${where}; it stays in its place`;
  const small = w < 110;
  const tiny = w < 72;
  return (
    <div
      ref={ref}
      className={styles.roundCard}
      style={{ width: w, height: h }}
      data-free={free ? "" : undefined}
      data-new={free ? "" : undefined}
      data-selected={selected ? "" : undefined}
      data-dragging={dragging ? "" : undefined}
      data-tiny={tiny ? "" : undefined}
      role={free ? "button" : "img"}
      tabIndex={free ? 0 : -1}
      aria-label={`${place}. ${name}${free ? (isNew ? ", new" : ", new, to place") : `, locked, ranked #${rank} ${where}`}`}
      aria-pressed={free ? selected : undefined}
      data-tip={tip}
      data-testid="round-card"
      data-place={place}
      data-card=""
      data-item={index}
      onPointerDown={free ? onPointerDown : undefined}
      onFocus={free ? (e) => e.target === e.currentTarget && onFocus() : undefined}
      onPointerEnter={() => usePicks.getState().setHover(index)}
      onPointerLeave={() => usePicks.getState().setHover(-1)}
    >
      {src ? <img className={styles.roundImg} src={src} alt="" draggable={false} /> : <span className={styles.roundImg} />}
      <StateMark state={item.state} />
      <span className={styles.roundPlace}>{place}</span>
      <span className={styles.roundDots}>
        <LabelDots item={index} />
      </span>
      <CardTools item={index} list={list} />
      <span className={styles.roundTag} data-free={free ? "" : undefined}>
        <Icon name={free ? "grip-vertical" : "lock"} size={12} />
        {!small && (free ? "New" : `#${num(rank)} ${where}`)}
      </span>
      {!small && <span className={styles.roundName}>{name}</span>}
    </div>
  );
}

/** A round: the new pictures are dragged into order among the ranked ones, which stay put. */
function RoundBoard({ q }: { q: Question }) {
  const doc = usePicks((s) => s.doc);
  const order = usePicks((s) => s.roundOrder);
  const sel = usePicks((s) => s.roundSel);
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(stage);
  const gridRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(-1);
  const rd = q.round;
  const count = order?.length ?? 0;
  const fit = useMemo(() => fitCards(size.width, size.height, count), [size.width, size.height, count]);
  // Home / End send the selected card to the first / last place.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Home" && e.key !== "End") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const st = usePicks.getState();
      if (!st.roundOrder) return;
      e.preventDefault();
      st.moveRoundCard(st.roundSel, e.key === "Home" ? 0 : st.roundOrder.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!doc || !rd || !order) return null;
  const s = usePicks.getState();
  const merge = q.stage === "merge";
  const roundItems = order.flatMap((c) => {
    const card = rd.cards[c];
    return card ? [card.item] : [];
  });
  /** The place under the pointer: the card whose centre is nearest (works across rows). */
  const slotAt = (clientX: number, clientY: number) => {
    const grid = gridRef.current;
    if (!grid) return -1;
    const cards = Array.from(grid.querySelectorAll<HTMLElement>("[data-place]"));
    let best = -1;
    let bestD = Infinity;
    cards.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const dx = clientX - (r.left + r.width / 2);
      const dy = clientY - (r.top + r.height / 2);
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };
  const down = (card: number) => (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    s.selectRoundCard(card);
    setDragging(card);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging < 0) return;
    const to = slotAt(e.clientX, e.clientY);
    const cur = usePicks.getState().roundOrder ?? [];
    if (to >= 0 && cur.indexOf(dragging) !== to) s.moveRoundCard(dragging, to);
  };
  const up = () => setDragging(-1);
  const locked = order.length > rd.free + 1;
  return (
    <div className={styles.roundWrap}>
      <p className={styles.roundHelp} data-testid="round-help">
        Drag the pictures into order, best first.{locked ? " Locked ones are already ranked and stay put." : ""} Press <kbd>Enter</kbd> or <b>These {order.length} are in order</b> when done.
        <span className={styles.hint}> ← → moves the selected one, Home / End send it first / last, 1–{Math.min(9, order.length)} selects.</span>
      </p>
      <div className={styles.roundStage} ref={setStage}>
        <div
          className={styles.roundGrid}
          ref={gridRef}
          style={{ width: fit.cols * fit.width + (fit.cols - 1) * GAP }}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          role="group"
          aria-label={`${order.length} pictures, best first`}
          data-testid="round"
          data-cols={fit.cols}
          data-card-w={fit.width}
        >
          {order.map((c, place) => {
            const card = rd.cards[c];
            const it = card ? doc.items[card.item] : undefined;
            if (!card || !it) return null;
            return (
              <RoundCard
                key={card.item}
                item={it}
                index={card.item}
                list={roundItems}
                rank={card.rank}
                place={place + 1}
                free={c <= rd.free}
                isNew={c === 0}
                merge={merge}
                selected={c === sel}
                dragging={c === dragging}
                w={fit.width}
                h={fit.height}
                onPointerDown={down(c)}
                onFocus={() => s.selectRoundCard(c)}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** "Ranking: <setup> ▾": every setup with its progress; picking an unfinished one ranks it next. */
export function SetupChooser() {
  const setups = usePicks((s) => s.rankSetups);
  const doc = usePicks((s) => s.doc);
  const q = usePicks((s) => s.rankQ);
  const rank = liveRank(doc?.rank);
  if (!doc || !rank || rank.groups.length < 2) return null;
  const merging = q?.stage === "merge";
  const current = setups.find((x) => x.current);
  const label = merging ? "Ranking: across setups" : `Ranking: ${current ? groupName(doc, rank, current.setup) : "choose a setup"}`;
  const items = (): MenuItem[] => {
    if (merging) return [{ id: "merge", label: "Setups are done; now they meet each other", icon: "check", disabled: true, onSelect: () => undefined }];
    return setups.map((x) => ({
      id: String(x.setup),
      label: `${groupName(doc, rank, x.setup)} · ${num(x.ranked)} / ${num(x.size)}${x.done ? " · done" : x.current ? " · now" : ""}`,
      icon: x.done ? "check" : x.current ? "list-ordered" : undefined,
      disabled: x.done,
      tip: x.done ? "This setup is already ranked" : x.current ? "Ranking this setup now" : `Rank ${groupName(doc, rank, x.setup)} next (${num(x.ranked)} of ${num(x.size)} placed)`,
      onSelect: () => {
        if (!x.current) usePicks.getState().rankSetup(x.setup);
      },
    }));
  };
  return <MenuButton label={label} icon="layers" size="sm" variant="secondary" items={items} tip="Choose which setup to rank next" />;
}

export function ThisOrThis() {
  const doc = usePicks((s) => s.doc);
  const q = usePicks((s) => s.rankQ);
  const done = usePicks((s) => s.rankDone);
  const setups = usePicks((s) => s.rankSetups);
  const pool = usePicks((s) => s.rankPool);
  const canUndo = usePicks((s) => (liveRank(s.doc?.rank)?.answers.length ?? 0) > 0);
  usePreload(q);
  if (!doc) return null;
  const s = usePicks.getState();
  const rank = liveRank(doc.rank);
  if (!rank) {
    return (
      <div className={styles.narrow} data-testid="rank-start">
        <div className={styles.narrowHead}>
          <span className={styles.narrowTitle}>This or this?</span>
          <span className={styles.narrowMeta}>Rank all {num(doc.items.length)} pictures by comparing them two at a time</span>
          <span style={{ flex: 1 }} />
          <Button size="sm" variant="secondary" kbd="Esc" onClick={() => s.stopRank()}>
            Back
          </Button>
        </div>
        <div className={styles.rankDone}>
          <RankCoach />
          <RankChooser />
        </div>
      </div>
    );
  }
  const grouped = rank.groups.length > 1;
  if (done || !q) {
    const target = doc.target;
    const picked = pickedCount(doc);
    const across = rank.ranked.length;
    return (
      <div className={styles.rankDone} data-testid="rank-done">
        <EmptyState
          icon="trophy"
          title={grouped ? `All ${plural(rank.groups.length, "setup")} are ranked, and their best against each other` : `All ${num(doc.items.length)} pictures are ranked`}
          body={`Pick the top ${target} to make them your picks${picked > 0 ? ` (you have ${picked} picked now)` : ""}${grouped ? ", or the best of each setup" : ""}, or look through the ranking in the Ranking panel.`}
          action={
            <span className={styles.actions}>
              <Button variant="primary" icon="check-check" aria-disabled={across === 0 || undefined} onClick={() => across > 0 && s.pickTopRanked(target)}>
                Pick the top {target}
              </Button>
              {grouped && (
                <Button variant="secondary" icon="layers" onClick={() => s.pickBestOfEachSetup(1)} data-tip='The #1 of every setup becomes a pick; picks below it in its setup become "not this one"'>
                  Pick the best of each setup
                </Button>
              )}
              <Button variant="secondary" kbd="U" disabled={!canUndo} onClick={() => s.rankUndo()}>
                Take back the last answer
              </Button>
              <Button variant="ghost" kbd="Esc" onClick={() => s.stopRank()}>
                Back to the pictures
              </Button>
            </span>
          }
        />
      </div>
    );
  }
  const a = doc.items[q.item];
  const b = doc.items[q.against];
  if (!a || !b) return null;
  const merge = q.stage === "merge";
  const where = merge ? "across setups" : grouped ? `in ${groupName(doc, rank, q.setup)}` : "";
  const prog = setups.find((x) => x.setup === q.setup);
  const gname = groupName(doc, rank, q.setup);
  const quoted = /^Setup \d+$/.test(gname) ? gname : `Setup "${gname}"`;
  const stageText = merge
    ? `Across setups · placing ${num(q.step)} of ${num(q.steps)} from ${gname}`
    : grouped
      ? `${quoted} · ${num(prog ? prog.ranked : q.step - 1)} of ${num(prog ? prog.size : q.steps)} placed`
      : `Placing picture ${num(q.step)} of ${num(q.steps)}`;
  const roundCount = q.round ? q.round.cards.length : 0;
  const againstFrom = merge ? rank.groups.findIndex((g) => g.includes(q.against)) : -1;
  const againstTip = `Ranked #${num(q.againstRank)} of ${num(q.size)} ${where || "so far"}${againstFrom >= 0 ? ` (from ${groupName(doc, rank, againstFrom)})` : ""}`;
  return (
    <div className={styles.narrow} data-testid="rank">
      <div className={styles.narrowHead}>
        <span className={styles.narrowTitle}>{q.round ? "Put them in order" : "This or this?"}</span>
        <SetupChooser />
        <span className={styles.rankMeta} data-testid="rank-meta" data-tip={`${stageText}; about ${num(q.left)} ${asks(pool, q.left)} left for the whole ranking`}>
          {stageText} · about {num(q.left)} {asks(pool, q.left)} left
        </span>
        {!q.round && (
          <Button size="sm" variant="secondary" icon="equal" kbd="↓" data-tip="They're about as good: put the new picture right below this one" onClick={() => s.rankAnswer("s")}>
            About the same
          </Button>
        )}
        <Button size="sm" variant="ghost" icon="undo-2" kbd="U" disabled={!canUndo} data-tip="Take back the last answer" onClick={() => s.rankUndo()}>
          Undo
        </Button>
        <Button size="sm" variant="secondary" kbd="Esc" data-tip="Stop for now; the ranking keeps every answer and carries on where you left off" onClick={() => s.stopRank()}>
          Stop
        </Button>
      </div>
      <div className={styles.rankBar} data-testid="rank-bar">
        <span className={`${styles.hint} ${styles.nowrap}`}>Pictures at a time</span>
        <PoolPicker />
        {grouped && !merge && prog && (
          <span
            className={styles.setupBar}
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={prog.size}
            aria-valuenow={prog.ranked}
            data-tip={`${num(prog.ranked)} of ${num(prog.size)} placed in this setup`}
          >
            <span style={{ width: `${prog.size > 0 ? (prog.ranked / prog.size) * 100 : 0}%` }} />
          </span>
        )}
        <span style={{ flex: 1 }} />
        {q.round && (
          <Button size="sm" variant="primary" icon="check" kbd="Enter" data-tip="These are in order, best first" onClick={() => s.submitRound()} data-testid="round-done">
            These {roundCount} are in order
          </Button>
        )}
      </div>
      <RankCoach answered={canUndo} />
      <Ladder q={q} where={where} />
      {q.round ? (
        <RoundBoard q={q} />
      ) : (
        <div className={styles.narrowPair}>
          {(
            [
              ["b", a, "←", "New", "The picture being placed"],
              ["w", b, "→", `#${num(q.againstRank)}`, againstTip],
            ] as const
          ).map(([ans, it, arrow, tag, tip]) => (
            <div key={ans} className={styles.narrowSide}>
              <ZoomPane item={it} index={ans === "b" ? q.item : q.against} />
              <span className={styles.rankTag} data-tip={tip}>
                {tag}
              </span>
              <div className={styles.narrowChoose}>
                <Button variant="primary" size="sm" data-tip={`This one is better (${arrow})`} onClick={() => usePicks.getState().rankAnswer(ans)}>
                  {ans === "b" ? `${arrow} This one` : `This one ${arrow}`}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
