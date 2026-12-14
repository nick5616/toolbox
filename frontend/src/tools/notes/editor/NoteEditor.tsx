import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { Annotation, Compartment, EditorState, type Extension } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder } from "@codemirror/view";
import { NotesService, type NoteRow } from "@/lib/api";
import { noteCompletions } from "./complete";
import { livePreview, refreshLive, type LiveContext } from "./live";
import { noteTheme } from "./theme";

/** Marks a transaction that came from outside (a reload), so it isn't counted as typing. */
const External = Annotation.define<boolean>();

export interface NoteEditorHandle {
  getText(): string;
  focus(): void;
  /** Scrolls to (and puts the cursor on) the first heading with this text. */
  scrollToHeading(heading: string): void;
  /** Inserts text at the cursor (or the end). */
  insert(text: string): void;
}

export interface NoteEditorProps {
  /** A new key loads `text` into a fresh editor state (a different note). */
  docKey: string;
  text: string;
  /** Same key, new revision: the text is replaced in place (reloaded from disk). */
  revision: number;
  /** Bumped when the note list changed, so links are redrawn resolved or missing. */
  linksVersion: number;
  resolveLink: (target: string) => NoteRow | undefined;
  rows: () => readonly NoteRow[];
  onDirty: () => void;
  onSaveNow: () => void;
  onBlur: () => void;
  onOpenLink: (target: string, heading: string) => void;
  onOpenNote: (path: string) => void;
  onTag: (tag: string) => void;
  handleRef?: Ref<NoteEditorHandle>;
  /** Leaves editing off (a conflict is being resolved). */
  readOnly?: boolean;
}

/** The CodeMirror 6 note editor; loaded lazily so the other tools never pay for it. */
export default function NoteEditor(props: NoteEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const p = useRef(props);
  p.current = props;
  const loaded = useRef<{ key: string; revision: number } | null>(null);
  const build = useRef<(() => Extension[]) | null>(null);
  const editable = useRef(new Compartment());

  useImperativeHandle(
    props.handleRef,
    (): NoteEditorHandle => ({
      getText: () => viewRef.current?.state.doc.toString() ?? "",
      focus: () => viewRef.current?.focus(),
      scrollToHeading: (heading) => {
        const v = viewRef.current;
        if (!v) return;
        const want = heading.trim().toLowerCase();
        for (let i = 1; i <= v.state.doc.lines; i++) {
          const line = v.state.doc.line(i);
          const m = /^ {0,3}#{1,6}[ \t]+(.*?)[ \t#]*$/.exec(line.text);
          if (m && m[1]!.trim().toLowerCase() === want) {
            v.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 24 }) });
            return;
          }
        }
      },
      insert: (text) => {
        const v = viewRef.current;
        if (!v) return;
        const at = v.state.selection.main.head;
        v.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length } });
        v.focus();
      },
    }),
    [],
  );

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    const ctx: LiveContext = {
      isResolved: (t) => p.current.resolveLink(t) !== undefined,
      embeds: { openNote: (path) => p.current.onOpenNote(path) },
    };
    const extensions = (): Extension[] => [
      history(),
      drawSelection(),
      closeBrackets(),
      EditorView.lineWrapping,
      markdown({ base: markdownLanguage }),
      livePreview(ctx),
      autocompletion({
        override: [
          noteCompletions({
            search: (q) => NotesService.SearchTitles(q, 20).then((r) => r ?? []),
            headings: (path) => NotesService.Headings(path).then((r) => r ?? []),
            tags: () => NotesService.Tags().then((r) => r ?? []),
            resolve: (t) => p.current.resolveLink(t),
            rows: () => p.current.rows(),
          }),
        ],
        icons: false,
      }),
      keymap.of([
        { key: "Mod-s", preventDefault: true, run: () => (p.current.onSaveNow(), true) },
        ...closeBracketsKeymap,
        ...completionKeymap,
        ...historyKeymap,
        ...defaultKeymap,
      ]),
      placeholder("Start writing. Type [[ to link a note, #tag to tag it."),
      EditorView.contentAttributes.of({ "aria-label": "Note text", spellcheck: "true" }),
      editable.current.of(EditorView.editable.of(!p.current.readOnly)),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((t) => t.annotation(External))) p.current.onDirty();
      }),
      EditorView.domEventHandlers({
        blur: () => {
          p.current.onBlur();
          return false;
        },
        mousedown: (e, view) => {
          if (e.button !== 0 || !(e.target instanceof HTMLElement)) return false;
          const el = e.target.closest<HTMLElement>(".cm-wikilink, .cm-tag");
          if (!el) return false;
          const line = view.state.doc.lineAt(view.posAtDOM(el)).number;
          const editing = view.state.selection.ranges.some((r) => view.state.doc.lineAt(r.head).number === line);
          if (editing && !(e.ctrlKey || e.metaKey)) return false;
          e.preventDefault();
          if (el.classList.contains("cm-tag")) p.current.onTag(el.dataset.tag ?? "");
          else p.current.onOpenLink(el.dataset.target ?? "", el.dataset.heading ?? "");
          return true;
        },
      }),
      noteTheme,
    ];
    build.current = extensions;
    const view = new EditorView({ parent, state: EditorState.create({ doc: p.current.text, extensions: extensions() }) });
    viewRef.current = view;
    loaded.current = { key: p.current.docKey, revision: p.current.revision };
    return () => {
      view.destroy();
      viewRef.current = null;
      loaded.current = null;
    };
  }, []);

  // Another note, or the same note reloaded from disk.
  useEffect(() => {
    const view = viewRef.current;
    const cur = loaded.current;
    if (!view || !cur) return;
    if (cur.key === props.docKey && cur.revision === props.revision) return;
    if (cur.key !== props.docKey) {
      // Same extensions, fresh document and undo history.
      view.setState(EditorState.create({ doc: props.text, extensions: build.current?.() ?? [] }));
      view.scrollDOM.scrollTop = 0;
    } else {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: props.text },
        annotations: [External.of(true)],
      });
    }
    loaded.current = { key: props.docKey, revision: props.revision };
  }, [props.docKey, props.revision, props.text]);

  // Links changed resolved-ness: redraw.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: refreshLive.of(null) });
  }, [props.linksVersion]);

  // Read-only while a conflict is open.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: editable.current.reconfigure(EditorView.editable.of(!props.readOnly)) });
  }, [props.readOnly]);

  return <div ref={host} style={{ height: "100%" }} />;
}
