/** One effect laid over a stretch: its own window, and its knobs drawn across the bars. */
import { useEffect, useMemo, useRef, useState } from "react";
import { createEffectController, SILENT } from "@/blocks/cabinet/controller";
import { EffectPanel } from "@/blocks/cabinet/EffectPanel";
import { fromNorm, toNorm } from "@/blocks/cabinet/params";
import { effect as effectDef } from "@/blocks/cabinet/registry";
import { IconButton } from "@/components";
import { activePath, editEffect, paintCurve, removeEffect, valueAt, type Block, type Effect } from "../model";
import type { Session } from "../session";
import { useHorizon } from "../store";
import s from "./horizon.module.css";

/** A knob drawn across the effect's span; 0..1 of its range. */
function KnobCurve({ block, fx, knob, name }: { block: Block; fx: Effect; knob: string; name: string }) {
  const last = useRef<number | null>(null);
  const len = fx.bars > 0 ? Math.min(fx.bars, block.bars - fx.at) : block.bars - fx.at;
  const still = fx.params[knob] ?? 0.5;
  const curve = fx.curves[knob] ?? [];
  const put = (from: number, to: number, v: number) => {
    const next = paintCurve(curve.length ? curve : [{ at: 0, v: still }, { at: len, v: still }], len, from, to, v, still);
    useHorizon.getState().edit((d) => editEffect(d, block.id, fx.id, { curves: { ...fx.curves, [knob]: next } }));
  };
  const paint = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const at = Math.max(0, Math.min(len, ((e.clientX - r.left) / r.width) * len));
    const v = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
    const from = last.current ?? at - len / 40;
    last.current = at;
    put(Math.min(from, at), Math.max(from, at), Math.round(v * 100) / 100);
  };
  const pts = [0, ...curve.map((p) => p.at).filter((a) => a > 0 && a < len), len].map((a) => `${(a / len) * 100},${48 - valueAt(curve, a, still) * 44}`);
  const words = `${name}, bars ${block.bar + fx.at + 1} to ${block.bar + fx.at + len}${curve.length ? "" : " (draw here)"}`;
  return (
    <div className={s.knobRow}>
    <span aria-hidden="true">{words}</span>
    <svg
      className={s.knobCurve}
      viewBox="0 0 100 50"
      preserveAspectRatio="none"
      role="slider"
      tabIndex={0}
      aria-label={`${name} across the bars`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(still * 100)}
      onKeyDown={(e) => {
        const d = e.key === "ArrowUp" ? 0.05 : e.key === "ArrowDown" ? -0.05 : 0;
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        // a ramp that ends higher or lower: the simplest thing to draw by keys
        const end = Math.max(0, Math.min(1, valueAt(curve, len, still) + d));
        useHorizon.getState().edit((x) => editEffect(x, block.id, fx.id, { curves: { ...fx.curves, [knob]: [{ at: 0, v: valueAt(curve, 0, still) }, { at: len, v: end }] } }));
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        useHorizon.getState().begin();
        last.current = null;
        paint(e);
      }}
      onPointerMove={(e) => last.current !== null && paint(e)}
      onPointerUp={() => {
        last.current = null;
        useHorizon.getState().end();
      }}
    >
      <polyline points={pts.join(" ")} fill="none" stroke="var(--hz-seal)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
    </div>
  );
}

