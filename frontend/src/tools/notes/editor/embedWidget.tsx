import { createRoot, type Root } from "react-dom/client";
import { WidgetType } from "@codemirror/view";
import { EmbedCard } from "../EmbedCard";

/** What an embedded card can ask of the editor's host. */
export interface EmbedCallbacks {
  openNote(path: string): void;
}

const roots = new WeakMap<HTMLElement, Root>();

/** A block under the line that holds `![[target]]` (or `![alt](url)`): the file, drawn. */
class EmbedWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly alias: string,
    readonly external: boolean,
    readonly cb: EmbedCallbacks,
  ) {
    super();
  }
  eq(o: EmbedWidget): boolean {
    return o.target === this.target && o.alias === this.alias && o.external === this.external;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("div");
    el.className = "cm-embed-block";
    const root = createRoot(el);
    roots.set(el, root);
    root.render(<EmbedCard target={this.target} alias={this.alias} external={this.external} onOpenNote={(p) => this.cb.openNote(p)} />);
    return el;
  }
  destroy(dom: HTMLElement): void {
    const root = roots.get(dom);
    roots.delete(dom);
    // Never unmount while React or CodeMirror is mid-update.
    if (root) queueMicrotask(() => root.unmount());
  }
  ignoreEvent(): boolean {
    return true;
  }
  get estimatedHeight(): number {
    return 140;
  }
}

export function embedWidget(target: string, alias: string, external: boolean, cb: EmbedCallbacks): WidgetType {
  return new EmbedWidget(target, alias, external, cb);
}
