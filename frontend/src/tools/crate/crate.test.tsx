import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({
  isArchive: vi.fn(),
  list: vi.fn(),
  setPassword: vi.fn(),
  forgetPassword: vi.fn(),
  peek: vi.fn(),
  enqueue: vi.fn(),
  pickWith: vi.fn(),
  pickFolder: vi.fn(),
  stat: vi.fn(),
  revealPath: vi.fn(),
  openTemp: vi.fn(),
  saveText: vi.fn(),
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    CrateService: {
      Defaults: async () => ({}),
      IsArchive: (...a: unknown[]) => svc.isArchive(...a),
      List: (...a: unknown[]) => svc.list(...a),
      SetPassword: (...a: unknown[]) => svc.setPassword(...a),
      ForgetPassword: (...a: unknown[]) => svc.forgetPassword(...a),
      Peek: (...a: unknown[]) => svc.peek(...a),
      Enqueue: (...a: unknown[]) => svc.enqueue(...a),
    },
    FilesService: {
      PickWith: (...a: unknown[]) => svc.pickWith(...a),
      PickFolder: (...a: unknown[]) => svc.pickFolder(...a),
      Stat: (...a: unknown[]) => svc.stat(...a),
      SaveText: (...a: unknown[]) => svc.saveText(...a),
    },
    LibraryService: { Reveal: async () => undefined, Open: async () => undefined, RevealPath: (...a: unknown[]) => svc.revealPath(...a), OpenTempFile: (...a: unknown[]) => svc.openTemp(...a), SaveCopies: async () => "" },
    SettingsService: { ModuleState: async () => "", SetModuleState: async () => undefined },
  };
});

import { CrateAction, CrateDest, JobStatus, ModuleStatus, type CrateEntry, type CrateListing, type Descriptor, type Job } from "@/lib/api";
import { useJobs } from "@/state/jobs";
import { useModules } from "@/state/modules";
import { useUI } from "@/state/ui";
import CrateView from "./CrateView";

const mod = { id: "crate", name: "Crate", icon: "archive", status: ModuleStatus.StatusReady, accepts: { extensions: [], urls: false, any: true } } as unknown as Descriptor;

const entry = (path: string, o: Partial<CrateEntry> = {}): CrateEntry => ({
  path,
  name: path.split("/").pop() ?? path,
  dir: false,
  size: 100,
  packed: 40,
  modified: 1_700_000_000_000,
  encrypted: false,
  program: false,
  skip: "",
  ...o,
});

const listing = (o: Partial<CrateListing> = {}): CrateListing => ({
  path: "/dl/photos.zip",
  name: "photos.zip",
  format: "zip",
  size: 2048,
  unpacked: 4096,
  files: 4,
  folders: 1,
  encrypted: false,
  needsPassword: false,
  solid: false,
  volumes: ["/dl/photos.zip"],
  entries: [
    entry("trip", { dir: true, size: 0, packed: 0 }),
    entry("trip/a.jpg"),
    entry("trip/b.jpg"),
    entry("notes.txt"),
    entry("setup.exe", { program: true }),
  ],
  truncated: false,
  comment: "",
  ...o,
});

const passwordError = (kind: "needed" | "wrong") => ({ code: "validation", message: kind === "needed" ? "This archive needs a password." : "That password didn't open it.", fields: { password: kind } });

const job = (o: Partial<Job>): Job =>
  ({
    id: "j1",
    moduleId: "crate",
    title: "",
    status: JobStatus.JobRunning,
    progress: 0.5,
    message: "",
    inputs: ["/dl/photos.zip"],
    optionsJson: "{}",
    error: "",
    errorHint: "",
    outputs: [],
    resultJson: "",
    createdAt: 1,
    startedAt: 1,
    finishedAt: 0,
    ...o,
  }) as unknown as Job;

async function openZip(l: CrateListing = listing()) {
  svc.pickWith.mockResolvedValue([l.path]);
  svc.list.mockResolvedValue(l);
  const user = userEvent.setup();
  render(<CrateView moduleId="crate" />);
  await user.click(screen.getByRole("button", { name: "Open an archive" }));
  await screen.findByRole("tree", { name: "Archive contents" });
  return user;
}

