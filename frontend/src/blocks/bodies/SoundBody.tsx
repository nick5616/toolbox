import * as React from "react";
import { drawBody, type DrawOptions } from "./draw";
import type { BodyTheme } from "./colour";
import { describeBody, type BodyData } from "./model";
import "./bodies.css";

export interface SoundBodyProps {
  /** null: not prepared yet (or preparing). */
  body: BodyData | null;
  name: string;
  /** Side in CSS px. */
  size?: number;
  /** Default: the app's theme. Set it on a tool that has its own ground. */
  theme?: BodyTheme;
  playing?: boolean;
  /** 0..1 of the file. */
  position?: number;
  level?: number;
  muted?: boolean;
  missing?: boolean;
  /** 0..1 while being prepared. */
  progress?: number;
  selected?: boolean;
  /** Hover or focus: play the best second quietly. */
  onPreview?: (fromMs: number) => void;
  onPreviewEnd?: () => void;
  onClick?: (e: React.MouseEvent | React.KeyboardEvent) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  className?: string;
}

/** Wait this long before a hover plays, so sweeping the pointer across a shelf stays quiet. */
export const PREVIEW_DELAY_MS = 140;

const appTheme = (): BodyTheme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

function subscribeTheme(change: () => void) {
  const o = new MutationObserver(change);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => o.disconnect();
}

export function BodyCanvas({ body, size, ...opts }: { body: BodyData | null } & DrawOptions) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  const { theme, playing, position, level, muted, missing, progress } = opts;
  React.useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const px = Math.round(size * dpr);
    if (canvas.width !== px) canvas.width = canvas.height = px;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    drawBody(ctx, body, { size, theme, playing, position, level, muted, missing, progress });
  }, [body, size, theme, playing, position, level, muted, missing, progress]);
  return <canvas ref={ref} style={{ width: size, height: size }} aria-hidden="true" />;
}

export function SoundBody({ body, name, size = 96, theme, onPreview, onPreviewEnd, onClick, onKeyDown, className, selected, ...state }: SoundBodyProps) {
  const app = React.useSyncExternalStore(subscribeTheme, appTheme);
  const timer = React.useRef<number | undefined>(undefined);
  const sounding = React.useRef(false);
  const end = React.useRef(onPreviewEnd);
  end.current = onPreviewEnd;

  const stop = React.useCallback(() => {
    window.clearTimeout(timer.current);
    if (sounding.current) {
      sounding.current = false;
      end.current?.();
    }
  }, []);
  React.useEffect(() => stop, [stop]);

  const start = () => {
    if (!onPreview || !body || state.missing || state.muted || state.playing) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      sounding.current = true;
      onPreview(body.bestMs);
    }, PREVIEW_DELAY_MS);
  };

  const status = state.missing
    ? "File missing"
    : state.progress !== undefined && state.progress < 1
      ? `Preparing, ${Math.round(state.progress * 100)}%`
      : !body
        ? "Not listened to yet"
        : describeBody(body);
  const label = [name, status, state.playing ? "playing" : "", state.muted ? "muted" : ""].filter(Boolean).join(". ");

  return (
    <div
      className={["sound-body", className].filter(Boolean).join(" ")}
      role={onClick ? "button" : "img"}
      tabIndex={0}
      aria-label={label}
      aria-pressed={onClick && selected !== undefined ? selected : undefined}
      data-selected={selected || undefined}
      title={`${name}\n${status}`}
      style={{ width: size, height: size }}
      onPointerEnter={start}
      onPointerLeave={stop}
      onFocus={start}
      onBlur={stop}
      onClick={onClick}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (onClick && !e.defaultPrevented && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onClick(e);
        }
        if (e.key === "Escape") stop();
      }}
    >
      <BodyCanvas body={body} size={size} theme={theme ?? app} {...state} />
    </div>
  );
}
