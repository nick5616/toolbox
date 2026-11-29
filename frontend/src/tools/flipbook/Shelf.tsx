/**
 * The shelf (SPEC §1.1): your flipbooks as cards that play on hover from a
 * small sprite strip (never under `prefers-reduced-motion`), big start tiles
 * (New flipbook, Shoot stop-motion, From photos, From a video, Open a .flipbook
 * file), Recent exports as restyled result rows, and a drop zone over the whole
 * screen (drops arrive as hand-offs in FlipbookView).
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "@/components";
import { cx } from "@/components/cx";
import { FilesService, FlipbookService, type FlipDoc, type ProjectInfo } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useMediaQuery } from "@/lib/media";
import { useInView, useLazyThumb, useThumbState } from "@/lib/thumbs";
import { FromLibraryButton } from "@/blocks/library-picker";
import { formatResultDate, RecentResults } from "../_kit";
import { PAPERS } from "@/flipbook/papers";
import { DEFAULT_PAPER } from "@/flipbook/papers";
import { SPEED_STEPS } from "@/flipbook/types";
import { lengthMs, normalizeDoc, summaryLine } from "./doc";
import { createShootBook, IMAGE_EXTS, PACKAGE_EXT, VIDEO_EXTS } from "./intake";
import { Button, Dialog, Menu, Swatch, ui, type MenuItemDef } from "./ui";
import { Confirm } from "./ui/Confirm";
import styles from "./shelf.module.css";

export const PRESETS = [
  { id: "pocket", name: "Pocket", w: 320, h: 240 },
  { id: "classic", name: "Classic", w: 640, h: 480 },
  { id: "wide", name: "Wide", w: 640, h: 360 },
  { id: "square", name: "Square", w: 480, h: 480 },
  { id: "tall", name: "Tall", w: 360, h: 640 },
  { id: "hd", name: "HD", w: 1280, h: 720 },
  { id: "fhd", name: "Full HD", w: 1920, h: 1080 },
] as const;

/** An even custom size inside the limits (SPEC §2.1), or the reason it isn't. */
export function sizeProblem(w: number, h: number): string {
  if (!Number.isInteger(w) || !Number.isInteger(h)) return "Use whole numbers.";
  if (w % 2 || h % 2) return "Width and height must be even.";
  if (w < 64 || h < 64 || w > 1920 || h > 1920) return "Each side must be from 64 to 1920.";
  if (w * h > 2_073_600) return "That's more than 2 073 600 pixels (Full HD).";
  return "";
}

// ---- a card ----

