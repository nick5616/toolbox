// 98 Toolbox demo video: builds "Toolbox demo video", a Video Editor project that edits the demo footage into one
// narrated, subtitled film, then renders it with the Video Editor's own export (<library>/Edits/Toolbox demo video.mp4).
// Nothing is recorded and nothing is deleted: when a project of that name exists, the new one is
// "Toolbox demo video 2", and so on.
//
//   node demo/run.mjs --final --only 98        (quit your own Toolbox on the Demo workspace first)
//
// Everything in it is made with Toolbox itself:
//   narration      the shot list's voice-over lines, spoken by Text to Speech (voice am_michael) from one script,
//                  <library>/Extras/<name> narration.md, one heading per sentence -> one file per sentence in Speech/
//   subtitles      the editor's own captions, timed to the narration (boxed, at the bottom)
//   cold open      12 quick shots (B-roll, showcase renders, Color Grader) cut on the loud part of a song
//   title          "Toolbox" over the live Visualizer
//   chapters       a title card per chapter (B-roll or a still with a slow zoom, a shade, title and subtitle), then
//                  the chapter's A-roll with its 1.2 s handles trimmed and 0.4 s crossfades
//   showcase       after Music: every Visualizer preset render, 3.5 s each, with its own sound
//   outro          "Toolbox" again, then a fade to black
//   music          a playlist under everything except the showcase, levelled per song, crossfaded between
//                  songs, and ducked under the narration with gain keys
// A-roll that no chapter names (scenes filmed later) goes into a last "And more" chapter.
//
// Dev knobs: DEMO_VIDEO_STILLS="12,40,95" renders those seconds as PNGs instead of the film;
// DEMO_VIDEO_RANGE="0,60" renders only that part; DEMO_VIDEO_NAME overrides the project name;
// DEMO_FOOTAGE=<dir> reads the footage from there (a rehearsal in the capture workspace).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findFfmpeg } from "../capture/record.mjs";

const BASE_NAME = process.env.DEMO_VIDEO_NAME || "Toolbox demo video";
const SVC = "toolbox/modules/editstudio.Service";
const TTS = "toolbox/modules/tts.Service";
const VOICE = "am_michael";

const HANDLE_MS = 1200; // each A-roll clip opens and ends on a 1.5 s still handle
const XFADE_MS = 400;
const CARD_MS = 4500;
const CARD_XFADE_MS = 600;
const SHOWCASE_EACH_MS = 3500;
// A card's background is darkened to ~40 % with the Exposure effect (−1.3 stops).
const DIM_FX = JSON.stringify([{ id: "dim", type: "exposure", enabled: true, params: { amount: -1, stops: 1.3 } }]);
const VO_GAP_MS = 450; // silence between two narration sentences
const DUCK_DB = 11; // how far the music dips under the narration

// The tool's name as the narration says it before the clip's first line ("" = say nothing).
const SAY_NAME = {
  tour: "", library: "The Library", "smart-search": "Smart search", workspaces: "Workspaces", metadata: "Metadata",
  "bpm-key": "BPM and Key", upscale: "Upscaler", "visualizer-designer": "", "video-editor-2": "", "video-editor-3": "",
  "editor-greenscreen": "", "editor-keyframes": "", "editor-trim": "", "editor-audio": "", "editor-export": "",
  "grade-vibe": "",
};
// Spoken spellings (subtitles keep the written ones).
const SPOKEN = [[/Paint\+/g, "Paint plus"], [/&/g, "and"], [/\bEXIF\b/g, "exif"], [/\bMIDI\b/g, "midi"]];

