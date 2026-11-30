/**
 * "This or this?": the picture being placed on the left, a ranked one on the
 * right. Pictures first compete within their own setup, then each setup's
 * best meet the other setups'. Each answer halves (or gallops through) where
 * it can still go; the ladder above shows the ranking being built, the part
 * still open and where the right-hand picture stands.
 */
import { Button, EmptyState, SegmentedControl, Stepper } from "@/components";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { loadThumb, useLazyThumb } from "@/lib/thumbs";
import { baseName, pickedCount, type Item } from "./logic";
import { carriedCount, carriedFor, defaultEach, estimateQuestions, groupName, liveRank, setupGroups, type Question } from "./rank";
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

const POOLS = ["2", "3", "4", "5"] as const;

/** How many pictures a question shows: 2 is "This or this?", 3 to 5 a round you put in order by dragging. */
export function PoolPicker() {
  const pool = usePicks((s) => s.rankPool);
  return (
    <SegmentedControl
      size="sm"
      aria-label="Pictures at once"
      value={String(Math.min(5, pool)) as (typeof POOLS)[number]}
      onChange={(v) => usePicks.getState().setRankPool(Number(v))}
      options={POOLS.map((v) => ({
        value: v,
        label: v,
        tip: v === "2" ? 'Two at a time: "This or this?"' : `${v} at a time: drag them into order (fewer rounds, each a little longer)`,
      }))}
    />
  );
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
        <span className={styles.hint}>Pictures at once</span>
        <PoolPicker />
        <span className={styles.hint}>{pool > 2 ? `You drag ${pool} pictures into order each round` : 'Two at a time: "This or this?"'}</span>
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
  rank,
  place,
  free,
  isNew,
  selected,
  dragging,
  onPointerDown,
}: {
  item: Item;
  rank: number;
  place: number;
  free: boolean;
  isNew: boolean;
  selected: boolean;
  dragging: boolean;
  onPointerDown: (e: PointerEvent<HTMLDivElement>) => void;
}) {
  const [ref, src] = useLazyThumb<HTMLDivElement>(item.path, 1024);
  const name = item.camera || baseName(item.path);
  const tip = free ? `${name}: drag it to where it belongs (best on the left)` : `${name}: ranked #${num(rank)}; it stays in its place`;
  return (
    <div
      ref={ref}
      className={styles.roundCard}
      data-free={free ? "" : undefined}
      data-selected={selected ? "" : undefined}
      data-dragging={dragging ? "" : undefined}
      role={free ? "button" : "img"}
      tabIndex={free ? 0 : -1}
      aria-label={`${place}. ${name}${free ? (isNew ? ", new" : ", next to place") : `, ranked #${rank}`}`}
      aria-pressed={free ? selected : undefined}
      data-tip={tip}
      data-testid="round-card"
      onPointerDown={free ? onPointerDown : undefined}
    >
      {src ? <img className={styles.roundImg} src={src} alt="" draggable={false} /> : <span className={styles.roundImg} />}
      <StateMark state={item.state} />
      <span className={styles.roundTag} data-free={free ? "" : undefined}>
        {free ? "New" : `#${num(rank)}`}
      </span>
      <span className={styles.roundPlace}>{place}</span>
      <span className={styles.roundName}>{name}</span>
    </div>
  );
}

/** A round of 3 to 5: the new pictures are dragged into order among the ranked ones, which stay put. */
function RoundBoard({ q }: { q: Question }) {
  const doc = usePicks((s) => s.doc);
  const order = usePicks((s) => s.roundOrder);
  const sel = usePicks((s) => s.roundSel);
  const rowRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(-1);
  const rd = q.round;
  if (!doc || !rd || !order) return null;
  const s = usePicks.getState();
  const slotAt = (clientX: number) => {
    const row = rowRef.current;
    if (!row) return -1;
    const r = row.getBoundingClientRect();
    return Math.max(0, Math.min(order.length - 1, Math.floor(((clientX - r.left) / Math.max(1, r.width)) * order.length)));
  };
  const down = (card: number) => (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    s.selectRoundCard(card);
    setDragging(card);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging < 0) return;
    const to = slotAt(e.clientX);
    const cur = usePicks.getState().roundOrder ?? [];
    if (to >= 0 && cur.indexOf(dragging) !== to) s.moveRoundCard(dragging, to);
  };
  const up = () => setDragging(-1);
  return (
    <div className={styles.roundWrap}>
      <div className={styles.roundRow} ref={rowRef} onPointerMove={move} onPointerUp={up} onPointerCancel={up} data-testid="round">
        <span className={styles.roundEnd}>Best</span>
        {order.map((c, place) => {
          const card = rd.cards[c];
          const it = card ? doc.items[card.item] : undefined;
          if (!card || !it) return null;
          return <RoundCard key={card.item} item={it} rank={card.rank} place={place + 1} free={c <= rd.free} isNew={c === 0} selected={c === sel} dragging={c === dragging} onPointerDown={down(c)} />;
        })}
        <span className={styles.roundEnd}>Worst</span>
      </div>
      <p className={styles.hint} data-testid="round-help">
        Drag the new {rd.free > 0 ? "pictures" : "picture"} into order, best on the left; ranked ones stay put. ← → moves the selected one, 1–
        {order.length} selects, Enter when they're in order.
      </p>
    </div>
  );
}

export function ThisOrThis() {
  const doc = usePicks((s) => s.doc);
  const q = usePicks((s) => s.rankQ);
  const done = usePicks((s) => s.rankDone);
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
  const stageText = merge
    ? `Across setups · placing ${num(q.step)} of ${num(q.steps)} from ${groupName(doc, rank, q.setup)}`
    : grouped
      ? `${groupName(doc, rank, q.setup)} (${num(q.setup + 1)} of ${num(q.setups)}) · placing picture ${num(q.step)} of ${num(q.steps)}`
      : `Placing picture ${num(q.step)} of ${num(q.steps)}`;
  const againstFrom = merge ? rank.groups.findIndex((g) => g.includes(q.against)) : -1;
  const againstTip = `Ranked #${num(q.againstRank)} of ${num(q.size)} ${where || "so far"}${againstFrom >= 0 ? ` (from ${groupName(doc, rank, againstFrom)})` : ""}`;
  return (
    <div className={styles.narrow} data-testid="rank">
      <div className={styles.narrowHead}>
        <span className={styles.narrowTitle}>{q.round ? "Put them in order" : "This or this?"}</span>
        <span className={styles.rankMeta} data-testid="rank-meta" data-tip={`${stageText}; about ${num(q.left)} ${asks(pool, q.left)} left for the whole ranking`}>
          {stageText} · about {num(q.left)} {asks(pool, q.left)} left
        </span>
        <PoolPicker />
        {q.round ? (
          <Button size="sm" variant="primary" icon="check" kbd="Enter" data-tip="These are in order, best on the left" onClick={() => s.submitRound()} data-testid="round-done">
            In order
          </Button>
        ) : (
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
              <ZoomPane item={it} />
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
