# Toolbox — Phase 28 Spec: The Desktop (tools as programs in windows)

Status: **Approved** (2026-12-13; Q1–Q7 as proposed). Phase 27 (Picks Rounds) is archived in `docs/specs/phase-27.md`. Every earlier rule still holds unless §0 changes it. That includes:
- every tool standing on its own, and every sidebar tool being a pipeline step;
- the file contract (`ResultRow`, Reveal/Open/Save a copy);
- accessibility, light/dark, the performance rules and workspace isolation;
- the camera/microphone, Focus, Foundry and privacy rules.

**What you asked for:** "rewrite the whole UI to be like a desktop OS with programs you are running in windows (the tools). It doesnt have to mirror a desktop exactly, like make sure the info displayed is actually useful. but the design pattern is desktop OS now. You can reference nickeltools repo for how to do this in a web stack, but remember there is always room to improve or optimize or customize further"

**The answer in one paragraph:** Toolbox's main window becomes a **desktop**. The sidebar and the single tool view go away. Every tool, and the Library and Settings, is an **app** that opens in its own **window** on the desktop. You can move, resize, snap, maximise, minimise and close windows, and several can be open side by side, so you can drag a result from one straight into another. A **taskbar** at the bottom has **Start** (search plus every tool), your pinned apps and the running ones. Each button shows the work that app is doing: job progress fills the button, a badge counts what is waiting for you, and a dot means something failed. The right end of the taskbar has the live status that used to be scattered around: Focus, receiving files, clipboard recording, jobs and the workspace. The **desktop surface** itself is only there to be useful. It has **shortcuts** (tools and pipelines) that you can drop files on, and a column of **widgets** with real data: what's running, what needs you, your latest results, the projects you can pick up again, and what's scheduled next. Windows that are out of the way **sleep**, which frees memory and GPU, and wake up when you click them. Your layout comes back the next time you start. The tools themselves barely change: they get a small window contract (keys only reach the focused window, layout follows the window's size not the screen's), and their header moves from the old top bar into their window's title bar.

I studied nickel-tools' `components/desktop` (zustand window store, react-rnd frames, framer-motion dock). This spec keeps its good ideas: snapping with a preview, animations from the launching icon's real position, animating only programmatic frame changes, and focus taken in the capture phase. It fixes its limits: whole-store subscriptions, z-index that grows forever, no saved layout, nothing refitted when the screen resizes, minimise as a toggle, no keyboard window control, and every minimised app kept running. It also adds no new dependencies: no react-rnd, no framer-motion. Pointer capture, direct style writes and the Web Animations API do the job in a few hundred lines.

---

## 0. Rule amendments (need your OK)

**0.1 The shell is a desktop.** CLAUDE.md's "Desktop shell", "Composable tools and pop-outs", "Every tool composes → Shell" and "Polish rules" sections are rewritten for windows:
- **One header row** is now the **window's title bar**: `<ToolHeader>` portals into the title bar of the tool's window, not into a shell top bar. "Never repeat a title" means the window title appears once, in its title bar.
- **The sidebar is gone.** Its groups, Pinned and Recent move to Start and the taskbar. Mod+1…9 open or focus the taskbar's apps.
- **Studio mode becomes full screen.** A window can go **full screen**: it covers the whole desktop and the taskbar hides. Bespoke tools (Paint+, Flipbook, Glam, Foundry) may start full screen, as Studio mode did. `leaseStudio` (Picks Rounds) now means "this window is full screen while leased". The job tray, toasts and palette stay reachable as before.

**0.2 Size rule.** "Every view must work at 960 × 600" becomes:
- every app works in a window at its declared minimum content size (§4.3; the default is 900 × 540, the old tool area at 960 × 600);
- every app works **maximised** in a 960 × 600 main window.

**0.3 Drags cross desktop windows.** "Drags don't cross windows" still holds for OS windows (pop-outs). Desktop windows share one page, so a file dragged from one desktop window drops into another, exactly like dropping it on a sidebar tool did.

**0.4 Camera and microphone: one more automatic stop.** "When the window is hidden or minimised" now also covers Flipbook's **desktop window** being minimised, put to sleep, closed or covered by a full-screen window. It still covers the main OS window being hidden or minimised. Nothing else changes: Flipbook is in the main OS window, which holds the permission.

---

## 1. Goals and non-goals

**Goals**
1. **Several tools at once.** Open, arrange and switch between tools like programs. Results move between them by drag and drop.
2. **The pattern of a desktop OS, built for this app.** Windows, a taskbar, Start, a desktop and widgets, each one showing something you'd act on. There is no decoration for its own sake: no clock (your OS has one), no fake file manager, no fake system settings.
3. **Status where you look.** Every app's progress, waiting work and failures are visible on its taskbar button without opening it.
4. **Fast.** Dragging and resizing run at 60 fps with several windows open. Start-up stays light: only the focused window loads at launch. Windows out of the way sleep.
5. **Keyboard complete.** Every window operation has a shortcut, and keys only reach the window you're in.
6. **Tools barely change.** The window contract is a handful of hooks, enforced by tests, plus a mechanical sweep.

**Non-goals**
- Several windows of the same tool (two Paint+ documents side by side). Tools have one store each today; this is a candidate for a later phase (§20).
- A frameless native main window. The OS title bar stays on Windows; macOS keeps its hidden-inset title bar.
- Desktop parts (a tool's preview as its own *desktop* window). `PartFrame` pop-outs stay OS windows, for second screens.
- A file manager. The Library is the file app.
- Virtual desktops. Workspaces already separate your worlds.
- New backend features, apart from §12.

---

## 2. The picture

**1920 × 1080 (dark)**
```
┌────────────────────────────────────────────────────────────────────────────────────────────────┐
│  ▣ Downloader   ⠿ Video URL  [ Download ]                       ⤢ ─ □ ✕ │  ┌─ Working on it ──┐│
│ ┌───────────────────────────────────────────────────────────────┐        │  │ yt-dlp  ▓▓▓░ 62% ││
│ │                                                               │        │  │ Stems   queued   ││
│ │   (tool content)              ┌─────────────────────────────────────┐ │  ├─ Needs you ──────┤│
│ │                               │ ✎ Paint+ — Fox sketch •   ⤢ ─ □ ✕ │ │  │ Pipeline: 2 checks│
│ └───────────────────────────────│                                     │─┘  ├─ Latest results ─┤│
│  ⧉ Proofs to picks   ⬚ Stems    │      (tool content)                 │    │ ▢ ▢ ▢ ▢          ││
│  ⧉ Upscale             ✂ Trim   │                                     │    │ ▢ ▢ ▢ ▢          ││
│  (desktop shortcuts: drop files └─────────────────────────────────────┘    ├─ Pick up again ──┤│
│   on them)                                                                  │ Fox sketch · 2 m  ││
│                                                                             ├─ Next up ────────┤│
│                                                                             │ Morning work 7:00 ││
├────────────────────────────────────────────────────────────────────────────────────────────────┤
│ ⊞ │ ▤Library │ ⤓Downloader▓▓▓ │ ✎Paint+• │ ⧉Pipelines ② │ ◎Picks │ …      ◉Focus 24m  ⇣  ▣3  ☰ ▌│
└────────────────────────────────────────────────────────────────────────────────────────────────┘
  Start   pinned + running (progress fill, badges, dots)          status area (Focus, receiving,
                                                                  clipboard, jobs, workspace) + show desktop
```

**960 × 600:** new windows open maximised and the widgets fold into the taskbar's **Today** flyout. When the focused window is maximised and the main window is shorter than 760 px, the taskbar auto-hides: a 2 px edge brings it back, and so do Mod+K and hovering with a drag.

---

## 3. Words

| Word | Meaning |
|---|---|
| **App** | Something that opens in a window. Every visible module, plus the Library and Settings. `AppId` is the module id, or `"library"`/`"settings"`. |
| **Family** | Tools that share one store (`registerSharedStoreFamily`: today only Video Editor + Edit Studio). A family is **one window** that shows one member at a time. Variants with their own store (Subtitles on Transcribe, Selective Color on Color Grader) get their own windows, as their pop-outs already do. |
| **Window** | One open family or app on the desktop. `WindowId` is the family's first registered `AppId` (`familyRoot`), else the app id. |
| **Awake / asleep** | An awake window's React tree is mounted. An asleep window keeps its frame on the desktop and its button on the taskbar, but its tree is unmounted (§4.7). |
| **Desktop area** | The main OS window minus the taskbar. That is where windows live. |
| **Pop out** | Moving a window into its own **OS** window (the existing tool windows). It leaves the desktop until you bring it back. |

---

## 4. Window manager (`frontend/src/desktop/`)

### 4.1 State (frozen in W0: `desktop/types.ts`)

```ts
export type AppId = string;             // module id | "library" | "settings"
export type WindowId = AppId;           // the family's base app id
export interface Frame { x: number; y: number; w: number; h: number }   // CSS px, desktop-area coordinates
export type SnapZone =
  | "left" | "right" | "top-left" | "top-right" | "bottom-left" | "bottom-right"
  | "left-third" | "center-third" | "right-third" | "left-two-thirds" | "right-two-thirds";
export type WindowMode = "normal" | "maximized" | "fullscreen";

export interface WindowState {
  id: WindowId;
  app: AppId;              // the family member shown
  frame: Frame;            // the normal frame (kept while maximised/snapped/full screen)
  mode: WindowMode;
  snap: SnapZone | null;   // a normal-mode window placed by a snap; its rect comes from the zone
  minimized: boolean;
  awake: boolean;
  /** Full screen only because the tool leased it (Picks Rounds); ends when the lease does. */
  leased: boolean;
  /** Monotonic counter of the last focus (not a time); orders the switcher and the sleep policy. */
  focusSeq: number;
  /** Set by the tool (§11.4): shown in the title bar, taskbar preview and the switcher. */
  doc: { name: string; dirty: boolean } | null;
  openedAt: number;        // ms, for "opened 2 h ago" on a sleeping card
}

export interface DesktopState {
  windows: Record<WindowId, WindowState>;
  order: WindowId[];        // back → front; z-index = base + index (never grows)
  focused: WindowId | null; // null = the desktop itself
  seq: number;
  showingDesktop: { restore: WindowId[] } | null;
}
```

The store is a zustand store, `useDesktop`. Every consumer selects narrowly: `useWindow(id)`, `useOrder()`, `useFocused()` with stable references. No component subscribes to the whole state. A frame being dragged or resized is **not** in the store (§4.4).

### 4.2 Actions (`desktop/store.ts`)

| Action | Behaviour |
|---|---|
| `open(app, o?: {handoff?, from?: DOMRect, mode?, focus?=true})` | Finds the window of `app`'s family. If none, creates it at the placement (§4.3) and awake. Sets `app` (the member to show), un-minimises, wakes and focuses. A handoff is stored with `useUI.handOff` semantics, keyed by module id as today. `from` is the launcher's rect, for the open animation. Returns the `WindowId`. |
| `focus(id)` | Moves it to the front of `order`, bumps `focusSeq`, wakes it and un-minimises it. It is a no-op when the window is already focused, so it does no store write (this is checked first, in the capture-phase pointerdown). |
| `minimize(id)` / `restore(id)` | Explicit, never a toggle. Minimising focuses the next window in `order` that isn't minimised, or the desktop. |
| `toggleMaximize(id)`, `setMode(id, mode, {leased?})` | Full screen hides the taskbar for that window. `leased` full screen ends when the tool calls `leaseStudio(null)`. |
| `snap(id, zone \| null)` | Places the window in a zone's rect; `null` restores the normal frame. |
| `commitFrame(id, frame)` | Called at the end of a drag or resize. Clears `snap` and sets mode `normal`. |
| `close(id)` | Runs the window's before-close flush (§11.6, `useBeforePopOut`'s registry), then removes it. A flush failure keeps it open and toasts why. |
| `sleep(id)` / `wake(id)` | §4.7. |
| `showDesktop()` | Toggles: minimises every window and remembers them, then a second call restores them. |
| `cycle(dir)` | The switcher (§10): most recently focused first. |
| `popOut(id)` | Flushes, closes the desktop window and calls `popOutTool(app)`. While the OS window is open (`useToolPoppedOut`), the taskbar shows the app with an "in its own window" mark, and clicking it focuses the OS window. "Bring back" in that OS window closes it and calls `open(app)`. |

