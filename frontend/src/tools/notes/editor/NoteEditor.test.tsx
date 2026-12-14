import { act, render } from "@testing-library/react";
import { createRef } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { NoteRow } from "@/lib/api";
import NoteEditor, { type NoteEditorHandle, type NoteEditorProps } from "./NoteEditor";

// jsdom has no layout; CodeMirror measures with these.
beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) } as DOMRect;
  Range.prototype.getBoundingClientRect = () => rect;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
  Element.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
});

const row = { path: "Filter.md", title: "Filter", mtime: 1, size: 1, daily: "", tags: [] } as NoteRow;

function props(over: Partial<NoteEditorProps> = {}): NoteEditorProps {
  return {
    docKey: "a.md", text: "# Hello\n\nSee [[Filter]] and [[Nope]] #tag\n", revision: 1, linksVersion: 0,
    resolveLink: (t) => (t.toLowerCase() === "filter" ? row : undefined), rows: () => [row],
    onDirty: vi.fn(), onSaveNow: vi.fn(), onBlur: vi.fn(), onOpenLink: vi.fn(), onOpenNote: vi.fn(), onTag: vi.fn(),
    ...over,
  };
}

describe("NoteEditor", () => {
  it("draws the note with its links resolved or missing, and loads another note", () => {
    const handle = createRef<NoteEditorHandle>();
    const { container, rerender } = render(<NoteEditor {...props({ handleRef: handle })} />);
    const text = () => container.querySelector(".cm-content")?.textContent ?? "";
    expect(text()).toContain("Hello");
    expect(container.querySelectorAll(".cm-wikilink")).toHaveLength(2);
    expect(container.querySelectorAll(".cm-wikilink-missing")).toHaveLength(1);
    expect(container.querySelector(".cm-tag")?.textContent).toBe("#tag");
    expect(handle.current?.getText()).toContain("[[Filter]]");

    rerender(<NoteEditor {...props({ handleRef: handle, docKey: "b.md", text: "second note", revision: 2 })} />);
    expect(handle.current?.getText()).toBe("second note");
    // The same note reloaded from disk replaces the text without calling it typing.
    const onDirty = vi.fn();
    rerender(<NoteEditor {...props({ handleRef: handle, docKey: "b.md", text: "changed outside", revision: 3, onDirty })} />);
    expect(handle.current?.getText()).toBe("changed outside");
    expect(onDirty).not.toHaveBeenCalled();
  });

  it("reports typing, and inserts at the cursor", () => {
    const onDirty = vi.fn();
    const handle = createRef<NoteEditorHandle>();
    render(<NoteEditor {...props({ handleRef: handle, onDirty, text: "ab" })} />);
    act(() => handle.current?.insert("X"));
    expect(onDirty).toHaveBeenCalled();
    expect(handle.current?.getText()).toBe("Xab");
  });
});
