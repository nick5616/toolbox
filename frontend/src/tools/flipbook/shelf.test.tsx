import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  svc: {} as Record<string, ReturnType<typeof vi.fn>>,
  pickWith: vi.fn(async (..._a: unknown[]): Promise<string[]> => []),
  thumb: vi.fn(async (path: string, _max: number) => `thumb:${path}`),
}));

vi.mock("@/lib/useElementSize", () => ({ useElementSize: () => ({ width: 1400, height: 700 }) }));
vi.mock("@/lib/windows", async (orig) => {
  const real = await orig<typeof import("@/lib/windows")>();
  return { ...real, relayOn: () => () => undefined, relaySend: async () => undefined };
});
vi.mock("@/lib/api", async (orig) => {
  const real = await orig<typeof import("@/lib/api")>();
  return {
    ...real,
    FlipbookService: new Proxy({}, { get: (_t, k: string) => h.svc[k] ?? vi.fn(async () => undefined) }),
    FilesService: { ...real.FilesService, PickWith: (...a: unknown[]) => h.pickWith(...a), ImageThumb: (p: string, m: number) => h.thumb(p, m) },
  };
});

import { JobStatus, type Job } from "@/lib/api";
import { useJobs } from "@/state/jobs";
import { useUI } from "@/state/ui";
import { classify } from "./intake";
import FlipbookView from "./FlipbookView";
import { Shelf, sizeProblem } from "./Shelf";
import { useFlipbook } from "./store";
import { installFakeEngine, makeDoc, setViewport, type FakeEngine } from "./testkit";

const project = (id: string, name: string, items: number) => ({ id, kind: "flipbook", name, thumb: `C:/s/projects/${id}/thumb.jpg`, items, missing: 0, updatedAt: 1_700_000_000_000, flags: [] });

function props(over: Partial<React.ComponentProps<typeof Shelf>> = {}): React.ComponentProps<typeof Shelf> {
  return { onOpen: vi.fn(), onPhotos: vi.fn(), onVideo: vi.fn(), onPackage: vi.fn(), studio: false, onToggleStudio: vi.fn(), compact: false, ...over };
}

let fake: FakeEngine;
beforeEach(() => {
  setViewport(1400, 800);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  fake = installFakeEngine();
  h.svc = {
    Projects: vi.fn(async () => [project("p1", "Bouncing ball", 48), project("p2", "Walk cycle", 12)]),
    Load: vi.fn(async () => ({ ...makeDoc(48), fps: 8 })),
    Create: vi.fn(async () => "p-new"),
    Stamps: vi.fn(async () => []),
    Inks: vi.fn(async () => ({})),
  };
  h.pickWith.mockReset().mockResolvedValue([]);
  h.thumb.mockClear();
});
afterEach(() => {
  fake.restore();
  useFlipbook.getState().close();
  useUI.setState({ handoff: null });
});

