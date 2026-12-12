/**
 * Rounds (SPEC Phase 27 §4): a strip on top, the wall below, in Studio mode so the wall has the whole window.
 * Round 1 Sweep, Round 2 Sets (one set at a time), Round 3 Final, Round 4 the Report.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, ConfirmDialog } from "@/components";
import { currentWindow } from "@/lib/windows";
import { useElementSize } from "@/lib/useElementSize";
import { useUI } from "@/state/ui";
import { stopWarming } from "../actions";
import { PICKED, baseName, type Doc } from "../logic";
import { aspectOf, defaultRows, fitLayout, replayRounds, setsOf, type FunnelSet, type RoundNo, type Screen, type Vote } from "../rounds";
import { setRoundsHandlers, usePicks } from "../store";
import { Wall } from "../wall/Wall";
import { markOf, type WallMode } from "./marks";
import { Report } from "./Report";
import { RestOfSet } from "./RestOfSet";
import { Strip } from "./Strip";
import styles from "./RoundsScreen.module.css";

/** The same array while its contents are the same (so memoised children don't redo work). */
function useStableList(list: number[]): number[] {
  const ref = useRef(list);
  const prev = ref.current;
  if (prev !== list && (prev.length !== list.length || prev.some((v, i) => v !== list[i]))) ref.current = list;
  return ref.current;
}

const HINT_KEY = "picks.rounds.hint";

interface Confirm {
  title: string;
  body: ReactNode;
  label: string;
  run: () => void;
}

const nameOf = (doc: Doc, item: number): string => {
  const it = doc.items[item];
  return it ? (it.camera || baseName(it.path)).replace(/\.[^.]+$/, "") : "";
};

