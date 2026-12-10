import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const openURL = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@wailsio/runtime", async (orig) => {
  const actual = await orig<typeof import("@wailsio/runtime")>();
  return { ...actual, Browser: { ...actual.Browser, OpenURL: openURL } };
});

import { diffMarkdown } from "./blockdiff";
import { Markdown } from "./Markdown";

afterEach(() => {
  cleanup();
  openURL.mockClear();
});

describe("Markdown", () => {
  it("shows HTML as text and never creates elements from it", () => {
    const { container } = render(<Markdown source={'<script>window.__x=1</script>\n\n<img src=x onerror="window.__x=2">\n\n`<b>x</b>`'} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toContain("<script>window.__x=1</script>");
    expect(container.textContent).toContain('<img src=x onerror="window.__x=2">');
    expect((window as unknown as { __x?: number }).__x).toBeUndefined();
  });

  it("never loads images and never renders unsafe links as anchors", () => {
    const { container } = render(<Markdown source={"![pic](https://e.com/p.png) [bad](javascript:alert(1)) [ok](https://e.com)"} />);
    expect(container.querySelector("img")).toBeNull();
    const anchors = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(anchors).toEqual(["https://e.com/p.png", "https://e.com"]);
    expect(container.textContent).toContain("Image: pic");
    expect(container.textContent).toContain("bad");
  });

  it("opens a link only after a confirm", async () => {
    const user = userEvent.setup();
    render(<Markdown source="[docs](https://example.com/x)" />);
    const link = screen.getByRole("link", { name: "docs" });
    expect(link.getAttribute("title")).toBe("https://example.com/x");
    await user.click(link);
    expect(openURL).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Open" }));
    expect(openURL).toHaveBeenCalledWith("https://example.com/x");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("cancelling the confirm opens nothing", async () => {
    const user = userEvent.setup();
    render(<Markdown source="[docs](https://example.com/x)" />);
    await user.click(screen.getByRole("link", { name: "docs" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(openURL).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("turns inline code that is a repo path into a file pill", () => {
    render(<Markdown source={"Edit `src/app.ts` and `./core/x.go:12` but not `other.txt`."} files={["src/app.ts", "core/x.go"]} />);
    expect(screen.getByText("src/app.ts").getAttribute("title")).toBe("In this repo");
    expect(screen.getByText("./core/x.go:12").getAttribute("title")).toBe("In this repo");
    expect(screen.getByText("other.txt").getAttribute("title")).toBeNull();
  });

  it("renders callouts with their kind", () => {
    const { container } = render(<Markdown source={"> [!RISK]\n> Data loss.\n\n> [!QUESTION]\n> Which?\n\n> [!TIP]\n> Try"} />);
    const kinds = [...container.querySelectorAll("aside")].map((a) => a.getAttribute("data-kind"));
    expect(kinds).toEqual(["risk", "question", "note"]);
    expect(screen.getByText("Tip")).toBeTruthy();
  });

  it("renders tables with alignment, tasks and code blocks with a copy button", () => {
    const { container } = render(<Markdown source={"| a | b |\n|:-:|--:|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo\n\n```ts\nconst a = 1;\n```"} />);
    const ths = [...container.querySelectorAll("th")].map((t) => (t as HTMLElement).style.textAlign);
    expect(ths).toEqual(["center", "right"]);
    expect(container.querySelectorAll('input[type="checkbox"]').length).toBe(2);
    expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy();
    expect(container.querySelector("pre")?.textContent).toBe("const a = 1;");
  });

  it("offers a pin per block only when onPin is given", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Markdown source={"## Design\n\nOne.\n\n- a\n- b"} />);
    expect(screen.queryAllByRole("button", { name: "Pin a note to this paragraph" })).toHaveLength(0);
    const onPin = vi.fn();
    rerender(<Markdown source={"## Design\n\nOne.\n\n- a\n- b"} onPin={onPin} />);
    const pins = screen.getAllByRole("button", { name: "Pin a note to this paragraph" });
    expect(pins).toHaveLength(4); // heading, paragraph, two items
    await user.click(pins[1]!);
    expect(onPin).toHaveBeenCalledWith("h2:design/p:1", "One.");
  });

  it("renders afterBlock content and highlights pinned anchors", () => {
    const { container } = render(
      <Markdown
        source={"## Design\n\nOne."}
        pinned={new Set(["h2:design/p:1"])}
        afterBlock={(a) => (a === "h2:design/p:1" ? <div data-testid="note">a note</div> : null)}
      />,
    );
    expect(screen.getByTestId("note").textContent).toBe("a note");
    expect(container.querySelector('[data-anchor="h2:design/p:1"]')?.getAttribute("data-pinned")).toBe("true");
    expect(container.querySelector('[data-anchor="h2:design"]')?.getAttribute("data-pinned")).toBeNull();
  });

  it("marks added, changed and removed blocks from a diff", () => {
    const prev = "## Goal\n\nShip it.\n\nOld line.";
    const next = "## Goal\n\nShip it fast.\n\nNew line.";
    const { container } = render(<Markdown source={next} diff={diffMarkdown(prev, next)} />);
    expect(container.querySelector('[data-anchor="h2:goal/p:1"]')?.getAttribute("data-diff")).toBe("changed");
    expect(container.querySelector('[data-anchor="h2:goal/p:2"]')?.getAttribute("data-diff")).toBe("changed");
    const d2 = diffMarkdown("a", "a\n\nb");
    cleanup();
    const r2 = render(<Markdown source={"a\n\nb"} diff={d2} />);
    expect(r2.container.querySelector('[data-anchor="p:2"]')?.getAttribute("data-diff")).toBe("added");
    cleanup();
    const r3 = render(<Markdown source={"a"} diff={diffMarkdown("a\n\ngone", "a")} />);
    expect(r3.container.querySelector('[data-diff="removed"]')?.textContent).toContain("gone");
  });

  it("copes with empty input", () => {
    const { container } = render(<Markdown source="" />);
    expect(container.textContent).toBe("");
  });
});
