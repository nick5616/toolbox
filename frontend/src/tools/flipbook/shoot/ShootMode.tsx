/**
 * Shoot mode (Phase 22 SPEC §1.5, §5.4, §0.2): the live camera, cover-fitted to
 * the canvas, with the previous frame lying over it as a ghost. Capture on
 * Enter or the big button saves a photo and hands its id up (`onCapture`; the
 * studio inserts the frame). The stream is only ever on while this component is
 * mounted and live, shows a red "Camera on" badge, and stops on exit, unmount,
 * a hidden or minimised window (also a desktop window that is minimised, asleep or
 * covered by a full-screen window, Phase 28 §0.4) and after five minutes without a capture.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components";
import type { IntervalTimer } from "@/flipbook/api";
import { MAX_FRAMES, CameraError, type Camera, type FlipView, type ShootPrefs } from "@/flipbook/types";
import { useAppWindow } from "@/desktop/window/context";
import { useKeepAwake } from "@/desktop/window/hooks";
import { FlipbookService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useWindowKey } from "@/lib/shortcuts";
import { engine } from "../sound/engine";
import { parseView, useFlipDoc, withView } from "../sound/docAccess";
import { Badge, Button, Popover, Slider, Tray, TraySeparator } from "../ui";
import { DeviceErrorPanel } from "./DeviceError";
import { useDeviceLive } from "./liveStore";
import styles from "./ShootMode.module.css";

/** Five minutes with no capture pauses the camera (SPEC §0.2). */
export const IDLE_MS = 5 * 60 * 1000;
const POLL_MS = 100;

export const DEFAULT_SHOOT: ShootPrefs = { deviceId: "", mirror: false, grid: false, ghost: 0.4, ghostInk: false, hold: 1, intervalS: 5, intervalMax: 20 };

const clamp = (n: number, lo: number, hi: number, d: number): number => (Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : d);

/** The shoot preferences stored in the document's view, with defaults and limits applied. */
export function readShootPrefs(view: Partial<FlipView>): ShootPrefs {
  const s: Partial<ShootPrefs> = view.shoot && typeof view.shoot === "object" ? view.shoot : {};
  const d = DEFAULT_SHOOT;
  return {
    deviceId: typeof s.deviceId === "string" ? s.deviceId : d.deviceId,
    mirror: s.mirror === true,
    grid: s.grid === true,
    ghost: typeof s.ghost === "number" && s.ghost >= 0 && s.ghost <= 1 ? s.ghost : d.ghost,
    ghostInk: s.ghostInk === true,
    hold: clamp(s.hold ?? d.hold, 1, 60, d.hold),
    intervalS: clamp(s.intervalS ?? d.intervalS, 1, 60, d.intervalS),
    intervalMax: clamp(s.intervalMax ?? d.intervalMax, 1, MAX_FRAMES, d.intervalMax),
  };
}

type Status = "starting" | "live" | "paused" | "error" | "unsupported";

export interface ShootModeProps {
  projectId: string;
  onCapture(photoId: string): void;
  onExit(): void;
}

const asCameraError = (e: unknown): CameraError => (e instanceof CameraError ? e : new CameraError("failed", e instanceof Error ? e.message : String(e)));

function blobToDataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error("Couldn't read the photo"));
    r.readAsDataURL(blob);
  });
}

const RING_R = 22;
const RING_C = 2 * Math.PI * RING_R;

