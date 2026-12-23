/**
 * Ask: the local model reads the plan (never the sound) and suggests edits,
 * each with a reason. Off until you turn it on; nothing changes until you take
 * a suggestion.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, IconButton, Spinner } from "@/components";
import { toAppError } from "@/lib/errors";
import type { AskAdapter, AskOffer, AskState, Cancellable } from "./types";
import s from "./ask.module.css";

export const WISHES = ["Surprise me later on", "Give the start more air", "Make the middle earn it", "End it properly"];

export interface AskPanelProps<T> {
  adapter: AskAdapter<T>;
  onClose(): void;
  /** What a suggestion becomes: "path" or "print". */
  noun?: string;
  /** Extra things a tool offers above the edits (Horizon's sentence). */
  children?: ReactNode;
}

export function AskPanel<T>({ adapter, onClose, noun = "path", children }: AskPanelProps<T>) {
  const [state, setState] = useState<AskState | null>(null);
  const [wish, setWish] = useState("");
  const [offer, setOffer] = useState<AskOffer<T> | null>(null);
  const [problem, setProblem] = useState("");
  const [running, setRunning] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [hearing, setHearing] = useState(false);
  const call = useRef<Cancellable<AskOffer<T>> | null>(null);
  const live = useRef(adapter);
  live.current = adapter;

  useEffect(() => {
    let on = true;
    void live.current.state().then(
      (v) => on && setState(v),
      (e: unknown) => on && setProblem(toAppError(e).message),
    );
    return () => {
      on = false;
      // closing the panel stops the model and the listening
      call.current?.cancel?.();
      call.current = null;
      live.current.hear?.(null);
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    setSeconds(0);
    const t = window.setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  const listen = (on: boolean) => {
    setHearing(on);
    adapter.hear?.(on && offer ? offer.value : null);
  };
  const drop = () => {
    listen(false);
    setOffer(null);
  };
  const enable = async (on: boolean) => {
    setProblem("");
    try {
      setState(await adapter.enable(on));
    } catch (e) {
      setProblem(toAppError(e).message);
    }
  };
  const ask = async (text: string) => {
    if (running) return;
    drop();
    setProblem("");
    setRunning(true);
    const c = adapter.ideas(text);
    call.current = c;
    try {
      const got = await c;
      if (call.current === c) setOffer(got);
    } catch (e) {
      if (call.current === c) setProblem(toAppError(e).message);
    } finally {
      if (call.current === c) {
        call.current = null;
        setRunning(false);
      }
    }
  };
  const stop = () => {
    call.current?.cancel?.();
    call.current = null;
    setRunning(false);
  };

  return (
    <aside className={s.panel} aria-label="Ask" data-scrolls="" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onClose())}>
      <header className={s.head}>
        <h2>Ask</h2>
        <IconButton size="sm" icon="x" label="Close Ask" onClick={onClose} />
      </header>
      <p className={s.deaf}>It reads the plan as text. It can’t hear a thing.</p>
      {state && !state.enabled && (
        <div className={s.off}>
          <p>A model on this computer can suggest changes: which sound, how grown, what moves where. Nothing is sent anywhere and nothing changes until you take it.</p>
          <Button variant="primary" onClick={() => void enable(true)}>
            Turn Ask on
          </Button>
        </div>
      )}
      {!offer && children}
      {state?.enabled && (
        <>
          {!state.ready && (
            <p className={s.problem} role="status">
              {state.problem || "Download a model in Local Chat first"}
            </p>
          )}
          <form
            className={s.form}
            onSubmit={(e) => {
              e.preventDefault();
              void ask(wish);
            }}
          >
            <textarea aria-label="What are you after?" placeholder="What are you after?" rows={2} maxLength={300} value={wish} onChange={(e) => setWish(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), state.ready && void ask(wish))} />
            <div className={s.chips} hidden={!!offer}>
              {WISHES.map((w) => (
                <button key={w} type="button" className={s.chip} onClick={() => setWish(w)}>
                  {w}
                </button>
              ))}
            </div>
            {!running && (
              <Button type="submit" variant="primary" disabled={!state.ready} data-tip={state.ready ? `Ask ${state.model}` : "Download a model in Local Chat first"}>
                Suggest something
              </Button>
            )}
          </form>
          {running && (
            <div className={s.row} role="status">
              <Spinner size={14} />
              <span>Reading your plan… {seconds}s</span>
              <Button size="sm" variant="ghost" onClick={stop}>
                Stop
              </Button>
            </div>
          )}
        </>
      )}
      {problem && (
        <p className={s.problem} role="alert">
          {problem}
        </p>
      )}
      {offer && (
        <section ref={(el) => el?.scrollIntoView?.({ block: "nearest" })} className={s.offer} aria-label="Suggestion">
          <ol>
            {offer.edits.map((e, i) => (
              <li key={i}>
                <strong>{e.text}</strong>
                <span>{e.reason}</span>
              </li>
            ))}
          </ol>
          {offer.skipped.length > 0 && (
            <details>
              <summary>{offer.skipped.length} left out</summary>
              <ul>
                {offer.skipped.map((k, i) => (
                  <li key={i}>
                    {k.text}: {k.why}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className={s.row}>
            {adapter.hear && (
              <Button size="sm" variant={hearing ? "secondary" : "ghost"} aria-pressed={hearing} icon={hearing ? "pause" : "play"} onClick={() => listen(!hearing)}>
                Hear it
              </Button>
            )}
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setHearing(false);
                adapter.take(offer.value);
                setOffer(null);
              }}
            >
              Take this {noun}
            </Button>
            <Button size="sm" variant="ghost" onClick={drop}>
              No
            </Button>
          </div>
        </section>
      )}
      {state?.enabled && (
        <button type="button" className={s.quiet} onClick={() => (drop(), stop(), void enable(false))}>
          Turn Ask off
        </button>
      )}
    </aside>
  );
}
