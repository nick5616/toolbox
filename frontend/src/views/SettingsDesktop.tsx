import { Button, IconButton, Section, SegmentedControl, Stepper, Switch } from "@/components";
import { displayPath } from "@/lib/displayPath";
import { chooseWallpaper } from "@/desktop/surface/wallpaper";
import { usePrefs, type AutoHide, type LightLevel } from "@/desktop/prefs";
import { moveWidget, setWidgetOn, WIDGET_META } from "@/desktop/widgets/model";
import styles from "./SettingsDesktop.module.css";

const AUTO_HIDE: { value: AutoHide; label: string; tip: string }[] = [
  { value: "never", label: "Never", tip: "The taskbar is always showing" },
  { value: "short", label: "Short windows", tip: "Hides when the focused window is maximised and the window is short" },
  { value: "always", label: "Always", tip: "Hides until you move the pointer to the bottom edge" },
];

const LIGHT_LEVELS: { value: LightLevel; label: string; tip: string }[] = [
  { value: "lively", label: "Lively", tip: "Glows, a sheen that follows the pointer, a light around the focused window, flowing pipeline wires" },
  { value: "calm", label: "Calm", tip: "Glows and progress light, but nothing that moves for its own sake" },
  { value: "off", label: "Off", tip: "Flat gunmetal: no glow and no light animation" },
];

function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

/**
 * Settings → Desktop (Phase 28 §13): reopen windows, taskbar auto-hide,
 * wallpaper, widgets (on/off and order), how long minimised windows stay awake
 * and reduced motion. These are display preferences stored with the desktop
 * (`toolbox.desktop.prefs`), not in Toolbox's settings.
 */
export function SettingsDesktop() {
  const restore = usePrefs((s) => s.restore);
  const autoHide = usePrefs((s) => s.autoHide);
  const wallpaper = usePrefs((s) => s.wallpaper);
  const widgets = usePrefs((s) => s.widgets);
  const sleepMinutes = usePrefs((s) => s.sleepMinutes);
  const reduceMotion = usePrefs((s) => s.reduceMotion);
  const light = usePrefs((s) => s.light);
  const set = usePrefs.getState();

  return (
    <Section label="Desktop" tip="How the desktop, its windows and its taskbar behave">
      <div className={styles.stack}>
        <Switch checked={restore} onChange={(v) => set.setRestore(v)} label="Reopen my windows at start" tip="Bring back the windows you had open, where you left them. They start asleep, except the one you were using" />

        <div className={styles.row}>
          <span id="desk-light" data-tip="How much Toolbox glows and moves. The light always means something: ember is working, blue is flow and focus, white pulsing needs you">
            Light
          </span>
          <SegmentedControl<LightLevel> aria-labelledby="desk-light" size="sm" value={light} options={LIGHT_LEVELS} onChange={(v) => set.setLight(v)} />
        </div>

        <div className={styles.row}>
          <span id="desk-autohide" data-tip="When the taskbar slides out of the way">
            Taskbar auto-hide
          </span>
          <SegmentedControl<AutoHide> aria-labelledby="desk-autohide" size="sm" value={autoHide} options={AUTO_HIDE} onChange={(v) => set.setAutoHide(v)} />
        </div>

        <div className={styles.row}>
          <span id="desk-wallpaper" data-tip="The picture or colour behind your windows">
            Wallpaper
          </span>
          <div className={styles.inline}>
            {wallpaper.kind === "picture" ? (
              <span className={styles.file} data-tip={displayPath(wallpaper.path)}>
                {baseName(wallpaper.path)}
              </span>
            ) : (
              <span className={styles.file}>Gradient</span>
            )}
            <Button size="sm" variant="secondary" aria-describedby="desk-wallpaper" data-tip="Pick a picture from your Library" onClick={() => void chooseWallpaper()}>
              Choose from Library…
            </Button>
            {wallpaper.kind === "picture" ? (
              <Button size="sm" variant="ghost" data-tip="Go back to the plain gradient" onClick={() => set.setWallpaper({ kind: "gradient" })}>
                Use gradient
              </Button>
            ) : null}
          </div>
        </div>

        <fieldset className={styles.widgets}>
          <legend className={styles.legend}>Widgets</legend>
          <ul className={styles.list}>
            {widgets.map((w, i) => (
              <li key={w.id} className={styles.widget}>
                <Switch checked={w.on} onChange={(on) => set.setWidgets(setWidgetOn(widgets, w.id, on))} label={WIDGET_META[w.id].title} tip={WIDGET_META[w.id].tip} />
                <span className={styles.move}>
                  <IconButton size="sm" icon="chevron-up" label={`Move ${WIDGET_META[w.id].title} up`} disabled={i === 0} data-tip="Move up" onClick={() => set.setWidgets(moveWidget(widgets, w.id, -1, false))} />
                  <IconButton
                    size="sm"
                    icon="chevron-down"
                    label={`Move ${WIDGET_META[w.id].title} down`}
                    disabled={i === widgets.length - 1}
                    data-tip="Move down"
                    onClick={() => set.setWidgets(moveWidget(widgets, w.id, 1, false))}
                  />
                </span>
              </li>
            ))}
          </ul>
          <p className={styles.note}>On a narrow window the widgets live in the taskbar's Today flyout instead of a column.</p>
        </fieldset>

        <div className={styles.row}>
          <span id="desk-sleep" data-tip="A minimised window unloads after this long to save memory. It keeps its place and wakes when you click it">
            Sleep minimised windows after
          </span>
          <Stepper aria-labelledby="desk-sleep" min={5} max={120} step={5} unit="min" value={sleepMinutes} onChange={(n) => set.setSleepMinutes(n)} />
        </div>

        <Switch checked={reduceMotion} onChange={(v) => set.setReduceMotion(v)} label="Reduce motion" tip="Windows and menus appear without animation, on top of your system setting" />
      </div>
    </Section>
  );
}
