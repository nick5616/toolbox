/** A tool's picture (drawings.ts) in its family's paint; anything without one gets its plain icon in the same colour. */
import { memo } from "react";
import { useModules } from "@/state/modules";
import { cx } from "../cx";
import { Icon } from "../Icon";
import { DRAWINGS } from "./drawings";
import s from "./glyphs.module.css";

const SHELL: Record<string, string> = { toolbox: "audio", library: "document", settings: "utility", pipelines: "utility", pipeline: "utility" };
const KNOWN = new Set(["mind", "media", "audio", "image", "document", "ai", "utility"]);

/** The family a tool belongs to: which paint it wears. */
export function familyOf(id: string): string {
  const c = SHELL[id] ?? useModules.getState().byId[id]?.category ?? "";
  return KNOWN.has(c) ? c : "utility";
}

/** Sets --paint for everything inside. */
export const paintOf = (family: string): React.CSSProperties => ({ "--paint": `var(--paint-${KNOWN.has(family) ? family : "utility"})` }) as React.CSSProperties;

export interface ToolGlyphProps {
  id: string;
  /** Its icon in the module's own words, for a tool that has no drawing. */
  icon?: string;
  size?: number;
  className?: string;
  /** The painted outline where it hangs: the tool itself is out. */
  shadow?: boolean;
}

export const ToolGlyph = memo(function ToolGlyph({ id, icon = "box", size = 20, className, shadow }: ToolGlyphProps) {
  const layers = Object.hasOwn(DRAWINGS, id) ? DRAWINGS[id] : undefined;
  const family = familyOf(id);
  if (!layers)
    return (
      <span className={cx(s.plain, className)} style={paintOf(family)}>
        <Icon name={icon} size={size} strokeWidth={2.4} />
      </span>
    );
  return (
    <svg className={cx(s.glyph, shadow && s.shadow, className)} style={paintOf(family)} width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      {layers.map(([kind, d], i) => (
        <path key={i} className={s[kind]} d={d} />
      ))}
    </svg>
  );
});
