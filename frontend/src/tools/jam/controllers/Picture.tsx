/**
 * The controller on screen: a generic drawing (our own, no maker's artwork) of
 * knobs, pads and strips, each saying what it holds. Positions and values are
 * written straight into the SVG, so turning a knob renders nothing.
 */
import { useEffect, useMemo, useRef } from "react";
import type { Jam } from "@/lib/api";
import { useJam } from "../store";
import { boardHost, sayTarget } from "./board";
import { parseKey } from "./midi";
import { ENCODERS, PADS, PAD_CHANNEL } from "./preset";
import { positions, watchPositions } from "./store";
import s from "./controllers.module.css";

interface Slot {
  key: string;
  message: string;
  binding?: Jam.Binding;
}

/** Which knobs, pads and strips to draw for these bindings. */
export function layout(bindings: readonly Jam.Binding[]): { knobs: Slot[]; pads: Slot[]; strips: Slot[] } {
  const by = new Map(bindings.map((b) => [b.message, b]));
  const slot = (message: string): Slot => ({ key: message, message, binding: by.get(message) });
  const knobMsgs: string[] = [];
  const padMsgs: string[] = [];
  const stripMsgs: string[] = [];
  for (const b of bindings) {
    const r = parseKey(b.message);
    if (!r) continue;
    if (r.kind === "bend" || (r.kind === "cc" && r.num === 1)) stripMsgs.push(b.message);
    else if (r.kind === "note" || r.kind === "rt" || b.mode === "toggle" || b.mode === "hold") padMsgs.push(b.message);
    else knobMsgs.push(b.message);
  }
  const num = (m: string) => parseKey(m)?.num ?? 0;
  // a generic board: the usual eight knobs and sixteen pads wait, empty, in their places
  for (const cc of ENCODERS) if (knobMsgs.length < 8 && !knobMsgs.some((m) => num(m) === cc)) knobMsgs.push(`cc:${cc}:0`);
  for (const n of PADS) if (padMsgs.length < 16 && !padMsgs.some((m) => parseKey(m)?.kind === "note" && num(m) === n)) padMsgs.push(`note:${n}:${PAD_CHANNEL}`);
  for (const m of ["bend:0:0", "cc:1:0"]) if (stripMsgs.length < 2 && !stripMsgs.includes(m)) stripMsgs.push(m);
  const order = (a: string, b: string) => num(a) - num(b) || a.localeCompare(b);
  return { knobs: knobMsgs.sort(order).map(slot), pads: padMsgs.sort(order).map(slot), strips: stripMsgs.sort().map(slot) };
}