// Chapters: a card (title, subtitle, background) and the A-roll scene ids in order.
const CHAPTERS = [
  { id: "around", title: "Find your way", sub: "One app, one library, one search", bg: { broll: "B-roll/Library scroll.mp4", at: 6 }, scenes: ["tour", "library", "smart-search", "workspaces"] },
  { id: "music", title: "Music", sub: "Stems, tempo, MIDI, visuals and lyrics", bg: { broll: "B-roll/Stems waveforms.mp4", at: 4 }, scenes: ["stems", "bpm-key", "audio-to-midi", "visualizer", "visualizer-designer", "lyric-video"], showcase: true },
  { id: "edit", title: "Edit video", sub: "A real multitrack editor", bg: { broll: "B-roll/Editor timeline.mp4", at: 3 }, scenes: ["edit-studio", "video-editor-1", "video-editor-2", "video-editor-3", "editor-greenscreen", "editor-keyframes", "editor-trim", "editor-audio", "editor-export"] },
  { id: "color", title: "Color", sub: "From a film look to completely unhinged", bg: { broll: "B-roll/Bonkers montage.mp4", at: 2 }, scenes: ["grade", "grade-vibe"] },
  { id: "speech", title: "Speech and text", sub: "Transcribe, subtitle, clean up, read aloud", bg: { still: "Stills/13 Subtitles.png" }, scenes: ["transcribe", "subtitles", "silence", "audio-cleanup", "tts", "chat", "captions", "ocr"] },
  { id: "docs", title: "Documents and the web", sub: "PDFs, conversions, downloads, archives", bg: { still: "Stills/20 PDF Toolkit.png" }, scenes: ["pdf", "documents", "downloader", "archiver"] },
  { id: "files", title: "Files", sub: "Convert, shrink, trim, split, sort", bg: { still: "Stills/25 Scene Splitter.png" }, scenes: ["converter", "compress", "trimmer", "scenes", "gif", "imagebatch", "organize", "metadata"] },
  { id: "photos", title: "Photos", sub: "Cut out, enlarge, erase, blur", bg: { still: "Stills/29 Object Eraser.png" }, scenes: ["bgremove", "upscale", "eraser", "redact"] },
  { id: "make", title: "Make something", sub: "Collages, posts and paintings", bg: { broll: "B-roll/Paint timelapse.mp4", at: 4 }, scenes: ["photo-composer", "post-builder", "paint"] },
  { id: "automate", title: "Automate", sub: "Chain tools into pipelines", bg: { broll: "B-roll/Pipeline running.mp4", at: 2 }, scenes: ["pipelines"] },
  { id: "everyday", title: "Every day", sub: "Clipboard, vault, file transfer, focus", bg: { still: "Stills/39 Vault with files.png" }, scenes: ["clipboard", "vault", "file-transfer", "focus", "dev-utils"] },
];
const MORE = { id: "more", title: "And more", sub: "", bg: { broll: "B-roll/Library scroll.mp4", at: 30 }, scenes: [] };

// The cold open: [footage file, second to start at, transition into it].
const COLD_OPEN = [
  ["B-roll/Bonkers montage.mp4", 2, "flash"],
  ["B-roll/Visualizer live.mp4", 12, "whip"],
  ["Showcase/Visualizer/Nebula.mp4", 5, "zoom"],
  ["B-roll/Paint timelapse.mp4", 12, "whip"],
  ["B-roll/Bonkers montage.mp4", 9, "flash"],
  ["Showcase/Visualizer/Synthwave.mp4", 4, "zoom"],
  ["A-roll/46 Color Grader.mp4", 33, "whip"],
  ["B-roll/Editor timeline.mp4", 6, "flash"],
  ["Showcase/Visualizer/Kaleido Bloom.mp4", 4, "zoom"],
  ["B-roll/Bonkers montage.mp4", 16, "whip"],
  ["Showcase/Visualizer/Warp Drive.mp4", 6, "flash"],
  ["B-roll/Visualizer live.mp4", 26, "zoom"],
];
const COLD_SHOT_MS = 1750;

// The music, levelled to roughly −18 LUFS (integrated loudness measured per song): role(s), start second, gain dB.
const OPENER = { roles: ["song.short.tickle"], at: 61.5, gainDb: -8 }; // the song's loud ending, for the cold open
const PLAYLIST = [
  { roles: ["song.main"], at: 0, gainDb: -8 },
  { roles: ["song.alt"], at: 0, gainDb: -11 },
  { roles: ["stems.underscores.vocals", "stems.underscores.drums", "stems.underscores.bass", "stems.underscores.other"], at: 0, gainDb: -8 },
  { roles: ["stems.mix"], at: 0, gainDb: -10 },
  { roles: ["song.main"], at: 99, gainDb: -9 },
  { roles: ["song.alt"], at: 72, gainDb: -12 },
];
const MUSIC_XFADE_MS = 3000;

const clipBase = {
  color: "", inMs: 0, speed: "", slow: "blend", volume: 1, fit: "fill", fitColor: "#000000", flipX: false, blend: "normal",
  transform: "", matte: null, fxTarget: "clip", masks: "", effects: "", in: "", text: "", visual: "", pinned: false, auto: false,
};