function Panel({ session, block, fx }: { session: Session; block: Block; fx: Effect }) {
  const def = effectDef(fx.effect)!;
  const insert = `${block.id}:${fx.id}`;
  const [knob, setKnob] = useState("");
  const [plain, setPlain] = useState(false);
  const turning = useRef(false);
  const controller = useMemo(
    () =>
      createEffectController(
        def,
        {
          params: Object.fromEntries(def.dsp.params.map((p) => [p.id, fromNorm(p, fx.params[p.id] ?? toNorm(p, p.def))])),
          seed: fx.seed || 1,
          preset: fx.preset,
          off: false,
        },
        {
          send: (control, value) => session.liveEngine?.set(insert, control, value),
          levels: () => {
            const lane = session.livePlan?.lanes.find((l) => l.inserts?.some((i) => i.id === insert));
            const got = lane && session.liveEngine ? session.liveEngine.levels(lane.id) : SILENT;
            return { in: got, out: got };
          },
          meters: () => session.liveEngine?.meters(insert) ?? null,
          clock: () => {
            const st = session.liveEngine?.state();
            return { t: st?.sec ?? 0, bpm: useHorizon.getState().doc.tempoBpm, beat: st?.beat ?? 0, playing: st?.playing ?? false };
          },
          changed: (v, done) => {
            const params = Object.fromEntries(def.dsp.params.map((p) => [p.id, toNorm(p, v.params[p.id] ?? p.def)]));
            const st = useHorizon.getState();
            if (!done) {
              turning.current = true;
              st.begin();
            }
            st.edit((d) => editEffect(d, block.id, fx.id, { params, preset: v.preset, seed: v.seed }));
            if (done) {
              turning.current = false;
              st.end();
            }
          },
        },
      ),
    // one window per effect; edits from outside (undo) remount it by key
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [def, insert],
  );
  // a knob let go of by the window closing still counts as one step; a hand
  // busy elsewhere (dragging a stretch) is not ours to end
  useEffect(() => () => {
    if (turning.current) useHorizon.getState().end();
  }, []);
  const dials = def.dsp.params.filter((p) => p.scale !== "choice" && p.scale !== "toggle");
  const drawn = knob || dials[0]?.id || "";
  return (
    <>
      <div className={s.drawerBody}>
        <EffectPanel
          controller={controller}
          knobs="hidden"
          plain={plain}
          onPlainChange={setPlain}
          onTouch={() => {
            session.wake();
            if (!useHorizon.getState().playing) void session.play(block.bar + fx.at);
          }}
        />
      </div>
      <div className={`${s.row} ${s.drawerHead}`}>
        <label className={s.row}>
          Draw
          <select className={s.pick} value={drawn} onChange={(e) => setKnob(e.target.value)} aria-label="Knob to draw across the bars">
            {dials.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {fx.curves[drawn]?.length ? (
          <button
            type="button"
            className={s.tab}
            style={{ color: "var(--hz-table-ink)" }}
            onClick={() => useHorizon.getState().edit((d) => editEffect(d, block.id, fx.id, { curves: Object.fromEntries(Object.entries(fx.curves).filter(([k]) => k !== drawn)) }))}
          >
            Hold still
          </button>
        ) : null}
      </div>
      {drawn && <KnobCurve block={block} fx={fx} knob={drawn} name={dials.find((p) => p.id === drawn)?.label ?? drawn} />}
    </>
  );
}

/** The drawer for the chosen stretch's effect, if it has one. */
export function EffectDrawer({ session }: { session: Session }) {
  const doc = useHorizon((x) => x.doc);
  const sel = useHorizon((x) => x.sel);
  const [shut, setShut] = useState("");
  const block = activePath(doc).blocks.find((b) => b.id === sel?.block);
  const fx = block?.effects[block.effects.length - 1];
  if (!block || !fx || !effectDef(fx.effect) || shut === fx.id) return null;
  return (
    <div className={s.drawer} data-scrolls="" role="group" aria-label={effectDef(fx.effect)?.name}>
      <div className={`${s.row} ${s.between} ${s.drawerHead}`}>
        <span>
          {effectDef(fx.effect)?.name} over {doc.parts.find((p) => p.id === block.source)?.name}
        </span>
        <span className={s.row}>
          <button type="button" className={s.tab} style={{ color: "var(--hz-table-ink)" }} onClick={() => useHorizon.getState().edit((d) => removeEffect(d, block.id, fx.id))}>
            Lift off
          </button>
          <IconButton size="sm" icon="x" label="Close" onClick={() => setShut(fx.id)} />
        </span>
      </div>
      <Panel key={`${block.id}:${fx.id}`} session={session} block={block} fx={fx} />
    </div>
  );
}