export function RoundsScreen() {
  const doc = usePicks((s) => s.doc);
  const id = usePicks((s) => s.id);
  const funnel = doc?.funnel ?? null;
  const replica = currentWindow().kind === "part";

  // Studio mode while Rounds is on screen.
  useEffect(() => {
    if (replica) return;
    useUI.getState().leaseStudio("picks");
    return () => {
      if (useUI.getState().studioLease === "picks") useUI.getState().leaseStudio(null);
    };
  }, [replica]);
  useEffect(
    () => () => {
      if (!replica) stopWarming();
    },
    [replica],
  );

  const st = useMemo(() => (doc ? replayRounds(doc) : null), [doc?.funnel, doc?.items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const chunks = usePicks((s) => s.roundsChunks);
  const roundsSet = usePicks((s) => s.roundsSet);
  const rowsPref = usePicks((s) => s.roundsRows);
  const fitPref = usePicks((s) => s.roundsFit);
  const refused = usePicks((s) => s.roundsRefused);
  const hover = usePicks((s) => s.hover);
  const finishedOnce = usePicks((s) => s.roundsFinishedOnce);
  const round = (funnel?.round ?? 1) as Screen;

  const sets = useMemo<FunnelSet[]>(() => (doc ? setsOf(doc, chunks) : []), [doc?.setups, doc?.items.length, chunks]); // eslint-disable-line react-hooks/exhaustive-deps
  const setOf = useMemo(() => {
    const m = new Map<number, FunnelSet>();
    for (const s of sets) for (const i of s.items) m.set(i, s);
    return m;
  }, [sets]);

  // Round 2's sets.
  const withLikes = useMemo(() => (st ? sets.filter((s) => s.items.some((i) => st.liked1[i])) : []), [sets, st]);
  const visited = useMemo(() => new Set(funnel?.visited2 ?? []), [funnel?.visited2]);
  const curSet = useMemo(() => {
    const keyed = roundsSet === null ? undefined : withLikes.find((s) => s.key === roundsSet);
    return keyed ?? withLikes.find((s) => !visited.has(s.key)) ?? withLikes[0];
  }, [withLikes, roundsSet, visited]);
  const curIdx = curSet ? withLikes.indexOf(curSet) : -1;

  const rawItems = useMemo(() => {
    if (!doc || !st) return [];
    if (round === 1) return doc.items.map((_, i) => i);
    if (round === 2) return curSet ? curSet.items.filter((i) => st.liked1[i]) : [];
    if (round === 3) return doc.items.map((_, i) => i).filter((i) => st.survives[i]);
    return [];
  }, [doc, st, round, curSet]);
  const items = useStableList(rawItems);

  useEffect(() => {
    if (round === 2 && curSet && !replica) usePicks.getState().roundsVisit(curSet.key);
  }, [round, curSet, replica]);

  // Size: rows per screen, with Fit.
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const { width, height } = useElementSize(body);
  const fit = fitPref[round] ?? round !== 1;
  const fitL = useMemo(() => {
    if (!doc || !fit || round === 1 || width <= 0 || height <= 0) return null;
    return fitLayout(items.map((i) => aspectOf(doc, i)), width, height);
  }, [doc, fit, round, items, width, height]);
  const rows = fit ? (fitL?.rows ?? defaultRows(height)) : (rowsPref[round] ?? defaultRows(height));
  useEffect(() => usePicks.getState().setRoundsEff(rows), [rows]);

  const [top, setTop] = useState(-1);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [rest, setRest] = useState(false);
  useEffect(() => usePicks.getState().setRoundsDialog(confirm !== null), [confirm]);
  useEffect(() => setRest(false), [curSet?.key, round]);

  const act = usePicks.getState;
  const [hintGone, setHintGone] = useState(() => {
    try {
      return localStorage.getItem(HINT_KEY) === "1";
    } catch {
      return false;
    }
  });
  const dismissHint = useCallback(() => {
    setHintGone(true);
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      // not remembered
    }
  }, []);
  const vote = useCallback((item: number, v: Vote) => act().roundsVote(round as RoundNo, item, v), [round, act]);
  const voteMany = useCallback(
    (list: number[], v: Vote, anchor: number) => {
      act().roundsVoteMany(round as RoundNo, list, v, anchor);
      dismissHint();
    },
    [round, act, dismissHint],
  );
  const getAnchor = useCallback(() => act().roundsAnchor[round] ?? -1, [round, act]);
  const onVisible = useCallback((list: number[]) => act().setRoundsVisible(list), [act]);
  // A round 2 set fits one screen by default: "everything on screen" is the whole set.
  useEffect(() => {
    if (replica || round !== 2) return;
    act().setRoundsVisible(items);
  }, [replica, round, items, act]);
  useEffect(() => () => act().setRoundsVisible([]), [act]);
  const marks = useCallback(
    (item: number): -1 | 0 | 1 => (st && round >= 1 && round <= 3 ? markOf(st, round as RoundNo, item) : 0),
    [st, round],
  );

  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!refused) return;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 450);
    return () => clearTimeout(t);
  }, [refused]);

  // Navigation.
  const goRound = (n: Screen) => act().setRound(n);
  const unvisited = withLikes.filter((s) => !visited.has(s.key) && s.key !== curSet?.key);
  const go2 = () => {
    if (!funnel || !st) return;
    if (funnel.seen1 < (doc?.items.length ?? 0) - 1) {
      const n = Math.max(0, funnel.seen1 + 1);
      setConfirm({
        title: "Go to round 2?",
        body: `You've looked at ${n.toLocaleString()} of ${(doc?.items.length ?? 0).toLocaleString()}. Go to round 2 anyway? (Unseen photos don't go on.)`,
        label: "Go to round 2",
        run: () => goRound(2),
      });
    } else goRound(2);
  };
  const go3 = () => {
    if (!st) return;
    const photos = unvisited.reduce((n, s) => n + s.items.filter((i) => st.liked1[i]).length, 0);
    if (unvisited.length > 0) {
      setConfirm({
        title: "Go to the final?",
        body: `${unvisited.length} ${unvisited.length === 1 ? "set" : "sets"} you haven't looked at go on with all their likes (${photos} ${photos === 1 ? "photo" : "photos"}). Go to the final?`,
        label: "Go to the final",
        run: () => goRound(3),
      });
    } else goRound(3);
  };
  const jump = (key: number) => act().setRoundsSet(key);
  const nextSet = () => {
    const n = withLikes[curIdx + 1];
    if (n) jump(n.key);
  };
  const prevSet = () => {
    const n = withLikes[curIdx - 1];
    if (n) jump(n.key);
  };
  const finish = () => {
    if (!doc || !st || !funnel) return;
    const replaced = doc.items.filter((it, i) => it.state === PICKED && !st.picked3[i]).length;
    const short = st.count3 < funnel.cap3;
    const run = () => void act().finishRounds();
    if (!short && replaced === 0) return run();
    const lines: string[] = [];
    if (short) lines.push(`${st.count3} ${st.count3 === 1 ? "pick" : "picks"}, not ${funnel.cap3}. Finish anyway?`);
    else lines.push(`Make these ${st.count3} your picks?`);
    if (replaced > 0) lines.push(`Replaces your ${replaced} earlier ${replaced === 1 ? "pick" : "picks"}.`);
    setConfirm({ title: "Finish", body: lines.join(" "), label: "Finish", run });
  };

  const main = (() => {
    if (!st || !funnel) return null;
    if (round === 1) return { label: "Next round →", why: st.count1 === 0 ? "Like at least one photo first" : "", onClick: go2 };
    if (round === 2) {
      if (curIdx >= 0 && curIdx < withLikes.length - 1) return { label: "Next set →", why: "", onClick: nextSet };
      return { label: "Next round →", why: st.count2 === 0 ? "Every photo was cut: keep at least one" : "", onClick: go3 };
    }
    if (round === 3) return { label: "Finish", why: st.count3 === 0 ? "Like at least one photo first" : "", onClick: finish };
    return null;
  })();
  const mainRef = useRef(main);
  mainRef.current = main;
  const prevRef = useRef(prevSet);
  prevRef.current = prevSet;
  useEffect(() => {
    setRoundsHandlers({
      main: () => {
        const m = mainRef.current;
        if (m && !m.why) m.onClick();
      },
      prev: () => {
        if (usePicks.getState().doc?.funnel?.round === 2) prevRef.current();
      },
    });
    return () => setRoundsHandlers(null);
  }, []);

  if (!doc || !funnel || !st) return null;

  const hoverName = hover >= 0 && round <= 3 ? nameOf(doc, hover) : "";
  const topSet = top >= 0 ? setOf.get(top) : undefined;
  const label = round === 4 ? "" : round === 2 ? (curSet?.name ?? "") : topSet ? `${topSet.name}${top >= 0 ? ` · ${nameOf(doc, top)}` : ""}` : "";

  const setRows = withLikes.length;
  const setInfo =
    round === 2 && curSet
      ? {
          label: `Set ${curIdx + 1} of ${setRows}`,
          likedHere: curSet.items.filter((i) => st.liked1[i]).length,
          goingHere: curSet.items.filter((i) => st.survives[i]).length,
          goingAll: st.count2,
          current: curSet.key,
          onJump: jump,
          sets: sets.map((s) => ({ key: s.key, name: s.name, liked: s.items.filter((i) => st.liked1[i]).length, going: s.items.filter((i) => st.survives[i]).length, visited: visited.has(s.key) })),
        }
      : undefined;

  const mode: WallMode = round === 2 ? "keep" : "like";
  const setStarts = round === 1 || round === 3 ? items.flatMap((it, p) => (p === 0 || setOf.get(it) !== setOf.get(items[p - 1] as number) ? [p] : [])) : undefined;

  let content: ReactNode;
  if (round === 4) {
    content = <Report />;
  } else if (round === 2 && doc.analyzed === 0 && !chunks) {
    content = (
      <div className={styles.state} data-testid="rounds-grouping">
        <div className={styles.stateTitle}>Grouping your photos…</div>
        <div className={styles.stateBody}>It takes about a minute for 1,300.</div>
        <Button size="sm" variant="secondary" onClick={() => act().setRoundsChunks(true)}>
          Use plain chunks
        </Button>
      </div>
    );
  } else if (items.length === 0) {
    content = (
      <div className={styles.state} data-testid="rounds-empty">
        <div className={styles.stateTitle}>{round === 1 ? "No photos in this session" : round === 2 ? "No likes to go through" : "Nothing made it to the final"}</div>
        <div className={styles.stateBody}>{round === 1 ? "" : "Go back to round 1 and like some photos."}</div>
        {round !== 1 && (
          <Button size="sm" variant="secondary" onClick={() => goRound(1)}>
            Back to round 1
          </Button>
        )}
      </div>
    );
  } else {
    const restItems = round === 2 && curSet ? curSet.items.filter((i) => !st.liked1[i]) : [];
    content = (
      <>
        <Wall
          key={round === 2 ? `2:${curSet?.key ?? ""}` : round} // only Round 2 has one wall per set; a like must never remount the wall
          items={items}
          doc={doc}
          marks={marks}
          mode={mode}
          rows={rows}
          widthScale={fit && fitL ? fitL.widthScale : 1}
          center={fit && fitL !== null}
          onVote={vote}
          onVoteMany={replica ? undefined : voteMany}
          getAnchor={getAnchor}
          onVisible={replica || round === 2 ? undefined : onVisible}
          onSeen={round === 1 ? (p) => act().roundsSeen(p) : undefined}
          setStarts={setStarts}
          focusItem={round === 1 && funnel.seen1 > 0 ? items[Math.min(funnel.seen1, items.length - 1)] : undefined}
          onTopItemChange={setTop}
          sessionId={replica ? undefined : id}
          keysOff={confirm !== null}
          refused={refused}
          onHover={(i) => act().setHover(i)}
          onFocusItem={(i) => act().setRoundsFocus(i)}
          onZoom={(d) => act().setRoundsRows(round, rows - d)}
        />
        {round === 2 && restItems.length > 0 && (
          <button type="button" className={styles.rest} onClick={() => setRest(true)}>
            Show the rest of this set ({restItems.length})
          </button>
        )}
        {rest && <RestOfSet items={restItems} doc={doc} onClose={() => setRest(false)} />}
      </>
    );
  }

  return (
    <div className={styles.screen} data-testid="rounds-screen" data-round={round}>
      <Strip
        round={round}
        reached={funnel.reached}
        onRound={goRound}
        label={label}
        hover={hoverName}
        changed={finishedOnce && funnel.finished === 0 && round !== 4}
        liked={round === 3 ? st.count3 : st.count1}
        cap={round === 3 ? funnel.cap3 : funnel.cap1}
        seen={funnel.seen1}
        total={doc.items.length}
        setInfo={setInfo}
        inFinal={st.count2}
        flash={flash}
        rows={rows}
        fit={fit}
        onBigger={() => act().setRoundsRows(round, Math.ceil(rows) - 1)}
        onSmaller={() => act().setRoundsRows(round, Math.floor(rows) + 1)}
        onFit={() => act().setRoundsFit(round, !fit)}
        canUndo={funnel.events.length > 0}
        onUndo={() => act().roundsUndo()}
        onAllOnScreen={(what) => {
          act().roundsActVisible(what);
          dismissHint();
        }}
        hint={round === 1 && !hintGone && funnel.events.length < 20 ? { onDismiss: dismissHint } : null}
        main={main}
        onClose={() => act().stopRounds()}
        cap1={funnel.cap1}
        minCap1={Math.max(1, st.count1)}
        maxCap1={Math.max(1, doc.items.length)}
        target={doc.target}
        onCap1={(n) => act().setRoundsCap1(n)}
        onTarget={(n) => act().setTarget(n)}
        onDialog={(o) => act().setRoundsDialog(o)}
      />
      <div className={styles.body} ref={setBody}>
        {content}
      </div>
      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.title ?? ""}
        body={confirm?.body}
        confirmLabel={confirm?.label ?? "OK"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const c = confirm;
          setConfirm(null);
          c?.run();
        }}
      />
    </div>
  );
}
