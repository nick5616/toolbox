/**
 * GlamLab (Phase 25, SPEC §11.3): a dev-only window (`TOOLBOX_GLAMLAB=1 TOOLBOX_VIEW=glamlab`, photos from
 * `TOOLBOX_GLAMLAB_PHOTOS`) that renders every built-in look on every QA photo through the real export path
 * (viz/edit/still.ts renderStill with the plan's `glam`, exactly what a glam job asks the RenderHost for) and
 * writes, over the raw-message channel, into <support>/tmp/glamlab/:
 *   - sheet-<collection>-<photo>.jpg   every look of a collection on one photo, named
 *   - hash.json                        a hash of every render (goldens per machine: diff two runs)
 *   - times.json                       find-faces and per-render times
 *   - tone.json                        Natural looks: how far the face skin's mean OKLab moved with the face and skin layers (≤ 2 % passes); `whole` = with the whole-picture light too
 *   - done.json
 * Query: `?window=glamlab&photos=<a|b|…>[&only=<look id or collection id>]`.
 */
import { System } from "@wailsio/runtime";
import { useEffect, useState } from "react";
import { GlamService } from "@/lib/api";
import { fetchAll } from "@/viz/analysis";
import { renderStill } from "@/viz/edit/still";
import { SingleReply } from "@/viz/edit/hostReply";
import { toBase64 } from "@/viz/worker/transport";
import { COLLECTION_INFO, looksIn } from "../looks";
import type { GlamLook } from "../types";

const send = (name: string, bytes: Uint8Array) => System.invoke(`gllab|${name}|${toBase64(bytes)}`);
const sendJSON = (name: string, v: unknown) => send(name, new TextEncoder().encode(JSON.stringify(v, null, 1)));

/** Captures the still renderStill would send to Go. */
class Capture extends SingleReply {
  out: Uint8Array | null = null;
  constructor() {
    super("lab", () => {});
  }
  override start(): void {}
  override progress(): void {}
  override file(d: Uint8Array): void {
    this.out = d;
  }
  override error(message: string, detail = ""): void {
    throw new Error(`${message} ${detail}`);
  }
  override cancelled(): void {}
}

function fnv(bytes: Uint8ClampedArray | Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 4) h = Math.imul(h ^ (bytes[i] as number) ^ ((bytes[i + 1] as number) << 8) ^ ((bytes[i + 2] as number) << 16), 16777619);
  return (h >>> 0).toString(16).padStart(8, "0");
}

interface Photo {
  name: string;
  path: string;
  stageUrl: string;
  facesUrl: string;
  partsUrl: string;
  w: number;
  h: number;
  date: string;
  faces: number;
}

function projectJson(w: number, h: number): string {
  return JSON.stringify({
    version: 2, aspect: "16:9", fps: 30, background: "#000000", exportHeight: 1080, song: null, analysisKey: "", captions: null, look: "", cutOffsetFrames: 0, seed: 0, recipe: null,
    markers: { lanes: {}, hidden: [], moved: {}, labels: {}, custom: [] }, sources: [],
    tracks: [{ id: "t1", kind: "video", name: "Video", clips: [{ id: "c1", kind: "image", path: "stage", startMs: 0, endMs: 1000, inMs: 0, fxTarget: "clip", fit: "fill", blend: "normal", slow: "blend", volume: 1 }] }],
    size: { w, h },
  });
}

async function render(p: Photo, look: GlamLook | null, w: number, h: number): Promise<ImageBitmap> {
  const cap = new Capture();
  await renderStill(
    {
      width: w, height: h,
      analysis: { audioJsonUrl: "", featuresUrl: "", textJsonUrl: "" },
      edit: { projectJson: projectJson(w, h), streams: {}, images: { "p:stage": p.stageUrl } },
      still: { atMs: 0, format: "png", quality: 0 },
      glam: look ? { lookJson: JSON.stringify(look), amount: 1, seed: 1, faces: "all", faceData: p.facesUrl, parts: p.partsUrl, date: p.date } : undefined,
    },
    cap,
    new AbortController().signal,
  );
  if (!cap.out) throw new Error("no still");
  return createImageBitmap(new Blob([cap.out as BlobPart], { type: "image/png" }));
}

async function ensureFaces(path: string, times: Record<string, number>): Promise<Photo> {
  let st = await GlamService.FaceState(path);
  if (st.state !== "ready") {
    const bmp = await createImageBitmap(new Blob([(await fetchAll(st.stageUrl)) as BlobPart]));
    const { findFaces } = await import("../track");
    const t0 = performance.now();
    const found = await findFaces(bmp, { maxFaces: 6 });
    times[`find:${path}`] = Math.round(performance.now() - t0);
    await GlamService.SaveFaces(path, JSON.stringify(found.stored), toBase64(found.partsPng));
    st = await GlamService.FaceState(path);
  }
  const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
  return { name, path, stageUrl: st.stageUrl, facesUrl: st.facesUrl, partsUrl: st.partsUrl, w: st.stageW, h: st.stageH, date: st.date, faces: st.faces };
}

