/**
 * Flipbook's own icon set (SPEC §3.1): a 24 px grid, 2 px rounded strokes,
 * drawn a little wobbly so they look hand-inked. Generic actions (close,
 * undo, trash…) use lucide through `components/Icon`; these are the ones that
 * are about drawing and flipping. Use them with `<Button glyph="pen">`.
 */
import type { ReactNode } from "react";

export type GlyphName =
  | "pen"
  | "eraser"
  | "line"
  | "bucket"
  | "lasso"
  | "rect-select"
  | "stamp"
  | "eyedropper"
  | "hand"
  | "onion"
  | "reel"
  | "layout-side"
  | "layout-stacked"
  | "layout-desk"
  | "layout-window"
  | "camera"
  | "mic"
  | "note"
  | "loop"
  | "hold"
  | "pingpong"
  | "light-table"
  | "swap"
  | "frame-new"
  | "frame-copy";

export const GLYPHS: Record<GlyphName, ReactNode> = {
  pen: (
    <>
      <path d="M4.2 19.8 5 15.6 15.4 5.2a2 2 0 0 1 2.8 0l.6.6a2 2 0 0 1 0 2.8L8.4 19z" />
      <path d="m13.6 7 3.4 3.4" />
    </>
  ),
  eraser: (
    <>
      <path d="M8.4 20H19.6" />
      <path d="M4.4 14.6 13.4 5.6a2 2 0 0 1 2.8 0l2.7 2.7a2 2 0 0 1 0 2.8L11 19a2 2 0 0 1-1.4.6H8.2a2 2 0 0 1-1.4-.6l-2.4-2.6a2 2 0 0 1 0-1.8z" />
      <path d="m9.6 9.8 4.8 4.8" />
    </>
  ),
  line: (
    <>
      <path d="M5 19 19 5" />
      <circle cx="5" cy="19" r="1.4" />
      <circle cx="19" cy="5" r="1.4" />
    </>
  ),
  bucket: (
    <>
      <path d="m6 11 6-6.4 6 6.2-5.6 5.8a2 2 0 0 1-2.8 0z" />
      <path d="M4 11h12.4" />
      <path d="M19.6 14.4c1 1.4 1.6 2.4 1.6 3.4a1.8 1.8 0 0 1-3.6 0c0-1 .6-2 2-3.4z" />
    </>
  ),
  lasso: (
    <>
      <path d="M12 4.6c4.6 0 8 1.8 8 4.4s-3.4 4.4-8 4.4S4 11.6 4 9s3.4-4.4 8-4.4z" />
      <path d="M9.4 13c-1.6 1-1 2.6.4 3.6 1.2.8 1 2.2-.2 3.4" />
    </>
  ),
  "rect-select": (
    <>
      <path d="M4.5 4.5h3M10.5 4.5h3M16.5 4.5h3v3M19.5 10.5v3M19.5 16.5v3h-3M13.5 19.5h-3M7.5 19.5h-3v-3M4.5 13.5v-3M4.5 7.5v-3" />
    </>
  ),
  stamp: (
    <>
      <path d="M9.4 4.6h5.2v6c0 .9.7 1.4 1.6 1.7 1.4.4 2.4 1.4 2.4 3.2v.5H5.4v-.5c0-1.8 1-2.8 2.4-3.2.9-.3 1.6-.8 1.6-1.7z" />
      <path d="M5.4 20h13.2" />
    </>
  ),
  eyedropper: (
    <>
      <path d="m14.4 5.6 4 4" />
      <path d="M16.8 3.4a2.2 2.2 0 0 1 3.8 1.6c0 .6-.2 1.1-.6 1.5l-2 2-3-3 2-2c.2-.1.5-.1.8-.1z" />
      <path d="m14.6 8.2-9.4 9.4c-.4.4-.6.9-.6 1.5v1.4h1.4c.6 0 1.1-.2 1.5-.6l9.4-9.4" />
    </>
  ),
  hand: (
    <>
      <path d="M9 11V5.8a1.5 1.5 0 0 1 3 0V10" />
      <path d="M12 9.6V4.5a1.5 1.5 0 0 1 3 0v5.4" />
      <path d="M15 10.2V6.4a1.5 1.5 0 0 1 3 0V14a6.4 6.4 0 0 1-6.4 6.4h-.4a6 6 0 0 1-4.7-2.3l-3-3.8a1.6 1.6 0 0 1 2.4-2L9 14" />
    </>
  ),
  onion: (
    <>
      <rect x="3.6" y="6.6" width="11.6" height="11.6" rx="2" />
      <path d="M8.8 3.6h9.6a2 2 0 0 1 2 2v9.6" strokeDasharray="2 2.4" />
    </>
  ),
  reel: (
    <>
      <rect x="3.4" y="7" width="5" height="10" rx="1.4" />
      <rect x="9.6" y="7" width="5" height="10" rx="1.4" />
      <path d="M17 7.4h2.2a1.4 1.4 0 0 1 1.4 1.4v6.4a1.4 1.4 0 0 1-1.4 1.4H17" />
    </>
  ),
  "layout-side": (
    <>
      <rect x="3.4" y="5" width="7.4" height="14" rx="2" />
      <rect x="13.2" y="5" width="7.4" height="14" rx="2" />
    </>
  ),
  "layout-stacked": (
    <>
      <rect x="5" y="3.4" width="14" height="7.4" rx="2" />
      <rect x="5" y="13.2" width="14" height="7.4" rx="2" />
    </>
  ),
  "layout-desk": <rect x="4" y="5" width="16" height="14" rx="2.4" />,
  "layout-window": (
    <>
      <rect x="3.4" y="4.6" width="17.2" height="14.8" rx="2" />
      <path d="M3.4 9h17.2" />
      <path d="M14 13h3.4v2.6" />
    </>
  ),
  camera: (
    <>
      <path d="M4.4 8.2h3.2l1.4-2.4h6l1.4 2.4h3.2a1.4 1.4 0 0 1 1.4 1.4v8a1.4 1.4 0 0 1-1.4 1.4H4.4A1.4 1.4 0 0 1 3 17.6v-8a1.4 1.4 0 0 1 1.4-1.4z" />
      <circle cx="12" cy="13.4" r="3.2" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="3.4" width="6" height="11" rx="3" />
      <path d="M5.8 11.4a6.2 6.2 0 0 0 12.4 0M12 17.6v3" />
    </>
  ),
  note: (
    <>
      <path d="M9 17.6V5.4l10-1.8v12" />
      <circle cx="6.4" cy="17.8" r="2.6" />
      <circle cx="16.4" cy="15.6" r="2.6" />
    </>
  ),
  loop: (
    <>
      <path d="M17 3.6 20 6.6l-3 3" />
      <path d="M4 11.4V10a3.4 3.4 0 0 1 3.4-3.4H20" />
      <path d="m7 20.4-3-3 3-3" />
      <path d="M20 12.6V14a3.4 3.4 0 0 1-3.4 3.4H4" />
    </>
  ),
  hold: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M9.6 8.6v6.8M14.4 8.6v6.8" />
    </>
  ),
  pingpong: (
    <>
      <path d="M3.6 12h16.8" />
      <path d="m7.4 8-4 4 4 4" />
      <path d="m16.6 8 4 4-4 4" />
    </>
  ),
  "light-table": (
    <>
      <rect x="3.4" y="9" width="13" height="10" rx="1.8" />
      <path d="M8 5.6h9.6a2 2 0 0 1 2 2V15" />
      <path d="M12 3.6v-.8M18.6 4.4l.6-.6M6.4 4.4l-.6-.6" />
    </>
  ),
  swap: (
    <>
      <path d="m4 8 3.4-3.4M4 8h12.4M20 16l-3.4 3.4M20 16H7.6" />
    </>
  ),
  "frame-new": (
    <>
      <rect x="4" y="4" width="13.4" height="13.4" rx="2" />
      <path d="M17 14.6v6M14 17.6h6" />
    </>
  ),
  "frame-copy": (
    <>
      <rect x="3.6" y="3.6" width="11.4" height="11.4" rx="2" />
      <rect x="9" y="9" width="11.4" height="11.4" rx="2" />
    </>
  ),
};

export interface FlipIconProps {
  name: GlyphName;
  size?: number;
  className?: string;
}

export function FlipIcon({ name, size = 22, className }: FlipIconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-glyph={name}
    >
      {GLYPHS[name]}
    </svg>
  );
}
