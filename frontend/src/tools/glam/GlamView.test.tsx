import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  FaceState: vi.fn(),
  SaveFaces: vi.fn(),
  SetMood: vi.fn(),
  ModelURLs: vi.fn(),
  Looks: vi.fn(),
  SaveLook: vi.fn(),
  DeleteLook: vi.fn(),
  Enqueue: vi.fn(),
  ExportLookJSON: vi.fn(),
  ImportLooks: vi.fn(),
  ForgetFaces: vi.fn(),
  Stat: vi.fn(),
  PickWith: vi.fn(),
  PickFolder: vi.fn(),
  ImageThumb: vi.fn(),
  URLFor: vi.fn(),
  ModuleState: vi.fn(),
  SetModuleState: vi.fn(),
  InstallFor: vi.fn(),
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    GlamService: {
      FaceState: api.FaceState, SaveFaces: api.SaveFaces, SetMood: api.SetMood, ModelURLs: api.ModelURLs, Looks: api.Looks, SaveLook: api.SaveLook,
      DeleteLook: api.DeleteLook, Enqueue: api.Enqueue, ExportLookJSON: api.ExportLookJSON, ImportLooks: api.ImportLooks, ForgetFaces: api.ForgetFaces,
    },
    FilesService: { Stat: api.Stat, PickWith: api.PickWith, Pick: api.PickWith, PickFolder: api.PickFolder, ImageThumb: api.ImageThumb },
    MediaService: { URLFor: api.URLFor },
    SettingsService: { ModuleState: api.ModuleState, SetModuleState: api.SetModuleState },
    PacksService: { InstallFor: api.InstallFor, Install: vi.fn() },
  };
});

// The engine isn't under test: the canvas shows the effects it was given.
vi.mock("@/viz/edit/EditCanvas", () => ({
  EditCanvas: ({ inputs }: { inputs: { project: { tracks: Array<{ clips: Array<{ effects: string }> }> }; files: { images: Record<string, string> } } | null }) => (
    <div data-testid="edit-canvas" data-effects={inputs?.project.tracks[0]?.clips[0]?.effects ?? ""} data-parts={Object.keys(inputs?.files.images ?? {}).join(",")} />
  ),
}));

vi.mock("@/glam/compile", () => ({
  compileGlam: (look: { name: string }, amount: number, faces: unknown, o: { pick: { mode: string; ids: number[] } }) => ({
    posts: [{ id: "g", type: "glamskin", enabled: true, params: { layer: `${look.name}@${amount}|${o.pick.mode}:${o.pick.ids.join(",")}|${faces ? "faces" : "nofaces"}` } }],
    dropped: [],
  }),
}));

vi.mock("@/glam/merge", () => ({
  stackLooks: (looks: Array<{ name: string }>) => ({
    look: { ...(looks[looks.length - 1] as object), name: looks.map((l) => l.name).join(" + ") },
    trimmed: looks.length >= 4 ? ["stickers"] : [],
  }),
}));

vi.mock("@/glam/mix", () => ({
  mixLook: (seed: number) => ({ v: 1, id: `mix-${seed}`, name: `Mixy ${seed % 1000}`, collection: "mine", blurb: "", tags: [], skin: { smooth: 0.3, even: 0.2, glow: 0, keepTexture: 0.5, body: false } }),
}));

vi.mock("@/glam/looks", async (orig) => {
  const actual = await orig<typeof import("@/glam/looks")>();
  const L = (id: string, name: string, collection: string) => ({
    v: 1, id, name, collection, blurb: `${name} blurb`, tags: [], skin: { smooth: 0.4, even: 0.3, glow: 0.1, keepTexture: 0.5, body: false },
  });
  const list = [
    L("fresh", "Fresh Face", "natural"), L("dewy", "Dewy", "natural"),
    L("kitty", "Kitty", "kawaii"), L("bunny", "Bunny", "kawaii"), L("heart-eyes", "Heart Eyes", "kawaii"), L("star", "Star Kid", "kawaii"), L("puppy", "Puppy", "kawaii"),
  ];
  return {
    ...actual,
    BUILT_IN_LOOKS: list,
    looksIn: (c: string) => list.filter((l) => l.collection === c),
    builtInLook: (id: string) => list.find((l) => l.id === id),
  };
});

