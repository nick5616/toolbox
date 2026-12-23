/**
 * One effect's window: the picture as the main control, its own knobs, presets,
 * Surprise me, the one big button, bypass and a plain view. Used by Cabinet,
 * Jam's stage and the effect strips in Horizon and Overprint.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cx } from "@/components";
import type { ParamDef } from "../live-audio/types";
import type { EffectController } from "./controller";
import { formatParam, fromNorm, parseParam, toNorm } from "./params";
import { PlainKnob } from "./PlainKnob";
import { PlainView } from "./PlainView";
import { SceneCanvas, useReducedMotion } from "./SceneCanvas";
import styles from "./EffectPanel.module.css";

export interface EffectPanelProps {
  controller: EffectController;
  /** "hidden": the knobs wait behind a button (Jam's stage). */
  knobs?: "shown" | "hidden";
  /** The plain view, when the host keeps it (B toggles it either way). */
  plain?: boolean;
  onPlainChange?(plain: boolean): void;
  /** The picture or a control was touched: a host may start playing. */
  onTouch?(): void;
  /** A host's own buttons, at the end of the row. */
  actions?: ReactNode;
  className?: string;
}

/** Switches that would do nothing as things stand, with why. */
function idle(effect: string, id: string, params: Readonly<Record<string, number>>): string {
  if (effect === "geode" && id === "sync" && !params.glint) return "Turn Glint on first";
  if (effect === "geode" && id === "kind" && !params.chord) return "For a held chord: pick one under Chord";
  return "";
}