// --- tone (acceptance item 4): mean OKLab of face-skin pixels, before vs after ---
function oklab(r: number, g: number, b: number): [number, number, number] {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const R = lin(r / 255), G = lin(g / 255), B = lin(b / 255);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function pixels(bmp: ImageBitmap, w: number, h: number): Uint8ClampedArray {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext("2d") as OffscreenCanvasRenderingContext2D;
  g.drawImage(bmp, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}
function meanSkin(px: Uint8ClampedArray, mask: Uint8ClampedArray): [number, number, number] | null {
  let n = 0;
  const acc: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < px.length; i += 4) {
    if ((mask[i + 1] as number) < 230) continue; // G ≥ 0.9: face skin
    const o = oklab(px[i] as number, px[i + 1] as number, px[i + 2] as number);
    acc[0] += o[0]; acc[1] += o[1]; acc[2] += o[2];
    n++;
  }
  return n > 50 ? [acc[0] / n, acc[1] / n, acc[2] / n] : null;
}

export default function GlamLab() {
  const [status, setStatus] = useState("starting");
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const paths = (q.get("photos") ?? "").split("|").filter(Boolean);
    const only = q.get("only") ?? "";
    void (async () => {
      const times: Record<string, number> = {};
      const hashes: Record<string, string> = {};
      const tone: Record<string, { dL: number; da: number; db: number; pass: boolean; whole?: { dL: number; da: number; db: number } | null }> = {};
      const failures: string[] = [];
      for (const path of paths) {
        setStatus(`faces: ${path}`);
        const p = await ensureFaces(path, times);
        const TW = 300;
        const TH = Math.round((TW * p.h) / p.w / 2) * 2;
        const base = await render(p, null, TW, TH);
        const basePx = pixels(base, TW, TH);
        const maskBmp = p.partsUrl ? await createImageBitmap(new Blob([(await fetchAll(p.partsUrl)) as BlobPart])) : null;
        const mask = maskBmp ? pixels(maskBmp, TW, TH) : null;
        const before = mask ? meanSkin(basePx, mask) : null;
        for (const col of COLLECTION_INFO) {
          const looks = looksIn(col.id).filter((l) => !only || l.id === only || col.id === only);
          if (!looks.length) continue;
          const cols = 6;
          const rows = Math.ceil((looks.length + 1) / cols);
          const LABEL = 22;
          const sheet = new OffscreenCanvas(cols * TW, rows * (TH + LABEL));
          const g = sheet.getContext("2d") as OffscreenCanvasRenderingContext2D;
          g.fillStyle = "#222";
          g.fillRect(0, 0, sheet.width, sheet.height);
          g.font = "15px sans-serif";
          const cell = (i: number, bmp: ImageBitmap | null, label: string) => {
            const x = (i % cols) * TW, y = Math.floor(i / cols) * (TH + LABEL);
            if (bmp) g.drawImage(bmp, x, y, TW, TH);
            g.fillStyle = "#fff";
            g.fillText(label, x + 6, y + TH + 16);
          };
          cell(0, base, `${p.name} (original, ${p.faces} faces)`);
          for (const [i, look] of looks.entries()) {
            setStatus(`${p.name}: ${look.id}`);
            const t0 = performance.now();
            try {
              const bmp = await render(p, look, TW, TH);
              times[`${p.name}:${look.id}`] = Math.round(performance.now() - t0);
              const px = pixels(bmp, TW, TH);
              hashes[`${p.name}:${look.id}`] = fnv(px);
              if (col.id === "natural" && mask && before) {
                // Pass/fail is judged on the face and skin layers. Whole-picture light (the colour grade and FX
                // emitted over the screen) changes everything in the photo alike, which SPEC §0 allows ("colour
                // looks apply to the whole picture"); its shift is reported as `whole`.
                const skinOnly: GlamLook = { ...look, fx: (look.fx ?? []).filter((f) => f.emit !== "screen") };
                delete skinOnly.color;
                const wholeOnly = !!look.color || (look.fx ?? []).some((f) => f.emit === "screen");
                const skinPx = wholeOnly ? pixels(await render(p, skinOnly, TW, TH), TW, TH) : px;
                const shift = (q: Uint8ClampedArray) => {
                  const after = meanSkin(q, mask);
                  if (!after) return null;
                  return { dL: +(Math.abs(after[0] - before[0]) / Math.max(before[0], 1e-3)).toFixed(4), da: +Math.abs(after[1] - before[1]).toFixed(4), db: +Math.abs(after[2] - before[2]).toFixed(4) };
                };
                const sk = shift(skinPx);
                if (sk) tone[`${p.name}:${look.id}`] = { ...sk, pass: sk.dL <= 0.02 && sk.da <= 0.02 && sk.db <= 0.02, ...(wholeOnly ? { whole: shift(px) } : {}) };
              }
              cell(i + 1, bmp, look.name);
            } catch (e) {
              failures.push(`${p.name}:${look.id}: ${e instanceof Error ? e.message : String(e)}`);
              cell(i + 1, null, `${look.name} (failed)`);
            }
          }
          const blob = await sheet.convertToBlob({ type: "image/jpeg", quality: 0.85 });
          send(`sheet-${col.id}-${p.name}.jpg`, new Uint8Array(await blob.arrayBuffer()));
        }
      }
      sendJSON("hash.json", hashes);
      sendJSON("times.json", times);
      sendJSON("tone.json", tone);
      sendJSON("done.json", { photos: paths.length, failures });
      setStatus(`done (${failures.length} failures)`);
    })().catch((e: unknown) => {
      sendJSON("done.json", { error: e instanceof Error ? e.message : String(e) });
      setStatus(`error: ${String(e)}`);
    });
  }, []);
  return <p style={{ padding: 16, fontFamily: "monospace" }}>GlamLab: {status}</p>;
}