import { encodeFaceData, parseFaceData } from "@/glam/track/format";
import { shapeIndex } from "@/glam/track/moods";
import { JobStatus, type Job } from "@/lib/api";
import { useDeps } from "@/state/deps";
import { useJobs } from "@/state/jobs";
import { useLibrary } from "@/state/library";
import { useModules } from "@/state/modules";
import { addPaths, followStarted } from "./actions";
import { setSeamsForTest } from "./media";
import { resetGlam, useGlam } from "./store";
import { disposeThumbs, setThumbDrawerForTest } from "./thumbs";
import GlamView from "./GlamView";

const PIC1 = "C:/photos/a.jpg";
const PIC2 = "C:/photos/b.jpg";

function faceJson(n: number, smile = false): string {
  const faces = Array.from({ length: n }, (_, i) => {
    const shapes = new Float32Array(52);
    if (smile && i === 0) {
      shapes[shapeIndex("mouthSmileLeft")] = 0.9;
      shapes[shapeIndex("mouthSmileRight")] = 0.9;
    }
    return {
      box: [0.2 + 0.1 * i, 0.2, 0.3 - 0.05 * i, 0.4] as [number, number, number, number],
      score: 0.9,
      pts: new Float32Array(478 * 3).fill(0.5),
      shapes,
      pose: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
      moods: {},
    };
  });
  return JSON.stringify(encodeFaceData({ w: 400, h: 300, faces }, { face: "64184e229b26", parts: "c6748b1253a9" }, 1));
}

const ready = (path: string, faces: number) => ({ state: "ready", faces, moods: [], stageUrl: `/stage${path}`, stageW: 400, stageH: 300, facesUrl: `/faces${path}`, partsUrl: `/parts${path}`, date: "2026-12-07" });
const missing = (path: string) => ({ ...ready(path, 0), state: "missing", facesUrl: "", partsUrl: "" });

let facesText = faceJson(1);

function useSeams(find?: (...a: unknown[]) => Promise<unknown>) {
  setSeamsForTest({
    loadStage: async () => ({ w: 400, h: 300, previewUrl: "blob:preview", thumbUrl: "blob:thumb", bitmap: { width: 400, height: 300, close: () => undefined } as unknown as ImageBitmap }),
    fetchText: async () => facesText,
    ...(find ? { findFaces: find as never } : {}),
  });
}

const canvases = () => screen.getAllByTestId("edit-canvas");
const effects = () => canvases()[0]?.getAttribute("data-effects") ?? "";
const card = (name: string) => screen.getByRole("option", { name: new RegExp(`^${name}`) });
const choose = (name: string) => fireEvent.click(within(card(name)).getAllByRole("button")[0] as HTMLElement);

async function openWith(paths: string[] = [PIC1], rail: "kawaii" | "natural" = "kawaii") {
  useGlam.getState().setRail(rail);
  render(<GlamView moduleId="glam" />);
  await act(async () => {
    await addPaths(paths);
  });
  await screen.findByTestId("edit-canvas");
  await screen.findByRole("option", { name: rail === "kawaii" ? /Kitty/ : /Fresh Face/ });
}

beforeEach(() => {
  Object.values(api).forEach((m) => m.mockReset());
  facesText = faceJson(1);
  api.FaceState.mockImplementation(async (p: string) => ready(p, 1));
  api.ModelURLs.mockResolvedValue({ face: "/m/f", parts: "/m/p" });
  api.Looks.mockResolvedValue([]);
  api.Stat.mockImplementation(async (paths: string[]) => paths.map((path) => ({ path, exists: true, isDir: false })));
  api.ModuleState.mockResolvedValue("");
  api.SetModuleState.mockResolvedValue(undefined);
  api.SaveFaces.mockResolvedValue(undefined);
  api.SetMood.mockResolvedValue(undefined);
  api.ImageThumb.mockResolvedValue("data:image/jpeg;base64,AAAA");
  api.URLFor.mockImplementation(async (p: string) => `/media/t${p}`);
  api.Enqueue.mockImplementation(async (paths: string[]) => paths.map((p, i) => ({ id: `j${api.Enqueue.mock.calls.length}${i}`, moduleId: "glam", status: JobStatus.JobQueued, inputs: [p], outputs: null })));
  useSeams();
  setThumbDrawerForTest(async () => "data:image/jpeg;base64,AAAA");
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  resetGlam();
  useJobs.setState({ byId: {} });
  useDeps.getState().setAll([]);
  useModules.setState({ byId: {} } as unknown as Parameters<typeof useModules.setState>[0]);
  useLibrary.setState({ items: [] });
});