const fadeKeys = (len, ms = 350, top = 1) => ({
  base: top,
  keys: [
    { t: 0, v: 0, ease: "out" },
    { t: Math.min(ms, len / 2), v: top, ease: "linear" },
    { t: Math.max(len - ms, len / 2), v: top, ease: "in" },
    { t: len, v: 0, ease: "linear" },
  ],
});
const transform = (o = {}) => JSON.stringify({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, ...o });
const transition = (kind, ms) => JSON.stringify({ kind, ms });

function textStyle(o) {
  return {
    preset: "fade", font: "Segoe UI", weight: 700, size: 4, color: "#ffffff", highlight: "#ffffff", position: "center",
    showNext: false, uppercase: false, outline: 0, glow: 0,
    emphasis: { scale: 1, glow: 0, color: "highlight", sparks: false }, react: { signal: null, amount: 0 }, titleCard: null, ...o,
  };
}
const textJSON = (text, style) => JSON.stringify({ text, style: textStyle(style), reveal: "all", wordMs: 250, lane: "beat", every: 1 });

/** Splits a voice-over paragraph into sentences. */
export function sentences(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z"'(])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Subtitle lines (≤ maxChars, whole words) of one spoken sentence, timed by character count over [start, end]. */
export function subtitleLines(text, start, end, maxChars = 46) {
  const chunks = [];
  let cur = [];
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (cur.length && [...cur, w].join(" ").length > maxChars) {
      chunks.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) chunks.push(cur);
  // Balance the last two chunks so a line doesn't end with one orphan word.
  if (chunks.length > 1) {
    const a = chunks[chunks.length - 2];
    const b = chunks[chunks.length - 1];
    while (a.length > 1 && b.join(" ").length + a[a.length - 1].length + 1 < a.slice(0, -1).join(" ").length) b.unshift(a.pop());
  }
  const total = chunks.reduce((s, c) => s + c.join(" ").length, 0) || 1;
  const lines = [];
  let t = start;
  for (const c of chunks) {
    const len = ((end - start) * c.join(" ").length) / total;
    const s = Math.round(t);
    const e = Math.round(t + len);
    const wl = (e - s) / c.length;
    lines.push({ startMs: s, endMs: e, text: c.join(" "), words: c.map((w, i) => ({ startMs: Math.round(s + i * wl), endMs: Math.round(s + (i + 1) * wl), text: w })) });
    t += len;
  }
  return lines;
}

/** Gain keys (clip-relative ms, dB) that dip `duck` dB during `spans` (timeline ms) for a clip at [start, end). */
export function duckKeys(baseDb, spans, start, end, duck = DUCK_DB, maxKeys = 64) {
  let inside = spans
    .map(([a, b]) => [Math.max(a, start), Math.min(b, end)])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  // merge spans closer than 3 s, then the closest pairs until the keys fit
  const merge = (gap) => {
    const out = [];
    for (const s of inside) {
      const last = out[out.length - 1];
      if (last && s[0] - last[1] < gap) last[1] = Math.max(last[1], s[1]);
      else out.push([...s]);
    }
    inside = out;
  };
  merge(3000);
  while (inside.length * 4 > maxKeys - 1) {
    let best = 1;
    for (let i = 2; i < inside.length; i++) if (inside[i][0] - inside[i - 1][1] < inside[best][0] - inside[best - 1][1]) best = i;
    inside[best - 1][1] = inside[best][1];
    inside.splice(best, 1);
  }
  if (!inside.length) return null;
  const keys = [];
  const low = baseDb - duck;
  const push = (t, v) => {
    const tt = Math.max(0, Math.round(t - start));
    if (keys.length && tt <= keys[keys.length - 1].t) {
      keys[keys.length - 1].v = v;
      return;
    }
    keys.push({ t: tt, v, ease: "linear" });
  };
  for (const [a, b] of inside) {
    push(a - 350, baseDb);
    push(a, low);
    push(b, low);
    push(b + 700, baseDb);
  }
  return { base: baseDb, keys };
}

/** Where the speech in a narration file ends, in ms (the voice leaves a pause at the end), plus a short tail. */
export function speechMs(file) {
  const exe = findFfmpeg(process.env.TOOLBOX_TOOLS_DIR) ?? "ffmpeg";
  const r = spawnSync(exe, ["-hide_banner", "-nostats", "-i", file, "-af", "silencedetect=n=-45dB:d=0.15", "-f", "null", "-"], { encoding: "utf8", windowsHide: true });
  const out = r.stderr ?? "";
  const dur = /Duration: (\d+):(\d+):([\d.]+)/.exec(out);
  const total = dur ? (Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3])) * 1000 : 0;
  const starts = [...out.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1]) * 1000);
  const ends = [...out.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]) * 1000);
  // the last silence, when it reaches (or nearly reaches) the end of the file
  const trailing = starts.length > 0 && (starts.length > ends.length || total - ends[ends.length - 1] < 150);
  const last = trailing ? starts[starts.length - 1] : total;
  return Math.max(300, Math.round(Math.min(total, last + 120)));
}

