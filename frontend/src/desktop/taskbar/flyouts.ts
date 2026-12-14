import { create } from "zustand";

/** Whether the taskbar's Today flyout is open (Activity's open state is `useUI.trayOpen`). */
export const useToday = create<{ open: boolean; set: (open: boolean) => void }>((set) => ({
  open: false,
  set: (open) => set({ open }),
}));
