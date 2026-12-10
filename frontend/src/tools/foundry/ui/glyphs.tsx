/**
 * Obelisk's glyphs (Phase 26 SPEC §8.1): our own SVG paths. One per stage (a ring whose mark count is the
 * stage's order), one per run kind, and one for the gates. They draw in `currentColor`; the caller sets the
 * light. Each has an aria-label (or is hidden when a visible label sits next to it).
 */
import type { CSSProperties } from "react";
import { FoundryRunKind, FoundryStage } from "@/lib/api";
import { STAGE_LABEL } from "@/foundry/state";
import { STAGE_ORDINAL } from "@/foundry/selectors";

const SLOTS = 13;

interface GlyphProps {
  size?: number;
  /** Hide from assistive tech (a text label sits next to it). */
  decorative?: boolean;
  className?: string;
  style?: CSSProperties;
}

function svgProps(size: number, label: string, decorative: boolean | undefined, className?: string, style?: CSSProperties) {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className,
    style,
    ...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": label }),
  };
}

/** The tick marks on a stage ring: `n` of 13 evenly spaced slots, starting at the top. */
export function ringMarks(n: number): Array<{ x1: number; y1: number; x2: number; y2: number }> {
  const out: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (let i = 0; i < Math.min(n, SLOTS); i++) {
    const a = (i / SLOTS) * Math.PI * 2 - Math.PI / 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    out.push({ x1: 12 + c * 8.4, y1: 12 + s * 8.4, x2: 12 + c * 11, y2: 12 + s * 11 });
  }
  return out;
}

/** The small figure at the centre of a stage ring. */
function core(stage: FoundryStage) {
  switch (stage) {
    case FoundryStage.StageQueued:
      return <circle cx={12} cy={12} r={1.4} fill="currentColor" />;
    case FoundryStage.StageSpeccing:
    case FoundryStage.StageSpecReview:
      return <path d="M9.5 10h5M9.5 12.5h5M9.5 15h3" />;
    case FoundryStage.StageBuilding:
    case FoundryStage.StageFixing:
    case FoundryStage.StageReworking:
      return <path d="M10.5 9.5 8 12l2.5 2.5M13.5 9.5 16 12l-2.5 2.5" />;
    case FoundryStage.StageVerifying:
    case FoundryStage.StageDeploying:
      return <path d="m9.5 12.2 1.8 1.8 3.4-3.8" />;
    case FoundryStage.StageYourCheck:
    case FoundryStage.StageReady:
      return <path d="M9 15v-3a3 3 0 0 1 6 0v3" />;
    case FoundryStage.StageDone:
      return <path d="M12 8.5 15 12l-3 3.5L9 12z" fill="currentColor" />;
    case FoundryStage.StagePaused:
      return <path d="M10.3 9.5v5M13.7 9.5v5" />;
    case FoundryStage.StageStuck:
      return <path d="M12 9v3.6M12 14.8v.2" />;
    case FoundryStage.StageAbandoned:
      return <path d="M9 9l6 6M15 9l-6 6" />;
    default:
      return null;
  }
}

/** A stage: a ring with as many marks as the stage's order, and a figure for what happens in it. */
export function StageGlyph({ stage, size = 22, decorative, className, style }: GlyphProps & { stage: FoundryStage }) {
  const label = `${STAGE_LABEL[stage] || "Stage"} stage, step ${STAGE_ORDINAL[stage]}`;
  return (
    <svg {...svgProps(size, label, decorative, className, style)} data-glyph="stage" data-marks={STAGE_ORDINAL[stage]}>
      <circle cx={12} cy={12} r={6.4} />
      {ringMarks(STAGE_ORDINAL[stage]).map((m, i) => (
        <line key={i} x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2} strokeWidth={1.4} />
      ))}
      {core(stage)}
    </svg>
  );
}

