/**
 * Live preview for the note editor (SPEC §B2.2): the Markdown stays the
 * document; this layer draws it. Markers (`#`, `**`, `[[`) are hidden except
 * on the line the cursor is on. Decorations come from `scanNote`, so what is
 * drawn is what is unit-tested.
 */
import { type Extension, type Range, StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { scanNote } from "../scan";
import { embedWidget, type EmbedCallbacks } from "./embedWidget";

/** Notes bigger than this skip live preview (every edit rescans the text). */
export const LIVE_MAX_CHARS = 400_000;

export interface LiveContext {
  /** True when a [[target]] names a note. */
  isResolved(target: string): boolean;
  embeds: EmbedCallbacks;
}

/** Dispatch to rebuild decorations (the note list or a resolver changed). */
export const refreshLive = StateEffect.define<null>();

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "cm-bullet";
    el.textContent = "•";
    return el;
  }
  eq(): boolean {
    return true;
  }
}

class CheckWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(o: CheckWidget): boolean {
    return o.checked === this.checked;
  }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-task-box";
    box.checked = this.checked;
    box.setAttribute("aria-label", this.checked ? "Done" : "To do");
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(box);
      const cur = view.state.sliceDoc(pos, pos + 3);
      if (cur !== "[ ]" && cur.toLowerCase() !== "[x]") return;
      view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: cur === "[ ]" ? "x" : " " } });
    });
    return box;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

const hide = Decoration.replace({});
const bullet = Decoration.replace({ widget: new BulletWidget() });
const line = (cls: string) => Decoration.line({ class: cls });
const mark = (cls: string, attrs?: Record<string, string>) => Decoration.mark({ class: cls, attributes: attrs });

interface Built {
  deco: DecorationSet;
  atomic: DecorationSet;
}

function activeLineNumbers(state: EditorState): Set<number> {
  const s = new Set<number>();
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number - 1;
    const b = state.doc.lineAt(r.to).number - 1;
    for (let i = a; i <= b; i++) s.add(i);
  }
  return s;
}

export function buildLive(state: EditorState, ctx: LiveContext): Built {
  if (state.doc.length > LIVE_MAX_CHARS) return { deco: Decoration.none, atomic: Decoration.none };
  const marks = scanNote(state.doc.toString());
  const active = activeLineNumbers(state);
  const out: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const ranged = (from: number, to: number, d: Decoration, a: Range<Decoration>[] = out) => {
    if (to > from) a.push(d.range(from, to));
  };

  for (const m of marks) {
    const off = !active.has(m.line);
    switch (m.type) {
      case "heading":
        out.push(line(`cm-h cm-h${m.level}`).range(m.from));
        if (off) ranged(m.markFrom, m.markTo, hide);
        break;
      case "fence":
        out.push(line("cm-fence").range(m.from));
        break;
      case "quote":
        out.push(line("cm-quote").range(m.from));
        ranged(m.from, m.markTo, mark("cm-quote-mark"));
        break;
      case "code":
        ranged(m.from, m.to, mark("cm-icode"));
        break;
      case "emphasis": {
        const cls = m.style === "bold" ? "cm-bold" : m.style === "italic" ? "cm-italic" : "cm-strike";
        ranged(m.from + m.open, m.to - m.close, mark(cls));
        if (off) {
          ranged(m.from, m.from + m.open, hide);
          ranged(m.to - m.close, m.to, hide);
        }
        break;
      }
      case "bullet":
        if (m.ordered) ranged(m.from, m.to, mark("cm-olist"));
        else if (off) {
          ranged(m.from, m.to, bullet);
          ranged(m.from, m.to, bullet, atomic);
        } else ranged(m.from, m.to, mark("cm-ulist"));
        break;
      case "task": {
        const w = Decoration.replace({ widget: new CheckWidget(m.checked) });
        ranged(m.from, m.to, w);
        ranged(m.from, m.to, w, atomic);
        if (m.checked) out.push(line("cm-task-done").range(state.doc.line(m.line + 1).from));
        break;
      }
      case "link": {
        const ok = ctx.isResolved(m.target);
        const tip = ok ? "Click to open (Ctrl or Cmd + click while editing the line)" : "No note with this name yet. Click to make it";
        ranged(m.labelFrom, m.labelTo, mark(ok ? "cm-wikilink" : "cm-wikilink cm-wikilink-missing", {
          "data-target": m.target,
          "data-heading": m.heading,
          "data-tip": tip,
        }));
        if (off) {
          ranged(m.from, m.labelFrom, hide);
          ranged(m.labelTo, m.to, hide);
        }
        break;
      }
      case "tag":
        ranged(m.from, m.to, mark("cm-tag", { "data-tag": m.tag, "data-tip": "Show notes with this tag" }));
        break;
      case "embed":
        ranged(m.from, m.to, mark("cm-embed-src"));
        out.push(Decoration.widget({ widget: embedWidget(m.target, m.alias, false, ctx.embeds), block: true, side: 1 }).range(m.lineEnd));
        break;
      case "image": {
        const external = /^[a-z][a-z0-9+.-]*:/i.test(m.url) && !/^file:/i.test(m.url);
        ranged(m.from, m.to, mark("cm-embed-src"));
        out.push(Decoration.widget({ widget: embedWidget(m.url, m.alt, external, ctx.embeds), block: true, side: 1 }).range(m.lineEnd));
        break;
      }
    }
  }
  return { deco: Decoration.set(out, true), atomic: Decoration.set(atomic, true) };
}

/** The live-preview extension. `ctx` is read at rebuild time, so callers can mutate it. */
export function livePreview(ctx: LiveContext): Extension {
  const field = StateField.define<Built>({
    create: (state) => buildLive(state, ctx),
    update(value, tr) {
      if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(refreshLive))) return buildLive(tr.state, ctx);
      return value;
    },
    provide: (f) => [
      EditorView.decorations.from(f, (v) => v.deco),
      EditorView.atomicRanges.of((view) => view.state.field(f).atomic),
    ],
  });
  return field;
}
