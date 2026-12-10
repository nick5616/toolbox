/**
 * Foundry's markdown renderer (SPEC §9.1): our own parser (parse.ts) to React nodes.
 * Nothing here ever sets innerHTML: HTML in the source is shown as text, links only open
 * (http, https, mailto) after a confirm, and images are never loaded.
 */
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Browser } from "@wailsio/runtime";
import { Icon } from "@/components";
import { anchorize, type Unit as UnitInfo } from "./anchors";
import type { BlockDiff } from "./blockdiff";
import { parseMarkdown, safeHref, type Block, type Inline, type ListItem } from "./parse";
import { tokenize } from "./tokenize";
import styles from "./md.module.css";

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
  /** Marks added/changed blocks and shows removed ones ("What changed"). */
  diff?: BlockDiff;
}

interface Ctx {
  ids: Map<object, string>;
  units: Map<string, UnitInfo>;
  files: ReadonlySet<string>;
  afterBlock: MarkdownProps["afterBlock"];
  onPin: MarkdownProps["onPin"];
  pinned: ReadonlySet<string> | undefined;
  diff: BlockDiff | undefined;
  removedAfter: Map<string, string[]>;
  askOpen: (href: string) => void;
}

const cx = (...c: Array<string | false | undefined>) => c.filter(Boolean).join(" ");

/** `./a\\b.go:12` -> `a/b.go` */
export function normalizeRepoPath(p: string): string {
  return p
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/:\d+(?::\d+)?$/, "");
}

const CALLOUT_TITLE: Readonly<Record<string, string>> = { NOTE: "Note", RISK: "Risk", DECISION: "Decision", QUESTION: "Question", WARNING: "Warning", TIP: "Tip", IMPORTANT: "Important" };

// ── inline ──

function Inlines({ nodes, ctx }: { nodes: readonly Inline[]; ctx: Ctx }) {
  return (
    <>
      {nodes.map((n, i) => (
        <InlineNode key={i} n={n} ctx={ctx} />
      ))}
    </>
  );
}

function LinkOrText({ href, label, ctx }: { href: string; label: ReactNode; ctx: Ctx }) {
  const safe = safeHref(href);
  if (!safe) {
    return (
      <span className={styles.deadLink} title={href}>
        {label}
      </span>
    );
  }
  return (
    <a
      className={styles.link}
      href={safe}
      title={safe}
      onClick={(e) => {
        e.preventDefault();
        ctx.askOpen(safe);
      }}
    >
      {label}
    </a>
  );
}

function InlineNode({ n, ctx }: { n: Inline; ctx: Ctx }): ReactNode {
  switch (n.t) {
    case "text":
      return n.v;
    case "br":
      return <br />;
    case "code":
      return ctx.files.has(normalizeRepoPath(n.v)) ? (
        <code className={styles.pill} title="In this repo">
          {n.v}
        </code>
      ) : (
        <code className={styles.inlineCode}>{n.v}</code>
      );
    case "em":
      return (
        <em>
          <Inlines nodes={n.c} ctx={ctx} />
        </em>
      );
    case "strong":
      return (
        <strong>
          <Inlines nodes={n.c} ctx={ctx} />
        </strong>
      );
    case "del":
      return (
        <del className={styles.strike}>
          <Inlines nodes={n.c} ctx={ctx} />
        </del>
      );
    case "link":
      return <LinkOrText href={n.href} label={<Inlines nodes={n.c} ctx={ctx} />} ctx={ctx} />;
    case "image":
      return <LinkOrText href={n.href} label={`Image: ${n.alt || n.href}`} ctx={ctx} />;
  }
}

// ── blocks ──