/**
 * Mixes the placed sentences into one WAV at their timeline positions. FFmpeg runs in a temp dir with short copies
 * and the graph in a file, so nothing long goes on its command line.
 */
export function joinNarration(placed, out) {
  const exe = findFfmpeg(process.env.TOOLBOX_TOOLS_DIR) ?? "ffmpeg";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-narration-"));
  try {
    const parts = placed.map((x, i) => {
      const name = `n${String(i).padStart(3, "0")}.wav`;
      fs.copyFileSync(x.file, path.join(dir, name));
      return `amovie=${name},atrim=0:${(x.len / 1000).toFixed(3)},afade=t=out:st=${Math.max(0, x.len / 1000 - 0.06).toFixed(3)}:d=0.06,aresample=48000,adelay=delays=${Math.round(x.at)}:all=1[n${i}]`;
    });
    const graph = `${parts.join(";\n")};\n${placed.map((_, i) => `[n${i}]`).join("")}amix=inputs=${placed.length}:normalize=0:duration=longest,aformat=sample_fmts=s16:channel_layouts=mono[out]`;
    fs.writeFileSync(path.join(dir, "graph.txt"), graph);
    const r = spawnSync(exe, ["-v", "error", "-y", "-/filter_complex", "graph.txt", "-map", "[out]", "-c:a", "pcm_s16le", "joined.wav"], { cwd: dir, encoding: "utf8", windowsHide: true });
    if (r.status !== 0) throw new Error(`joining the narration: ${r.stderr}`);
    fs.copyFileSync(path.join(dir, "joined.wav"), out);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export default {
  id: "demo-video",
  title: "Toolbox demo video",
  tool: "Video Editor",
  kind: "setup",
  keepHistory: true,
  onlyWhenAsked: true,
  roles: ["song.main", "song.alt", "song.short.tickle", "stems.mix", "stems.underscores"],
  async run(t) {
    const svc = (m, ...a) => t.svc(SVC, m, ...a);
    const footDir = process.env.DEMO_FOOTAGE ? path.resolve(process.env.DEMO_FOOTAGE) : t.outDir;
    const foot = (rel) => path.join(footDir, ...rel.split("/"));
    const listFile = path.join(footDir, "shotlist.json");
    if (!fs.existsSync(listFile)) throw new Error(`no shot list at ${listFile}`);
    const list = JSON.parse(fs.readFileSync(listFile, "utf8"));
    const aroll = list.filter((e) => e.kind === "a-roll" && e.duration > 0 && fs.existsSync(foot(e.file)));
    const arollById = new Map(aroll.map((e) => [e.scene, e]));
    const showcase = list
      .filter((e) => e.file.startsWith("Showcase/Visualizer/") && fs.existsSync(foot(e.file)))
      .sort((a, b) => a.file.localeCompare(b.file));
    const probe = async (files) => {
      const info = (await svc("Probe", files)) ?? [];
      return new Map(files.map((f, i) => [f, info[i]?.durationMs ?? 0]));
    };

    // The project name (net new) and the library it lives in.
    const existing = new Set(((await svc("List")) ?? []).map((p) => p.name));
    let name = BASE_NAME;
    for (let i = 2; existing.has(name); i++) name = `${BASE_NAME} ${i}`;
    const library = path.dirname(t.role("song.main"));

    // ---- narration first: the edit is laid out around how long each line takes to say.
    // layout() runs twice: once to collect the lines (no lengths yet), then for real with the spoken lengths.
    const spoken = (x) => SPOKEN.reduce((y, [re, to]) => y.replace(re, to), x);
    const used = new Set(CHAPTERS.flatMap((c) => c.scenes));
    const more = { ...MORE, scenes: aroll.filter((e) => !used.has(e.scene)).sort((x, y) => x.n - y.n).map((e) => e.scene) };
    const chapters = [...CHAPTERS, ...(more.scenes.length ? [more] : [])];

    function layout(voLens) {
      const L = { V1: [], V3: [], V4: [], A: { vo: [], a1: [], a2: [], s1: [], s2: [], s3: [], s4: [] }, custom: [], sources: new Set(), slots: [], gaps: [] };
      let n = 0;
      const id = (p) => `${p}${String(n++).padStart(4, "0")}`;
      L.id = id;
      const marker = (ms, label) => L.custom.push({ id: id("m"), ms, label: label.slice(0, 40) });
      const addText = (track, start, len, text, style) => {
        track.push({ ...clipBase, id: id("t"), kind: "text", startMs: start, endMs: start + len, text: textJSON(text, style), transform: transform({ opacity: fadeKeys(len) }) });
      };
      const video = (rel, start, len, inMs, o = {}) => {
        const p = foot(rel);
        L.sources.add(p);
        return { ...clipBase, id: id("v"), kind: "video", path: p, startMs: start, endMs: start + len, inMs, volume: 0, ...o };
      };
      // The time the next slot's lines need (0 on the first pass).
      const need = () => {
        const lens = voLens?.[L.slots.length];
        return lens ? lens.reduce((x, y) => x + y, 0) + VO_GAP_MS * (lens.length - 1) : 0;
      };
      const narrate = (from, to, text, subtitles) => L.slots.push({ from, to, lines: sentences(text), subtitles });

      let at = 0;
      marker(0, "Cold open");
      for (const [i, [rel, sec, kind]] of COLD_OPEN.entries()) {
        if (!fs.existsSync(foot(rel))) continue;
        L.V1.push(video(rel, at, COLD_SHOT_MS, Math.round(sec * 1000), { in: i === 0 ? transition("crossfade", 500) : transition(kind, 250) }));
        at += COLD_SHOT_MS;
      }

      const card = (bg, start, len, title, sub, { titleSize = 11, xfade = CARD_XFADE_MS } = {}) => {
        if (bg.still) {
          const p = foot(bg.still);
          L.sources.add(p);
          L.V1.push({ ...clipBase, id: id("i"), kind: "image", path: p, startMs: start, endMs: start + len, in: transition("crossfade", xfade), effects: DIM_FX, transform: transform({ scale: { base: 1, keys: [{ t: 0, v: 1.02, ease: "linear" }, { t: len, v: 1.1, ease: "linear" }] } }) });
        } else {
          L.V1.push(video(bg.broll, start, len, Math.round((bg.at ?? 0) * 1000), { in: transition("crossfade", xfade), effects: DIM_FX }));
        }
        addText(L.V3, start + 300, len - 600, title, { size: titleSize, weight: 900, position: "center", outline: 0.04 });
        if (sub) addText(L.V4, start + 700, len - 1000, sub, { size: 3.6, weight: 400, position: "lower", outline: 0.06 });
      };
      // A card as long as its narration needs (at least `min`).
      const narratedCard = (bg, min, title, sub, say, opts, lead = 600, tail = 900) => {
        const len = Math.round(Math.max(min, lead + need() + tail));
        card(bg, at, len, title, sub, opts);
        narrate(at + lead, at + len, say, false);
        marker(at, title);
        at += len;
      };

      narratedCard({ broll: "B-roll/Visualizer live.mp4", at: 2 }, 5600, "Toolbox", "Every tool on your own machine. Nothing leaves it.", "This is Toolbox. Every tool on your own machine, and nothing leaves it.", { titleSize: 16, xfade: 300 });
      L.openerEnd = at;

      for (const ch of chapters) {
        const scenes = ch.scenes.map((s) => arollById.get(s)).filter(Boolean);
        if (!scenes.length) continue;
        const bg = ch.bg.broll && !fs.existsSync(foot(ch.bg.broll)) ? { still: "Stills/00 Tour.png" } : ch.bg;
        narratedCard(bg, CARD_MS, ch.title, ch.sub, ch.sub ? `${ch.title}. ${ch.sub}.` : `${ch.title}.`, {}, 500);
        for (const e of scenes) {
          const full = Math.round(e.duration * 1000);
          const trimmed = full - 2 * HANDLE_MS;
          const say = SAY_NAME[e.scene] ?? e.tool;
          const vo = e.vo || e.shown;
          const text = say && !vo.toLowerCase().startsWith(say.toLowerCase()) ? `${say}. ${vo}` : vo;
          // a clip too short for its narration gets its handles back (the end one first)
          const extra = Math.round(Math.min(2 * HANDLE_MS, Math.max(0, 700 + need() + 600 - trimmed)));
          const inMs = HANDLE_MS - Math.max(0, extra - HANDLE_MS);
          const len = trimmed + extra;
          L.V1.push(video(e.file, at, len, inMs, { in: transition("crossfade", XFADE_MS) }));
          marker(at, `${String(e.n).padStart(2, "0")} ${e.tool}`);
          narrate(at + 700, at + len - 300, text, true);
          at += len;
        }
        if (ch.showcase && showcase.length) {
          const gapFrom = at;
          narratedCard({ broll: "B-roll/Visualizer live.mp4", at: 14 }, CARD_MS, "Every preset, rendered", `${showcase.length} Visualizer designs, straight out of the export`, "Every Visualizer preset, rendered straight out of the export.", { titleSize: 9 }, 400);
          const cardEnd = at;
          for (const [i, e] of showcase.entries()) {
            L.V1.push(video(e.file, at, SHOWCASE_EACH_MS, 4000, { volume: 1, gain: JSON.stringify({ base: -8 }), fadeInMs: 120, fadeOutMs: 120, in: transition("crossfade", i === 0 ? CARD_XFADE_MS : 300) }));
            addText(L.V4, at + 300, SHOWCASE_EACH_MS - 600, path.basename(e.file, ".mp4"), { size: 3.4, weight: 700, position: "lower", outline: 0.06 });
            at += SHOWCASE_EACH_MS;
          }
          // the music fades out under the card's narration; the renders bring their own sound
          L.gaps.push([Math.max(gapFrom + 1500, cardEnd - 1500), at]);
        }
      }

      narratedCard({ broll: "B-roll/Visualizer live.mp4", at: 30 }, 6500, "Toolbox", "Local. Private. Yours.", "Toolbox. Local, private, and yours.", { titleSize: 16 }, 700, 3000);
      L.end = at;
      return L;
    }

    // Pass 1: the lines. One Text to Speech job reads the whole script, one file per sentence.
    const draft = layout(null);
    const all = draft.slots.flatMap((x) => x.lines);
    const extras = path.join(library, "Extras");
    fs.mkdirSync(extras, { recursive: true });
    let script = path.join(extras, `${name} narration.md`);
    for (let i = 2; fs.existsSync(script); i++) script = path.join(extras, `${name} narration ${i}.md`);
    // Each sentence is a heading (it names the file) with "." under it: headings are spoken, the dot is silent.
    fs.writeFileSync(script, all.map((x) => `# ${spoken(x)}\n\n.\n`).join("\n"));
    console.log(`  narration: ${all.length} sentences -> ${path.basename(script)}`);
    t.markJobs();
    await t.svc(TTS, "Enqueue", [script], { voice: VOICE, speed: 1, split: "headings", format: "wav", preview: false });
    const ttsJobs = await t.waitJob({ moduleId: "tts", timeoutMs: 60 * 60000 });
    const voFiles = ttsJobs.flatMap((j) => j.outputs ?? []).map((o) => o.path).filter((p) => /\.wav$/i.test(p)).sort();
    if (voFiles.length !== all.length) throw new Error(`Text to Speech made ${voFiles.length} files for ${all.length} sentences`);
    // The spoken part of each file (the voice leaves a pause after the line).
    const voLen = voFiles.map(speechMs);
    const perSlot = [];
    let k0 = 0;
    for (const slot of draft.slots) {
      perSlot.push(voLen.slice(k0, k0 + slot.lines.length));
      k0 += slot.lines.length;
    }

    // Pass 2: the edit, with every card and clip long enough for its lines.
    const L = layout(perSlot);
    const { V1, V3, V4, A, custom, sources, id } = L;
    const openerEnd = L.openerEnd;
    const end = L.end;
    const musicGaps = L.gaps;

    // ---- place the narration and its subtitles
    const voSpans = [];
    const voPlaced = [];
    const capLines = [];
    let k = 0;
    let cursor = 0;
    L.slots.forEach((slot, si) => {
      const lens = perSlot[si];
      const files = slot.lines.map(() => voFiles[k++]);
      const needMs = lens.reduce((x, y) => x + y, 0) + VO_GAP_MS * (lens.length - 1);
      // spread the sentences over the clip (the notes happen through it), never overlapping
      const spare = Math.max(0, slot.to - slot.from - needMs);
      const step = lens.length > 1 ? Math.min(spare / (lens.length - 1), 6000) : 0;
      let st = Math.round(Math.max(slot.from, cursor + VO_GAP_MS));
      slot.lines.forEach((line, i) => {
        const len = lens[i];
        voPlaced.push({ file: files[i], at: st, len });
        voSpans.push([st, st + len]);
        if (slot.subtitles) capLines.push(...subtitleLines(line, st, st + len));
        cursor = st + len;
        st = Math.round(cursor + VO_GAP_MS + step);
      });
      if (cursor > slot.to + 1000) console.log(`  note: narration runs ${((cursor - slot.to) / 1000).toFixed(1)} s past its clip (${slot.lines[0]?.slice(0, 40)}…)`);
    });

    // The sentences are joined into one narration track (one clip): an export with ~180 audio clips needs more
    // FFmpeg inputs than a Windows command line holds.
    const narrationWav = path.join(extras, `${path.basename(script, ".md")}.wav`);
    joinNarration(voPlaced, narrationWav);
    sources.add(narrationWav);
    const narrLen = (await probe([narrationWav])).get(narrationWav) || end;
    A.vo.push({ ...clipBase, id: id("n"), kind: "audio", path: narrationWav, startMs: 0, endMs: Math.min(end, narrLen), inMs: 0 });
    console.log(`  narration track: ${path.basename(narrationWav)} (${(narrLen / 1000).toFixed(1)} s)`);

    // ---- music
    const songFiles = (roles) => roles.map((r) => t.role(r));
    const songLen = await probe([...new Set([OPENER, ...PLAYLIST].flatMap((s) => songFiles(s.roles)))]);
    const lenOf = (s) => (songLen.get(songFiles(s.roles)[0]) ?? 0) - Math.round(s.at * 1000);
    let lane = 0; // alternates a1/a2 for single-file songs; stems go on s1..s4
    const place = (song, start, stop, { fadeIn = MUSIC_XFADE_MS, fadeOut = MUSIC_XFADE_MS } = {}) => {
      const files = songFiles(song.roles);
      const tracks = files.length > 1 ? ["s1", "s2", "s3", "s4"] : [lane++ % 2 === 0 ? "a1" : "a2"];
      const gain = duckKeys(song.gainDb, voSpans, start, stop) ?? { base: song.gainDb };
      files.forEach((p, i) => {
        sources.add(p);
        A[tracks[i]].push({ ...clipBase, id: id("a"), kind: "audio", path: p, startMs: start, endMs: stop, inMs: Math.round(song.at * 1000), gain: JSON.stringify(gain), fadeInMs: fadeIn, fadeOutMs: fadeOut });
      });
    };
    place(OPENER, 0, Math.min(openerEnd + 1500, lenOf(OPENER)), { fadeIn: 400, fadeOut: 3500 });
    const spans = [];
    let from = openerEnd - 1000;
    for (const [g0, g1] of musicGaps) {
      spans.push([from, g0]);
      from = g1;
    }
    spans.push([from, end]);
    let pi = 0;
    for (const [s0, s1] of spans) {
      let cur = s0;
      while (cur < s1 - 2000) {
        const song = PLAYLIST[pi++ % PLAYLIST.length];
        const len = lenOf(song);
        if (len < 10000) continue;
        const stop = Math.min(s1, cur + len);
        const last = stop >= s1;
        place(song, cur, stop, { fadeIn: cur === s0 ? 2000 : MUSIC_XFADE_MS, fadeOut: last ? 4000 : MUSIC_XFADE_MS });
        cur = last ? s1 : stop - MUSIC_XFADE_MS;
      }
    }

    // ---- the project
    const info = await svc("Create", name, "16:9", 30);
    const doc = await svc("Get", info.id);
    doc.sources = [...sources].map((p) => ({ path: p, tags: [] }));
    const track = (tid, kind, label, clips) => ({ id: tid, kind, name: label, muted: false, locked: false, matte: "", clips: clips.sort((a, b) => a.startMs - b.startMs) });
    doc.tracks = [
      track("vo", "audio", "Narration", A.vo),
      track("a1", "audio", "Music A", A.a1),
      track("a2", "audio", "Music B", A.a2),
      track("s1", "audio", "Lovefield vocals", A.s1),
      track("s2", "audio", "Lovefield drums", A.s2),
      track("s3", "audio", "Lovefield bass", A.s3),
      track("s4", "audio", "Lovefield other", A.s4),
      track("v1", "video", "Picture", V1),
      track("v3", "video", "Titles", V3),
      track("v4", "video", "Card text", V4),
    ];
    doc.captions = {
      style: JSON.stringify(textStyle({ preset: "subtitle-boxed", size: 3.4, weight: 700, position: "lower", outline: 0.05 })),
      behindSubject: false,
      lines: JSON.stringify(capLines),
    };
    doc.background = "#000000";
    doc.markers = { ...(doc.markers ?? {}), custom };
    doc.exportHeight = 1080;
    const atMs = (sec) => Math.round(sec < 0 || Object.is(sec, -0) ? end + sec * 1000 : sec * 1000); // negative: from the end
    const ranges = (process.env.DEMO_VIDEO_RANGE ?? "")
      .split(";")
      .map((r) => r.split(",").map((x) => x.trim()))
      .filter((r) => r.length === 2 && r[0] !== "" && r[1] !== "")
      .map(([a, b]) => [atMs(Number(a)), b === "0" && a.startsWith("-") ? end : atMs(Number(b))])
      .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a);
    doc.export = { fps: 30, codec: "h264", quality: "good", audioKbps: 192, inMs: 0, outMs: 0 };
    await svc("Save", info.id, name, doc);
    const clips = doc.tracks.reduce((s, x) => s + x.clips.length, 0);
    console.log(`  "${name}": ${Math.round(end / 1000)} s, ${clips} clips, ${sources.size} sources, ${custom.length} markers, ${capLines.length} subtitle lines`);
    for (const m of custom) if (!/^\d\d /.test(m.label)) console.log(`    ${(m.ms / 1000).toFixed(1).padStart(7)} s  ${m.label}`);

    // ---- edit streams, then the render (both are ordinary jobs of the app)
    t.markJobs();
    await svc("Prepare", info.id, [...sources], 30);
    await t.waitJob({ timeoutMs: 90 * 60000 });
    console.log("  edit streams ready");

    if (process.env.DEMO_VIDEO_STILLS) {
      for (const sec of process.env.DEMO_VIDEO_STILLS.split(",").map(Number)) {
        t.markJobs();
        await svc("RenderStill", info.id, atMs(sec));
        const jobs = await t.waitJob({ timeoutMs: 10 * 60000, allowFail: true });
        console.log(`  still ${sec}s: ${jobs.map((j) => (j.status === "done" ? (j.outputs ?? []).map((o) => o.path).join(", ") : `${j.status}: ${j.error}`)).join("; ")}`);
      }
      if (!ranges.length) return;
    }
    // A rehearsal renders parts (DEMO_VIDEO_RANGE); the real run renders the whole edit.
    for (const [from, to] of ranges.length ? ranges : [[0, 0]]) {
      if (to > 0) {
        doc.export = { ...doc.export, inMs: from, outMs: to };
        await svc("Save", info.id, name, doc);
      }
      t.markJobs();
      await svc("Render", info.id);
      const jobs = await t.waitJob({ timeoutMs: 6 * 60 * 60000, allowFail: ranges.length > 0 });
      console.log(`  rendered ${to > 0 ? `${from / 1000}-${to / 1000} s` : "the whole edit"}: ${jobs.map((j) => (j.status === "done" ? (j.outputs ?? []).map((o) => o.path).join(", ") : `${j.status}: ${j.error}`)).join("; ")}`);
    }
    if (ranges.length) {
      doc.export = { ...doc.export, inMs: 0, outMs: 0 };
      await svc("Save", info.id, name, doc);
    }
  },
};
