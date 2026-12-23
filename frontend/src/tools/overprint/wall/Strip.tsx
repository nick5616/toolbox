/**
 * A child's inheritance: its four lanes across its own time, each stretch
 * marked with the parent it came from. A is solid, B is striped, so it reads
 * without colour; a dot is a move lent, a ring is something mutation made up.
 */
import type { Doc, Print } from "../model";
import { LANES, piecesOf, shares } from "./inherit";
import s from "./Wall.module.css";

const NAMES = { voice: "voice", music: "band", bass: "bass", drums: "drums" } as const;
const ROW = 7;

export function Strip({ doc, print, width }: { doc: Doc; print: Print; width: number }) {
  const pieces = piecesOf(doc, print);
  const share = shares(pieces);
  const lanes = LANES.filter((l) => pieces.some((p) => p.lane === l));
  const H = lanes.length * ROW;
  const id = `op-hatch-${print.id}`;
  const label = `${Math.round(share.a * 100)} percent from A, ${Math.round(share.b * 100)} percent from B. Lanes: ${lanes.map((l) => NAMES[l]).join(", ")}.`;
  return (
    <svg className={s.strip} width={width} height={H + 1} viewBox={`0 0 ${width} ${H + 1}`} role="img" aria-label={label}>
      <title>{label}</title>
      <defs>
        <pattern id={id} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="2.4" height="4" fill="var(--op-b)" />
        </pattern>
      </defs>
      {lanes.map((lane, row) => (
        <g key={lane} transform={`translate(0 ${row * ROW})`}>
          <rect width={width} height={ROW - 1.5} fill="var(--op-line)" opacity={0.3} />
          {pieces
            .filter((p) => p.lane === lane)
            .map((p, i) => {
              const x = p.from * width;
              const w = Math.max(1.5, (p.to - p.from) * width - 0.8);
              return (
                <g key={i}>
                  <rect x={x} width={w} height={ROW - 1.5} fill={p.side === "b" ? `url(#${id})` : p.side === "a" ? "var(--op-a)" : "var(--op-dim)"} />
                  {p.wild && <rect x={x + 0.5} y={0.5} width={Math.max(1, w - 1)} height={ROW - 2.5} fill="none" stroke="var(--op-ink)" strokeDasharray="2 2" />}
                  {p.moves.slice(0, 2).map((m, k) => (
                    <circle key={k} cx={x + 3 + k * 6} cy={(ROW - 1.5) / 2} r={2.2} fill={m === "b" ? "var(--op-b)" : m === "a" ? "var(--op-a)" : "none"} stroke="var(--op-ink)" strokeWidth={1} />
                  ))}
                </g>
              );
            })}
        </g>
      ))}
    </svg>
  );
}
