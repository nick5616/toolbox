/** The same effect with ordinary controls: lanes, bars and numbers. */
import { useEffect, useRef, useState } from "react";
import type { ParamDef } from "../live-audio/types";
import type { EffectController, EffectValues } from "./controller";
import { formatParam, fromNorm, parseParam, toNorm } from "./params";
import styles from "./EffectPanel.module.css";

function NumberBox({ p, value, onCommit }: { p: ParamDef; value: number; onCommit(v: number): void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    const v = parseParam(p, text);
    if (v !== null) onCommit(v);
    setText(null);
  };
  return (
    <input
      className={styles.number}
      aria-label={`${p.label} value`}
      data-tip="Type a value and press Enter"
      value={text ?? formatParam(p, value)}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setText(null);
      }}
    />
  );
}

function Meters({ controller }: { controller: EffectController }) {
  const inBar = useRef<HTMLSpanElement>(null);
  const outBar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const l = controller.levels();
      inBar.current?.style.setProperty("--v", String(Math.min(1, l.in.rms)));
      outBar.current?.style.setProperty("--v", String(Math.min(1, l.out.rms)));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [controller]);
  return (
    <div className={styles.meters}>
      <span>In</span>
      <span ref={inBar} className={styles.bar} />
      <span>Out</span>
      <span ref={outBar} className={styles.bar} />
    </div>
  );
}

export function PlainView({ controller, values }: { controller: EffectController; values: EffectValues }) {
  const { effect } = controller;
  return (
    <div className={styles.plain}>
      <Meters controller={controller} />
      {effect.dsp.params.map((p) => {
        const v = values.params[p.id] ?? p.def;
        return (
          <label key={p.id} className={styles.row}>
            <span data-tip={p.tip}>{p.label}</span>
            {p.scale === "choice" ? (
              <select value={v} onChange={(e) => controller.set(p.id, Number(e.target.value))}>
                {p.choices?.map((c, i) => (
                  <option key={c} value={p.min + i}>
                    {c}
                  </option>
                ))}
              </select>
            ) : p.scale === "toggle" ? (
              <input type="checkbox" checked={v > 0.5} onChange={(e) => controller.set(p.id, e.target.checked ? 1 : 0)} />
            ) : (
              <input
                type="range"
                min={0}
                max={1000}
                value={Math.round(toNorm(p, v) * 1000)}
                aria-valuetext={formatParam(p, v)}
                onPointerDown={() => controller.set(p.id, v, "start")}
                onPointerUp={(e) => controller.set(p.id, fromNorm(p, Number(e.currentTarget.value) / 1000), "end")}
                onChange={(e) => controller.set(p.id, fromNorm(p, Number(e.target.value) / 1000))}
                onDoubleClick={() => controller.set(p.id, p.def)}
              />
            )}
            {p.scale === "choice" || p.scale === "toggle" ? <span /> : <NumberBox p={p} value={v} onCommit={(n) => controller.set(p.id, n)} />}
          </label>
        );
      })}
      {effect.dsp.triggers?.length ? (
        <div className={styles.triggers}>
          {effect.dsp.triggers.map((t) => (
            <button key={t.id} type="button" className={styles.btn} data-tip={t.tip} onClick={() => controller.trigger(t.id, 0.5)}>
              {t.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
