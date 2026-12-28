import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const enqueue = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => []));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    DownloaderService: {
      Defaults: async () => ({
        mode: "audio", audioFormat: "mp3", audioQuality: "best", maxResolution: "best",
        trimEnabled: false, trimStart: "", trimEnd: "", embedMetadata: true, embedThumbnail: true, playlist: false, checksum: "",
      }),
      Enqueue: enqueue,
    },
    SettingsService: { ModuleState: async () => "", SetModuleState: async () => undefined },
    LibraryService: { OpenLibraryFolder: async () => undefined },
  };
});

import DownloaderView from "./DownloaderView";

describe("DownloaderView", () => {
  beforeEach(() => enqueue.mockClear());

  it("keeps secondary options in click-ins that show their state", async () => {
    const user = userEvent.setup();
    render(<DownloaderView moduleId="downloader" />);
    await screen.findByRole("radiogroup", { name: "Mode" });
    expect(screen.queryByRole("radiogroup", { name: "Audio format" })).toBeNull();
    const format = screen.getByRole("button", { name: /Format/ });
    expect(format.textContent).toContain("MP3 · 320k");
    expect(screen.getByRole("button", { name: /Trim/ }).textContent).toContain("Whole file");
    await user.click(format);
    expect(await screen.findByRole("radiogroup", { name: "Audio format" })).toBeTruthy();
  });

  it("File mode hides the media options, asks for a checksum and refuses http", async () => {
    const user = userEvent.setup();
    render(<DownloaderView moduleId="downloader" />);
    await screen.findByRole("radiogroup", { name: "Mode" });
    expect(screen.queryByLabelText(/SHA-256 from the site/)).toBeNull();
    await user.click(screen.getByRole("radio", { name: "File" }));
    expect(screen.queryByRole("button", { name: /Trim/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Format/ })).toBeNull();
    await user.type(screen.getByLabelText(/SHA-256 from the site/), "abc");
    expect(await screen.findByText(/64 hex characters/)).toBeTruthy();

    await user.click(screen.getByLabelText("Links"));
    await user.paste("http://a.com/x.zip");
    expect(await screen.findByText(/Only secure https links/)).toBeTruthy();
  });

  it("suggests File mode for a link to an archive", async () => {
    const user = userEvent.setup();
    render(<DownloaderView moduleId="downloader" />);
    await screen.findByRole("radiogroup", { name: "Mode" });
    await user.click(screen.getByLabelText("Links"));
    await user.paste("https://a.com/pack.zip");
    await user.click(await screen.findByRole("button", { name: "Switch to File" }));
    expect(screen.queryByRole("button", { name: "Switch to File" })).toBeNull();
    expect(screen.getByLabelText(/SHA-256 from the site/)).toBeTruthy();
  });

  it("counts valid links and enqueues them", async () => {
    const user = userEvent.setup();
    render(<DownloaderView moduleId="downloader" />);
    await screen.findByRole("radiogroup", { name: "Mode" });

    await user.click(screen.getByLabelText("Links"));
    await user.paste("https://a.com/x https://b.com/y");
    const btn = await screen.findByRole("button", { name: /Download 2/ });
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    await user.click(btn);

    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    const [urls, opts] = enqueue.mock.calls[0] as unknown as [string[], Record<string, unknown>];
    expect(urls).toEqual(["https://a.com/x", "https://b.com/y"]);
    expect(opts).toMatchObject({ mode: "audio", audioFormat: "mp3" });
    await waitFor(() => expect((screen.getByLabelText("Links") as HTMLTextAreaElement).value).toBe(""));
  });
});
