import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({
  List: vi.fn(),
  Inspect: vi.fn(),
  InspectManifest: vi.fn(),
  Add: vi.fn(),
  Approve: vi.fn(),
  Relocate: vi.fn(),
  Check: vi.fn(),
  Manifest: vi.fn(),
  SetEnabled: vi.fn(),
  Remove: vi.fn(),
}));
const files = vi.hoisted(() => ({ PickFolder: vi.fn() }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, OutsideService: svc, FilesService: files };
});

import type { OutsideCandidate, OutsideToolInfo } from "@/lib/api";
import { SettingsOutsideTools, statusChip, RUNS_AS_YOU } from "./SettingsOutsideTools";

function tool(over: Partial<OutsideToolInfo> = {}): OutsideToolInfo {
  return {
    id: "chaos",
    moduleId: "ext-chaos",
    name: "CHAOS",
    icon: "crosshair",
    kind: "protocol",
    dir: "D:\\tools\\CHAOS",
    source: "catalog:chaos",
    enabled: true,
    added: 1,
    status: "ready",
    message: "",
    hint: "",
    command: ["D:\\tools\\CHAOS\\venv\\python.exe", "-u", "adapter.py"],
    launch: null,
    cwd: "D:\\tools\\CHAOS",
    ...over,
  };
}

function candidate(over: Partial<OutsideCandidate> = {}): OutsideCandidate {
  return {
    id: "chaos",
    name: "CHAOS",
    kind: "protocol",
    dir: "D:\\tools\\CHAOS",
    source: "catalog:chaos",
    command: ["D:\\tools\\CHAOS\\venv\\python.exe", "-u", "adapter.py"],
    launch: ["D:\\tools\\CHAOS\\run.exe", "--web"],
    cwd: "D:\\tools\\CHAOS",
    hash: "abc123",
    problem: "",
    checks: [
      { ok: true, message: "Found python.exe", hint: "" },
      { ok: false, message: "Models missing", hint: "Run setup.bat" },
    ],
    ...over,
  };
}

beforeEach(() => {
  for (const f of [...Object.values(svc), ...Object.values(files)]) f.mockReset();
  svc.List.mockResolvedValue([]);
  svc.Add.mockImplementation(async (r: { dir: string }) => tool({ dir: r.dir }));
  svc.Approve.mockImplementation(async () => tool());
  svc.SetEnabled.mockImplementation(async (_id: string, on: boolean) => tool({ enabled: on, status: on ? "ready" : "disabled" }));
  svc.Remove.mockResolvedValue(undefined);
  files.PickFolder.mockResolvedValue("D:\\tools\\CHAOS");
});

describe("statusChip", () => {
  it("names every status", () => {
    expect(statusChip({ status: "ready", message: "", enabled: true }).label).toBe("Ready");
    expect(statusChip({ status: "not-set-up", message: "x", enabled: true })).toMatchObject({ label: "Not set up", tip: "x" });
    expect(statusChip({ status: "needs-approval", message: "", enabled: false }).label).toBe("Needs approval");
    expect(statusChip({ status: "disabled", message: "", enabled: false }).label).toBe("Disabled");
    expect(statusChip({ status: "invalid", message: "bad", enabled: false })).toMatchObject({ label: "Invalid manifest", tone: "danger" });
  });
});

