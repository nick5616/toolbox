import { useUI } from "@/state/ui";

/** The id of the Settings element that holds Outside tools (Settings scrolls to it). */
export const OUTSIDE_SETTINGS_ANCHOR = "settings-outside-tools";

/** Opens Settings and scrolls to the Outside tools section once it has rendered. */
export function openSettingsOutside(): void {
  useUI.getState().navigate("settings");
  let tries = 0;
  const tick = () => {
    const el = document.getElementById(OUTSIDE_SETTINGS_ANCHOR);
    if (el) el.scrollIntoView?.({ block: "start" });
    else if (++tries < 20) setTimeout(tick, 50);
  };
  setTimeout(tick, 0);
}