export function EffectPanel({ controller, knobs = "shown", plain, onPlainChange, onTouch, actions, className }: EffectPanelProps) {
  const { effect } = controller;
  const values = useSyncExternalStore(controller.subscribe, controller.values);
  const reduced = useReducedMotion();
  const [ownPlain, setOwnPlain] = useState(false);
  const isPlain = plain ?? ownPlain;
  const togglePlain = () => {
    setOwnPlain(!isPlain);
    onPlainChange?.(!isPlain);
  };
  const [caption, setCaption] = useState("");
  const [open, setOpen] = useState(knobs === "shown");
  useEffect(() => setOpen(knobs === "shown"), [knobs]);
  const [typing, setTyping] = useState<string | null>(null);
  const held = useRef(false);
  const root = useRef<HTMLElement>(null);
  const Knob = effect.Knob ?? PlainKnob;
  const [dials, others] = useMemo(() => {
    const d: ParamDef[] = [];
    const o: ParamDef[] = [];
    for (const p of effect.dsp.params) (p.scale === "choice" || p.scale === "toggle" ? o : d).push(p);
    return [d, o];
  }, [effect]);

  const press = () => {
    if (held.current) return;
    held.current = true;
    onTouch?.();
    controller.press(reduced);
  };
  const release = () => {
    if (!held.current) return;
    held.current = false;
    controller.release(reduced);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const typed = (e.target as HTMLElement).tagName === "INPUT" && (e.target as HTMLInputElement).type !== "range" && (e.target as HTMLInputElement).type !== "checkbox";
    if (typed) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === "z" && (e.shiftKey ? controller.canRedo() : controller.canUndo())) {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) controller.redo();
      else controller.undo();
    } else if (mod && k === "y" && controller.canRedo()) {
      e.preventDefault();
      e.stopPropagation();
      controller.redo();
    } else if (!mod && !e.altKey && k === "b") {
      e.preventDefault();
      e.stopPropagation();
      togglePlain();
      // the control that had focus is about to go; keep it in the panel so B comes back
      root.current?.focus({ preventScroll: true });
    }
  };

  return (
    <section
      ref={root}
      tabIndex={-1}
      className={cx(styles.panel, className)}
      data-effect={effect.id}
      data-off={values.off || undefined}
      style={effect.skin as React.CSSProperties}
      aria-label={effect.name}
      onKeyDown={onKeyDown}
    >
      <div className={styles.stage}>
        {isPlain ? (
          <PlainView controller={controller} values={values} />
        ) : (
          <>
            <SceneCanvas controller={controller} className={styles.scene} label={`${effect.name}. ${effect.line} Arrow keys and Enter play it; the knobs below do the same things.`} onCaption={setCaption} onTouch={onTouch} />
            <header className={styles.title}>
              <h2>{effect.name}</h2>
              <p>{effect.line}</p>
            </header>
            <p className={styles.caption} aria-live="polite">
              {values.off ? "Asleep. You're hearing the sound untouched." : caption}
            </p>
          </>
        )}
      </div>
      <div className={styles.deck}>
        {open && !isPlain ? (
          <div className={styles.knobs} role="group" aria-label={`${effect.name} knobs`}>
            {dials.map((p) => {
              const v = values.params[p.id] ?? p.def;
              return (
                <div
                  key={p.id}
                  className={styles.slot}
                  onDoubleClick={() => controller.set(p.id, p.def)}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest("[data-knob-value]")) setTyping(p.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && typing !== p.id) {
                      e.preventDefault();
                      setTyping(p.id);
                    }
                  }}
                >
                  <Knob
                    label={p.label}
                    value={toNorm(p, v)}
                    text={formatParam(p, v)}
                    tip={p.tip ? `${p.tip}. Double-click resets; Enter types a value.` : undefined}
                    onChange={(n, phase) => {
                      if (phase === "start") onTouch?.();
                      controller.set(p.id, fromNorm(p, n), phase);
                    }}
                  />
                  {typing === p.id ? (
                    <input
                      className={styles.typing}
                      aria-label={`${p.label} value`}
                      autoFocus
                      defaultValue={formatParam(p, v)}
                      onFocus={(e) => e.currentTarget.select()}
                      onBlur={(e) => {
                        const n = parseParam(p, e.currentTarget.value);
                        if (n !== null && e.currentTarget.value !== e.currentTarget.defaultValue) controller.set(p.id, n);
                        setTyping(null);
                      }}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") e.currentTarget.blur();
                        if (e.key === "Escape") setTyping(null);
                      }}
                    />
                  ) : null}
                </div>
              );
            })}
            {others.length ? (
              <div className={styles.switches}>
                {others.map((p) => {
                  const v = values.params[p.id] ?? p.def;
                  const why = idle(effect.id, p.id, values.params);
                  return p.scale === "toggle" ? (
                    <button key={p.id} type="button" className={styles.btn} disabled={!!why} aria-pressed={v > 0.5} data-tip={why || p.tip} onClick={() => controller.set(p.id, v > 0.5 ? 0 : 1)}>
                      {p.label}
                    </button>
                  ) : (
                    <label key={p.id} className={styles.choice} data-tip={why || p.tip}>
                      <span>{p.label}</span>
                      <select disabled={!!why} value={v} onChange={(e) => controller.set(p.id, Number(e.target.value))}>
                        {p.choices?.map((c, i) => (
                          <option key={c} value={p.min + i}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
        <div className={styles.foot}>
          <select
            className={styles.presets}
            aria-label="Preset"
            data-tip="Places this can take you"
            value={values.preset}
            onChange={(e) => {
              const p = effect.presets.find((x) => x.id === e.target.value);
              if (p) controller.usePreset(p);
            }}
          >
            <option value="" disabled>
              Your own
            </option>
            {effect.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={styles.big}
            data-tip={effect.big.tip}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              press();
            }}
            onPointerUp={release}
            onPointerCancel={release}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
                e.preventDefault();
                press();
              }
            }}
            onKeyUp={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                release();
              }
            }}
          >
            {effect.big.label}
          </button>
          <button type="button" className={styles.btn} data-tip="Random settings that can't clip, run away or go quiet" onClick={() => controller.surprise()}>
            Surprise me
          </button>
          <span className={styles.spacer} />
          <button type="button" className={styles.icon} aria-label="Undo" data-tip="Undo (Ctrl+Z)" disabled={!controller.canUndo()} onClick={() => controller.undo()}>
            ↶
          </button>
          <button type="button" className={styles.icon} aria-label="Redo" data-tip="Redo (Ctrl+Shift+Z)" disabled={!controller.canRedo()} onClick={() => controller.redo()}>
            ↷
          </button>
          {knobs === "hidden" ? (
            <button type="button" className={styles.btn} aria-pressed={open} data-tip="Show this effect's knobs" onClick={() => setOpen(!open)}>
              Knobs
            </button>
          ) : null}
          <button type="button" className={styles.btn} aria-pressed={isPlain} data-tip="Plain controls and numbers (B)" onClick={togglePlain}>
            Plain
          </button>
          <button type="button" className={styles.btn} aria-pressed={values.off} data-tip="Hear the sound without this effect" onClick={() => controller.setOff(!values.off)}>
            Bypass
          </button>
          {actions}
        </div>
      </div>
    </section>
  );
}
