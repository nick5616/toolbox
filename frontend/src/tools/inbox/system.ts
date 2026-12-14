/**
 * The few runtime calls the Inbox makes outside its own service: hiding the
 * capture popup, opening a link in the browser and reading the clipboard when
 * the user presses the Clipboard chip. Wrapped so tests can replace them.
 */
import { Browser, Clipboard, Window } from "@wailsio/runtime";
import { FilesService } from "@/lib/api";

export const system = {
  /** Hides the window this code runs in (the capture popup). */
  hideSelf(): void {
    try {
      void Window.Hide().catch(() => undefined);
    } catch {
      /* not in a Wails window */
    }
  },
  /** Puts text on the clipboard (only when the user presses Copy). */
  async copyText(text: string): Promise<void> {
    await Clipboard.SetText(text);
  },
  openLink(url: string): void {
    void Browser.OpenURL(url).catch(() => undefined);
  },
  /** What is on the clipboard right now: files, else text. Only called when the user asks. */
  async clipboard(): Promise<{ files: string[]; text: string }> {
    let files: string[] = [];
    try {
      files = (await FilesService.ClipboardFiles()) ?? [];
    } catch {
      files = [];
    }
    if (files.length > 0) return { files, text: "" };
    let text = "";
    try {
      text = (await Clipboard.Text()) ?? "";
    } catch {
      text = "";
    }
    return { files: [], text };
  },
};