afterEach(() => {
  setSeamsForTest(null);
  setThumbDrawerForTest(null);
  disposeThumbs();
});

describe("GlamView states", () => {
  it("starts with the candy empty state: drop zone, Add photos, From Library and the tagline", () => {
    render(<GlamView moduleId="glam" />);
    expect(screen.getByText("Drop your photos")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add photos/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /From Library/ })).toBeTruthy();
    expect(screen.getByText(/Hundreds of cute looks for your photos/)).toBeTruthy();
    expect(document.querySelector("[data-file-drop-target]")).not.toBeNull();
    expect(document.querySelector('[data-design="glam"]')).not.toBeNull();
  });

  it("shows the photo with the carousel once a photo is added", async () => {
    await openWith([PIC1], "natural");
    expect(api.FaceState).toHaveBeenCalledWith(PIC1);
    expect(screen.getByRole("option", { name: /Dewy/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Photos \(1\)/ })).toBeTruthy();
    // No look yet: the canvas draws the plain photo.
    expect(effects()).toBe("");
  });

  it("explains a missing Glam pack with one banner and an install button", async () => {
    api.FaceState.mockResolvedValue(missing(PIC1));
    api.ModelURLs.mockRejectedValue({ code: "dependency_missing", message: "Glam's face models aren't installed" });
    const find = vi.fn();
    useSeams(find);
    await openWith();
    expect(await screen.findByText(/Glam needs its face models/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Install the Glam pack/ })).toBeTruthy();
    expect(find).not.toHaveBeenCalled();
    // The non-face layers still work.
    choose("Kitty");
    expect(effects()).toContain("Kitty");
  });

  it("finds faces in the webview, saves them and keeps the non-face layers live meanwhile", async () => {
    let resolve!: (v: unknown) => void;
    const found = new Promise((r) => (resolve = r));
    const find = vi.fn(() => found);
    useSeams(find);
    api.FaceState.mockResolvedValueOnce(missing(PIC1)).mockResolvedValue(ready(PIC1, 1));
    await openWith();
    expect(await screen.findByText(/Finding faces/)).toBeTruthy();
    choose("Kitty");
    expect(effects()).toContain("Kitty@1|all:|nofaces");
    const data = parseFaceData(facesText);
    await act(async () => {
      resolve({ data, stored: JSON.parse(facesText), partsPng: new Uint8Array([1, 2, 3]) });
      await found;
    });
    await waitFor(() => expect(screen.queryByText(/Finding faces/)).toBeNull());
    expect(api.SaveFaces).toHaveBeenCalledWith(PIC1, expect.stringContaining('"v":1'), "AQID");
    await waitFor(() => expect(effects()).toContain("|faces"));
    expect(canvases()[0]?.getAttribute("data-parts")).toContain("g:glam");
  });

  it("says when no face was found (the other layers still apply)", async () => {
    api.FaceState.mockResolvedValue({ ...ready(PIC1, 0), faces: 0 });
    facesText = faceJson(0);
    await openWith();
    expect(await screen.findByText(/No face found — face layers are off/)).toBeTruthy();
    expect(within(card("Kitty")).getByTestId("no-face")).toBeTruthy();
  });

  it("each photo keeps its own look", async () => {
    await openWith([PIC1, PIC2]);
    choose("Kitty");
    expect(effects()).toContain("Kitty");
    fireEvent.click(screen.getByRole("button", { name: /Photos \(2\)/ }));
    const drawer = await screen.findByRole("dialog", { name: "Photos" });
    fireEvent.click(within(drawer).getByRole("button", { name: /^b\.jpg/ }));
    await waitFor(() => expect(useGlam.getState().selected).toBe(PIC2));
    await waitFor(() => expect(effects()).toBe(""));
    choose("Bunny");
    expect(effects()).toContain("Bunny");
    expect(useGlam.getState().docs[PIC1]?.stack[0]?.name).toBe("Kitty");
    fireEvent.click(screen.getByRole("button", { name: /Photos \(2\)/ }));
    const again = await screen.findByRole("dialog", { name: "Photos" });
    expect(within(again).getByRole("button", { name: /a\.jpg, Kitty/ })).toBeTruthy();
    expect(within(again).getByRole("button", { name: /b\.jpg, Bunny/ })).toBeTruthy();
    fireEvent.click(within(again).getByRole("button", { name: /Same look for all/ }));
    expect(useGlam.getState().docs[PIC1]?.stack[0]?.name).toBe("Bunny");
  });
});