`useUI` stays as the compatibility layer, so most call sites don't change:
- `navigate(view)` → `open(view)`;
- `handOff(h)` → stores the handoff and calls `open(h.moduleId)`;
- `view` is kept equal to the focused window's `app`, or `"desktop"` when nothing is focused. Only the shell and the few readers listed in §11 read it, and none of them depends on it being the only tool on screen.

### 4.3 Placement and sizes

- **App sizes** come from `desktop/apps.ts`: `appSize(app) → {w, h, minW, minH}`.
  - The default is 1180 × 760, with a minimum of 900 × 540 (content size, excluding the title bar).
  - Small tools declare less. Clipboard, Dev Utilities, Local Chat, Text to Speech, BPM & Key, Compress, Exif and Hash use 720 × 560 with a minimum of 480 × 360.
  - Settings is 980 × 720. The Library is 1280 × 820.
  - W4 checks each tool at its minimum and adjusts the table.
- **First open:** the last frame used for that app (persisted per app, §13), clamped to the desktop area. Otherwise the window is centred, then cascaded 28 px down and right per window already open, cycling every 6.
- **Small desktops:** when the desktop area is under 1280 × 760, new windows open **maximised**. Their normal frame is still computed, so un-maximising gives a sensible window.
- **Constraints:** a window keeps at least 120 px of its title bar inside the desktop area, never goes above the top (or above the 32 px macOS strip, §5.6), and never shrinks below its minimum. When the desktop area resizes, maximised, snapped and full-screen windows refit, and normal windows are re-clamped (nickel-tools refit nothing).

### 4.4 Drag, resize and snap

- **Our own code, no library:**
  - `pointerdown` on the title bar (not on a control) → `setPointerCapture`;
  - moves are coalesced to one `requestAnimationFrame` and written straight to the frame element's `style.left/top/width/height`, with no React render;
  - `pointerup` → `commitFrame`.
- **Frames use `left/top`, never `transform`**, so the containing block of `position: fixed` elements inside tools doesn't change. Those elements' viewport maths keep working (§11.3).
- **Handles:** 8 resize handles, 6 px wide (10 px at the corners), outside the content. Resizing respects the minimum size.
- **Edge snapping while dragging:** the pointer within 8 px of an edge of the desktop area shows a translucent preview of the target zone, under the window.
  - Left or right edge → that half; the top or bottom 22 % of that edge → the quarter.
  - Top edge → maximise.
  - The preview animates in (120 ms; none with reduced motion). The zone is only computed when the pointer changes region, not on every move.
- **Magnet:** while dragging or resizing, a window edge within 8 px of another visible window's edge, or of the desktop's edge, snaps to it. Hold Alt to turn it off.
- **Dragging a maximised or snapped window** restores its normal size under the pointer, keeping the grab point proportional, as desktop OSes do.
- **Double-click the title bar** toggles maximise.
- **Snap layouts:** hovering the maximise button for 400 ms opens a small flyout with the zone layouts (halves, quarters, thirds, two thirds + one third). It also opens with Mod+Alt+Z. A click places the window.
- **Shields during a drag or resize:** `body[data-wm-interacting]` turns off pointer events on all window content (`iframe`, `canvas`, `video` included), so content never steals the pointer mid-drag. The cursor is set on `body`.
- **Live resize:** content re-lays out live. `useAppWindow().resizing` is true during the gesture, so heavy tools (Paint+, the editor preview, the Visualizer) may wait for the end to reallocate GL buffers; they keep the old buffer scaled until then.

### 4.5 Focus and stacking

- Each window's frame takes focus in `onPointerDownCapture`, so the click still goes through to the content. Clicking an unfocused window both focuses it and does what you clicked (Windows' behaviour). The capture handler returns early when the window is already focused.
- **z-index:** windows sit in the window layer, at `100 + index in order`. The taskbar, flyouts, the palette, toasts, the tooltip layer and the drop overlay are layers above it with fixed z-indexes (`desktop/layers.ts`).
- Each window frame has `isolation: isolate`. A tool's internal z-indexes can't climb over the taskbar or other windows, and a tool's modal paints at its own window's depth.
- **DOM focus:** focusing a window from the taskbar, the switcher or a shortcut restores the element that last had focus in it (remembered on `focusout`). Otherwise it focuses the window's content root (`tabIndex=-1`).
- **Inactive windows:** a flatter shadow and a dimmed title bar (text `--text-2`, controls at 0.7). Their content looks the same, so you can read and compare.

### 4.6 Animations (Web Animations API, `desktop/motion.ts`)

- **Open:** from the launching element's rect (`from`) to the frame, scale + fade, 180 ms `--ease-panel`. With no `from` (a shortcut, a handoff), it scales from 0.96.
- **Minimise:** to the taskbar button's rect (`[data-taskbar-app="<id>"]`), 160 ms. Restore runs it in reverse.
- **Close:** fade + 0.97 scale, 120 ms. The tree unmounts after the animation.
- **Maximise, snap and refit glide** (180 ms on left/top/width/height) only when the window manager moves the frame. A drag is always 1:1. This is nickel-tools' `frameAnimating` idea.
- `prefers-reduced-motion: reduce`, or Settings → Appearance → Reduce motion, turns all of these into instant changes.

### 4.7 Sleep

The aim is that nobody has to think about memory. A window that is out of the way gives back its memory and GPU and comes back when you need it.

- **When a window sleeps:**
  - At start-up, restored windows other than the focused one start **asleep** (§13).
  - A window that has been **minimised for 20 minutes** sleeps.
  - When more than **6 windows are awake** (heavy apps count 2: Paint+, Flipbook, Glam, Color Grader, Video Editor/Edit Studio, Visualizer, Photo Composer, Lyric Video), the least recently focused one that is minimised or fully covered sleeps. If none is, the least recently focused one that isn't the focused window sleeps.
  - The policy never sleeps the focused window or a window holding a **keep-awake** (§11.6).
- **Going to sleep:** the window runs its `useBeforePopOut` flushers. The pop-out path already proved that every tool with unsaved work can hand it over this way. If a flush fails, it stays awake. Then its React tree unmounts. Jobs it started keep running in Go and still show on its taskbar button.
- **The sleeping card** fills the window with:
  - the app icon and name;
  - `doc.name` ("Fox sketch") when the tool had set one;
  - the app's live jobs (progress) and anything waiting for you;
  - "Asleep since 14:02 · Click to wake".
  
  Any click on it, `focus`, `open` or a handoff wakes it: the tree remounts and the tool restores itself from its saved state, exactly as it does in a fresh pop-out window.
- Sleeping is visible: the taskbar button shows a faint "z" in its tooltip and preview. The window's menu has Sleep / Wake.

### 4.8 Visibility

`useAppWindow().visible` is false when the window is minimised, asleep, or behind a maximised or full-screen window that is above it in `order`. It is also false when the main OS window is hidden (`document.hidden`).

Tools use it to stop **drawing**: preview rAF loops, wall thumbnail work and animated widgets stop. Playback is never stopped by visibility, since an OS app keeps playing music when minimised. The **camera and microphone** are the exception (§0.4).

---

## 5. The window frame (`desktop/window/`)

### 5.1 Title bar (36 px, one row, never wraps)

