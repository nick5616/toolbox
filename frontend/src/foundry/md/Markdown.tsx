/**
 * Foundry's markdown renderer (SPEC §9.1). Wave 0 stub: F6 replaces it with the
 * parser + React renderer (never innerHTML). Frozen props.
 */
import type { ReactNode } from "react";

export interface MarkdownProps {
  source: string;
  /** Repo-relative tracked paths: inline code matching one becomes a file pill. */
  files?: readonly string[];
  /** Renders something after a block (pins, notes); gets the block's anchor id. */
  afterBlock?: (anchor: string) => ReactNode;
  /** Called when a block's pin is clicked (omit = no pins). */
  onPin?: (anchor: string, quote: string) => void;
  /** Anchors with notes (highlighted). */
  pinned?: ReadonlySet<string>;
  className?: string;
}

export function Markdown({ source, className }: MarkdownProps) {
  return <pre className={className}>{source}</pre>;
}
