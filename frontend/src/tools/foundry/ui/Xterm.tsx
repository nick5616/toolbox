/**
 * xterm.js in a box (SPEC §9.3). The library is heavy, so it is loaded with a
 * dynamic import() the first time a terminal mounts and never from a startup
 * chunk; only `import type` appears at the top of this file.
 */
import { useEffect, useRef } from "react";
import type { ITheme, Terminal } from "@xterm/xterm";
import styles from "./Xterm.module.css";

export interface XtermHandle {
  write: (data: Uint8Array | string) => void;
  /** Clears the screen and scrollback. */
  reset: () => void;
  focus: () => void;
  scrollToBottom: () => void;
  getSelection: () => string;
  /** The whole buffer as text. */
  getText: () => string;
  size: () => { cols: number; rows: number };
}

export interface XtermProps {
  /** Called once, when the terminal exists. */
  onReady: (handle: XtermHandle) => void;
  /** Keys typed (UTF-8 string); never called when `readOnly`. */
  onData?: (data: string) => void;
  onResize?: (size: { cols: number; rows: number }) => void;
  /** The view follows the end of the output (false once the user scrolls up). */
  onFollowChange?: (following: boolean) => void;
  readOnly?: boolean;
  label: string;
  className?: string;
}

const SCROLLBACK = 10_000;

function cssVar(el: HTMLElement, name: string, fallback: string): string {
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  return v || fallback;
}

/** The terminal's colours from the Obelisk tokens: the ANSI colours are the lights. */
export function buildTheme(el: HTMLElement): ITheme {
  const v = (n: string, f: string) => cssVar(el, n, f);
  return {
    background: v("--fd-inset", "#080a12"),
    foreground: v("--fd-text", "#e8ecf8"),
    cursor: v("--fd-ichor", "#3ff6ff"),
    cursorAccent: v("--fd-inset", "#080a12"),
    selectionBackground: v("--fd-aether-glow", "rgba(168,107,255,0.35)"),
    black: v("--fd-text-faint", "#6d7390"),
    red: v("--fd-ember", "#ff5f7e"),
    green: v("--fd-verdigris", "#4fffb0"),
    yellow: v("--fd-sunstone", "#ffcf5a"),
    blue: v("--fd-aether", "#a86bff"),
    magenta: v("--fd-aether-ink", "#c59bff"),
    cyan: v("--fd-ichor", "#3ff6ff"),
    white: v("--fd-text-dim", "#a7aec6"),
    brightBlack: v("--fd-text-dim", "#a7aec6"),
    brightRed: v("--fd-ember-ink", "#ff96aa"),
    brightGreen: v("--fd-verdigris-ink", "#8dffcb"),
    brightYellow: v("--fd-sunstone-ink", "#ffe08f"),
    brightBlue: v("--fd-aether-ink", "#c59bff"),
    brightMagenta: v("--fd-pearl-ink", "#e3eeff"),
    brightCyan: v("--fd-ichor-ink", "#7ff9ff"),
    brightWhite: v("--fd-text", "#e8ecf8"),
  };
}

export function Xterm({ onReady, onData, onResize, onFollowChange, readOnly = false, label, className }: XtermProps) {
  const host = useRef<HTMLDivElement>(null);
  // Callbacks change every render; the terminal is created once.
  const cb = useRef({ onReady, onData, onResize, onFollowChange });
  cb.current = { onReady, onData, onResize, onFollowChange };

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let term: Terminal | null = null;
    let ro: ResizeObserver | null = null;
    let mq: MediaQueryList | null = null;
    let mo: MutationObserver | null = null;
    let raf = 0;
    let retheme: (() => void) | null = null;
    let fitNow: () => void = () => {};

    void (async () => {
      const [{ Terminal: Term }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        import("@xterm/xterm/css/xterm.css"),
      ]);
      if (disposed) return;
      const t = new Term({
        scrollback: SCROLLBACK,
        disableStdin: readOnly,
        cursorBlink: !readOnly,
        cursorStyle: "bar",
        fontFamily: cssVar(el, "--font-mono", "monospace"),
        fontSize: 12.5,
        lineHeight: 1.25,
        allowProposedApi: true,
        convertEol: false,
        theme: buildTheme(el),
      });
      const fit = new FitAddon();
      t.loadAddon(fit);
      t.open(el);
      term = t;

      fitNow = () => {
        if (disposed || el.clientWidth < 8 || el.clientHeight < 8) return;
        try {
          fit.fit();
        } catch {
          /* not laid out yet */
        }
      };
      fitNow();

      const atBottom = () => t.buffer.active.viewportY >= t.buffer.active.baseY;
      let following = true;
      const reportFollow = () => {
        const now = atBottom();
        if (now !== following) {
          following = now;
          cb.current.onFollowChange?.(now);
        }
      };
      t.onScroll(reportFollow);
      t.onWriteParsed(reportFollow);
      t.onResize((s) => cb.current.onResize?.({ cols: s.cols, rows: s.rows }));
      if (!readOnly) t.onData((d) => cb.current.onData?.(d));

      if (typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(() => {
          cancelAnimationFrame(raf);
          raf = requestAnimationFrame(fitNow);
        });
        ro.observe(el);
      }

      retheme = () => {
        if (!disposed) t.options.theme = buildTheme(el);
      };
      mq = window.matchMedia?.("(prefers-color-scheme: dark)") ?? null;
      mq?.addEventListener("change", retheme);
      mo = new MutationObserver(retheme);
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

      cb.current.onReady({
        write: (d) => t.write(d),
        reset: () => {
          t.reset();
          t.clear();
        },
        focus: () => t.focus(),
        scrollToBottom: () => t.scrollToBottom(),
        getSelection: () => t.getSelection(),
        getText: () => {
          const buf = t.buffer.active;
          const out: string[] = [];
          for (let i = 0; i < buf.length; i++) out.push(buf.getLine(i)?.translateToString(true) ?? "");
          while (out.length && out[out.length - 1] === "") out.pop();
          return out.join("\n");
        },
        size: () => ({ cols: t.cols, rows: t.rows }),
      });
      cb.current.onResize?.({ cols: t.cols, rows: t.rows });
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      mo?.disconnect();
      if (mq && retheme) mq.removeEventListener("change", retheme);
      term?.dispose();
      term = null;
    };
  }, [readOnly]);

  return <div ref={host} className={`${styles.host} ${className ?? ""}`} role="group" aria-label={label} data-readonly={readOnly || undefined} />;
}