export function ShootMode({ projectId, onCapture, onExit }: ShootModeProps) {
  const { doc, edit, currentFrame } = useFlipDoc();
  const setLive = useDeviceLive((s) => s.setCamera);

  const docRef = useRef(doc);
  docRef.current = doc;
  const frameRef = useRef(currentFrame);
  frameRef.current = currentFrame;
  const editRef = useRef(edit);
  editRef.current = edit;
  const onCaptureRef = useRef(onCapture);
  onCaptureRef.current = onCapture;

  const [prefs, setPrefsState] = useState<ShootPrefs>(() => (doc ? readShootPrefs(parseView(doc)) : DEFAULT_SHOOT));
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const setPrefs = (patch: Partial<ShootPrefs>) => setPrefsState((p) => ({ ...p, ...patch }));

  const [status, setStatus] = useState<Status>(engine.supports("camera") ? "starting" : "unsupported");
  const [error, setError] = useState<CameraError | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [announce, setAnnounce] = useState("");
  const [flash, setFlash] = useState(false);
  const [ghostSrc, setGhostSrc] = useState("");
  const [inkSrc, setInkSrc] = useState("");
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [intervalOpen, setIntervalOpen] = useState(false);
  const [run, setRun] = useState<{ everyS: number; max: number; shots: number; remainingMs: number } | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraRef = useRef<Camera | null>(null);
  const timerRef = useRef<IntervalTimer | null>(null);
  const idleRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const capturing = useRef(false);
  const runMax = useRef<number | null>(null);
  const optionsBtn = useRef<HTMLButtonElement | null>(null);
  const intervalBtn = useRef<HTMLButtonElement | null>(null);
  const statusRef = useRef<Status>(status);
  statusRef.current = status;

  const stopInterval = useCallback(() => {
    timerRef.current?.stop();
    timerRef.current = null;
    setRun(null);
  }, []);

  /** Stops the stream (every track) and everything that depends on it. */
  const stopCamera = useCallback(
    (next: Status | null) => {
      clearTimeout(idleRef.current);
      idleRef.current = undefined;
      stopInterval();
      const cam = cameraRef.current;
      cameraRef.current = null;
      cam?.stop();
      const v = videoRef.current;
      if (v) v.srcObject = null;
      setLive(false);
      if (next) setStatus(next);
    },
    [setLive, stopInterval],
  );

  const armIdle = useCallback(() => {
    clearTimeout(idleRef.current);
    idleRef.current = setTimeout(() => stopCamera("paused"), IDLE_MS);
  }, [stopCamera]);

  const start = useCallback(
    async (deviceId: string) => {
      const d = docRef.current;
      if (!d) return;
      stopCamera(null);
      setError(null);
      setStatus("starting");
      const cam = engine.createCamera();
      cameraRef.current = cam;
      try {
        const stream = await cam.start(deviceId, d.width, d.height);
        if (cameraRef.current !== cam) {
          cam.stop();
          return;
        }
        const v = videoRef.current;
        if (v) v.srcObject = stream; // the element is muted + autoplay
        setStatus("live");
        setLive(true);
        armIdle();
        cam
          .devices()
          .then((list) => {
            if (cameraRef.current === cam) setDevices(list.filter((x) => x.kind === "videoinput"));
          })
          .catch(() => undefined);
      } catch (e) {
        if (cameraRef.current !== cam) return;
        cameraRef.current = null;
        cam.stop();
        setError(asCameraError(e));
        setStatus("error");
      }
    },
    [armIdle, setLive, stopCamera],
  );

  const hasDoc = doc !== null;
  // Start when Shoot mode opens; stop when it closes (unmount) for any reason.
  useEffect(() => {
    if (!hasDoc || !engine.supports("camera")) return;
    void start(prefsRef.current.deviceId);
    return () => stopCamera(null);
  }, [hasDoc, start, stopCamera]);

  // A window that is minimised, asleep (unmounted), or covered by a full-screen window stops the camera.
  const win = useAppWindow();
  const outOfSight = win ? !win.visible || win.minimized : false;
  useEffect(() => {
    if (outOfSight && cameraRef.current) stopCamera("paused");
  }, [outOfSight, stopCamera]);
  useKeepAwake(status === "live" ? "Camera on" : null);

  // A hidden or minimised window stops the camera.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden" && cameraRef.current) stopCamera("paused");
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [stopCamera]);

  // While live: follow the camera's own `live` (it stops itself too) and tick the countdown ring.
  useEffect(() => {
    if (status !== "live") return;
    const id = setInterval(() => {
      const cam = cameraRef.current;
      if (cam && !cam.live) {
        stopCamera("paused");
        return;
      }
      const t = timerRef.current;
      if (t) {
        setRun((r) => (r ? { ...r, shots: t.shots, remainingMs: t.remaining() } : r));
        if (t.shots >= (runMax.current ?? Infinity)) stopInterval();
      }
    }, POLL_MS);
    return () => clearInterval(id);
  }, [status, stopCamera, stopInterval]);

  // The ghost: the current frame's photo (and optionally its ink) over the live picture.
  const frame = doc?.frames[currentFrame];
  const ghostPhoto = frame?.photo ?? "";
  const ghostFrameId = frame?.id ?? "";
  const ghostRev = frame?.rev ?? 0;
  useEffect(() => {
    let live = true;
    setGhostSrc("");
    if (!ghostPhoto) return;
    FlipbookService.PhotoURL(projectId, ghostPhoto)
      .then((u) => live && setGhostSrc(u))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [projectId, ghostPhoto]);
  useEffect(() => {
    let live = true;
    setInkSrc("");
    const d = docRef.current;
    if (!prefs.ghostInk || !d || !ghostFrameId) return;
    engine
      .ghostInk(projectId, d, ghostFrameId)
      .then((u) => live && setInkSrc(u ?? ""))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [projectId, prefs.ghostInk, ghostFrameId, ghostRev]);

  const frameCount = doc?.frames.length ?? 0;
  const full = frameCount >= MAX_FRAMES;

  const capture = useCallback(async () => {
    const d = docRef.current;
    const cam = cameraRef.current;
    if (!d || !cam || !cam.live || capturing.current || d.frames.length >= MAX_FRAMES) return;
    capturing.current = true;
    try {
      const blob = await cam.capture(d.width, d.height, prefsRef.current.mirror);
      const url = await blobToDataURL(blob);
      const photoId = await FlipbookService.SavePhoto(projectId, url);
      const n = frameRef.current + 2;
      setFlash(true);
      setTimeout(() => setFlash(false), 160);
      setAnnounce(`Frame ${n} captured`);
      if (cameraRef.current === cam) armIdle();
      onCaptureRef.current(photoId);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      capturing.current = false;
    }
  }, [armIdle, projectId]);
  const captureRef = useRef(capture);
  captureRef.current = capture;

  const startRun = () => {
    const p = prefsRef.current;
    const left = Math.max(1, MAX_FRAMES - (docRef.current?.frames.length ?? 0));
    const max = Math.min(p.intervalMax, left);
    setIntervalOpen(false);
    stopInterval();
    runMax.current = max;
    timerRef.current = engine.startInterval(p.intervalS, max, () => captureRef.current());
    setRun({ everyS: p.intervalS, max, shots: 0, remainingMs: p.intervalS * 1000 });
  };

  const persist = () => {
    const d = docRef.current;
    if (!d) return;
    const next = prefsRef.current;
    const before = readShootPrefs(parseView(d));
    if (JSON.stringify(before) === JSON.stringify(next)) return;
    editRef.current(withView(d, { shoot: next }), "Shoot settings");
  };

  const exit = useCallback(() => {
    stopCamera(null);
    persist();
    onExit();
  }, [onExit, stopCamera]); // eslint-disable-line react-hooks/exhaustive-deps
  const exitRef = useRef(exit);
  exitRef.current = exit;

  // Entering Shoot mode moves focus here, so Enter captures right away (the
  // button that opened Shoot mode would otherwise take the Enter).
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  // Enter captures, Esc leaves (a popover takes Esc first).
  useWindowKey("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    const tag = t?.tagName ?? "";
    if (e.key === "Escape") {
      exitRef.current();
      return;
    }
    if (e.key === "Enter" && !["BUTTON", "SELECT", "INPUT", "TEXTAREA", "A"].includes(tag)) {
      e.preventDefault();
      void captureRef.current();
    }
  });

  if (!doc) return null;
  const live = status === "live";
  const captureReason = full ? `This flipbook has ${MAX_FRAMES} frames, the most it can hold` : !live ? "The camera isn't on" : "";
  const aspect = `${doc.width} / ${doc.height}`;

  return (
    <div ref={rootRef} tabIndex={-1} className={styles.root} role="region" aria-label="Shoot" data-testid="shoot-mode">
      <div className={styles.stage}>
        <div className={styles.frame} style={{ aspectRatio: aspect }}>
          <video ref={videoRef} className={styles.video} style={prefs.mirror ? { transform: "scaleX(-1)" } : undefined} muted playsInline autoPlay aria-label="Live camera" data-testid="shoot-video" />
          {ghostSrc ? <img className={styles.ghost} src={ghostSrc} alt="" style={{ opacity: prefs.ghost }} data-testid="ghost-photo" /> : null}
          {inkSrc ? <img className={styles.ghost} src={inkSrc} alt="" style={{ opacity: Math.max(prefs.ghost, 0.5) }} data-testid="ghost-ink" /> : null}
          {prefs.grid ? <div className={styles.grid} aria-hidden="true" data-testid="thirds-grid" /> : null}
          {flash ? <div className={styles.flash} aria-hidden="true" /> : null}
          {status === "starting" ? <div className={styles.note}>Starting the camera…</div> : null}
          {status === "unsupported" ? (
            <div className={styles.note} role="alert">
              This window can't use a camera. Flipbook needs camera access from the app's web view.
            </div>
          ) : null}
          {status === "paused" ? (
            <button type="button" className={styles.paused} onClick={() => void start(prefs.deviceId)}>
              Camera paused — click to resume
            </button>
          ) : null}
          {status === "error" && error ? <DeviceErrorPanel kind="camera" error={error} onRetry={() => void start(prefs.deviceId)} /> : null}
          {run ? (
            <div className={styles.ring} role="timer" aria-label={`Next shot in ${Math.ceil(run.remainingMs / 1000)} seconds`} data-testid="interval-ring">
              <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
                <circle cx="28" cy="28" r={RING_R} className={styles.ringTrack} />
                <circle
                  cx="28"
                  cy="28"
                  r={RING_R}
                  className={styles.ringFill}
                  strokeDasharray={RING_C}
                  strokeDashoffset={RING_C * Math.min(1, Math.max(0, run.remainingMs / (run.everyS * 1000)))}
                  transform="rotate(-90 28 28)"
                />
              </svg>
              <span className={styles.ringText}>{Math.ceil(run.remainingMs / 1000)}</span>
            </div>
          ) : null}
          {live ? (
            <Badge kind="live" tip="The camera is on. It stops when you leave Shoot mode." className={styles.badge}>
              Camera on
            </Badge>
          ) : null}
        </div>
      </div>

      <div className={styles.bar}>
        <Tray label="Shoot">
          <Button icon="x" tip="Back to the Desk" kbd="Esc" onClick={exit} />
          <TraySeparator />
          <select
            className={styles.select}
            aria-label="Camera"
            data-tip="Which camera to use"
            value={prefs.deviceId}
            disabled={devices.length < 2}
            onChange={(e) => {
              setPrefs({ deviceId: e.target.value });
              void start(e.target.value);
            }}
          >
            <option value="">{devices.length === 0 ? "Camera" : "Default camera"}</option>
            {devices.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Camera ${i + 1}`}
              </option>
            ))}
          </select>
          <Button tip="Flip the picture left to right, like a mirror" pressed={prefs.mirror} onClick={() => setPrefs({ mirror: !prefs.mirror })}>
            Mirror
          </Button>
          <Button icon="grid-3x3" tip="Show a thirds grid" pressed={prefs.grid} onClick={() => setPrefs({ grid: !prefs.grid })} />
          <Button
            ref={optionsBtn}
            icon="sliders-horizontal"
            tip="Ghost and hold"
            pressed={optionsOpen}
            onClick={() => {
              setIntervalOpen(false);
              setOptionsOpen((o) => !o);
            }}
          />
          {run ? (
            <Button icon="square" variant="danger" tip="Stop the interval timer" onClick={stopInterval}>
              Stop {run.shots}/{run.max}
            </Button>
          ) : (
            <Button
              ref={intervalBtn}
              icon="timer"
              tip="Take a picture every few seconds"
              disabled={!live || full}
              reason={!live ? "The camera isn't on" : `This flipbook has ${MAX_FRAMES} frames`}
              pressed={intervalOpen}
              onClick={() => {
                setOptionsOpen(false);
                setIntervalOpen((o) => !o);
              }}
            />
          )}
          <TraySeparator />
          <Button icon="camera" variant="primary" tip="Take the picture" kbd="Enter" disabled={!live || full} reason={captureReason} onClick={() => void capture()}>
            Capture
          </Button>
        </Tray>
      </div>

      <Popover open={optionsOpen} title="Ghost and hold" anchor={optionsBtn.current} onClose={() => setOptionsOpen(false)} width={260}>
        <div className={styles.pop}>
          <Slider label="Ghost" value={Math.round(prefs.ghost * 100)} min={0} max={100} step={5} format={(v) => `${v}%`} tip="How strongly the previous frame shows over the camera" onChange={(v) => setPrefs({ ghost: v / 100 })} />
          <Button pressed={prefs.ghostInk} tip="Show the previous frame's drawing in the ghost too" onClick={() => setPrefs({ ghostInk: !prefs.ghostInk })}>
            Ghost shows ink
          </Button>
          <label className={styles.field}>
            <span>Hold of each shot (ticks)</span>
            <input type="number" min={1} max={60} value={prefs.hold} onChange={(e) => setPrefs({ hold: clamp(Number(e.target.value), 1, 60, 1) })} />
          </label>
        </div>
      </Popover>
      <Popover open={intervalOpen} title="Interval timer" anchor={intervalBtn.current} onClose={() => setIntervalOpen(false)} width={260}>
        <div className={styles.pop}>
          <label className={styles.field}>
            <span>Every (seconds)</span>
            <input type="number" min={1} max={60} value={prefs.intervalS} onChange={(e) => setPrefs({ intervalS: clamp(Number(e.target.value), 1, 60, 5) })} />
          </label>
          <label className={styles.field}>
            <span>Stop after (frames)</span>
            <input type="number" min={1} max={MAX_FRAMES} value={prefs.intervalMax} onChange={(e) => setPrefs({ intervalMax: clamp(Number(e.target.value), 1, MAX_FRAMES, 20) })} />
          </label>
          <Button variant="primary" icon="play" tip="Start taking pictures on a timer" onClick={startRun}>
            Start
          </Button>
        </div>
      </Popover>

      <div className={styles.sr} aria-live="polite" role="status" data-testid="shoot-announce">
        {announce}
      </div>
    </div>
  );
}