function CodeBlock({ lang, value }: { lang: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const tokens = useMemo(() => tokenize(value, lang), [value, lang]);
  return (
    <div className={styles.codeWrap}>
      <div className={styles.codeHead}>
        <span className={styles.codeLang}>{lang || "text"}</span>
        <button
          type="button"
          className={styles.copy}
          aria-label="Copy code"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(value)
              .then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              })
              .catch(() => undefined);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className={styles.pre}>
        <code>
          {tokens.map((t, i) => (t.k === "plain" ? <Fragment key={i}>{t.v}</Fragment> : <span key={i} className={styles[`tok_${t.k}`]}>{t.v}</span>))}
        </code>
      </pre>
    </div>
  );
}

function PinButton({ anchor, quote, ctx }: { anchor: string; quote: string; ctx: Ctx }) {
  if (!ctx.onPin) return null;
  const onPin = ctx.onPin;
  return (
    <button type="button" className={styles.pin} aria-label="Pin a note to this paragraph" title="Pin a note" data-anchor-pin={anchor} onClick={() => onPin(anchor, quote)}>
      <Icon name="pin" size={12} />
    </button>
  );
}

function Unit({ anchor, tag = "div", ctx, children, nested }: { anchor: string; tag?: "div" | "li"; ctx: Ctx; children: ReactNode; nested?: ReactNode }) {
  const info = ctx.units.get(anchor);
  const status = ctx.diff?.status[anchor];
  const removed = ctx.removedAfter.get(anchor);
  const Tag = tag;
  const was = ctx.diff?.was[anchor];
  return (
    <>
      <Tag
        className={cx(styles.unit, tag === "li" && styles.li)}
        data-anchor={anchor}
        data-pinned={ctx.pinned?.has(anchor) ? "true" : undefined}
        data-diff={status === "added" || status === "changed" ? status : undefined}
        title={status === "changed" && was ? `Was: ${was.slice(0, 200)}` : undefined}
      >
        {info && <PinButton anchor={anchor} quote={info.text.slice(0, 200)} ctx={ctx} />}
        {children}
        {ctx.afterBlock?.(anchor)}
        {nested}
      </Tag>
      {removed?.map((t, i) => (
        <RemovedBlockView key={i} text={t} li={tag === "li"} />
      ))}
    </>
  );
}

function RemovedBlockView({ text, li }: { text: string; li: boolean }) {
  const body = (
    <div className={styles.removed} data-diff="removed">
      <span className={styles.removedTag}>Removed</span> <del>{text.length > 400 ? `${text.slice(0, 400)}…` : text}</del>
    </div>
  );
  return li ? <li className={styles.removedLi}>{body}</li> : body;
}

function ListView({ b, ctx }: { b: Extract<Block, { t: "list" }>; ctx: Ctx }) {
  const Tag = b.ordered ? "ol" : "ul";
  return (
    <Tag className={cx(styles.list, b.items.some((i) => i.checked !== null) && styles.tasks)} start={b.ordered && b.start !== 1 ? b.start : undefined}>
      {b.items.map((it, i) => (
        <ItemView key={i} it={it} ctx={ctx} />
      ))}
    </Tag>
  );
}

function ItemView({ it, ctx }: { it: ListItem; ctx: Ctx }) {
  const anchor = ctx.ids.get(it) ?? "";
  const own = it.c.filter((c) => c.t !== "list");
  const lists = it.c.filter((c) => c.t === "list");
  return (
    <Unit
      anchor={anchor}
      tag="li"
      ctx={ctx}
      nested={lists.map((l, i) => (
        <BlockView key={i} b={l} ctx={ctx} />
      ))}
    >
      {it.checked !== null && <input type="checkbox" className={styles.task} checked={it.checked} readOnly disabled aria-label={it.checked ? "Done" : "Not done"} />}
      {own.map((c, i) => (
        <BlockView key={i} b={c} ctx={ctx} />
      ))}
    </Unit>
  );
}

