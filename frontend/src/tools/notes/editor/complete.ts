import type { Completion, CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import type { NoteRow, NoteTagCount } from "@/lib/api";
import { linkTextFor, stemOf } from "../resolve";

/** What completion needs from the app (Wails calls in the editor, fakes in tests). */
export interface CompleteApi {
  search(query: string): Promise<NoteRow[]>;
  headings(path: string): Promise<string[]>;
  tags(): Promise<NoteTagCount[]>;
  /** The note a [[target]] names (from the loaded list). */
  resolve(target: string): NoteRow | undefined;
  /** The loaded list, for disambiguating names. */
  rows(): readonly NoteRow[];
}

const WIKI = /!?\[\[([^\]\n]*)$/;
const TAG = /#([\p{L}\p{N}_/-]*)$/u;

/** [[note]], [[note#heading]] and #tag completion. */
export function noteCompletions(api: CompleteApi): CompletionSource {
  let tagCache: { at: number; tags: NoteTagCount[] } | null = null;
  return async (cx: CompletionContext): Promise<CompletionResult | null> => {
    const wiki = cx.matchBefore(WIKI);
    if (wiki) {
      const inner = wiki.text.slice(wiki.text.indexOf("[[") + 2);
      const start = wiki.to - inner.length;
      const closed = cx.state.sliceDoc(cx.pos, cx.pos + 2) === "]]";
      const tail = closed ? "" : "]]";
      const hash = inner.indexOf("#");
      if (hash >= 0) {
        const note = api.resolve(inner.slice(0, hash));
        if (!note) return null;
        const hs = await api.headings(note.path);
        const hFrom = start + hash + 1;
        return { from: hFrom, filter: true, options: hs.map((h): Completion => ({ label: h, apply: h + tail, type: "text" })) };
      }
      if (inner.includes("|")) return null;
      const rows = await api.search(inner);
      const all = api.rows();
      return {
        from: start,
        filter: false,
        options: rows.map((r, i): Completion => ({
          label: r.title === stemOf(r.path) ? r.title : `${r.title}`,
          detail: r.path.replace(/\.md$/i, ""),
          apply: linkTextFor(r, all) + tail,
          type: "text",
          boost: -i,
        })),
      };
    }
    const tag = cx.matchBefore(TAG);
    if (tag && (tag.from === 0 || /\s|[(,;]/.test(cx.state.sliceDoc(tag.from - 1, tag.from)))) {
      // "# heading" is not a tag: a tag has text right after the #.
      if (!cx.explicit && tag.text.length < 2) return null;
      if (!tagCache || Date.now() - tagCache.at > 10_000) tagCache = { at: Date.now(), tags: await api.tags() };
      return {
        from: tag.from + 1,
        validFor: /^[\p{L}\p{N}_/-]*$/u,
        options: tagCache.tags.map((t): Completion => ({ label: t.tag, detail: `${t.count}`, type: "keyword" })),
      };
    }
    return null;
  };
}
