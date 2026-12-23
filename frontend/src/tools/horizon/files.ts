export const AUDIO_EXTS = ["wav", "mp3", "flac", "m4a", "aac", "ogg", "opus", "aif", "aiff", "wma", "mp4", "mov", "mkv", "webm"];
export const isAudioPath = (p: string): boolean => AUDIO_EXTS.includes(p.split(".").pop()?.toLowerCase() ?? "");
export const baseName = (p: string): string => p.split(/[\\/]+/).filter(Boolean).pop() ?? p;
