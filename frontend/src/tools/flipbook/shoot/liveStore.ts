/**
 * Whether the camera or microphone is on right now (Phase 22 SPEC §0.2). Shoot
 * mode and the Sound drawer set it; the hinge and the tool header read it to
 * show the red "Camera on" / "Mic on" badge, so you can always see it.
 */
import { create } from "zustand";

interface LiveState {
  camera: boolean;
  mic: boolean;
  setCamera(on: boolean): void;
  setMic(on: boolean): void;
}

export const useDeviceLive = create<LiveState>((set) => ({
  camera: false,
  mic: false,
  setCamera: (camera) => set({ camera }),
  setMic: (mic) => set({ mic }),
}));