function BlockView({ b, ctx }: { b: Block; ctx: Ctx }): ReactNode {
  const anchor = ctx.ids.get(b) ?? "";
  const wrap = (node: ReactNode) =>
    ctx.units.has(anchor) ? (
      <Unit anchor={anchor} ctx={ctx}>
        {node}
      </Unit>
    ) : (
      node
    );
  switch (b.t) {
    case "heading": {
      const H = `h${Math.min(6, Math.max(1, b.level))}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      return wrap(
        <H className={styles.heading} data-level={b.level}>
          <Inlines nodes={b.c} ctx={ctx} />
        </H>,
      );
    }
    case "p":
      return wrap(
        <p className={styles.p}>
          <Inlines nodes={b.c} ctx={ctx} />
        </p>,
      );
    case "hr":
      return wrap(<hr className={styles.hr} />);
    case "code":
      return wrap(<CodeBlock lang={b.lang} value={b.v} />);
    case "quote":
      return wrap(
        <blockquote className={styles.quote}>
          {b.c.map((c, i) => (
            <BlockView key={i} b={c} ctx={ctx} />
          ))}
        </blockquote>,
      );
    case "callout":
      return wrap(
        <aside className={styles.callout} data-kind={b.kind} aria-label={CALLOUT_TITLE[b.label] ?? b.label}>
          <div className={styles.calloutHead}>{CALLOUT_TITLE[b.label] ?? b.label}</div>
          {b.c.map((c, i) => (
            <BlockView key={i} b={c} ctx={ctx} />
          ))}
        </aside>,
      );
    case "list":
      return <ListView b={b} ctx={ctx} />;
    case "table":
      return wrap(
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                {b.head.map((h, i) => (
                  <th key={i} style={b.align[i] ? { textAlign: b.align[i] } : undefined}>
                    <Inlines nodes={h} ctx={ctx} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, ci) => (
                    <td key={ci} style={b.align[ci] ? { textAlign: b.align[ci] } : undefined}>
                      <Inlines nodes={c} ctx={ctx} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
  }
}

export function Markdown({ source, files, afterBlock, onPin, pinned, className, diff }: MarkdownProps) {
  const doc = useMemo(() => parseMarkdown(source), [source]);
  const anchored = useMemo(() => anchorize(doc), [doc]);
  const fileSet = useMemo(() => new Set((files ?? []).map(normalizeRepoPath)), [files]);
  const [pending, setPending] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const ctx = useMemo<Ctx>(() => {
    const removedAfter = new Map<string, string[]>();
    for (const r of diff?.removed ?? []) {
      if (r.after) removedAfter.set(r.after, [...(removedAfter.get(r.after) ?? []), r.text]);
    }
    return {
      ids: anchored.ids,
      units: new Map(anchored.units.map((u) => [u.anchor, u])),
      files: fileSet,
      afterBlock,
      onPin,
      pinned,
      diff,
      removedAfter,
      askOpen: (href) => {
        setCopied(false);
        setPending(href);
      },
    };
  }, [anchored, fileSet, afterBlock, onPin, pinned, diff]);

  const leading = diff?.removed.filter((r) => !r.after) ?? [];

  return (
    <div className={cx(styles.md, className)}>
      {leading.map((r, i) => (
        <RemovedBlockView key={`lead-${i}`} text={r.text} li={false} />
      ))}
      {doc.map((b, i) => (
        <BlockView key={i} b={b} ctx={ctx} />
      ))}
      {pending && (
        <div className={styles.confirm} role="alertdialog" aria-label="Open link">
          <span className={styles.confirmText}>
            Open <strong>{pending}</strong> in your browser?
          </span>
          <button
            type="button"
            className={styles.confirmBtn}
            onClick={() => {
              void Browser.OpenURL(pending).catch(() => undefined);
              setPending(null);
            }}
          >
            Open
          </button>
          <button
            type="button"
            className={styles.confirmBtn}
            onClick={() => {
              void navigator.clipboard
                ?.writeText(pending)
                .then(() => setCopied(true))
                .catch(() => undefined);
            }}
          >
            {copied ? "Copied" : "Copy link"}
          </button>
          <button type="button" className={styles.confirmBtn} onClick={() => setPending(null)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