describe("SettingsOutsideTools", () => {
  it("explains outside tools when there are none, with the Add button", async () => {
    render(<SettingsOutsideTools />);
    expect(await screen.findByText(/Nothing runs until you add it/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a tool…" })).toBeTruthy();
  });

  it("lists tools with their status, invalid manifests included", async () => {
    svc.List.mockResolvedValue([
      tool(),
      tool({ id: "b", name: "Beta", status: "not-set-up", message: "Beta isn't set up", hint: "Run setup.bat" }),
      tool({ id: "c", name: "Gamma", status: "needs-approval", enabled: false }),
      tool({ id: "d", name: "Delta", status: "disabled", enabled: false }),
      tool({ id: "e", name: "", icon: "", status: "invalid", message: "unknown kind", enabled: false }),
    ]);
    render(<SettingsOutsideTools />);
    const chaos = await screen.findByTestId("outside-row-chaos");
    expect(within(chaos).getByText("Ready")).toBeTruthy();
    expect(within(screen.getByTestId("outside-row-b")).getByText("Not set up")).toBeTruthy();
    expect(within(screen.getByTestId("outside-row-b")).getByText(/Beta isn't set up/)).toBeTruthy();
    expect(within(screen.getByTestId("outside-row-c")).getByText("Needs approval")).toBeTruthy();
    expect(within(screen.getByTestId("outside-row-d")).getByText("Disabled")).toBeTruthy();
    const bad = screen.getByTestId("outside-row-e");
    expect(within(bad).getByText("Invalid manifest")).toBeTruthy();
    expect(within(bad).getByText(/unknown kind/)).toBeTruthy();
    expect(within(bad).queryByRole("button", { name: "Check now" })).toBeNull();
  });

  it("add flow: pick a folder, read the consent card, Add sends the hash it showed", async () => {
    svc.Inspect.mockResolvedValue(candidate());
    const user = userEvent.setup();
    render(<SettingsOutsideTools />);
    await user.click(await screen.findByRole("button", { name: "Add a tool…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add this tool?" });
    expect(svc.Inspect).toHaveBeenCalledWith("D:\\tools\\CHAOS");
    expect(within(dialog).getAllByText("CHAOS").length).toBeGreaterThan(0);
    const command = within(dialog).getByRole("list", { name: "Command" });
    expect(within(command).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["D:\\tools\\CHAOS\\venv\\python.exe", "-u", "adapter.py"]);
    expect(within(dialog).getByRole("list", { name: "Launch command" })).toBeTruthy();
    expect(within(dialog).getByText(/Found python\.exe/)).toBeTruthy();
    expect(within(dialog).getByText(/Models missing — Run setup\.bat/)).toBeTruthy();
    expect(within(dialog).getByText(RUNS_AS_YOU)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(svc.Add).toHaveBeenCalledWith({ dir: "D:\\tools\\CHAOS", source: "catalog:chaos", manifest: "", hash: "abc123" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(svc.List).toHaveBeenCalledTimes(2);
  });

  it("a problem is shown instead and Add stays disabled", async () => {
    svc.Inspect.mockResolvedValue(candidate({ problem: "A tool called chaos is already added", hash: "" }));
    const user = userEvent.setup();
    render(<SettingsOutsideTools />);
    await user.click(await screen.findByRole("button", { name: "Add a tool…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("A tool called chaos is already added")).toBeTruthy();
    const add = within(dialog).getByRole("button", { name: "Add" });
    expect(add.getAttribute("aria-disabled") === "true" || (add as HTMLButtonElement).disabled).toBe(true);
    await user.click(add);
    expect(svc.Add).not.toHaveBeenCalled();
  });

  it("write a manifest: review it, then Add with source file and the text", async () => {
    svc.InspectManifest.mockResolvedValue(candidate({ id: "my-tool", name: "My tool", source: "file", hash: "h2" }));
    const user = userEvent.setup();
    render(<SettingsOutsideTools />);
    await user.click(await screen.findByRole("button", { name: "Write a manifest…" }));
    const editor = await screen.findByRole("dialog", { name: "Write a manifest" });
    const review = within(editor).getByRole("button", { name: "Review" });
    expect(review.getAttribute("aria-disabled") === "true" || (review as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(editor).getByRole("button", { name: "Choose…" }));
    await waitFor(() => expect((within(editor).getByRole("button", { name: "Review" }) as HTMLButtonElement).disabled).toBe(false));
    const text = (within(editor).getByLabelText("Manifest (JSON)") as HTMLTextAreaElement).value;
    await user.click(within(editor).getByRole("button", { name: "Review" }));
    await waitFor(() => expect(svc.InspectManifest).toHaveBeenCalledWith("D:\\tools\\CHAOS", text));
    const dialog = await screen.findByRole("dialog", { name: "Add this tool?" });
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(svc.Add).toHaveBeenCalledWith({ dir: "D:\\tools\\CHAOS", source: "file", manifest: text, hash: "h2" }));
  });

  it("a manifest the engine refuses shows its message in the editor", async () => {
    svc.InspectManifest.mockRejectedValue({ message: "run must start with an absolute path" });
    const user = userEvent.setup();
    render(<SettingsOutsideTools />);
    await user.click(await screen.findByRole("button", { name: "Write a manifest…" }));
    const editor = await screen.findByRole("dialog", { name: "Write a manifest" });
    await user.click(within(editor).getByRole("button", { name: "Choose…" }));
    await waitFor(() => expect((within(editor).getByRole("button", { name: "Review" }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(within(editor).getByRole("button", { name: "Review" }));
    expect(await within(editor).findByText(/absolute path/)).toBeTruthy();
    expect(svc.Add).not.toHaveBeenCalled();
  });

  it("approves a tool that needs approval after showing the command", async () => {
    svc.List.mockResolvedValue([tool({ status: "needs-approval", enabled: false })]);
    svc.Inspect.mockResolvedValue(candidate({ hash: "newhash" }));
    const user = userEvent.setup();
    render(<SettingsOutsideTools />);
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    expect(svc.Inspect).toHaveBeenCalledWith("D:\\tools\\CHAOS");
    const dialog = await screen.findByRole("dialog", { name: "Approve CHAOS?" });
    expect(within(dialog).getByRole("list", { name: "Command" })).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(svc.Approve).toHaveBeenCalledWith("chaos", "newhash"));
  });

  it("change folder: relocate, review, approve", async () => {
    svc.List.mockResolvedValue([tool()]);
    files.PickFolder.mockResolvedValue("E:\\moved\\CHAOS");
    svc.Relocate.mockResolvedValue(candidate({ dir: "E:\\moved\\CHAOS", hash: "moved" }));
    const user = userEvent.setup();
    render(<SettingsOutsideTools />);
    await user.click(await screen.findByRole("button", { name: "Change folder…" }));
    expect(svc.Relocate).toHaveBeenCalledWith("chaos", "E:\\moved\\CHAOS");
    const dialog = await screen.findByRole("dialog", { name: "Move CHAOS to this folder?" });
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(svc.Approve).toHaveBeenCalledWith("chaos", "moved"));
  });

  it("checks, shows the manifest, and disables", async () => {
    svc.List.mockResolvedValue([tool()]);
    svc.Check.mockResolvedValue(tool({ status: "not-set-up", message: "Models missing" }));
    svc.Manifest.mockResolvedValue('{ "id": "chaos" }');
    const user = userEvent.setup();
    render(<SettingsOutsideTools />);
    await user.click(await screen.findByRole("button", { name: "Check now" }));
    await waitFor(() => expect(svc.Check).toHaveBeenCalledWith("chaos"));
    expect(await screen.findByText("Not set up")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show manifest" }));
    const dialog = await screen.findByRole("dialog", { name: "CHAOS manifest" });
    expect((within(dialog).getByLabelText("Manifest") as HTMLTextAreaElement).value).toBe('{ "id": "chaos" }');
    await user.click(within(dialog).getByRole("button", { name: /Cancel|Close/ }));
    await user.click(screen.getByRole("button", { name: "Disable" }));
    await waitFor(() => expect(svc.SetEnabled).toHaveBeenCalledWith("chaos", false));
    expect(await screen.findByText("Disabled")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Enable" })).toBeTruthy();
  });

  it("removes a tool, deleting its data only when asked", async () => {
    svc.List.mockResolvedValue([tool()]);
    const user = userEvent.setup();
    render(<SettingsOutsideTools />);
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    let dialog = await screen.findByRole("dialog", { name: "Remove CHAOS?" });
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(svc.Remove).toHaveBeenLastCalledWith("chaos", false));

    await user.click(await screen.findByRole("button", { name: "Remove" }));
    dialog = await screen.findByRole("dialog", { name: "Remove CHAOS?" });
    await user.click(within(dialog).getByRole("switch", { name: "Also delete its data" }));
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(svc.Remove).toHaveBeenLastCalledWith("chaos", true));
  });
});