describe("CrateView", () => {
  beforeEach(() => {
    for (const f of Object.values(svc)) f.mockReset();
    svc.isArchive.mockResolvedValue(false);
    svc.forgetPassword.mockResolvedValue(undefined);
    svc.revealPath.mockResolvedValue(undefined);
    svc.openTemp.mockResolvedValue(undefined);
    useJobs.setState({ byId: {} });
    useUI.setState({ handoff: null });
    useModules.getState().setAll([mod]);
  });

  it("starts empty with both ways in", () => {
    render(<CrateView moduleId="crate" />);
    expect(screen.getByText("Drop an archive to look inside")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open an archive" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pack files" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Archive from Library…" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Files from Library…" })).toBeTruthy();
  });

  it("opens an archive and lists it with its summary", async () => {
    await openZip();
    expect(svc.pickWith).toHaveBeenCalledWith("Open an archive", expect.arrayContaining([".rar", ".zip", ".7z"]), false);
    expect(svc.list).toHaveBeenCalledWith("/dl/photos.zip", "");
    const tree = screen.getByRole("tree");
    // Folders are closed to begin with (more than one top-level entry).
    expect(within(tree).getByRole("treeitem", { name: "trip" }).getAttribute("aria-expanded")).toBe("false");
    expect(within(tree).queryByRole("treeitem", { name: "a.jpg" })).toBeNull();
    expect(screen.getByText("photos.zip")).toBeTruthy();
    expect(screen.getByText(/ZIP · 2\.0 KiB → 4\.0 KiB · 4 files, 1 folder/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unpack all" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Test" })).toBeTruthy();
  });

  it("expands folders and filters", async () => {
    const user = await openZip();
    await user.click(screen.getByRole("button", { name: "Open trip" }));
    expect(screen.getByRole("treeitem", { name: "a.jpg" })).toBeTruthy();
    await user.type(screen.getByLabelText("Filter files"), "notes");
    expect(screen.queryByRole("treeitem", { name: "trip" })).toBeNull();
    expect(screen.getByRole("treeitem", { name: "notes.txt" })).toBeTruthy();
  });

  it("marks programs", async () => {
    await openZip();
    const row = screen.getByRole("treeitem", { name: "setup.exe" });
    expect(within(row).getByText("Program")).toBeTruthy();
  });

  it("unpacks everything", async () => {
    svc.enqueue.mockResolvedValue([{ id: "j1" }]);
    const user = await openZip();
    await user.click(screen.getByRole("button", { name: "Unpack all" }));
    await waitFor(() => expect(svc.enqueue).toHaveBeenCalledTimes(1));
    expect(svc.enqueue).toHaveBeenCalledWith(["/dl/photos.zip"], expect.objectContaining({ action: CrateAction.ActionExtract, dest: CrateDest.DestLibrary, ownFolder: true, entries: [], passwordRef: "" }));
  });

  it("unpacks only what is selected (a folder covers its files)", async () => {
    svc.enqueue.mockResolvedValue([{ id: "j1" }]);
    const user = await openZip();
    const unpackSel = screen.getByRole("button", { name: "Unpack selected" });
    expect(unpackSel.getAttribute("aria-disabled")).toBe("true");
    await user.click(screen.getByRole("treeitem", { name: "trip" }));
    await user.keyboard("{Control>}");
    await user.click(screen.getByRole("treeitem", { name: "notes.txt" }));
    await user.keyboard("{/Control}");
    expect(screen.getByText("3 files · 300 B")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Unpack selected" }));
    await waitFor(() => expect(svc.enqueue).toHaveBeenCalled());
    expect(svc.enqueue).toHaveBeenCalledWith(["/dl/photos.zip"], expect.objectContaining({ action: "extract", entries: ["notes.txt", "trip"] }));
  });

  it("selects everything visible with Ctrl+A", async () => {
    const user = await openZip();
    await user.keyboard("{Control>}a{/Control}");
    expect(screen.getByRole("treeitem", { name: "trip" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("treeitem", { name: "notes.txt" }).getAttribute("aria-selected")).toBe("true");
  });

  it("tests the archive", async () => {
    svc.enqueue.mockResolvedValue([{ id: "j1" }]);
    const user = await openZip();
    await user.click(screen.getByRole("button", { name: "Test" }));
    await waitFor(() => expect(svc.enqueue).toHaveBeenCalledWith(["/dl/photos.zip"], expect.objectContaining({ action: "test" })));
  });

  it("asks for a password, keeps only the reference, and lists once it is right", async () => {
    svc.pickWith.mockResolvedValue(["/dl/secret.rar"]);
    const locked = listing({ path: "/dl/secret.rar", name: "secret.rar", format: "rar", encrypted: true });
    svc.list.mockImplementation(async (_p: string, ref: string) => {
      if (ref === "") throw passwordError("needed");
      if (ref === "bad") throw passwordError("wrong");
      return locked;
    });
    svc.setPassword.mockResolvedValueOnce("bad").mockResolvedValueOnce("good");
    const user = userEvent.setup();
    render(<CrateView moduleId="crate" />);
    await user.click(screen.getByRole("button", { name: "Open an archive" }));
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByLabelText("Password") as HTMLInputElement;
    expect(field.type).toBe("password");

    await user.click(within(dialog).getByRole("button", { name: "Show the password" }));
    expect(field.type).toBe("text");
    await user.type(field, "nope");
    await user.click(within(dialog).getByRole("button", { name: "Open" }));
    expect(await within(dialog).findByText("That password didn't open it.")).toBeTruthy();
    expect(svc.forgetPassword).toHaveBeenCalledWith("bad");

    await user.clear(field);
    await user.type(field, "right{Enter}");
    await screen.findByRole("tree");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(svc.setPassword).toHaveBeenLastCalledWith("right");
    expect(svc.list).toHaveBeenLastCalledWith("/dl/secret.rar", "good");

    // Jobs carry the reference, never the password.
    svc.enqueue.mockResolvedValue([{ id: "j9" }]);
    await user.click(screen.getByRole("button", { name: "Unpack all" }));
    await waitFor(() => expect(svc.enqueue).toHaveBeenCalled());
    const opts = svc.enqueue.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(opts.passwordRef).toBe("good");
    expect(JSON.stringify(opts)).not.toContain("right");
  });

  it("forgets the password reference when the archive is closed", async () => {
    svc.pickWith.mockResolvedValue(["/dl/secret.rar"]);
    svc.list.mockImplementation(async (_p: string, ref: string) => {
      if (ref === "") throw passwordError("needed");
      return listing({ path: "/dl/secret.rar", name: "secret.rar", format: "rar" });
    });
    svc.setPassword.mockResolvedValue("ref1");
    const user = userEvent.setup();
    render(<CrateView moduleId="crate" />);
    await user.click(screen.getByRole("button", { name: "Open an archive" }));
    await user.type(await screen.findByLabelText("Password"), "pw{Enter}");
    await screen.findByRole("tree");
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Close archive" }));
    await waitFor(() => expect(svc.forgetPassword).toHaveBeenCalledWith("ref1"));
    expect(screen.getByText("Drop an archive to look inside")).toBeTruthy();
  });

  it("never asks Go to peek at a program", async () => {
    const user = await openZip();
    await user.dblClick(screen.getByRole("treeitem", { name: "setup.exe" }));
    expect(svc.peek).not.toHaveBeenCalled();
  });

  it("peeks at a normal file and shows it", async () => {
    svc.peek.mockResolvedValue("/support/tmp/crate/01/notes.txt");
    const user = await openZip();
    await user.dblClick(screen.getByRole("treeitem", { name: "notes.txt" }));
    await waitFor(() => expect(svc.peek).toHaveBeenCalledWith("/dl/photos.zip", "notes.txt", ""));
    await waitFor(() => expect(svc.openTemp).toHaveBeenCalledWith("/support/tmp/crate/01/notes.txt"));
  });

  it("never peeks at a skipped entry", async () => {
    const user = await openZip(listing({ entries: [entry("evil", { skip: "link" })] }));
    await user.dblClick(screen.getByRole("treeitem", { name: "evil" }));
    expect(svc.peek).not.toHaveBeenCalled();
  });

  it("a lone dropped archive opens", async () => {
    svc.isArchive.mockResolvedValue(true);
    svc.list.mockResolvedValue(listing());
    render(<CrateView moduleId="crate" />);
    act(() => useUI.setState({ handoff: { moduleId: "crate", inputs: ["/dl/photos.zip"] } }));
    await screen.findByRole("tree");
    expect(svc.list).toHaveBeenCalledWith("/dl/photos.zip", "");
  });

  it("other dropped files go to Pack, and Pack enqueues them", async () => {
    svc.isArchive.mockResolvedValue(false);
    svc.stat.mockImplementation(async (p: string[]) => p.map((path) => ({ path, name: path.split("/").pop(), sizeBytes: 1000, exists: true, isDir: false, kind: "other" })));
    svc.enqueue.mockResolvedValue([{ id: "j2" }]);
    const user = userEvent.setup();
    render(<CrateView moduleId="crate" />);
    act(() => useUI.setState({ handoff: { moduleId: "crate", inputs: ["/docs/a.txt", "/docs/b.txt"] } }));
    expect(await screen.findByRole("list", { name: "Files to pack" })).toBeTruthy();
    expect(screen.getByText("a.txt")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "tar.gz" }));
    await user.type(screen.getByLabelText("Name"), "stuff");
    await user.click(screen.getByRole("button", { name: "Pack 2 items" }));
    await waitFor(() => expect(svc.enqueue).toHaveBeenCalled());
    expect(svc.enqueue).toHaveBeenCalledWith(["/docs/a.txt", "/docs/b.txt"], expect.objectContaining({ action: CrateAction.ActionPack, packFormat: "tar.gz", packName: "stuff" }));
  });

  it("shows what a finished unpack made, with the folder actions", async () => {
    svc.enqueue.mockResolvedValue([{ id: "j1" }]);
    const user = await openZip();
    await user.click(screen.getByRole("button", { name: "Unpack all" }));
    await waitFor(() => expect(svc.enqueue).toHaveBeenCalled());
    const result = JSON.stringify({ archive: "/dl/photos.zip", folder: "/lib/Unpacked/photos", files: 3, bytes: 300, skipped: ["evil: link"], renamed: ["a:b.txt → a_b.txt"] });
    act(() =>
      useJobs.getState().upsert(
        job({
          status: JobStatus.JobDone,
          resultJson: result,
          outputs: [{ id: "o1", jobId: "j1", moduleId: "crate", path: "/lib/Unpacked/photos/notes.txt", name: "notes.txt", kind: "document", sizeBytes: 100, createdAt: 1, missing: false }] as never,
        }),
      ),
    );
    expect(await screen.findByText(/Unpacked 3 files/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show in folder" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Open" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Save a copy…" }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Show in folder" }));
    expect(svc.revealPath).toHaveBeenCalledWith("/lib/Unpacked/photos");
    await user.click(screen.getByRole("button", { name: /Not unpacked \(1\)/ }));
    expect(screen.getByText("evil: link")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Renamed to fit this computer \(1\)/ }));
    expect(screen.getByText("a:b.txt → a_b.txt")).toBeTruthy();
  });

  it("says when a test found damage, and when it didn't", async () => {
    svc.enqueue.mockResolvedValue([{ id: "j1" }]);
    const user = await openZip();
    await user.click(screen.getByRole("button", { name: "Test" }));
    await waitFor(() => expect(svc.enqueue).toHaveBeenCalled());
    act(() => useJobs.getState().upsert(job({ status: JobStatus.JobDone, resultJson: JSON.stringify({ archive: "/dl/photos.zip", ok: false, files: 4, bad: ["trip/a.jpg: checksum mismatch"] }) })));
    expect(await screen.findByText("1 file is damaged")).toBeTruthy();
    expect(screen.getByText("trip/a.jpg: checksum mismatch")).toBeTruthy();
    act(() => useJobs.getState().upsert(job({ status: JobStatus.JobDone, resultJson: JSON.stringify({ archive: "/dl/photos.zip", ok: true, files: 4, bad: [] }) })));
    expect(await screen.findByText(/read back correctly/)).toBeTruthy();
  });
});