/** A gate: a doorway with a keystone. A gate always waits for you. */
export function GateGlyph({ size = 20, decorative, className, style }: GlyphProps) {
  return (
    <svg {...svgProps(size, "Gate: waiting for you", decorative, className, style)} data-glyph="gate">
      <path d="M6.5 19V11a5.5 5.5 0 0 1 11 0v8" />
      <path d="M4.5 19h15" />
      <path d="M12 7.3 13.2 9 12 10.7 10.8 9z" fill="currentColor" />
    </svg>
  );
}

const KIND_LABEL: Record<string, string> = {
  [FoundryRunKind.KindSpec]: "Spec run",
  [FoundryRunKind.KindQuickSpec]: "Quick spec run",
  [FoundryRunKind.KindBuild]: "Build run",
  [FoundryRunKind.KindFix]: "Fix run",
  [FoundryRunKind.KindRework]: "Rework run",
  [FoundryRunKind.KindEscalate]: "Escalated run",
  [FoundryRunKind.KindVerify]: "Verify run",
  [FoundryRunKind.KindCritic]: "Critic run",
  [FoundryRunKind.KindRetro]: "Retro run",
  [FoundryRunKind.KindScout]: "Scout run",
  [FoundryRunKind.KindTriage]: "Triage run",
  [FoundryRunKind.KindTests]: "Test run",
  [FoundryRunKind.KindDeploy]: "Deploy run",
};

const KIND_PATH: Record<string, string> = {
  [FoundryRunKind.KindSpec]: "M9 10h6M9 12.5h6M9 15h3.5",
  [FoundryRunKind.KindQuickSpec]: "m13 8.5-3 4h4l-3 3.5",
  [FoundryRunKind.KindBuild]: "M10.5 9.5 8 12l2.5 2.5M13.5 9.5 16 12l-2.5 2.5",
  [FoundryRunKind.KindFix]: "M8.5 15.5 14 10M13 8.5l2.5 2.5",
  [FoundryRunKind.KindRework]: "M15 10a3.5 3.5 0 1 0 .5 3M15 8v2.5h-2.5",
  [FoundryRunKind.KindEscalate]: "m9 13 3-3.5 3 3.5M9 16.5l3-3.5 3 3.5",
  [FoundryRunKind.KindVerify]: "m9.5 12.2 1.8 1.8 3.4-3.8",
  [FoundryRunKind.KindCritic]: "M8.5 12s1.4-3 3.5-3 3.5 3 3.5 3-1.4 3-3.5 3-3.5-3-3.5-3zM12 12v.1",
  [FoundryRunKind.KindRetro]: "M9 9v6h6M9 12.5h4",
  [FoundryRunKind.KindScout]: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM12 6.5v1.5M12 16v1.5M6.5 12H8M16 12h1.5",
  [FoundryRunKind.KindTriage]: "M8.5 9h7M10 12h4M11.5 15h1",
  [FoundryRunKind.KindTests]: "M10 8.5v3l-2 4h8l-2-4v-3M9.5 8.5h5",
  [FoundryRunKind.KindDeploy]: "M12 16v-7M9 11.5l3-3 3 3",
};

export function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? "Agent run";
}

/** A run kind: a hexagon with the figure of what the run does. */
export function KindGlyph({ kind, size = 18, decorative, className, style }: GlyphProps & { kind: string }) {
  return (
    <svg {...svgProps(size, kindLabel(kind), decorative, className, style)} data-glyph="kind" data-kind={kind}>
      <path d="M12 3.2 19.5 7.6v8.8L12 20.8 4.5 16.4V7.6z" />
      <path d={KIND_PATH[kind] ?? "M12 12v.1"} />
    </svg>
  );
}

/** The obelisk: the tool's mark. */
export function ObeliskMark({ size = 20, decorative, className, style }: GlyphProps) {
  return (
    <svg {...svgProps(size, "Foundry", decorative, className, style)} data-glyph="obelisk">
      <path d="M9 21 10.4 8 12 3.5 13.6 8 15 21z" />
      <path d="M12 8.5v9" strokeWidth={1.2} />
      <path d="M6.5 21h11" />
    </svg>
  );
}
