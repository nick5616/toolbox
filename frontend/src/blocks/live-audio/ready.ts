/** The app's way of getting a sound ready (modules/arrangework SoundFile). */
import { MediaService } from "@bindings/api";
import { Service } from "@bindings/modules/arrangework";
import type { Ready, UrlFor } from "./store";

export const soundFile: Ready = (file) => Service.SoundFile(file) as Promise<{ path: string; frames: number; channels: number }>;

export const mediaUrl: UrlFor = (path) => MediaService.URLFor(path) as Promise<string>;