describe("the shelf", () => {
  it("shows each flipbook as a card with its frame count, length and when it changed", async () => {
    render(<Shelf {...props()} />);
    const cards = await screen.findAllByTestId("flipbook-card");
    expect(cards).toHaveLength(2);
    expect(within(cards[0] as HTMLElement).getByText("Bouncing ball")).toBeTruthy();
    // 48 frames at 8 fps is 6.0 s (the length arrives with the document)
    await waitFor(() => expect(within(cards[0] as HTMLElement).getByText(/48 frames · 6\.0 s/)).toBeTruthy());
    expect(cards[0]?.getAttribute("aria-label")).toMatch(/^Bouncing ball, 48 frames/);
  });

  it("opens a flipbook from its card", async () => {
    const p = props();
    render(<Shelf {...p} />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Walk cycle" }));
    expect(p.onOpen).toHaveBeenCalledWith("p2", "Walk cycle");
  });

  it("plays the card from its reel sprite on hover", async () => {
    render(<Shelf {...props()} />);
    const card = (await screen.findAllByTestId("flipbook-card"))[0] as HTMLElement;
    expect(within(card).queryByTestId("card-sprite")).toBeNull();
    fireEvent.mouseEnter(card);
    const sprite = await within(card).findByTestId("card-sprite");
    expect(sprite.style.backgroundImage).toContain("reel.jpg");
    expect(h.thumb).toHaveBeenCalledWith("C:/s/projects/p1/reel.jpg", 2560);
    fireEvent.mouseLeave(card);
    expect(within(card).queryByTestId("card-sprite")).toBeNull();
  });

  it("never plays under reduced motion, and doesn't even fetch the sprite", async () => {
    setViewport(1400, 800, true);
    render(<Shelf {...props()} />);
    const card = (await screen.findAllByTestId("flipbook-card"))[0] as HTMLElement;
    fireEvent.mouseEnter(card);
    await act(async () => undefined);
    expect(within(card).queryByTestId("card-sprite")).toBeNull();
    expect(h.thumb.mock.calls.some((c) => String(c[0]).endsWith("reel.jpg"))).toBe(false);
  });

  it("has a menu with Rename, Duplicate, Export and Delete, and Delete asks first", async () => {
    const p = props();
    h.svc.Delete = vi.fn(async () => undefined);
    render(<Shelf {...p} />);
    await userEvent.click((await screen.findAllByRole("button", { name: /^Actions for Bouncing ball/ }))[0] as HTMLElement);
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem").map((i) => i.textContent);
    expect(items).toEqual(["Rename…", "Duplicate", "Export…", "Delete…"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    expect(h.svc.Delete).not.toHaveBeenCalled(); // it confirms first
    await userEvent.click(screen.getByRole("button", { name: "Delete flipbook" }));
    await waitFor(() => expect(h.svc.Delete).toHaveBeenCalledWith("p1"));
  });

  it("Export from a card opens the flipbook with the Export sheet", async () => {
    const p = props();
    render(<Shelf {...p} />);
    await userEvent.click((await screen.findAllByRole("button", { name: /^Actions for Walk cycle/ }))[0] as HTMLElement);
    await userEvent.click(screen.getByRole("menuitem", { name: "Export…" }));
    expect(p.onOpen).toHaveBeenCalledWith("p2", "Walk cycle", { export: true });
  });

  it("shows the tagline only when there are no flipbooks", async () => {
    h.svc.Projects = vi.fn(async () => []);
    render(<Shelf {...props()} />);
    expect(await screen.findByText(/Draw frame by frame/)).toBeTruthy();
  });
});

describe("start tiles", () => {
  it("lists the five ways to start", async () => {
    render(<Shelf {...props()} />);
    const tiles = within(screen.getByRole("list", { name: "Ways to start" }));
    for (const name of ["New flipbook", "Shoot stop-motion", "From photos…", "From a video…", "Open a .flipbook file…"]) expect(tiles.getByText(name)).toBeTruthy();
    expect(tiles.getAllByRole("button", { name: /From Library/ })).toHaveLength(2);
  });

  it("New flipbook makes a Pocket, 8 fps, Cream flipbook by default", async () => {
    const p = props();
    render(<Shelf {...p} />);
    await userEvent.click(screen.getByRole("button", { name: /^New flipbook/ }));
    expect(within(screen.getByRole("dialog", { name: "New flipbook" })).getByRole("radio", { name: /Pocket 320×240/ }).getAttribute("aria-checked")).toBe("true");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(p.onOpen).toHaveBeenCalledWith("p-new", "Untitled flipbook"));
    expect(h.svc.Create).toHaveBeenCalledWith("Untitled flipbook", "pocket", 0, 0, 8, "#f6f1e3");
  });

  it("a custom size must be even and inside the limits", async () => {
    expect(sizeProblem(320, 240)).toBe("");
    expect(sizeProblem(321, 240)).toMatch(/even/);
    expect(sizeProblem(32, 240)).toMatch(/64 to 1920/);
    expect(sizeProblem(1920, 1920)).toMatch(/2 073 600/);
    render(<Shelf {...props()} />);
    await userEvent.click(screen.getByRole("button", { name: /^New flipbook/ }));
    await userEvent.click(screen.getByRole("radio", { name: /Custom/ }));
    fireEvent.change(screen.getByLabelText("Width"), { target: { value: "333" } });
    expect(screen.getByRole("alert").textContent).toMatch(/even/);
    expect(screen.getByRole("button", { name: "Create" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("Shoot stop-motion makes an HD flipbook and opens it into the camera", async () => {
    const p = props();
    render(<Shelf {...p} />);
    await userEvent.click(screen.getByRole("button", { name: /^Shoot stop-motion/ }));
    await waitFor(() => expect(p.onOpen).toHaveBeenCalledWith("p-new", "Stop-motion", { shoot: true }));
    expect(h.svc.Create).toHaveBeenCalledWith("Stop-motion", "hd", 0, 0, 12, "#f6f1e3");
  });

  it("From photos, From a video and Open a .flipbook file hand what you pick on", async () => {
    const p = props();
    render(<Shelf {...p} />);
    h.pickWith.mockResolvedValueOnce(["a.jpg", "b.jpg"]);
    await userEvent.click(screen.getByRole("button", { name: /^From photos/ }));
    await waitFor(() => expect(p.onPhotos).toHaveBeenCalledWith(["a.jpg", "b.jpg"]));
    h.pickWith.mockResolvedValueOnce(["clip.mp4"]);
    await userEvent.click(screen.getByRole("button", { name: /^From a video/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Make flipbook" }));
    expect(p.onVideo).toHaveBeenCalledWith({ path: "clip.mp4", startMs: 0, endMs: 0, every: 1, as: "photo" });
    h.pickWith.mockResolvedValueOnce(["toy.flipbook"]);
    await userEvent.click(screen.getByRole("button", { name: /^Open a \.flipbook file/ }));
    await waitFor(() => expect(p.onPackage).toHaveBeenCalledWith("toy.flipbook"));
  });

  it("the whole shelf is a drop zone and Recent exports use restyled result rows", () => {
    render(<Shelf {...props()} />);
    expect(screen.getByTestId("flipbook-shelf").hasAttribute("data-file-drop-target")).toBe(true);
    expect(screen.getByTestId("recent-exports")).toBeTruthy();
  });
});

describe("drop routing", () => {
  it("tells pictures, videos and flipbook files apart", () => {
    expect(classify(["a.PNG", "b.heic", "c.mov", "d.flipbook", "e.txt", "f.JPG"])).toEqual({
      images: ["a.PNG", "b.heic", "f.JPG"],
      videos: ["c.mov"],
      packages: ["d.flipbook"],
      other: ["e.txt"],
    });
  });

  const done = (id: string): Job => ({ id, moduleId: "flipbook", title: "x", status: JobStatus.JobDone, inputs: [], outputs: [], progress: 1, message: "" }) as unknown as Job;

  it("dropped pictures start From photos: a new flipbook, one frame per photo, the blank first frame gone", async () => {
    h.svc.ImportPhotos = vi.fn(async () => done("j1"));
    h.svc.ImportResult = vi.fn(async () => ({ frames: [{ photoId: "photo001", source: "a.jpg", takenMs: 0 }, { photoId: "photo002", source: "b.jpg", takenMs: 0 }], skipped: [] }));
    h.svc.Load = vi.fn(async () => makeDoc(1));
    useJobs.getState().upsert(done("j1"));
    render(<FlipbookView moduleId="flipbook" />);
    act(() => useUI.getState().handOff({ moduleId: "flipbook", inputs: ["a.jpg", "b.jpg"] }));
    await waitFor(() => expect(useFlipbook.getState().id).toBe("p-new"), { timeout: 4000 });
    await waitFor(() => expect(useFlipbook.getState().doc?.frames.map((f) => f.photo)).toEqual(["photo001", "photo002"]));
    expect(h.svc.ImportPhotos).toHaveBeenCalledWith("p-new", ["a.jpg", "b.jpg"], expect.objectContaining({ as: "photo", fit: "cover" }));
  });

  it("a dropped video opens From a video, and a .flipbook file imports", async () => {
    render(<FlipbookView moduleId="flipbook" />);
    act(() => useUI.getState().handOff({ moduleId: "flipbook", inputs: ["clip.mp4"] }));
    expect(await screen.findByRole("dialog", { name: "From a video" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    h.svc.ImportPackage = vi.fn(async () => done("j2"));
    h.svc.ImportResult = vi.fn(async () => ({ frames: [], skipped: [], project: "p9" }));
    h.svc.Load = vi.fn(async () => makeDoc(2));
    useJobs.getState().upsert(done("j2"));
    act(() => useUI.getState().handOff({ moduleId: "flipbook", inputs: ["toy.flipbook"] }));
    await waitFor(() => expect(useFlipbook.getState().id).toBe("p9"), { timeout: 4000 });
    expect(h.svc.ImportPackage).toHaveBeenCalledWith("toy.flipbook");
  });

  it("a hand-off carrying a project opens that flipbook", async () => {
    h.svc.Load = vi.fn(async () => makeDoc(2));
    render(<FlipbookView moduleId="flipbook" />);
    await screen.findByTestId("flipbook-shelf");
    act(() => useUI.getState().handOff({ moduleId: "flipbook", inputs: [], project: { id: "p7" } }));
    await waitFor(() => expect(useFlipbook.getState().id).toBe("p7"));
    expect(h.svc.Load).toHaveBeenCalledWith("p7");
    expect(await screen.findByTestId("flipbook-studio")).toBeTruthy();
  });

  it("pictures sent to an open flipbook ask before adding frames", async () => {
    h.svc.Load = vi.fn(async () => makeDoc(2));
    render(<FlipbookView moduleId="flipbook" />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Bouncing ball" }));
    await screen.findByTestId("flipbook-studio");
    act(() => useUI.getState().handOff({ moduleId: "flipbook", inputs: ["a.jpg", "b.jpg", "c.jpg"] }));
    expect(await screen.findByRole("dialog", { name: "Add 3 photos as frames?" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useFlipbook.getState().doc?.frames).toHaveLength(2);
  });
});