```
[app icon ▾] [Title — doc name •] [ToolHeader slot ……………………] [composition chips] [⤢] [─] [□] [✕]
```
- **App icon menu (▾):**
  - Family members (switch between Video Editor and Edit Studio). The current one is checked.
  - Pin to taskbar / Unpin, and Add to desktop.
  - Show in Library (this app's results).
  - Pop out into its own window.
  - Full screen (F11 style, Mod+Shift+F).
  - Sleep.
  - Close.
- **Title:** the app name, plus `— <doc name>` when the tool set one, plus `•` when it's dirty. Truncated with the full text in the tooltip. On a narrow title bar, the app name drops first when a doc name exists.
- **ToolHeader slot:** the tool's own header (`<ToolHeader>` portals here). The existing `toolbar-compact` behaviour applies; ToolHeader already sets it when the window is narrow.
- **Composition chips:** CompositionBar in its condensed icon form.
- **Controls:**
  - ⤢ pop out;
  - ─ minimise;
  - □ maximise/restore, which also opens the snap layouts on hover;
  - ✕ close.
  
  They are on the right on both OSes. The macOS traffic lights belong to the OS window, not to these.
- The title bar's empty space is the drag handle. Controls stop propagation so they never start a drag.

### 5.2 Content

The window's content root provides, per window:
- `AppWindowContext` (§11.1);
- `HeaderSlotProvider` (the title bar's slot) and `HeaderPresenceContext`;
- `ClickInHost` and the `ConstituentDrawer` (click-ins open inside their window);
- the tool's `PipelineBanner` (a pipeline waiting on this tool shows inside it);
- an `ErrorBoundary` with a reset that remounts the tool;
- `data-file-drop-target` with `data-window="<id>"` (§11.7);
- `container: app / size` (§11.3);
- `--win-inset` (§11.3), kept up to date during drags.

### 5.3 Full screen

The window covers the whole main OS window and the taskbar hides. A 2 px bottom edge brings the taskbar up as an overlay, and so do Mod+K and a drag over the edge. Esc does **not** leave full screen, because tools own Esc. Leaving goes through Mod+Shift+F, the app icon menu, or the tool's own control (bespoke tools keep their strips' existing "leave Studio" control, now wired to `setMode(id, "normal")`).

### 5.4 OS pop-outs

`ToolWindowShell` (OS tool windows) and `PartWindowShell` are unchanged, except for one addition: the OS tool window's title bar gets **Bring back to desktop**. `PoppedOutPlaceholder` is no longer used in the main window, because the desktop window closes on pop-out.

### 5.5 Dialogs and overlays inside a window

Modals belong to their window (window-modal). A tool's full-cover overlay covers its window, not the desktop (§11.3). App-wide dialogs (the setup overlay, Focus friction, quit) stay desktop-wide.

### 5.6 macOS

The hidden-inset OS title bar stays.
- The desktop area's top 32 px is an OS drag strip (`--wails-draggable: drag`) that holds the traffic lights.
- Normal windows can't go above it.
- A **maximised** window's title bar takes that strip: 78 px of left padding for the traffic lights, and its empty parts drag the OS window.
- `InvisibleTitleBarHeight` in `main.go` goes from 44 to 32.

On Windows the native title bar stays. W5 sets its text to `"<focused app> — Toolbox"` (`DesktopService.SetMainTitle`, §12), so Alt+Tab names what you're doing.

---

## 6. Taskbar (`desktop/taskbar/`, 44 px, bottom)

```
[⊞ Start] [pinned + running apps ………………… overflow ⋯] [status area] [▌show desktop]
```

### 6.1 App buttons

- **Order:** pinned apps first, in your order (drag to reorder), then the running apps that aren't pinned, in open order. The default pins are Library, Pipelines, plus your old sidebar pins (§13).
- **Content:** icon, plus the label when there is room (running apps first, ≤ 140 px). The bar never wraps: `useElementSize` measures it, labels drop first, and then the extra buttons go into a `⋯` overflow menu. Pinned apps that aren't running show only their icon.
- **States:**

| State | Look |
|---|---|
| Not running | icon only, no underline |
| Running | short underline |
| Focused | long accent underline + raised background |
| Minimised | underline at 50 % opacity |
| Asleep | underline dotted |
| Popped out | small ↗ corner mark; click focuses the OS window |
| Jobs running | the button's background fills left → right with the app's aggregate progress (`--accent` at 18 %); an indeterminate job animates a slow stripe (static with reduced motion) |
| Waiting for you | numeric badge: pipeline cells (`useNeedsYou`), Foundry items (`useFoundryNeedsYou`), and any app's failed jobs not yet seen |
| Failed job unseen | red dot; cleared when the window is focused |
| Focus session / receiving | the existing indicators of Focus Lock and Local File Transfer move onto their buttons |

- **Click** (Windows' taskbar semantics, which fix nickel's toggle): not running → open; running and not focused → focus; focused → minimise.
- **Middle-click / Shift+click:** the same as a click (a second window of one app isn't possible yet, §1).
- **Hover (500 ms) → preview card:**
  - title and doc;
  - live jobs, up to 3, with progress and Cancel;
  - the last result, with Reveal/Open;
  - "Asleep" or "In its own window".
  
  It is not a screenshot (that isn't possible cheaply in a webview), but it is more useful than one.
- **Right-click → jump list:**
  - recent results of this app (5, draggable, double-click opens);
  - recent projects of this app (from `LibraryService.Places`);
  - Pin/Unpin, Add to desktop, Pop out, Close.
- **Drop target:** dragging files over a button for 600 ms brings its window up (opening it if needed), so you can drop into it. Dropping on the button itself hands the files to the app, as a sidebar drop did.

### 6.2 Start (`desktop/start/`, Mod+K or the ⊞ button)

A panel rising from the bottom left: 640 × min(720, desktop height − 16).
- **Search box first**, focused. It is the existing palette engine: tools, commands, settings, recent files, pipelines. Typing filters everything below. Enter runs the top hit. Mod+K opens Start with the search focused; "Search" in the palette sense isn't a separate thing any more.
- **Pinned:** a grid of your pinned apps; drag to reorder.
- **All tools:** grouped by category, exactly the old sidebar groups (`useNavGroups`), with variants nested under their base and "Coming soon" collapsed at the end. Each tool shows its icon, name and tagline on one line.
- **Recent:** the last 5 apps used and the last 5 results. Results are draggable.
- **Footer:** the workspace chip (switch workspace), Settings, Setup (re-run the first-run setup), and Keyboard shortcuts.
- Every tool item is draggable to the taskbar (pin), to the desktop (shortcut) and onto files. It is also a drop target: drop files on a tool in Start to open it with them.

### 6.3 Status area

From left to right, each item shows only when it has something to say, except Jobs and Notifications:
1. **Focus** (`FocusPill`, unchanged behaviour): the time left, the profile, and the friction to end.
2. **Receiving files** (Local File Transfer is listening): a pulsing ⇣. Click → that app.
3. **Clipboard recording:** a dot while recording. Click → Clipboard. This rule already exists; the status area is now where it shows in the main window.
4. **Jobs:** the count of running and queued jobs, with a ring for overall progress. Click or Mod+J → the **Activity** flyout (§9).
5. **Today:** a flyout with the widgets (§8.2). It is shown only when the desktop's widget column is hidden or covered.
6. **Workspace** name, when it isn't Personal (the `WorkspaceChip`).
7. **▌Show desktop:** a 6 px sliver at the far right. Click or Mod+Backslash. Hovering it for 600 ms while dragging files shows the desktop, so you can drop on a shortcut.

### 6.4 Auto-hide

Setting `desktop.taskbar.autoHide`: `never` | `short` (default) | `always`. With `short`, the taskbar hides while the focused window is maximised and the main window is shorter than 760 px. A hidden taskbar comes back for a 2 px edge, Mod+K/Mod+J, a drag over the bottom edge, or a toast that needs a click.

---

## 7. Banners and toasts

- **Toasts** sit bottom-right, above the taskbar. Completion toasts are skipped when the job's app window is focused and visible. That replaces "when the tool is on screen", and `announceWhenDone` is unchanged.
- **ToolsFolderBanner** (the tools folder is missing): a desktop-wide strip at the top of the desktop area. It is the only desktop-wide banner.
- **PipelineBanner** moves inside the window of the tool it concerns (§5.2).

---

## 8. The desktop surface (`desktop/surface/`)

### 8.1 Wallpaper and shortcuts

- **Wallpaper:** a calm gradient from tokens (`--desk-bg-1/2`, light and dark), or a **picture from your Library** (Settings → Desktop → Wallpaper → "Choose from Library"), dimmed 20 % in dark mode for legibility. The picture is read with `wholeImageUrl`.
- **Shortcuts:** icons on a grid (88 × 84 cells, flowing down columns from the top left). A shortcut is a tool **or a pipeline**:
  - **Double-click or Enter** → open (a pipeline opens Pipelines on it).
  - **Drop files on one** → the tool opens with them, or the pipeline **runs** on them (`Runner.Start` with those inputs, the same as dropping on the pipeline's card today). A run toast confirms it.
  - **Drag** to rearrange. Positions snap to the grid and are persisted.
  - **Right-click:** Open, Run on files… (pipelines), Rename label, Remove from desktop.
  - **Selection:** click selects, Ctrl/Shift extend, a rubber-band selects on empty desktop, Delete removes the shortcuts (never anything else). Arrow keys move the selection, as on a real desktop.
- **Default shortcuts:** your old sidebar pins, the 4 most-used tools from `recentTools`, and the template pipeline you used last, if any.
- **Right-click on the empty desktop:** New shortcut… (opens Start in pick mode), Arrange by name, Show widgets / Hide widgets, Change wallpaper…, Desktop settings.
- **Dropping files on empty desktop** opens the existing "Where should these go?" chooser (`DropOverlay`).

### 8.2 Widgets

The widgets are a right-hand column, 320 px wide, shown when the desktop area is at least 1280 px wide. Otherwise they live in the taskbar's Today flyout. Windows cover them like any desktop; Show desktop reveals them. Each widget can be turned on or off and reordered (Settings → Desktop, or the widget's ⋯). Every widget is a list of things you can act on, and is empty-state silent: a widget with nothing to show collapses to its header.

| Widget | Shows | Actions | Data |
|---|---|---|---|
| **Working on it** | running and queued jobs: app icon, title, progress, ETA when the job reports one; then the last 3 finished | Cancel; click → the app's window; finished rows have Reveal/Open | `useJobs` (narrow selectors) |
| **Needs you** | pipeline cells waiting (grouped by pipeline), Foundry items waiting for review, Picks sessions mid-round, failed jobs you haven't seen | click → the right window and place (Pipelines → Needs you, Foundry item, Picks session) | `useNeedsYou`, `useFoundryNeedsYou`, jobs, `LibraryService.Places` (Picks) |
| **Latest results** | the last 12 outputs as thumbnails (4 × 3) | drag out (a file drag), double-click opens, right-click = `FileActions` (Send to, Reveal, Open, Save a copy) | `LibraryService.Recent`, `lib/thumbs.ts` |
| **Pick up again** | the 5 most recent projects (thumb, name, app, "2 h ago") | click → open that project in its tool (§12 `Handoff.project`) | `LibraryService.Places().projects` |
| **Next up** | the next 3 scheduled pipeline fires, watch folders (how many, last seen), the Focus session if one is on | click → Pipelines / Focus | `usePipelines` (schedules, watch state), `useFocus` |

Widgets refresh on the events their stores already get, not by polling. Latest results and Pick up again reload on `outputs:changed`/`projects:saved` (existing events), at most once a second.

---

## 9. Activity (Mod+J)

The job tray becomes a flyout from the taskbar's Jobs item: 440 × up to 70 % of the desktop height, anchored bottom-right.
- It contains `JobTray`'s content unchanged: jobs, logs, batch results, failed-seen behaviour.
- Above it, **Notifications:** the last 30 toasts of this session, so a toast you missed can be found again, with their actions (Reveal etc.).
- The flyout never covers a modal.

---

## 10. Keyboard

Global shortcuts work everywhere, unless a text field has focus where noted. Window shortcuts act on the focused window. Everything else goes to the focused window only (§11.2).

| Keys | Does | Note |
|---|---|---|
| Mod+K | Start, search focused | existing |
| Mod+1…9 | taskbar app n: open / focus / minimise if focused | was: sidebar tool n |
| Mod+\` / Mod+Shift+\` | switcher: hold Mod, tap \` to move, release to focus (most recent first; cards show icon, title, doc, live job) | new |
| Mod+Shift+W | close the focused window | new (Mod+W is left to the OS and to Wails' macOS menu) |
| Mod+M | minimise the focused window | new |
| Mod+Shift+M | restore the last minimised window | new |
| Mod+Alt+↑ / ↓ | maximise / restore (from maximised) or minimise (from normal) | new |
| Mod+Alt+← / → | snap left / right half; repeat to cycle the thirds | new |
| Mod+Alt+Z | snap layouts for the focused window | new |
| Mod+Shift+F | full screen on/off | new |
| Mod+Backslash | show desktop / bring windows back | was: toggle sidebar |
| Mod+J | Activity | existing |
| Mod+L, Mod+, | Library, Settings (open / focus) | existing; the Downloader still owns Mod+L while it is focused |
| Mod+O | the focused window's "add files" | existing, now scoped |
| ? | shortcuts overlay (now with a Windows section) | existing |
| F6 / Shift+F6 | move keyboard focus between the taskbar, the desktop and the focused window | new, for accessibility |

W0 adds `desktop/keys.test.ts`, which collects every combo bound under `src/` and fails on a collision between a global shortcut and a tool's. Mod+D stays with Paint+ and the editor; nothing new uses it.

---

## 11. The tool contract (what changes for tools)

### 11.1 `useAppWindow()` (`desktop/window/context.ts`, frozen in W0)

```ts
export interface AppWindowInfo {
  id: WindowId; app: AppId;
  focused: boolean; visible: boolean; resizing: boolean;
  mode: WindowMode; minimized: boolean;
  /** Content box size (CSS px); updates once per frame at most. */
  size: { w: number; h: number };
  /** The content root (for container-relative positioning). */
  root: HTMLElement | null;
}
export function useAppWindow(): AppWindowInfo | null;   // null outside any window (e.g. desktop widgets)
export function isWindowFocused(id: WindowId): boolean; // non-React code (paint canvasInput, sourceDrag)
```

OS tool and part windows provide the same context: `focused` comes from `document.hasFocus()`, `visible` is `!document.hidden`, and `size` is the viewport. Tools therefore use one API wherever they run.

### 11.2 Keys reach only the focused window

- `useShortcut` (`lib/shortcuts.ts`) scopes itself: inside a window, it fires only while that window is focused and awake. A new option, `global: true`, is for shell shortcuts only.
- **New** `useWindowKey(type: "keydown" | "keyup", handler, {capture?})` in `lib/shortcuts.ts`. It binds on `window` exactly as the tool does today, but drops events unless the calling window is focused.
- **Sweep:** the 35 raw `addEventListener("keydown"/"keyup")` sites (the W0 allow-list; W4a and W4b empty it, §20) move to `useWindowKey`. Non-React sites take an `isWindowFocused(id)` guard. Popover and dialog Esc listeners that are only bound while their popover is open may stay, since an open popover belongs to the focused window, but they move too, for uniformity.
- **Enforcement:** `src/architecture.test.ts` fails on `addEventListener("keydown"|"keyup"` outside `lib/`, `desktop/`, `shell/`, `components/TooltipLayer.tsx` and `views/setup/`.

### 11.3 Layout follows the window, not the screen

- **`useMediaQuery`** (`lib/media.ts`) becomes window-aware. Inside an `AppWindow`, width and height features (`max-width`, `min-width`, `max-height`, `min-height`, joined by `,` or `and`) are evaluated against the window's content size. Other features (`prefers-reduced-motion`, colour scheme) still go to `matchMedia`. The 12 call sites don't change.
- **CSS:** the window content root is `container: app / size`.
  - The 11 CSS files with width/height `@media` rules move to `@container app (…)`.
  - The 51 `vh`/`vw` uses in tool CSS move to `cqh`/`cqw`.
  - A CSS check in `npm run check` (`scripts/check-css-viewport.mjs`) fails on width/height `@media` or `vh`/`vw` outside `shell/`, `desktop/` and `styles/`.
- **Full-cover overlays:**
  - Each window frame sets `--win-inset: <top> <right> <bottom> <left>`: its content box's distances from the viewport edges, updated in the same rAF as a drag. Outside windows it is unset.
  - The ~25 `position: fixed; inset: 0` overlays (modals, sheets, Picks' loupe, the editor's export dialog, …) change to `inset: var(--win-inset, 0)`, so they cover their window.
  - `components/Modal` and `ConfirmDialog` do it once for everyone.
  - Popovers placed with JS in viewport coordinates (MenuButton, ContextMenu, EffectPicker, CellPopover…) keep working unchanged, because frames use `left/top` (§4.4).
  - The 12 files reading `window.innerWidth/innerHeight` for clamping clamp to the window's content rect instead (`useAppWindow().root.getBoundingClientRect()`), with a `lib/viewport.ts` helper `viewportRect(el)` that returns the window's rect inside a window and the viewport outside one.
- **W0 spike:** confirm in WebView2 (and the mac WebKit) that `container-type: size` on the content root doesn't become the containing block of `position: fixed` descendants (Chromium dropped layout containment from `container-type`). If it does, the container moves to an inner wrapper with `position: absolute; inset: 0`, and the fixed elements are handled by `--win-inset` as above. Record the result in DECISIONS.

### 11.4 Title, dirty state, keep-awake

- `useWindowDocument(name: string | null, dirty = false)`: the window's `doc`. It is adopted by the project tools (Photo Composer, Video Editor/Edit Studio, Post Builder, Paint+, Flipbook, Picks, Glam, Color Grader, Lyric Video, Visualizer, Pipelines editor, Vault when unlocked shows "Unlocked").
- `useKeepAwake(reason: string | null)`: holds the window awake and makes the close flow confirm with the reason. Used by:
  - Flipbook while recording or in Shoot mode;
  - any tool while a webview render it owns is running (editor export preview, Glam "Make it move");
  - the Vault while unlocked. Closing locks it, so it confirms "Closing locks the Vault".

### 11.5 Studio → full screen

- `useUI.studio` and `STUDIO_TOOLS` go away. Paint+ and Foundry open full screen when your last session of them was full screen (a per-app `mode` in the persisted frames).
- `leaseStudio(id)` → `setMode(windowOf(id), "fullscreen", {leased: true})`, and `leaseStudio(null)` restores the previous mode.
- Bespoke tools' "Studio" toggles call `setMode`. The callers are the 10 files listed under `leaseStudio/studio` (W4).

### 11.6 Handoffs, flushing, commands

- `openTool`, `openToolItems`, `useToolHandoff` and `takeHandoff` are unchanged in signature. Opening a tool now opens or focuses its window. The `{ window }` option (an OS pop-out key) still targets OS windows.
- `useBeforePopOut(moduleId, flush)` is unchanged and is now also run before sleep and close. It gets the alias `useBeforeLeave` for new code.
- **Commands are scoped:**
  - `useCommands` inside a window registers under that window. The registry key becomes `<scope>\u0000<id>`.
  - The palette (Start) lists the focused window's commands first, under its app name, then global ones. Then come other windows' commands, labelled "Paint+: Export…", and running one focuses that window first.
  - `runAddFiles` (Mod+O) uses the focused window's `tool.addFiles`.
- **ToolHeader's Show in Library**, `PartFrame` and `CompositionBar` read `useAppWindow().app` instead of `useUI.view`.

### 11.7 Drops

- **OS file drops** (`files:dropped` with coordinates) route to whatever is under the pointer:
  - a window's content → that app, through its existing `data-file-drop-target` handling;
  - a taskbar button, a Start tool or a desktop shortcut → that app or pipeline;
  - empty desktop → the chooser.
  
  `dropRouting.ts` gains the window lookup (`[data-window]`); its rules otherwise stay as they are.
- **In-app drags** (`lib/fileDrag.ts`) work across desktop windows, the taskbar and shortcuts with the same rules. Hovering a background window's content for 600 ms during a drag brings it to the front.

---

## 12. Go changes (small)

1. **`Handoff.project`** (frontend type, `state/ui.ts`): `{ id: string }` opens that project. Photo Composer, Video Editor, Edit Studio, Post Builder, Paint+, Flipbook and Picks handle it with their existing "open project" code. `views/library/Places.openProject` uses it, which removes the "pick it from its projects" toast. This is frontend only.
2. **`DesktopService.SetMainTitle(title string)`**: sets the main OS window's title (Windows, so Alt+Tab names the app). It is ignored on macOS and called at most every 250 ms.
3. **`main.go`:** `InvisibleTitleBarHeight: 32`.
4. **Bindings** regenerated by the architect after W0.

Nothing else in Go changes. Jobs, events, pop-outs and the relay are as they are.

---

## 13. Persistence and migration

- **`localStorage["toolbox.desktop"]`** (per workspace, because WebView storage is per workspace). Only the main window writes it.

```ts
interface DesktopPersisted {
  v: 1;
  open: { id: WindowId; app: AppId; mode: WindowMode; snap: SnapZone | null; minimized: boolean }[];  // back → front
  focused: WindowId | null;
  frames: Record<AppId, Frame & { mode?: WindowMode }>;  // last normal frame (+ full-screen preference) per app, kept after close
  area: { w: number; h: number };                        // desktop size when saved; frames are rescaled if it changed by > 20 %
  pins: AppId[];
  shortcuts: { kind: "tool" | "pipeline"; id: string; label?: string; col: number; row: number }[];
  widgets: { id: "jobs" | "needs" | "results" | "continue" | "next"; on: boolean }[];
  wallpaper: { kind: "gradient" } | { kind: "picture"; path: string };
  autoHide: "never" | "short" | "always";
  restore: boolean;   // reopen windows at start (default true)
}
```

- **Writes** are debounced to 500 ms and never happen during a drag.
- **Reads** are validated field by field: unknown apps are dropped, frames are clamped, and anything malformed falls back to defaults. It never throws.
- **Start-up:** with `restore` on, every saved window comes back with its frame. Only the focused window is awake; the others are asleep (§4.7) and load nothing. With `restore` off, or on the very first run of the desktop, the desktop opens with the old `toolbox.ui.view` tool open, if it was a tool.
- **Migration from `toolbox.ui`**, once, when `toolbox.desktop` is absent:
  - `pinned` → `pins` (after Library and Pipelines), and also desktop shortcuts;
  - `recentTools` → Start's Recent and the extra default shortcuts;
  - `view` → the first window;
  - `collapsedGroups` → Start's collapsed groups.
  
  `toolbox.ui` keeps its `recentTools`, `trayHeight` and `collapsedGroups`; `sidebarCollapsed` and `comingSoonOpen` are dropped.
- **Settings → Desktop** (a new section in `views/SettingsDesktop.tsx`):
  - Reopen my windows at start;
  - Taskbar auto-hide;
  - Wallpaper;
  - Widgets (on/off and order);
  - Sleep windows minimised for N minutes (5–120, default 20);
  - Reduce motion.
  
  These are UI preferences, stored in `toolbox.desktop`, not in Go settings.

---

## 14. Errors and edge cases

- **A tool crashes:** its window's ErrorBoundary shows the error with Reload app. Other windows are unaffected.
- **A tool fails to load** (chunk error): the window shows "Couldn't load <app>" with Try again.
- **An unknown app** in a handoff or a saved state is dropped. An outside tool (`ext-*`) that was removed closes its window with a toast.
- **Module list changes** (`modules:changed`): windows of modules that disappeared close; new outside tools appear in Start.
- **Close while a job runs:** allowed, and the job continues. The taskbar keeps the app as "running jobs" (a button with progress, no underline) until the jobs end, so the progress stays visible.
- **Close while a flush fails:** the window stays open with a toast.
- **Close with a keep-awake:** a confirmation names the reason.
- **Pop-out while asleep:** wake, flush, then pop out.
- **Desktop area smaller than a window's minimum:** the window is maximised and its content scrolls (form tools) or clips (workspace tools); nothing breaks.
- **Main OS window resized:** refit (§4.3), debounced to one rAF.
- **Several monitors:** the main OS window spans one screen; desktop windows live inside it. OS pop-outs remain the way to use a second screen.

---

## 15. Performance budgets (Windows dev box)

| What | Budget |
|---|---|
| Drag or resize a window with 6 awake windows (Library, Downloader, Picks wall with 400 photos, Video Editor idle, Paint+, Pipelines) | p95 frame ≤ 16.7 ms, zero React commits during the move |
| Focus a window (click) | ≤ 1 commit touching only the 2 windows whose focus changed + the taskbar buttons |
| Open an app (chunk cached) | first paint of the frame ≤ 50 ms, tool content as today |
| Wake a sleeping window | as a fresh open of that tool |
| Start-up JS (main window, restored session of 6 windows) | ≤ 0.45 MB (was ≈ 0.4); only the focused tool's chunk loads |
| Taskbar progress | ≤ 1 render per animation frame for all buttons together (jobs progress is already batched per frame) |
| Idle CPU with 6 windows, nothing running | no rAF loops in windows that aren't visible (§4.8) |

The budget is measured with a CDP trace script, `.dev/p28-qa/perf.mjs`, using the existing sandbox DevTools port.

---

## 16. Accessibility

- **Windows:** each window is `role="dialog" aria-modal="false" aria-labelledby=<title id>`.
- **Taskbar:** `role="toolbar"` with roving tabindex across the app buttons.
- **Start:** a `role="dialog"` with the search input as a combobox, as the palette is today.
- **Shortcuts:** a grid with arrow keys.
- **Keyboard parity:** every pointer action has a keyboard path. F6 cycles the regions. Every window operation has a shortcut (§10). The switcher can also be opened from the taskbar's context menu.
- **Focus:** visible focus rings everywhere. Focus is never lost on close: it goes to the next window, else to the taskbar.
- **Reduced motion and reduced transparency:** the latter removes the blur behind the taskbar and flyouts.
- **Contrast:** title bars, taskbar labels and widgets meet 4.5:1 in light and dark.

---

## 17. Visual design

- **No new design language.** The existing tokens, with new desktop tokens in `styles/tokens.css`:
  - `--desk-bg-1/2`;
  - `--win-shadow-active`, `--win-shadow-inactive`;
  - `--win-radius` (8 px; 0 when maximised);
  - `--taskbar-bg` (`--bg-elev` at 86 % + 16 px blur);
  - `--taskbar-h` (44 px);
  - `--titlebar-h` (36 px).
- Windows are solid `--bg-app` with a 1 px `--line` border. There is no glass on windows, because blur over the editor's WebGL costs GPU. Only the taskbar and flyouts use blur.
- The polish rules still apply *inside* windows: no frame inside a window, one divider between regions, dense lists.
- Bespoke tools keep their designs inside their windows. Their title bars use the shared desktop style, so the desktop reads as one system.

---

## 18. Tests and QA

**Unit tests (vitest)**
- `desktop/store.test.ts`:
  - open, focus, minimise, restore, maximise, snap, full screen and lease;
  - close with flush failure, and pop-out;
  - `order` → z mapping;
  - focus fallbacks;
  - cycle order;
  - showDesktop round trip.
- `desktop/placement.test.ts`: cascade, clamping, small-desktop maximise, refit on resize, rescale on a changed area, magnet maths, snap-zone rects.
- `desktop/sleep.test.ts`: the policy table (heavy weights, keep-awake, the focused one never sleeps), and flush before unmount.
- `desktop/persist.test.ts`: round trip, malformed input → defaults, migration from `toolbox.ui`.
- `lib/shortcuts.test.ts`: scoped `useShortcut` and `useWindowKey`.
- `lib/media.test.ts`: window-aware `useMediaQuery`.
- `lib/commands.test.ts`: scoped registry and palette order.
- `desktop/keys.test.ts`: no collisions.
- `architecture.test.ts`: the keydown rule.
- `scripts/check-css-viewport.mjs`.
- **Shell tests rewritten:** the Sidebar tests become Start/taskbar tests (groups, nesting, pins, Mod+digit, the focus dot, Foundry badge). `studio.test.tsx`, `phase14.test.tsx`, `pipelinesShell.test.tsx`, `toolHeader.test.tsx`, `embedShells.test.tsx` and `focusShell.test.tsx` are updated to the window equivalents.
- **Flipbook camera:** a test that minimising, sleeping, closing or covering with full screen stops every track (fake `MediaDevices`).

**QA in the sandbox** (`.dev/p28-qa/`, CDP scenarios with the visual QA harness), at 1920 × 1080, 1180 × 720 and 960 × 600, light and dark:
- open 6 tools;
- drag, snap and magnet;
- maximise, full screen (Paint+, Picks Rounds lease);
- the switcher;
- minimise to sleep (shorten the timer with `TOOLBOX_DESKTOP_SLEEP_MIN=1`, sandbox only);
- restart → layout restored and asleep;
- drag a Latest result into Upscale's window;
- an OS drop onto a background window;
- drop files on a pipeline shortcut → run;
- taskbar progress during a Downloader job;
- Activity and Notifications;
- Start search;
- every tool opened maximised at 960 × 600 (the survey scripts, now opening windows);
- each tool at its minimum size.

Screenshots go in `.dev/p28-qa/shots/`.

---

## 19. Acceptance criteria

1. There is no sidebar and no single-view router. Every tool, the Library and Settings open in desktop windows, and several can be open at once.
2. Windows move, resize (8 handles), snap (edges, layouts, keys), magnet, maximise, go full screen, minimise and close, with the animations of §4.6 and none under reduced motion.
3. The taskbar shows pinned and running apps with focus, minimised, asleep and popped-out states, job progress fill, waiting badges and failure dots. Click semantics follow §6.1. Hover previews and jump lists work.
4. Start finds every tool, command, setting, pipeline and recent file, and lists all tools grouped as the sidebar did.
5. The status area shows Focus, receiving, clipboard recording, jobs and workspace. Activity (Mod+J) has jobs and this session's notifications.
6. The desktop has shortcuts (tools and pipelines, drop to open/run), the five widgets with live data, a wallpaper, and a context menu.
7. Keys reach only the focused window. Every §10 shortcut works. `keys.test.ts`, the keydown architecture rule and the CSS viewport check pass.
8. Tools lay out by their window's size (`useMediaQuery`, `@container`, `cq*`); overlays cover their window; popovers sit where they should in a moved window.
9. Sleep works per §4.7: the layout is restored at start with only the focused window awake, and waking restores each project tool's document.
10. Flipbook's camera and microphone stop on minimise, sleep, close and full-screen cover (§0.4).
11. Drag and drop between windows, onto taskbar buttons and onto shortcuts works for in-app drags and OS drops.
12. The budgets of §15 are met.
13. Every tool works maximised at 960 × 600 and at its minimum window size, light and dark. Each still passes the five "stands on its own" checks inside its window.
14. `go build ./... && go vet ./... && go test ./...`, `gofmt -l .` and `npm run check` are clean. The production build runs.
15. CLAUDE.md is updated (§0 amendments and a "Desktop (Phase 28)" section), and DECISIONS records the build choices.

---

## 20. Work packages

| WP | Owner | Depends on | Files |
|---|---|---|---|
| **W0** foundation | architect | none | The §11.3 spike. `desktop/types.ts`, `store.ts` (actions with real logic for open/focus/min/max/close/order; sleep, snap and persistence stubbed), `layers.ts`, `apps.ts` (size table, family mapping from `Descriptor.Base`), `window/context.ts` (`useAppWindow`, `isWindowFocused`, the OS-window provider). `lib/shortcuts.ts` (scoping, `useWindowKey`), `lib/media.ts` (window-aware), `lib/viewport.ts`, `lib/commands.ts` (scopes), `state/ui.ts` compatibility layer + `Handoff.project` type, `lib/popout.ts` alias. A bare `desktop/DesktopShell.tsx` mounting windows as plain absolute boxes with a title bar slot (enough for W1–W4 to run tools), replacing `Shell` in `App.tsx`. `DesktopService.SetMainTitle` + bindings. `keys.test.ts`, the architecture rule (with the current offenders allow-listed, for W4 to empty), `check-css-viewport.mjs` (same). CLAUDE.md, DECISIONS. |
| **W1** window frame | builder | W0 | `desktop/window/**` (frame, title bar, app menu, drag/resize/snap/magnet, snap layouts, sleeping card, motion, `--win-inset`, ErrorBoundary, per-window providers), `desktop/motion.ts`, `desktop/placement.ts`, `desktop/sleep.ts`, `desktop/switcher/**`, `desktop/persist.ts`; the store's stubbed actions; their tests. |
| **W2** taskbar, Start, Activity | builder | W0 | `desktop/taskbar/**` (buttons, progress, badges, preview, jump list, overflow, auto-hide, status area: moves `FocusPill`, `WorkspaceChip`, the receiving and clipboard indicators), `desktop/start/**` (absorbs `shell/Sidebar.tsx`, `nav.ts` grouping and `CommandPalette.tsx`), `desktop/activity/**` (absorbs `JobTray`, adds Notifications: `components/Toaster` gains a session history), `shell/ShortcutsOverlay.tsx`, `shell/useShellShortcuts.ts`; the rewritten shell tests for these. |
| **W3** desktop surface | builder | W0 | `desktop/surface/**` (wallpaper, shortcuts grid, selection, context menu), `desktop/widgets/**` (the five widgets, also rendered by Today), `views/SettingsDesktop.tsx` + its entry in `SettingsView.tsx`, `shell/DropOverlay.tsx` + `dropRouting.ts` (window/taskbar/shortcut routing); tests. |
| **W4a** tool sweep: media & editor | builder | W0 | `editor/**`, `viz/**` (only the `useAppWindow().visible` pause), `blocks/**`, `workspace/**`, `tools/{video-studio,edit-studio,video-editor,visualizer,lyricvideo,photo-composer,post-builder,grade,selective-color,glam,trimmer,eraser,transcribe,subtitles}/**`: keys (§11.2), viewport (§11.3), `useWindowDocument`/`useKeepAwake`, `Handoff.project`, pausing draw loops. |
| **W4b** tool sweep: everything else | builder | W0 | `components/**` (Modal, ConfirmDialog, MenuButton, ToolHeader, ClickIn, MediaPlayer), `parts/**`, `tools/{paint,flipbook,picks,foundry,pipelines,focus,vault,lan-share,_kit,…every remaining tool}/**`, `views/library/**`: the same sweep, plus studio → full screen (§11.5), the Flipbook camera stops (§0.4) and their tests, and Places using `Handoff.project`. |
| **QA** | architect | all | Integration, `main.go` title height, removing `shell/Shell.tsx` and the dead shell pieces, the survey scripts at 960 × 600, the perf trace (§15), QA (§18), DECISIONS, summary. |

W1, W2, W3, W4a and W4b run in parallel after W0. They don't share files. W2 and W3 both render inside `DesktopShell` through slots that W0 defines (`<Taskbar/>`, `<Surface/>`, `<Widgets/>`), so neither edits the shell. The architecture and CSS allow-lists are emptied by W4a and W4b, each for its own files.

---

## 21. Questions for you (proposed answers in bold; edit if you disagree)

- **Q1. Where the taskbar goes:** **bottom, on both OSes** (Windows is your main machine). macOS keeps a 32 px strip at the top for the traffic lights, which maximised windows use as their title bar.
- **Q2. The sidebar:** **removed, with no "classic" mode.** A classic mode would double the shell to maintain. A maximised window plus Start gives the old one-tool feel when you want it.
- **Q3. One window per tool:** **yes, for now.** Several documents of one tool side by side (two Paint+ canvases, two Picks sessions) needs per-instance stores, so it is proposed as the next phase.
- **Q4. Restore windows at start:** **yes, asleep except the one you were in.** This keeps start-up light.
- **Q5. Sleep threshold:** **minimised 20 minutes, or more than 6 awake** (heavy apps count 2). You can change the minutes in Settings.
- **Q6. Widgets:** **Working on it, Needs you, Latest results, Pick up again, Next up.** Other candidates are AI engine status (memory, Stop), Library disk usage and clipboard recent items. Strike or add.
- **Q7. No clock, no system-style chrome:** **agreed?** Everything on the taskbar and desktop either shows work in progress or gets you to something.

---

## 22. Next phase (proposed)

- **Multiple windows per tool:** per-instance stores for the project tools, so two documents can sit side by side and be snapped together.
- **Desktop parts:** a tool's preview or panel as its own desktop window (the same store, no bridge), alongside OS pop-outs for second screens.
- **Saved layouts:** named arrangements ("Edit session": Video Editor left two thirds, Library right third) that a pipeline or Focus profile can open.

---

## 23. Amendment (2026-12-13, after you used it): every tool on the desktop, in groups; one click is enough

**What you said:** "put all the tools out onto the desktop but in groupings. minimize, and the other two actions require two clicks, one for focus. also drag is a little difficult. like buggy. sometimes they dont move. also the focus thing applies there too. it shouldnt."

- **One click is enough (fixed).** Focusing a window reordered the window elements in the page, which detached the window under the pointer mid-click. So the first click on a background window's minimise, maximise or close was lost, and a drag started on a background window often didn't move. Windows now keep a stable page order and stack by z-index only. A click on any control of any window acts at once, and a drag moves the window on the first try.
- **Every tool on the desktop, in groups.** The surface shows every ready tool, grouped by category (the old sidebar's groups, `CATEGORY_ORDER`, variants right after their base):
  - Each group is a labelled panel of tool icons with a count and a collapse chevron. Collapsed groups are remembered (`DesktopPrefs.collapsedGroups`).
  - The groups flow in columns beside the widget column, and the surface scrolls when they don't fit.
  - **Your shortcuts stay first**, as the **Shortcuts** group (pipelines and tools you added; everything from §8.1 still works there: drop to run, rename, remove).
  - **A tool icon:** a single click opens the tool (it's a launcher, not a file). Dropping files on it opens the tool with them. Dragging it to the taskbar pins it, and dragging it to Shortcuts adds it there. Its right-click menu has Open, Pin to taskbar, Add to Shortcuts and Show its results in the Library.
  - **Keyboard:** Tab moves through the groups, arrows move within a group, and Enter opens.
  - Coming-soon tools aren't shown; Start still lists them.

## 24. Amendment (2026-12-14): Home and one app at a time; no windows

**What you said:** "it's definitely something to do with the drag window mechanism. let's simplify the desktop model to be a screen with all the apps on it and you click and it brings you to one of the apps fullscreened. No windows or anything like that."

(Context: Picks' Flaws round stopped taking likes, dislikes and super likes in your app. It couldn't be reproduced in a sandbox, so the window frame's pointer handling is the suspect.)

- **Home** is the desktop surface: every app in its groups, your Shortcuts and the widgets, above the taskbar.
- **Clicking an app shows it alone**, filling everything above the taskbar (the taskbar auto-hides on short screens as before, so the app gets the whole window). There is nothing to drag, resize, snap, maximise or minimise, and the frame never touches the pointer: clicks go straight to the tool.
- **The app bar** (one row, as before): **Home** (⌂, Mod+Backslash), the app icon menu, the title, the tool's header slot, the composition chips and **Close**. Minimise, Maximise, Pop out and the snap layouts are gone from the bar; "Open in its own OS window" stays in the app menu.
- **Other open apps stay open in the background** (their state and jobs are kept; they sleep after Settings → Desktop's minutes, as minimised windows did). The taskbar lists them; clicking one shows it, clicking the one on screen goes Home. Mod+` switches between them. Mod+M goes Home; Mod+Shift+M brings back the app you left.
- **Closing** the app on screen goes Home. Tools that ask for full screen (Picks Rounds, Paint+ and Foundry Studio mode, Mod+Shift+F) still get the whole screen without the bar; leaving it gives the bar back.
- **Kept for compatibility:** the window store and its types (`WindowState.frame`, `snap`, `mode`), so the window contract (§11), session restore, sleep, keys and Flipbook's camera rules keep working. A restored session shows only the app you were using; frames and snaps are ignored.
- **Removed:** window drag and resize (`useGestures`), snap layouts and their flyout, the snap preview, Mod+Alt+arrows and Mod+Alt+Z.

## Part B status (2026-12-13)

- **"do the new look too":** **§B1 (Forge: the gunmetal-and-light language) and §B3 (Pipelines in light) are approved**, with the look questions as proposed: the light level defaults to Lively (Q5), the light theme becomes Steel (Q6), and Ember stays the main accent with Signal for focus and links (Q7).
- **§B2 (the second-brain tools) approved** ("do whatever makes the most sense and we can morph as needed subsequently"): Q1–Q4 as proposed, so plain `.md` notes, CodeMirror 6, voice memos in Inbox, and all seven tools. The B0 amendments hold.
- **Build notes:** the migrations (0015 second brain tables, 0016 project kinds `workbench` and `board`), the Mind category and `wiring_mind.go` (each tool registers itself from `wiring_mind_<tool>.go`) are the foundation. Builders regenerate bindings in their worktree; the architect regenerates again at each merge. The new widgets (Inbox, Next actions, Continue, Resurface) and the five templates (§B2.9) are wired at integration, after the tools merge.

---
---

# Part B — Second brain, gunmetal and light

Status: **Draft for your review** (2026-12-13). Part A (§0–§22, the Desktop) is approved and being built. Part B builds on it. Nothing in Part B starts until you approve it.

**What you asked for:** "expand on this by making toolbox partly a second brain OS for my technical and creative hobbies. create relevant tools that integrate well into the ecosystem of workflows and all that. also augment the design language to glow and be animated like that. light needs to be a big part of it, including a redesign to pipelines given this. and make the UI look like gunmetal shiny, with glowing and animated light."

**The answer in one paragraph:** Toolbox gets a **memory**. You capture anything from anywhere with one hotkey: a thought, a link, a file, a clipboard item, a voice memo. It lands in an **Inbox**, and from there it becomes a note, part of a project, something to try later, or a tile on a board.
- **Notebook** keeps your notes as plain Markdown files in your Library, with `[[links]]`, backlinks and daily notes. It can embed anything your tools have made.
- **Workbench** tracks hobby projects: next actions, a build log, attached files, time spent, progress photos and numbers over time.
- **Boards** are mood and reference boards.
- **Later** is the queue of things to read, watch and try.
- **Recall** answers questions from everything you've written, transcribed or scanned, using the local model, and cites its sources.
- **Atlas** draws all of it as a constellation of how your notes, projects, files and tools connect.

Every one of these is a pipeline step and a Send to target, so they join the workflows you already have.

The look becomes **Forge**: machined gunmetal surfaces with a sheen that follows the pointer, lit by light that always means something. Ember means working, signal blue means flow and focus, green means done, red means trouble, violet means the local model is thinking, and an ice-white pulse means "this needs you".

**Pipelines** become a circuit of lit conduits. When a run goes, you watch your files travel as light from step to step.

---

## B0. Rule amendments (need your OK)

**B0.1 Light replaces "calm visuals".** Phase 21's calm visuals rule becomes **meaningful light**:
- Motion and glow are allowed and encouraged in the shell, the chrome and the Pipelines graph.
- Every animated light carries a meaning from the vocabulary (§B1.3); nothing glows for decoration alone inside a tool's work area (canvases, photo walls, timelines).
- Reduced motion keeps the light and stops the movement.
- A **Light** setting (Off / Calm / Lively, default Lively) scales it.

**B0.2 Notebook edits its own files.** "Never modify input files in place" still holds. The exception is Notebook, which edits the Markdown notes it owns, inside `<library>/Notes/` only. Edits are atomic writes, and the previous version is kept in `<support>/notes-history/` (30 days). Notebook never edits any other file.

**B0.3 Voice memos (needs your yes, Q3).** The microphone rule ("Flipbook only") gains one more place: **recording a voice memo in Inbox**, in the main window only, never from the capture popup. Every Flipbook safeguard applies:
- the red "Mic on" badge;
- recording only while you hold or toggle Record;
- an automatic stop when the window is minimised, asleep, hidden or after 5 minutes;
- nothing kept unless you press Save;
- the memo is a file in `<library>/Inbox/`, transcribed locally.

**B0.4 A new global hotkey and popup.** **Capture** (`CmdOrCtrl+Alt+N`, rebindable) opens a small capture popup, the same kind of window as the clipboard popup. Like the clipboard popup, it never sends keystrokes anywhere.

**B0.5 The local model only.** Recall, Inbox suggestions and Atlas's "related" use the Local Chat engine (`core.TextGenerator`) and the Smart search index. Nothing leaves the machine. Faces stay private (Glam's rule); the model never identifies people.

---

## B1. Forge: the design language

### B1.1 Material: gunmetal

- **Surfaces** step through a blue-grey metal ramp (hue ≈ 215°, low chroma). Every `--bg-*` token is rebased on it, so every tool goes gunmetal at once:

| Token | Dark (Forge) | Light (Steel) |
|---|---|---|
| `--metal-0` (deepest, desktop) | `#0c0e11` | `#c9ced6` |
| `--metal-1` (window body, `--bg-app`) | `#14171c` | `#e4e7ec` |
| `--metal-2` (panels, `--bg-panel`) | `#1a1e24` | `#eef0f3` |
| `--metal-3` (raised, `--bg-raised`) | `#232831` | `#f8f9fb` |
| `--metal-4` (hover/active) | `#2d333d` | `#dde1e7` |

- **Shine:**
  - Raised chrome (title bars, the taskbar, Start, widgets, cards, buttons) gets a **bevel**: a 1 px inner top highlight and a 1 px inner bottom shade.
  - It also gets a faint **brushed** texture: a static CSS gradient at 3 % opacity, no images.
  - Last comes a **sheen**, a soft specular highlight that follows the pointer. The desktop root holds `--light-x/--light-y`, written once per animation frame at most; panels draw a `radial-gradient` at that point. It is off under Light = Off or Calm, and with reduced motion.
- **Light theme ("Steel")** is brushed aluminium. Glows become saturated rims plus tinted shadows, because glow on a light ground looks muddy.

### B1.2 Light: the palette and what it means

| Light | Token | Means |
|---|---|---|
| **Ember** (the current accent, refined) `#ff8c42` | `--light-ember` | working, progress, your primary action |
| **Signal** `#4fd1ff` | `--light-signal` | flow, links, focus, selection |
| **Phosphor** `#5cf2a0` | `--light-ok` | done, saved, arrived |
| **Alarm** `#ff4d5e` | `--light-alarm` | failed, needs fixing |
| **Aurora** `#b48cff` | `--light-ai` | the local model is working |
| **Ice** `#e8f4ff` | `--light-you` | waiting for you |

- Each light has a glow token, `--glow-<name>`: a 1 px rim, a 10 px inner bloom and a 28 px outer haze, with strengths scaled by `--light-level` (0 / 0.6 / 1).
- **Value types** (`--type-*`, Phase 16) map onto the lights, so a pipeline wire glows in its type's colour. Files stay orange (ember).

### B1.3 The light vocabulary (the only animations)

| Name | Looks like | Means | Used by |
|---|---|---|---|
| **Pulse** | slow breathing glow, 2.4 s | waiting for you | taskbar badges, Needs-you nodes, Inbox count |
| **Run** | a bright head travelling along a track, 1.6 s; determinate progress is a lit bar with a hot leading edge | working | job progress, taskbar progress fill, step LEDs |
| **Flow** | comet dashes travelling along a path | something moving from A to B | pipeline wires, drag-and-drop trails, Send to |
| **Flare** | a one-shot bloom, 600 ms | finished / arrived | job done, file received, capture saved |
| **Rim** | a slow conic light around the border, 14 s | the focused window | the focused window only |
| **Sheen** | specular highlight under the pointer | it's metal | raised chrome |

**Performance rules:**
- Animate `opacity`, `transform` and registered `@property` angles/offsets only, never layout or filters.
- At most 12 animated lights outside the focused window.
- Everything pauses when the window isn't visible (`useAppWindow().visible`) or `document.hidden`.
- Reduced motion turns every animation into its static end state.

### B1.4 Where it applies

- **Desktop chrome:**
  - title bars: gunmetal, Rim on the focused window, the ember dot for unsaved;
  - taskbar: running apps have a lit underline, progress is a Run fill;
  - Start;
  - widgets: lit panels;
  - flyouts and toasts: Flare in.
- **Components:**
  - Button: primary glows ember on hover/press;
  - focus ring: a signal glow;
  - Switch: lit when on;
  - Meter / progress: a light bar;
  - Badge: lit;
  - Spinner: becomes a Run ring;
  - JobRow.
- **Pipelines** (§B3), **Atlas** (§B2.6).
- **Bespoke tools** (Paint+, Flipbook, Glam, Foundry) keep their own design inside their windows. Their frames are Forge.

---

## B2. The second brain: new tools

All of these follow every app rule. Each one:
- stands on its own;
- is a pipeline step with a step editor;
- works with Send to / Use;
- appears in Start under a new **Mind** category;
- works in a window at 900 × 540 (Inbox and Recall: 480 × 360).

### B2.1 Inbox (`inbox`): capture first, sort later

- **Capture popup** (`CmdOrCtrl+Alt+N`, B0.4): a one-line box that grows.
  - **Text:** Enter saves a thought.
  - **A link:** pick **Save link** / **Archive page** (Web Archiver) / **Download** (Downloader).
  - **Files:** dropped or pasted files are copied into `<library>/Inbox/`.
  - **Clipboard:** the current item.
  - **"For" chip:** optional, to send it straight to a project.
- **Inbox window:** a dense list, newest first: what it is, when, where it came from. Mass triage, per the "Mass-operate" rule:
  - select many, then **To note** (new note or append to today's), **To project**, **Later**, **To board** or **Discard**;
  - keys 1–5;
  - the local model suggests a destination (violet chip), which you accept with Tab. Suggestions are optional.
- **Voice memo** (B0.3): Record → a `.m4a` file in `Inbox/` → transcribed by the Transcribe engine → the text is the item.
- **Storage:** `inbox_items` (migration 0015): id, kind (`text|link|file|clip|voice`), text, path, url, source, created, done.
- **Step:** "Add to Inbox" (files or text in).
- **Widget:** Inbox count (Pulse when > 0).

### B2.2 Notebook (`notes`): plain Markdown, linked

- **Files:** notes are `.md` files in `<library>/Notes/` (folders allowed). They are yours, readable by any editor, and synced by anything you like.
- **Editor:** CodeMirror 6 (Q2), lazily loaded. Live preview for headings, lists, checkboxes, images and embeds.
- **Links and tags:**
  - `[[note]]` and `[[note#heading]]` links, with autocomplete;
  - `#tags`;
  - `![[any library file]]` embeds a thumbnail or player, with the file contract (Reveal/Open/Save a copy).
- **Backlinks panel:** linked and unlinked mentions.
- **Daily note:** `Notes/Daily/YYYY-MM-DD.md`, Mod+Shift+D.
- **Templates:** Build log entry, Session recap, Patch / settings sheet, Recipe, Idea, Bug.
- **Index:** `notes` + `note_links` + `note_tags` tables (migration 0015). Go parses links and tags on save and on an external change, with a folder watcher while Notebook or Atlas is open. Smart search already indexes `.md` text (`core/doctext`).
- **Send to → Notebook** from any result row appends a link to today's note, plus the text for text results (transcripts, OCR, chat answers, tables).
- **Steps:** "Append to note" (template with `{vars}`) and "Make a note from template".
- History: B0.2.

### B2.3 Workbench (`workbench`): hobby projects

- **A project** ("Synth build", "Short film", "Garden bench") has:
  - status (Idea · Active · Paused · Done);
  - a goal line;
  - a **Next actions** checklist;
  - a **Log**: dated entries, each a section of the project's note `Notes/Projects/<name>.md`, so they're in Notebook too;
  - **Files**: Library items by reference;
  - **Sessions**: time, from a timer or a Focus session started for the project, which ties into Focus Lock;
  - **Metrics**: numbers over time that you define (BPM reached, hours, prints, words), drawn as lit sparklines;
  - **Progress wall**: pictures over time, with one-click "Make a timelapse" (GIF & Contact Sheet / Video Editor).
- **Storage:** projectdocs kind `workbench` (migration 0016).
- **Wall view:** all projects as lit cards; active ones glow ember, stalled ones (no log for 14 days) dim.
- **Step:** "Log to project" (files and a note line).
- **Widget:** Next actions (top 5 across active projects).

### B2.4 Boards (`boards`): mood and reference

- **An infinite canvas** of tiles:
  - pictures, video stills, colour swatches (the palette is extracted when you drop a picture), text cards, links (with an archived preview), audio clips, note embeds;
  - groups and arrows.
- **Export:** as a picture (rendered in the webview, like Photo Composer), or **Open in Photo Composer**.
- **Storage:** projectdocs kind `board`; tiles reference Library paths.
- **Step:** "Add to board".

### B2.5 Later (`later`): read, watch, try

- **A queue** of links, videos, PDFs and tutorials, each with:
  - a state (To do · Doing · Done);
  - your note;
  - the position you reached, from MediaPlayer;
  - "Snooze until…", which reuses `ErrWaitingUntil`-style times.
- **Adding:** from Inbox, Send to, or a link; links get archived (Web Archiver) or downloaded (Downloader) when you ask.
- **Storage:** `later_items` (migration 0015).
- **Step:** "Add to Later".
- **Widget:** Continue (the item in progress).

### B2.6 Atlas (`atlas`): how everything connects

- **A constellation:** nodes are notes, Workbench projects, Library files, tools, pipelines and tags. Edges are note links, embeds, project files, **lineage** (`output_inputs`: which file came from which), "made by tool" and pipeline runs.
- **Light:**
  - brightness = recency;
  - the selected node lights its neighbourhood (Signal);
  - running work glows ember;
  - a path between two nodes traces as Flow.
- **Views:** All · Around this (a node and 2 hops; opened from any file's "Show in Atlas") · Timeline (a horizontal river of the week).
- **Rendering:** WebGL2 points + lines with additive blending; layout by force simulation in a worker (deterministic seed); ≤ 20 000 nodes at 60 fps; paused when not visible.
- **Step:** "Find related" (a file or note in → related files and notes out, by links, lineage and Smart search similarity).

### B2.7 Recall (`recall`, a variant of Local Chat): ask your own stuff

- **What it searches:** your notes, transcripts, OCR text, captions, PDF and document text and Inbox items. It uses Smart search's FTS5 chunks (BM25) and, for pictures, its vectors, then has the local model answer **with citations**. Each citation is a chip that opens the source at the passage.
- **Scope chips:** All · Notes · a project · a folder · this week.
- **Output:** answers can be saved to a note (Send to → Notebook).
- While it thinks, the answer area glows Aurora.
- **Step:** "Ask your notes" (text out, `{answer}` variable).
- **Never:** it never browses the web, and it never sees the Vault, clipboard history or the support dir (Smart search's exclusions).

### B2.8 Widgets and the desktop

- **New widgets:** Inbox, Next actions, Continue (Later) and **Resurface**: one older note, board or idea each day, chosen with spaced repetition and dismissible.
- **Desktop shortcuts** can be notes and boards too.
- **Start's Mind category** lists the seven tools.

### B2.9 Pipelines that come with it (templates, schedule off)

| Template | What it does |
|---|---|
| **Inbox zero** | daily: Inbox items older than 7 days → "To note" |
| **Voice memo to note** | Inbox voice memos → transcribe → append to today's note |
| **Archive what I read** | Later items marked done → Web Archiver → link in the project note |
| **Weekly review** | Sunday: Recall "what did I work on this week?" → a note in `Notes/Reviews/` |
| **Progress timelapse** | a Workbench project's progress pictures → GIF → logged to the project |

---

## B3. Pipelines in light (redesign)

**The idea:** a pipeline is a circuit, and a run is light flowing through it.

### B3.1 The editor

- **Steps are machined modules:** gunmetal blocks with an engraved label, the tool's icon, a short summary, and an **LED strip** along the top edge showing state.
- **Wires are light guides** coloured by value type (B1.2). Dragging a wire draws a Flow trail. Compatible ports light up; incompatible ones go dark.
- **Triggers are light sources** at the left edge: watch folders, schedules, clipboard, "When Inbox gets…". Each is lit when armed and flares when it fires.
- **Parameters** (Phase 16) are small dials and toggles on the module face. A bound parameter shows a thin wire into the dial.
- **Shape:** the layout stays the existing graph model (no data change). The new look is a new renderer for the same `GraphEditor` data.

### B3.2 Runs: watching light flow

- **The graph is the run view.** Each file is a particle that travels along the wires as Flow. Counts ride on the wires ("12 →"), and a wire's brightness is its throughput.
- **Step LEDs:**

| LED | State |
|---|---|
| dim | idle |
| faint ember | queued |
| Run | running |
| Pulse (ice) | waiting for you |
| phosphor | done |
| alarm + flare | failed |

- **Needs you:** waiting steps beacon (Pulse). The Needs-you panel (Phase 8) lists them, and clicking one flies the camera to the module.
- **Scrubbing:** a run's history replays as light (scrub the timeline below the graph).
- **Lists:** the runs list and the cells table stay, for detail and accessibility (a screen reader reads the table; the graph is `aria-hidden` with a summary).
- **Rendering:**
  - SVG for modules and wires;
  - particles with CSS `offset-path` motion, ≤ 200 visible (beyond that a wire shows a denser stream and a count);
  - all driven by the existing run events, with no polling;
  - paused when not visible.

### B3.3 The template gallery

The gallery becomes a cabinet of lit circuit previews. Hovering a template runs a short Flow through its wires.

---

## B4. Architecture

- **Go:**
  - `modules/inbox`, `modules/notes` (+ `core/notes`: link/tag parser, index, watcher, history), `modules/workbench`, `modules/boards`, `modules/later`, `modules/atlas` (graph assembly from the DB: notes, projects, outputs, `output_inputs`, pipelines);
  - `modules/recall` (retrieval over `core/mediaindex` chunks + `core.TextGenerator`);
  - migrations 0015 (`inbox_items`, `notes`, `note_links`, `note_tags`, `later_items`) and 0016 (project kinds `workbench`, `board`);
  - the capture hotkey and popup view (`desktop`, `HotkeyCapture`);
  - each module is `core.Chainable`.
- **Frontend:**
  - `src/forge/` (light vocabulary primitives: `<Glow>`, `<RunBar>`, `<Flow path>`, `<Flare>`, the `useSheen` pointer light and `useLightLevel`; tokens in `styles/forge.css`);
  - the tools under `tools/<id>/`;
  - Atlas's renderer in `src/atlas/` (no React in the engine);
  - the Pipelines renderer in `tools/pipelines/circuit/`.
- **New dependency:** CodeMirror 6 (Q2) only.

---

## B5. Performance budgets

| What | Budget |
|---|---|
| Idle desktop, Lively, 4 windows | ≤ 3 % CPU on the dev box; no animation in hidden or covered windows |
| Sheen | ≤ 1 style write per frame for the whole desktop |
| Pipelines run, 200 particles | p95 frame ≤ 16.7 ms |
| Atlas, 20 000 nodes | 60 fps pan/zoom; layout settles < 3 s in a worker |
| Notebook, 5 000 notes | open < 150 ms; backlinks < 50 ms; save < 30 ms |
| Recall | first tokens < 3 s with the default model on the dev box |

---

## B6. Work packages (after Part A is merged)

| WP | Depends on | Files |
|---|---|---|
| **B-W0** foundation (architect) | Part A | `styles/forge.css` tokens and the `--bg-*` rebase, `src/forge/` primitives' signatures, migrations 0015/0016, Go types for every module, bindings, Mind category, CLAUDE.md |
| **B-W1** Forge chrome | B-W0 | `src/forge/**`, desktop chrome restyle (window, taskbar, Start, widgets, flyouts), `components/**` restyle |
| **B-W2** Pipelines in light | B-W0 | `tools/pipelines/circuit/**`, `GraphEditor` renderer swap, run view, gallery |
| **B-W3** Inbox + capture | B-W0 | `modules/inbox`, desktop capture hotkey/popup, `tools/inbox/**`, voice memo (if Q3) |
| **B-W4** Notebook | B-W0 | `core/notes`, `modules/notes`, `tools/notes/**` (CodeMirror) |
| **B-W5** Workbench + Later | B-W0 | `modules/workbench`, `modules/later`, `tools/workbench/**`, `tools/later/**` |
| **B-W6** Boards | B-W0 | `modules/boards`, `tools/boards/**` |
| **B-W7** Atlas + Recall | B-W0, B-W4 | `modules/atlas`, `modules/recall`, `src/atlas/**`, `tools/atlas/**`, `tools/recall/**` |
| **QA** | all | widgets, templates, light budgets, sandbox QA, DECISIONS |

---

## B7. Questions for you (proposed answers in bold)

- **Q1. Notes as plain `.md` files** in `Library/Notes/` (yours, portable, readable anywhere): **yes.**
- **Q2. CodeMirror 6** for the note editor (MIT, ~150 KB, loaded only by Notebook) instead of a hand-made editor: **yes.**
- **Q3. Voice memos** in Inbox (the microphone outside Flipbook, with all its safeguards, main window only): **yes.**
- **Q4. The seven tools** (Inbox, Notebook, Workbench, Boards, Later, Atlas, Recall): **all seven.** Strike any you don't want, or add one. For example, a practice log for music/drawing could be a Workbench template rather than a tool.
- **Q5. The light level** default: **Lively.** Calm keeps static glows and only Run/Pulse/Flare; Off is flat gunmetal.
- **Q6. The light theme becomes "Steel"** (brushed aluminium, rim lights): **yes.** Dark stays the default.
- **Q7. Ember stays the main accent** and Signal blue takes focus and links: **yes.**