const KNOB_R = 17;
const arc = (cx: number, cy: number, r: number, from: number, to: number) => {
  const at = (p: number) => {
    const a = (-225 + p * 270) * (Math.PI / 180);
    return `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
  };
  return `M ${at(from)} A ${r} ${r} 0 ${(to - from) * 270 > 180 ? 1 : 0} 1 ${at(to)}`;
};

const host = boardHost(() => {});
const short = (b?: Jam.Binding) => (b ? sayTarget(b.target, b.control, true).replace(/ volume$/, " vol") : "");
const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

export function Picture({ device }: { device: string }) {
  const bindings = useJam((j) => j.bindings);
  const channels = useJam((j) => j.channels);
  const shown = useMemo(() => bindings.filter((b) => !device || !b.device || b.device === device), [bindings, device]);
  const { knobs, pads, strips } = useMemo(() => layout(shown), [shown, channels]);
  const root = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = root.current;
    if (!svg) return;
    let frame = 0;
    const paint = () => {
      frame = 0;
      for (const el of svg.querySelectorAll<SVGElement>("[data-message]")) {
        const message = el.dataset.message!;
        const id = el.dataset.binding;
        const b = id ? shown.find((x) => x.id === id) : undefined;
        const value = b && !b.control.startsWith("act:") ? host.norm(b.target, b.control) : null;
        let hw = positions.get(`${device}|${message}`);
        if (hw === undefined) for (const [k, v] of positions) if (k.endsWith(`|${message}`)) hw = v;
        if (el.dataset.kind === "knob") {
          el.querySelector("[data-value]")?.setAttribute("d", value === null ? "" : arc(0, 0, KNOB_R, 0, Math.max(0.004, value)));
          const tick = el.querySelector("[data-hand]");
          tick?.setAttribute("transform", `rotate(${-135 + (hw ?? value ?? 0) * 270})`);
          el.toggleAttribute("data-apart", hw !== undefined && value !== null && b?.mode === "absolute" && Math.abs(hw - value) > 0.04);
        } else if (el.dataset.kind === "pad") {
          el.toggleAttribute("data-lit", (value !== null && b !== undefined && value > 0.5) || (hw ?? 0) > 0);
        } else {
          el.querySelector("[data-hand]")?.setAttribute("cy", String(62 - (hw ?? (message.startsWith("bend") ? 0.5 : 0)) * 58));
        }
      }
    };
    const later = () => {
      frame ||= requestAnimationFrame(paint);
    };
    const offs = [watchPositions(later), useJam.subscribe((n, w) => (n.values !== w.values || n.pending !== w.pending ? later() : undefined))];
    paint();
    return () => {
      offs.forEach((off) => off());
      cancelAnimationFrame(frame);
    };
  }, [shown, device, knobs, pads, strips]);

  return (
    <svg ref={root} className={s.picture} viewBox="0 0 400 168" role="img" aria-label="Your controller, and what each control holds">
      <rect className={s.case} x="1" y="1" width="398" height="166" rx="12" />
      {strips.map((t, i) => (
        <g key={t.key} data-kind="strip" data-message={t.message} data-binding={t.binding?.id} transform={`translate(${16 + i * 22} 10)`}>
          <title>{t.binding ? sayTarget(t.binding.target, t.binding.control) : "Nothing"}</title>
          <rect className={s.strip} width="14" height="66" rx="7" />
          <circle data-hand className={s.hand} cx="7" cy="33" r="4" />
          <text className={s.label} x="7" y={i % 2 ? 90 : 80} textAnchor="middle">
            {clip(short(t.binding), 8)}
          </text>
        </g>
      ))}
      {knobs.slice(0, 8).map((k, i) => (
        <g key={k.key} data-kind="knob" data-message={k.message} data-binding={k.binding?.id} transform={`translate(${84 + i * 41} 34)`} className={s.knob}>
          <title>{k.binding ? sayTarget(k.binding.target, k.binding.control) : "Nothing yet"}</title>
          <circle className={s.cap} r="12" />
          <path className={s.travel} d={arc(0, 0, KNOB_R, 0, 1)} />
          <path data-value className={s.held} />
          <line data-hand className={s.hand} x1="0" y1="-4" x2="0" y2="-11" />
          <text className={s.label} y="32" textAnchor="middle">
            {clip(short(k.binding), 9)}
          </text>
        </g>
      ))}
      {pads.slice(0, 16).map((p, i) => (
        <g key={p.key} data-kind="pad" data-message={p.message} data-binding={p.binding?.id} transform={`translate(${64 + (i % 8) * 41} ${i < 8 ? 126 : 88})`} className={s.pad}>
          <title>{p.binding ? sayTarget(p.binding.target, p.binding.control) : "Nothing yet"}</title>
          <rect width="37" height="33" rx="5" />
          <text className={s.label} x="18.5" y="15" textAnchor="middle">
            {clip(short(p.binding).split(" ")[0] ?? "", 7)}
          </text>
          <text className={s.label} x="18.5" y="26" textAnchor="middle">
            {clip(short(p.binding).split(" ").slice(1).join(" "), 7)}
          </text>
        </g>
      ))}
    </svg>
  );
}