describe("GlamView controls", () => {
  it("←/→ move between looks and ↑/↓ between collections", async () => {
    await openWith();
    fireEvent.click(screen.getByRole("button", { name: "Kawaii" }));
    await screen.findByRole("option", { name: /Kitty/ });
    const user = userEvent.setup();
    await user.keyboard("{ArrowRight}");
    expect(useGlam.getState().docs[PIC1]?.stack[0]?.name).toBe("Kitty");
    await user.keyboard("{ArrowRight}");
    expect(useGlam.getState().docs[PIC1]?.stack[0]?.name).toBe("Bunny");
    await user.keyboard("{ArrowLeft}");
    expect(useGlam.getState().docs[PIC1]?.stack[0]?.name).toBe("Kitty");
    await user.keyboard("{ArrowDown}");
    expect(useGlam.getState().rail).toBe("fantasy");
    await user.keyboard("{ArrowUp}");
    expect(useGlam.getState().rail).toBe("kawaii");
  });

  it("Hold to compare shows the original while \\ or the button is held", async () => {
    await openWith();
    choose("Kitty");
    expect(canvases()).toHaveLength(1);
    fireEvent.keyDown(window, { key: "\\" });
    expect(canvases()).toHaveLength(2);
    expect(canvases()[1]?.getAttribute("data-effects")).toBe("");
    expect(screen.getByText("Original")).toBeTruthy();
    fireEvent.keyUp(window, { key: "\\" });
    expect(canvases()).toHaveLength(1);
    const btn = screen.getByRole("button", { name: /Hold to compare/ });
    fireEvent.pointerDown(btn);
    expect(canvases()).toHaveLength(2);
    fireEvent.pointerUp(btn);
    expect(canvases()).toHaveLength(1);
  });

  it("the Amount slider and [ ] change the strength", async () => {
    await openWith();
    choose("Kitty");
    fireEvent.keyDown(window, { key: "[" });
    expect(useGlam.getState().docs[PIC1]?.amount).toBeCloseTo(0.9);
    expect(effects()).toContain("Kitty@0.9");
    fireEvent.change(screen.getByRole("slider", { name: "Amount" }), { target: { value: "150" } });
    expect(useGlam.getState().docs[PIC1]?.amount).toBeCloseTo(1.5);
    fireEvent.keyDown(window, { key: "]" });
    expect(useGlam.getState().docs[PIC1]?.amount).toBeCloseTo(1.5);
  });

  it("stacks up to four looks, shows the full note and removes chips", async () => {
    await openWith();
    fireEvent.click(screen.getByRole("button", { name: "Kawaii" }));
    await screen.findByRole("option", { name: /Kitty/ });
    choose("Kitty");
    for (const n of ["Bunny", "Heart Eyes", "Star Kid"]) fireEvent.click(screen.getByRole("button", { name: `Stack ${n}` }));
    const list = screen.getByRole("list", { name: "Stack" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText(/Stack is full: the oldest stickers were dropped/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stack Puppy" }));
    expect(within(list).getAllByRole("listitem").map((x) => x.textContent)).toEqual(["Bunny", "Heart Eyes", "Star Kid", "Puppy"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Bunny from the stack" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByText(/Stack is full/)).toBeNull();
    // Alt+arrow reorders from the keyboard.
    const first = within(list).getAllByRole("listitem")[0] as HTMLElement;
    fireEvent.keyDown(first, { key: "ArrowRight", altKey: true });
    expect(useGlam.getState().docs[PIC1]?.stack.map((l) => l.name)).toEqual(["Star Kid", "Heart Eyes", "Puppy"]);
  });

  it("Mix (M or the dice) rolls a new look and wears it", async () => {
    await openWith();
    fireEvent.keyDown(window, { key: "m" });
    expect(useGlam.getState().rail).toBe("mix");
    const first = useGlam.getState().docs[PIC1]?.stack[0]?.name ?? "";
    expect(first).toMatch(/^Mixy/);
    expect(screen.getByRole("option", { name: new RegExp(first) })).toBeTruthy();
    await new Promise((r) => setTimeout(r, 2));
    fireEvent.click(screen.getByRole("button", { name: /Roll again/ }));
    expect(useGlam.getState().mixed.length).toBeGreaterThanOrEqual(2);
    expect(useGlam.getState().docs[PIC1]?.stack[0]?.name).not.toBe(first);
  });

  it("favourites a look with the heart and lists it under Favourites", async () => {
    await openWith([PIC1], "natural");
    fireEvent.click(screen.getByRole("button", { name: "Favourite Dewy" }));
    expect(useGlam.getState().favourites).toEqual(["dewy"]);
    fireEvent.click(screen.getByRole("button", { name: "Favourites" }));
    expect(await screen.findByRole("option", { name: /Dewy/ })).toBeTruthy();
  });
});

describe("Tweak", () => {
  async function tweakOpen() {
    await openWith();
    choose("Kitty");
    fireEvent.keyDown(window, { key: "t" });
    return screen.findByRole("dialog", { name: "Tweak" });
  }

  it("an edit makes the look Edited; Save as my look keeps it in Mine; Reset goes back", async () => {
    const drawer = await tweakOpen();
    fireEvent.click(within(drawer).getByRole("button", { name: /^Skin/ }));
    fireEvent.change(within(drawer).getByRole("slider", { name: "Smooth" }), { target: { value: "75" } });
    expect(screen.getByTestId("edited-label").textContent).toContain("Edited: Kitty");
    expect(useGlam.getState().docs[PIC1]?.edited?.skin?.smooth).toBeCloseTo(0.75);

    api.SaveLook.mockImplementation(async (l: { id: string; name: string; lookJson: string }) => l);
    api.Looks.mockResolvedValue([{ id: "mine-1", name: "Kitty (mine)", lookJson: JSON.stringify({ v: 1, id: "mine-1", name: "Kitty (mine)", collection: "mine", blurb: "", tags: [] }), createdMs: 1 }]);
    fireEvent.click(within(drawer).getByRole("button", { name: /Save as my look/ }));
    const dlg = await screen.findByRole("dialog", { name: /Save as my look/ });
    expect((within(dlg).getByLabelText("Look name") as HTMLInputElement).value).toBe("Kitty (mine)");
    fireEvent.click(within(dlg).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.SaveLook).toHaveBeenCalled());
    const sent = api.SaveLook.mock.calls[0]?.[0] as { name: string; lookJson: string };
    expect(sent.name).toBe("Kitty (mine)");
    expect(JSON.parse(sent.lookJson).skin.smooth).toBeCloseTo(0.75);
    await waitFor(() => expect(useGlam.getState().rail).toBe("mine"));
    expect(useGlam.getState().mine[0]?.name).toBe("Kitty (mine)");

    fireEvent.click(within(drawer).getByRole("button", { name: /Reset/ }));
    expect(useGlam.getState().docs[PIC1]?.edited).toBeNull();
    expect(screen.queryByTestId("edited-label")).toBeNull();
  });

  it("a mood switched by hand calls SetMood, and a second click goes back to automatic", async () => {
    facesText = faceJson(1, true);
    const drawer = await tweakOpen();
    fireEvent.click(within(drawer).getByRole("button", { name: /^Moods/ }));
    const smile = await within(drawer).findByRole("button", { name: "Smile" });
    expect(smile.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(smile);
    await waitFor(() => expect(api.SetMood).toHaveBeenCalledWith(PIC1, 0, "smile", false));
    await waitFor(() => expect(within(drawer).getByRole("button", { name: "Smile" }).getAttribute("aria-pressed")).toBe("false"));
    fireEvent.click(within(drawer).getByRole("button", { name: "Smile" }));
    await waitFor(() => expect(api.SetMood).toHaveBeenLastCalledWith(PIC1, 0, "smile", null));
  });

  it("Faces: pick which faces get the look from the stage chips and from Tweak", async () => {
    facesText = faceJson(2);
    api.FaceState.mockResolvedValue(ready(PIC1, 2));
    const drawer = await tweakOpen();
    const chips = screen.getByRole("group", { name: "Which faces get the look" });
    fireEvent.click(within(chips).getByRole("button", { name: "Face 2" }));
    expect(useGlam.getState().docs[PIC1]?.pick).toEqual({ mode: "picked", ids: [1] });
    expect(effects()).toContain("|picked:1|");
    fireEvent.click(within(chips).getByRole("button", { name: "Largest" }));
    expect(useGlam.getState().docs[PIC1]?.pick.mode).toBe("largest");
    fireEvent.click(within(drawer).getByRole("button", { name: /^Faces/ }));
    fireEvent.click(within(drawer).getByRole("radio", { name: "All" }));
    expect(useGlam.getState().docs[PIC1]?.pick.mode).toBe("all");
    fireEvent.click(within(drawer).getByRole("button", { name: /Forget this photo's faces/ }));
    await waitFor(() => expect(api.ForgetFaces).toHaveBeenCalledWith(PIC1));
  });
});

describe("exports", () => {
  const menuItem = async (name: RegExp) => {
    fireEvent.click(screen.getByRole("button", { name: /More ways to save/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name }));
  };

  it("Save sends this photo with its look, Amount, seed and faces", async () => {
    await openWith();
    choose("Kitty");
    fireEvent.click(screen.getByTestId("glam-save"));
    await waitFor(() => expect(api.Enqueue).toHaveBeenCalledTimes(1));
    const [paths, opts] = api.Enqueue.mock.calls[0] as [string[], Record<string, unknown>];
    expect(paths).toEqual([PIC1]);
    expect(opts).toMatchObject({ action: "", amount: 1, format: "same", faces: { mode: "all", ids: [] } });
    expect(JSON.parse(opts.lookJson as string).id).toBe("kitty");
  });

  it("Save is explained and does nothing without a look", async () => {
    await openWith();
    fireEvent.click(screen.getByTestId("glam-save"));
    expect(api.Enqueue).not.toHaveBeenCalled();
    expect(screen.getByTestId("glam-save").getAttribute("aria-disabled")).toBe("true");
  });

  it("Save all submits one job per photo, each with its own look", async () => {
    await openWith([PIC1, PIC2]);
    choose("Kitty");
    useGlam.getState().select(PIC2);
    await waitFor(() => expect(useGlam.getState().media[PIC2]?.phase).toBe("ready"));
    choose("Bunny");
    await menuItem(/Save all photos/);
    await waitFor(() => expect(api.Enqueue).toHaveBeenCalledTimes(2));
    const looks = api.Enqueue.mock.calls.map((c) => ({ p: (c[0] as string[])[0], id: JSON.parse((c[1] as { lookJson: string }).lookJson).id }));
    expect(looks).toEqual([{ p: PIC1, id: "kitty" }, { p: PIC2, id: "bunny" }]);
  });

  it("Look grid sends 4 to 16 looks including the current one", async () => {
    await openWith();
    choose("Kitty");
    await menuItem(/Look grid/);
    const dlg = await screen.findByRole("dialog", { name: "Look grid" });
    const make = within(dlg).getByRole("button", { name: /Make the grid/ });
    expect(make.getAttribute("aria-disabled")).toBe("true");
    for (const n of ["Bunny", "Heart Eyes", "Puppy"]) fireEvent.click(within(dlg).getByRole("checkbox", { name: n }));
    expect(make.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(make);
    await waitFor(() => expect(api.Enqueue).toHaveBeenCalledTimes(1));
    const opts = api.Enqueue.mock.calls[0]?.[1] as { action: string; grid: { looksJson: string[]; cols: number; labels: boolean } };
    expect(opts.action).toBe("grid");
    expect(opts.grid.looksJson.map((j) => JSON.parse(j).id).sort()).toEqual(["bunny", "heart-eyes", "kitty", "puppy"]);
    expect(opts.grid).toMatchObject({ cols: 3, labels: true });
  });

  it("Make it move, Before / after and Photo strip submit their own options", async () => {
    await openWith([PIC1, PIC2]);
    choose("Kitty");
    await menuItem(/Make it move/);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Make it move" })).getByRole("button", { name: "Make it move" }));
    await waitFor(() => expect(api.Enqueue).toHaveBeenCalledTimes(1));
    expect((api.Enqueue.mock.calls[0]?.[1] as { action: string; move: unknown })).toMatchObject({ action: "move", move: { seconds: 5, gif: true } });

    await menuItem(/Before \/ after/);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Before / after" })).getByRole("radio", { name: "Diagonal split" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Before / after" })).getByRole("button", { name: "Make it" }));
    await waitFor(() => expect(api.Enqueue).toHaveBeenCalledTimes(2));
    expect(api.Enqueue.mock.calls[1]?.[1]).toMatchObject({ action: "compare", compare: { layout: "split" } });

    await menuItem(/Photo strip/);
    const dlg = await screen.findByRole("dialog", { name: "Photo strip" });
    const make = within(dlg).getByRole("button", { name: /Make the strip/ });
    expect(make.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "b.jpg" }));
    fireEvent.click(make);
    await waitFor(() => expect(api.Enqueue).toHaveBeenCalledTimes(3));
    expect(api.Enqueue.mock.calls[2]?.[0]).toEqual([PIC1, PIC2]);
    expect(api.Enqueue.mock.calls[2]?.[1]).toMatchObject({ action: "strip", strip: { text: "{date}" } });
  });

  it("shows progress with Cancel while saving, then the result with Reveal, Open and Save a copy", async () => {
    await openWith();
    choose("Kitty");
    fireEvent.click(screen.getByTestId("glam-save"));
    await waitFor(() => expect(useGlam.getState().started).toHaveLength(1));
    const id = useGlam.getState().started[0]?.jobId ?? "";
    const job = (over: Partial<Job>): Job => ({ id, moduleId: "glam", title: "Glam", status: JobStatus.JobRunning, progress: 0.4, message: "", inputs: [PIC1], outputs: null, ...over }) as Job;
    act(() => useJobs.getState().upsert(job({})));
    expect(await screen.findByRole("status", { name: "Saved" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    const out = { id: "o1", jobId: id, moduleId: "glam", path: "C:/Library/Glam/a — Kitty.jpg", name: "a — Kitty.jpg", kind: "image", sizeBytes: 1234, createdAt: 1, tags: null, missing: false };
    act(() => useJobs.getState().upsert(job({ status: JobStatus.JobDone, progress: 1, outputs: [out] as never })));
    followStarted(useJobs.getState().byId);
    const last = await screen.findByTestId("last-export");
    expect(within(last).getByRole("button", { name: /Show in Explorer|Reveal in Finder/ })).toBeTruthy();
    expect(within(last).getByRole("button", { name: "Open" })).toBeTruthy();
    expect(within(last).getByRole("button", { name: /Save a copy/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Made/ }));
    const made = await screen.findByRole("dialog", { name: "Made" });
    const rows = made.querySelectorAll("[data-result-row]");
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(within(made).getByRole("button", { name: /Send to/ })).toBeTruthy();
  });

  it("exports and imports look files through the native dialogs", async () => {
    await openWith();
    choose("Kitty");
    api.PickFolder.mockResolvedValue("C:/looks");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Export look/ }));
    await waitFor(() => expect(api.ExportLookJSON).toHaveBeenCalled());
    expect(api.ExportLookJSON.mock.calls[0]?.[1]).toBe("C:/looks\\Kitty.glamlook".replace("\\", "/"));
    api.PickWith.mockResolvedValue(["C:/looks/x.glamlook"]);
    api.ImportLooks.mockResolvedValue([{ id: "mine-x", name: "X", lookJson: "{}", createdMs: 0 }]);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Import look/ }));
    await waitFor(() => expect(api.ImportLooks).toHaveBeenCalledWith(["C:/looks/x.glamlook"]));
    await waitFor(() => expect(useGlam.getState().rail).toBe("mine"));
  });
});

describe("palette and shortcuts", () => {
  it("registers the keys as palette commands for the shortcuts overlay", async () => {
    await openWith();
    const { useCommandRegistry } = await import("@/lib/commands");
    const cmds = useCommandRegistry.getState().commands;
    expect(cmds["tool.addFiles"]?.shortcut).toBe("Mod+O");
    for (const id of ["glam.next", "glam.prev", "glam.nextCollection", "glam.prevCollection", "glam.compare", "glam.mix", "glam.tweak", "glam.save", "glam.favourite", "glam.amountUp", "glam.amountDown"]) {
      expect(cmds[id]?.shortcut, id).toBeTruthy();
    }
  });

  it("never opens a camera or microphone", async () => {
    const gum = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: gum } });
    await openWith();
    choose("Kitty");
    expect(gum).not.toHaveBeenCalled();
  });
});
