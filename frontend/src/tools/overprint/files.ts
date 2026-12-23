import { FilesService } from "@/lib/api";

export const AUDIO_EXTS = ["wav", "mp3", "flac", "m4a", "aac", "ogg", "opus", "aif", "aiff", "wma", "mp4", "mov", "mkv", "webm"];

export const isAudioPath = (p: string): boolean => AUDIO_EXTS.includes(p.split(".").pop()?.toLowerCase() ?? "");

/** One file from the system chooser ("" when closed). */
export async function chooseSound(title: string): Promise<string> {
  try {
    const paths = (await FilesService.PickWith(title, AUDIO_EXTS.map((x) => `.${x}`), false)) ?? [];
    return paths[0] ?? "";
  } catch {
    return "";
  }
}