function Card({ info, onOpen, onChanged, onExport }: { info: ProjectInfo; onOpen(): void; onChanged(): void; onExport(): void }) {
  const [thumbRef, thumb] = useLazyThumb<HTMLDivElement>(info.thumb, 480, String(info.updatedAt));
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [hover, setHover] = useState(false);
  const reelPath = info.thumb ? info.thumb.replace(/thumb\.jpg$/i, "reel.jpg") : "";
  const reelState = useThumbState(reelPath, 2560, hover && !reduced && reelPath !== "", String(info.updatedAt));
  const reel = reelState.status === "ok" ? reelState.src : "";
  const [seenRef, seen] = useInView<HTMLElement>();
  const [doc, setDoc] = useState<FlipDoc | null>(null);
  const [step, setStep] = useState(0);
  const [ask, setAsk] = useState<"" | "rename" | "delete">("");
  const [name, setName] = useState(info.name);
  const n = Math.min(16, Math.max(1, info.items));

  useEffect(() => {
    if (!seen) return;
    let live = true;
    void FlipbookService.Load(info.id).then(
      (d) => live && setDoc(d),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [seen, info.id, info.updatedAt]);

  useEffect(() => {
    if (!hover || reduced || !reel || n < 2) return;
    const fps = doc?.fps ?? 8;
    const t = setInterval(() => setStep((s) => (s + 1) % n), 1000 / fps);
    return () => clearInterval(t);
  }, [hover, reduced, reel, n, doc?.fps]);

  const norm = doc ? normalizeDoc(doc) : null;
  const items: (MenuItemDef | "sep")[] = [
    { id: "rename", label: "Rename…", icon: "pencil", onSelect: () => setAsk("rename") },
    {
      id: "dup",
      label: "Duplicate",
      icon: "copy",
      onSelect: () =>
        void FlipbookService.Duplicate(info.id).then(
          () => onChanged(),
          (e) => toast({ tone: "danger", title: toAppError(e).message }),
        ),
    },
    { id: "export", label: "Export…", icon: "download", onSelect: onExport },
    "sep",
    { id: "delete", label: "Delete…", icon: "trash-2", danger: true, onSelect: () => setAsk("delete") },
  ];
  const playing = hover && !reduced && !!reel;
  return (
    <article
      ref={seenRef}
      className={styles.card}
      aria-label={`${info.name}, ${summaryLine(info.items, norm ? lengthMs(norm) : null)}`}
      data-testid="flipbook-card"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => {
        setHover(false);
        setStep(0);
      }}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
    >
      <button type="button" className={styles.cover} onClick={onOpen} aria-label={`Open ${info.name}`} data-tip={`Open ${info.name}`}>
        <div ref={thumbRef} className={styles.thumb}>
          {playing ? (
            <div
              className={styles.sprite}
              data-testid="card-sprite"
              style={{ backgroundImage: `url(${reel})`, backgroundSize: `${n * 100}% 100%`, backgroundPosition: n > 1 ? `${(step / (n - 1)) * 100}% 0` : "0 0" }}
            />
          ) : thumb ? (
            <img src={thumb} alt="" draggable={false} />
          ) : (
            <span className={styles.blank} aria-hidden="true" />
          )}
        </div>
      </button>
      <div className={styles.info}>
        <div className={styles.name} data-tip={info.name}>
          {info.name}
        </div>
        <div className={styles.meta}>
          {summaryLine(info.items, norm ? lengthMs(norm) : null)} · {formatResultDate(info.updatedAt)}
        </div>
      </div>
      <Menu tip={`Actions for ${info.name}`} items={items} className={styles.menu} />
      {ask === "rename" ? (
        <Dialog
          title="Rename flipbook"
          onClose={() => setAsk("")}
          width={360}
          actions={
            <>
              <Button tip="Close without renaming" onClick={() => setAsk("")}>
                Cancel
              </Button>
              <Button
                tip="Rename the flipbook"
                variant="primary"
                onClick={() =>
                  void FlipbookService.Rename(info.id, name.trim() || info.name).then(
                    () => {
                      setAsk("");
                      onChanged();
                    },
                    (e) => toast({ tone: "danger", title: toAppError(e).message }),
                  )
                }
              >
                Rename
              </Button>
            </>
          }
        >
          <input className={ui.field} aria-label="Flipbook name" value={name} onChange={(e) => setName(e.target.value)} />
        </Dialog>
      ) : null}
      {ask === "delete" ? (
        <Confirm
          title={`Delete ${info.name}?`}
          body="The drawings, photos and sounds in it are deleted. Files you exported stay in your library."
          confirmLabel="Delete flipbook"
          danger
          onConfirm={() =>
            void FlipbookService.Delete(info.id).then(
              () => {
                setAsk("");
                onChanged();
              },
              (e) => toast({ tone: "danger", title: toAppError(e).message }),
            )
          }
          onCancel={() => setAsk("")}
        />
      ) : null}
    </article>
  );
}

// ---- New flipbook ----

function NewDialog({ onClose, onCreated }: { onClose(): void; onCreated(id: string, name: string): void }) {
  const [name, setName] = useState("Untitled flipbook");
  const [preset, setPreset] = useState<string>("pocket");
  const [w, setW] = useState(320);
  const [h, setH] = useState(240);
  const [fps, setFps] = useState(8);
  const [paper, setPaper] = useState(DEFAULT_PAPER);
  const [busy, setBusy] = useState(false);
  const custom = preset === "custom";
  const problem = custom ? sizeProblem(w, h) : "";
  const create = async () => {
    setBusy(true);
    try {
      const nm = name.trim() || "Untitled flipbook";
      const id = await FlipbookService.Create(nm, preset, custom ? w : 0, custom ? h : 0, fps, paper);
      onCreated(id, nm);
    } catch (e) {
      toast({ tone: "danger", title: "Couldn't make the flipbook", description: toAppError(e).message });
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="New flipbook"
      onClose={onClose}
      width={460}
      actions={
        <>
          <Button tip="Close without making one" onClick={onClose}>
            Cancel
          </Button>
          <Button tip="Make the flipbook and start drawing" variant="primary" disabled={!!problem || busy} reason={problem || "Creating…"} onClick={() => void create()}>
            Create
          </Button>
        </>
      }
    >
      <label className={ui.fieldRow}>
        <span className={ui.fieldLabel}>Name</span>
        <input className={ui.field} aria-label="Flipbook name" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className={ui.fieldRow}>
        <span className={ui.fieldLabel}>Size</span>
        <div className={styles.presets} role="radiogroup" aria-label="Size">
          {PRESETS.map((p) => (
            <Button key={p.id} role="radio" aria-checked={preset === p.id} tip={`${p.w} × ${p.h}`} pressed={preset === p.id} onClick={() => setPreset(p.id)}>
              {p.name} {p.w}×{p.h}
            </Button>
          ))}
          <Button role="radio" aria-checked={custom} tip="Your own size" pressed={custom} onClick={() => setPreset("custom")}>
            Custom…
          </Button>
        </div>
      </div>
      {custom ? (
        <div className={ui.fieldRow}>
          <span className={ui.fieldLabel} />
          <input className={ui.field} style={{ width: 80 }} aria-label="Width" type="number" step={2} value={w} onChange={(e) => setW(Number(e.target.value))} />
          ×
          <input className={ui.field} style={{ width: 80 }} aria-label="Height" type="number" step={2} value={h} onChange={(e) => setH(Number(e.target.value))} />
          <span role={problem ? "alert" : undefined}>{problem || `${((w * h) / 1e6).toFixed(2)} megapixels`}</span>
        </div>
      ) : null}
      <label className={ui.fieldRow}>
        <span className={ui.fieldLabel}>Speed</span>
        <select className={ui.field} aria-label="Speed in frames per second" value={fps} onChange={(e) => setFps(Number(e.target.value))}>
          {SPEED_STEPS.map((f) => (
            <option key={f} value={f}>
              {f} frames per second
            </option>
          ))}
        </select>
      </label>
      <div className={ui.fieldRow}>
        <span className={ui.fieldLabel}>Paper</span>
        <div className={styles.swatches}>
          {PAPERS.map((p) => (
            <Swatch key={p.id} small color={p.color} tip={`${p.name} paper`} selected={paper === p.color} onClick={() => setPaper(p.color)} />
          ))}
        </div>
      </div>
    </Dialog>
  );
}

// ---- From a video ----

export interface VideoChoice {
  path: string;
  startMs: number;
  endMs: number;
  every: number;
  as: "photo" | "guide";
}

export function VideoDialog({ path, onClose, onStart }: { path: string; onClose(): void; onStart(v: VideoChoice): void }) {
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [every, setEvery] = useState(1);
  const [as, setAs] = useState<"photo" | "guide">("photo");
  return (
    <Dialog
      title="From a video"
      onClose={onClose}
      width={420}
      actions={
        <>
          <Button tip="Close without importing" onClick={onClose}>
            Cancel
          </Button>
          <Button tip="Make a flipbook from this part of the video" variant="primary" onClick={() => onStart({ path, startMs: Math.round(start * 1000), endMs: Math.round(end * 1000), every, as })}>
            Make flipbook
          </Button>
        </>
      }
    >
      <p style={{ margin: 0 }}>{path.split(/[\\/]/).pop()}</p>
      <label className={ui.fieldRow}>
        <span className={ui.fieldLabel}>Start (s)</span>
        <input className={ui.field} style={{ width: 90 }} type="number" min={0} step={0.5} aria-label="Start second" value={start} onChange={(e) => setStart(Math.max(0, Number(e.target.value)))} />
      </label>
      <label className={ui.fieldRow}>
        <span className={ui.fieldLabel}>End (s)</span>
        <input className={ui.field} style={{ width: 90 }} type="number" min={0} step={0.5} aria-label="End second (0 is the end of the video)" value={end} onChange={(e) => setEnd(Math.max(0, Number(e.target.value)))} />
        <span>0 = to the end</span>
      </label>
      <label className={ui.fieldRow}>
        <span className={ui.fieldLabel}>Take</span>
        <select className={ui.field} aria-label="Take one frame in every" value={every} onChange={(e) => setEvery(Number(e.target.value))}>
          {[1, 2, 3, 4].map((n) => (
            <option key={n} value={n}>
              1 of every {n} tick{n === 1 ? "" : "s"}
            </option>
          ))}
        </select>
      </label>
      <div className={ui.fieldRow} role="radiogroup" aria-label="Frames arrive as">
        <span className={ui.fieldLabel}>Arrive as</span>
        <Button role="radio" aria-checked={as === "photo"} tip="The video frames become each frame's picture" pressed={as === "photo"} onClick={() => setAs("photo")}>
          Photos
        </Button>
        <Button role="radio" aria-checked={as === "guide"} tip="The video frames are a tracing guide on the Desk" pressed={as === "guide"} onClick={() => setAs("guide")}>
          Tracing guide
        </Button>
      </div>
    </Dialog>
  );
}

// ---- the shelf ----

export interface ShelfProps {
  onOpen(id: string, name: string, extra?: { shoot?: boolean; export?: boolean }): void;
  /** Start flows the shelf can't do alone. */
  onPhotos(paths: string[]): void;
  onVideo(c: VideoChoice): void;
  onPackage(path: string): void;
  studio: boolean;
  onToggleStudio(): void;
  compact: boolean;
  /** Something asked for a dialog from outside (palette: "New flipbook"). */
  intent?: "new" | "";
  onIntentDone?(): void;
  busy?: string;
}

export function Shelf({ onOpen, onPhotos, onVideo, onPackage, studio, onToggleStudio, compact, intent, onIntentDone, busy }: ShelfProps) {
  const [projects, setProjects] = useState<ProjectInfo[] | null>(null);
  const [dialog, setDialog] = useState<"" | "new">("");
  const [video, setVideo] = useState("");
  const load = useCallback(() => {
    void FlipbookService.Projects().then(
      (p) => setProjects(p ?? []),
      () => setProjects([]),
    );
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (intent === "new") {
      setDialog("new");
      onIntentDone?.();
    }
  }, [intent, onIntentDone]);

  const shoot = async () => {
    try {
      const b = await createShootBook();
      onOpen(b.id, b.name, { shoot: true });
    } catch (e) {
      toast({ tone: "danger", title: "Couldn't make the flipbook", description: toAppError(e).message });
    }
  };
  const pickPhotos = () =>
    void FilesService.PickWith("Pick photos for the frames", [...IMAGE_EXTS], true).then((p) => p && p.length && onPhotos(p));
  const pickVideo = () => void FilesService.PickWith("Pick a video", [...VIDEO_EXTS], false).then((p) => p?.[0] && setVideo(p[0]));
  const pickPackage = () => void FilesService.PickWith("Open a flipbook file", [PACKAGE_EXT], false).then((p) => p?.[0] && onPackage(p[0]));

  return (
    <section className={cx(styles.root, compact && styles.compact)} data-design="flipbook" data-compact={compact ? "true" : "false"} aria-label="Flipbook shelf" data-testid="flipbook-shelf" data-file-drop-target>
      <div className={styles.inner}>
        <div className={styles.top}>
          <div>
            <h2 className={styles.title}>Your flipbooks</h2>
            {projects && projects.length === 0 ? <p className={styles.tagline}>Draw frame by frame, or shoot stop-motion, then add sound and export. Start with a tile below.</p> : null}
          </div>
          <span className={styles.spacer} />
          {busy ? (
            <span className={styles.busy} role="status">
              {busy}
            </span>
          ) : null}
          <Button icon={studio ? "shrink" : "maximize"} tip={studio ? "Leave Studio mode" : "Studio mode"} kbd="F" pressed={studio} onClick={onToggleStudio} />
        </div>

        <div className={styles.tiles} role="list" aria-label="Ways to start">
          <div role="listitem" className={styles.tileWrap}>
            <button type="button" className={cx(styles.tile, styles.first)} onClick={() => setDialog("new")} data-tip="Start a new flipbook: pick a size, speed and paper">
              <span className={styles.tileTitle}>New flipbook</span>
              <span className={styles.tileSub}>Pocket 320 × 240, 8 fps, Cream</span>
            </button>
          </div>
          <div role="listitem" className={styles.tileWrap}>
            <button type="button" className={styles.tile} onClick={() => void shoot()} data-tip="Make an HD flipbook and open it straight into the camera">
              <span className={styles.tileTitle}>Shoot stop-motion</span>
              <span className={styles.tileSub}>Camera, ghost of the last shot</span>
            </button>
          </div>
          <div role="listitem" className={styles.tileWrap}>
            <button type="button" className={styles.tile} onClick={pickPhotos} data-tip="One frame per photo">
              <span className={styles.tileTitle}>From photos…</span>
              <span className={styles.tileSub}>One frame per photo</span>
            </button>
            <FromLibraryButton
              label="From Library…"
              title="Pick photos from your Library"
              exts={[...IMAGE_EXTS]}
              multiple
              onPick={(p) => p.length && onPhotos(p)}
            />
          </div>
          <div role="listitem" className={styles.tileWrap}>
            <button type="button" className={styles.tile} onClick={pickVideo} data-tip="Pick part of a video: its frames become photos or a tracing guide">
              <span className={styles.tileTitle}>From a video…</span>
              <span className={styles.tileSub}>A range and a rate</span>
            </button>
            <FromLibraryButton label="From Library…" title="Pick a video from your Library" exts={[...VIDEO_EXTS]} multiple={false} onPick={(p) => p[0] && setVideo(p[0])} />
          </div>
          <div role="listitem" className={styles.tileWrap}>
            <button type="button" className={styles.tile} onClick={pickPackage} data-tip="Open a flipbook someone sent you, or one you exported">
              <span className={styles.tileTitle}>Open a .flipbook file…</span>
              <span className={styles.tileSub}>Brings it in as a copy</span>
            </button>
          </div>
        </div>

        {projects && projects.length > 0 ? (
          <div className={styles.cards} role="list" aria-label="Your flipbooks">
            {projects.map((p) => (
              <div role="listitem" key={p.id} className={styles.cardWrap}>
                <Card info={p} onOpen={() => onOpen(p.id, p.name)} onChanged={load} onExport={() => onOpen(p.id, p.name, { export: true })} />
              </div>
            ))}
          </div>
        ) : null}

        <div className={ui.kitSkin} data-testid="recent-exports">
          <RecentResults moduleId="flipbook" limit={5} label="Recent exports" icon="film" tip="Videos, GIFs and files you exported from Flipbook, newest first" />
        </div>
      </div>
      {dialog === "new" ? (
        <NewDialog
          onClose={() => setDialog("")}
          onCreated={(id, name) => {
            setDialog("");
            onOpen(id, name);
          }}
        />
      ) : null}
      {video ? (
        <VideoDialog
          path={video}
          onClose={() => setVideo("")}
          onStart={(v) => {
            setVideo("");
            onVideo(v);
          }}
        />
      ) : null}
    </section>
  );
}
