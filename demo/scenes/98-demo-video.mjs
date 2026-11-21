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
//   cold open      12 quick shots (B-roll, showcase renders, Color Grader) on one song; the shots that show a
//                  song playing show the part that is heard
//   title          "Toolbox" over the live Visualizer, the same song running on
//   chapters       a title card per chapter (B-roll or a still with a slow zoom, a shade, title and subtitle), then
//                  the chapter's A-roll with its 1.2 s handles trimmed and 0.4 s crossfades
//   showcase       after Music: the Visualizer preset renders grouped by song, each group's presets cutting through
//                  its 12 s render window in order while the song plays on
//   outro          "Toolbox" again over the live Visualizer
//   music          wherever the footage plays a song (the Visualizer, the editors, the stems), the music is that
//                  song at that moment (SYNC, read off the players' clocks); songs run on past their footage and
//                  start early before it, meeting in crossfades, and a playlist fills the rest. Every song is
//                  levelled to −18 LUFS and ducked under the narration with gain keys. Songs dropped into
//                  <library>/Demo Music/ join the playlist.
// A-roll that no chapter names (scenes filmed later) goes into a last "And more" chapter.
//
// Dev knobs: DEMO_VIDEO_STILLS="12,40,95" renders those seconds as PNGs instead of the film;
// DEMO_VIDEO_RANGE="0,60" renders only that part; DEMO_VIDEO_NAME overrides the project name;
// DEMO_FOOTAGE=<dir> reads the footage from there (a rehearsal in the capture workspace).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { locate, loudness } from "../capture/audiomatch.mjs";
import { findFfmpeg } from "../capture/record.mjs";

const BASE_NAME = process.env.DEMO_VIDEO_NAME || "Toolbox demo video";
const SVC = "toolbox/modules/editstudio.Service";
const TTS = "toolbox/modules/tts.Service";
const VOICE = "am_michael";

const HANDLE_MS = 1200; // each A-roll clip opens and ends on a 1.5 s still handle
const XFADE_MS = 400;
const CARD_MS = 4500;
const CARD_XFADE_MS = 600;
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

// ---- music
// The songs by key: their roles (several = stems played together). Each is levelled to TARGET_LUFS from its measured
// loudness. Audio files in <library>/Demo Music/ join the playlist too (keys x0, x1, …).
const SONGS = {
  main: { roles: ["song.main"], name: "Do I Wanna Know" },
  alt: { roles: ["song.alt"], name: "dazies" },
  tickle: { roles: ["song.short.tickle"], name: "tickle hehe" },
  intense: { roles: ["song.short.intense"], name: "Mind Heist" },
  misery: { roles: ["stems.mix"], name: "Misery Business" },
  lovefield: { roles: ["stems.underscores.vocals", "stems.underscores.drums", "stems.underscores.bass", "stems.underscores.other"], name: "Lovefield", stems: true },
};
const TARGET_LUFS = -18;
const MUSIC_DIR = "Demo Music";
const AUDIO_EXT = /\.(mp3|wav|flac|m4a|aac|ogg|opus)$/i;
// Between the synced parts the playlist plays (song key, start second). Songs from Demo Music come first.
const FILL = [
  { key: "alt", at: 0 },
  { key: "lovefield", at: 0 },
  { key: "misery", at: 0 },
  { key: "alt", at: 72 },
  { key: "main", at: 99 },
  { key: "tickle", at: 0 },
];
const MUSIC_XFADE_MS = 2500;
const CUT_XFADE_MS = 200; // two songs that change on a picture cut
const PREROLL_MAX_MS = 30000; // how early a synced song may start before its footage

// Footage that plays a song on screen, read off the player's clock in each file (re-read it after re-filming):
// [from s, to s, song key, offset s]; while it plays, the song is at (footage second + offset).
const SYNC = {
  "B-roll/Visualizer live.mp4": [[0, 37.6, "main", 79.4]],
  "A-roll/52 Designer and saved presets.mp4": [[2.46, 59.7, "main", -2.46]],
  "A-roll/07 Lyric Video.mp4": [[15.2, 21.2, "main", 14.137], [22.2, 40, "main", 7.8]],
  "A-roll/08 Edit Studio.mp4": [[31.62, 36.9, "tickle", -31.62]],
  "B-roll/Editor timeline.mp4": [[3.35, 18.2, "tickle", -3.35]],
  "B-roll/Stems waveforms.mp4": [[3.33, 11.5, "misery", -3.333], [11.97, 19.7, "misery", -11.967]],
};

// The Visualizer showcase renders (scene 66): five presets per song, each a 12 s render of the same part of its
// song (found by matching the render's sound near `approx`). They play in order, each a slice of that part, so
// the song runs on under them.
const SHOWCASE = [
  { song: "main", approx: 59.88, presets: ["Golden Hour", "Neon Highway", "Nebula", "Synthwave", "Spectrum Classic"] },
  { song: "alt", approx: 94.33, presets: ["Radial Pulse", "Silk Waves", "Warp Drive", "Kaleido Bloom", "Ink & Water"] },
  { song: "tickle", approx: 29.84, presets: ["Particle Storm", "Aurora Curtains", "Tunnel Run", "Night Terrain", "Oscilloscope Lab"] },
  { song: "intense", approx: 38.22, presets: ["Vortex", "Lyric Stage", "Mood Field", "Clean Captions", "Frame Pulse"] },
];
const SHOWCASE_SPAN_MS = 11800; // of each 12 s render window
const SHOWCASE_MAX_MS = 6000; // one preset alone on a song gets at most this

// The cold open plays COLD_SONG from `at` s; shots with a null second show the moment the song is at.
// [footage file, second to start at | null, transition into it].
const COLD_SONG = { song: "main", at: 61.2 };
const COLD_OPEN = [
  ["Showcase/Visualizer/Golden Hour.mp4", null, "flash"],
  ["B-roll/Bonkers montage.mp4", 2, "flash"],
  ["Showcase/Visualizer/Nebula.mp4", null, "zoom"],
  ["B-roll/Paint timelapse.mp4", 12, "whip"],
  ["Showcase/Visualizer/Synthwave.mp4", null, "zoom"],
  ["A-roll/46 Color Grader.mp4", 33, "whip"],
  ["B-roll/Bonkers montage.mp4", 9, "flash"],
  ["B-roll/Library scroll.mp4", 10, "whip"],
  ["B-roll/Bonkers montage.mp4", 16, "zoom"],
  ["B-roll/Paint timelapse.mp4", 4, "whip"],
  ["B-roll/Pipeline running.mp4", 6, "flash"],
  ["B-roll/Visualizer live.mp4", null, "zoom"],
];
const COLD_SHOT_MS = 1750;
const VIZ_LIVE = "B-roll/Visualizer live.mp4";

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

/**
 * The footage ms at which `rel` plays song `key` at `songMs` and keeps playing for `len` ms (from the sync table),
 * or null.
 */
export function syncIn(sync, rel, key, songMs, len) {
  for (const [from, to, k, off] of sync[rel] ?? []) {
    const t = songMs - off * 1000;
    if (k === key && t >= from * 1000 && t + len <= to * 1000) return Math.round(t);
  }
  return null;
}

/** The synced moments of placed video clips ({rel, start, end, inMs}): {key, start, end, songAt} in timeline ms. */
export function syncAnchors(sync, placed) {
  const out = [];
  for (const p of placed) {
    for (const [from, to, key, off] of sync[p.rel] ?? []) {
      const a = Math.max(p.inMs, from * 1000);
      const b = Math.min(p.inMs + (p.end - p.start), to * 1000);
      if (b - a < 300) continue;
      out.push({ key, start: Math.round(p.start + a - p.inMs), end: Math.round(p.start + b - p.inMs), songAt: Math.round(a + off * 1000) });
    }
  }
  return out.sort((x, y) => x.start - y.start);
}

/**
 * The music bed: every synced moment (`anchors`) plays its song at the part the footage shows. A song keeps playing
 * past its footage and starts early before it; two songs meet in one crossfade where they can, and the playlist
 * (`fill`: {key, at}) plays where they can't. Returns segments {key, start, end, songAt, fadeIn, fadeOut} (ms).
 */
export function musicBed(anchors, end, lenOf, fill, { xfade = MUSIC_XFADE_MS, cut = CUT_XFADE_MS, preroll = PREROLL_MAX_MS, minFill = 8000, tail = 4000 } = {}) {
  // one run per stretch of a song that plays continuously
  const runs = [];
  for (const a0 of anchors) {
    const last = runs[runs.length - 1];
    let a = { ...a0 };
    if (last && a.start < last.end) {
      const cutBy = last.end - a.start;
      a = { ...a, start: last.end, songAt: a.songAt + cutBy };
      if (a.end <= a.start) continue;
    }
    if (last && last.key === a.key && Math.abs(a.songAt - last.songAt - (a.start - last.start)) < 150) {
      last.end = Math.max(last.end, a.end);
      continue;
    }
    runs.push({ ...a, fadeIn: xfade, fadeOut: xfade });
  }
  const segs = [];
  const avail = (s) => lenOf(s.key) - (s.songAt + (s.end - s.start)); // ms of the song left after s.end
  let fi = 0;
  const nextFill = (avoid) => {
    for (let k = 0; k < fill.length; k++) {
      const f = fill[fi++ % fill.length];
      if (!avoid.includes(f.key) && lenOf(f.key) - f.at * 1000 > minFill) return f;
    }
    return null;
  };
  // the playlist over [f0, f1]; its first song fades in from f0, its last one runs to f1
  const fillGap = (f0, f1, avoid) => {
    let cur = f0;
    let last = null;
    while (f1 - cur > xfade) {
      if (last && f1 - cur < minFill + xfade && avail(last) >= f1 - last.end) {
        last.end = f1;
        return;
      }
      const f = nextFill([...avoid, last?.key]);
      if (!f) return;
      const len = Math.min(lenOf(f.key) - f.at * 1000, f1 - cur);
      last = { key: f.key, start: Math.round(cur), end: Math.round(cur + len), songAt: Math.round(f.at * 1000), fadeIn: xfade, fadeOut: xfade, fill: true };
      segs.push(last);
      cur = last.end - xfade;
    }
  };
  let P = null;
  for (let i = 0; i <= runs.length; i++) {
    const N = runs[i] ?? null;
    const a = P ? P.end : 0;
    const b = N ? N.start : end;
    if (!N) {
      // after the last synced moment: the song plays on, then the playlist, to the end
      if (P) {
        P.end += Math.max(0, Math.min(avail(P), b - a));
        if (P.end >= end - 50) P.fadeOut = tail;
        else fillGap(P.end - xfade, end, [P.key]);
      } else fillGap(0, end, []);
      break;
    }
    if (!P) {
      const pre = Math.min(N.songAt, b - a, preroll);
      N.start -= pre;
      N.songAt -= pre;
      N.fadeIn = Math.max(30, Math.min(xfade, pre));
      if (N.start > 0) fillGap(0, N.start + xfade, [N.key]);
    } else {
      const xf = b - a < 1000 ? cut : xfade;
      const lo = b - N.songAt - xf / 2; // N can't start before its song does
      const hi = a + avail(P) - xf / 2; // P can't run past its song's end
      if (lo <= hi) {
        const x = Math.max(lo, Math.min(hi, (a + b) / 2));
        P.end = Math.round(x + xf / 2);
        P.fadeOut = xf;
        const start = Math.round(Math.max(b - N.songAt, x - xf / 2));
        N.songAt -= N.start - start;
        N.start = start;
        N.fadeIn = Math.max(30, P.end - start);
      } else {
        P.end = Math.round(a + avail(P));
        P.fadeOut = xfade;
        const pre = Math.min(N.songAt, preroll, b - a);
        N.start = Math.round(b - pre);
        N.songAt -= pre;
        N.fadeIn = Math.max(30, Math.min(xfade, pre));
        fillGap(P.end - xfade, N.start + xfade, [P.key, N.key]);
      }
    }
    segs.push(N);
    P = N;
  }
  return segs.sort((x, y) => x.start - y.start);
}

export default {
  id: "demo-video",
  title: "Toolbox demo video",
  tool: "Video Editor",
  kind: "setup",
  keepHistory: true,
  onlyWhenAsked: true,
  roles: ["song.main", "song.alt", "song.short.tickle", "song.short.intense", "stems.mix", "stems.underscores"],
  async run(t) {
    const svc = (m, ...a) => t.svc(SVC, m, ...a);
    const footDir = process.env.DEMO_FOOTAGE ? path.resolve(process.env.DEMO_FOOTAGE) : t.outDir;
    const foot = (rel) => path.join(footDir, ...rel.split("/"));
    const listFile = path.join(footDir, "shotlist.json");
    if (!fs.existsSync(listFile)) throw new Error(`no shot list at ${listFile}`);
    const list = JSON.parse(fs.readFileSync(listFile, "utf8"));
    const aroll = list.filter((e) => e.kind === "a-roll" && e.duration > 0 && fs.existsSync(foot(e.file)));
    const arollById = new Map(aroll.map((e) => [e.scene, e]));
    const probe = async (files) => {
      const info = (await svc("Probe", files)) ?? [];
      return new Map(files.map((f, i) => [f, info[i]?.durationMs ?? 0]));
    };

    // The project name (net new) and the library it lives in.
    const existing = new Set(((await svc("List")) ?? []).map((p) => p.name));
    let name = BASE_NAME;
    for (let i = 2; existing.has(name); i++) name = `${BASE_NAME} ${i}`;
    const library = path.dirname(t.role("song.main"));

    // ---- the songs: files, lengths and levels (Demo Music adds to the playlist)
    const songs = {};
    for (const [key, s] of Object.entries(SONGS)) songs[key] = { ...s, files: s.roles.map((r) => t.role(r)) };
    const fill = [...FILL];
    const musicDir = path.join(library, MUSIC_DIR);
    if (fs.existsSync(musicDir)) {
      const extra = fs.readdirSync(musicDir).filter((f) => AUDIO_EXT.test(f)).sort();
      extra.forEach((f, i) => {
        songs[`x${i}`] = { name: path.parse(f).name, files: [path.join(musicDir, f)] };
      });
      fill.unshift(...extra.map((_, i) => ({ key: `x${i}`, at: 0 })));
    }
    const songLen = await probe([...new Set(Object.values(songs).map((s) => s.files[0]))]);
    for (const s of Object.values(songs)) {
      s.lenMs = songLen.get(s.files[0]) ?? 0;
      const lufs = loudness(s.files);
      s.gainDb = lufs == null ? -10 : Math.max(-30, Math.min(6, Math.round((TARGET_LUFS - lufs) * 2) / 2));
      console.log(`  song ${s.name}: ${(s.lenMs / 1000).toFixed(1)} s, ${lufs} LUFS -> ${s.gainDb} dB`);
    }

    // ---- the showcase renders, grouped by song; each group's render window is found by its sound
    const sync = { ...SYNC };
    const showcase = [];
    for (const g of SHOWCASE) {
      const files = g.presets.map((p) => `Showcase/Visualizer/${p}.mp4`).filter((rel) => fs.existsSync(foot(rel)));
      if (!files.length || !songs[g.song]) continue;
      for (const rel of files) {
        const at = locate(foot(rel), songs[g.song].files[0], g.approx);
        const sec = at.score > 0.8 ? at.sec : g.approx;
        if (at.score <= 0.8) console.log(`  note: ${rel} doesn't match ${songs[g.song].name} near ${g.approx} s (${at.score.toFixed(2)}); using ${g.approx} s`);
        sync[rel] = [[0, 12, g.song, sec]];
      }
      showcase.push({ ...g, files });
    }
    const showcaseCount = showcase.reduce((s, g) => s + g.files.length, 0);

    // ---- narration first: the edit is laid out around how long each line takes to say.
    // layout() runs twice: once to collect the lines (no lengths yet), then for real with the spoken lengths.
    const spoken = (x) => SPOKEN.reduce((y, [re, to]) => y.replace(re, to), x);
    const used = new Set(CHAPTERS.flatMap((c) => c.scenes));
    const more = { ...MORE, scenes: aroll.filter((e) => !used.has(e.scene)).sort((x, y) => x.n - y.n).map((e) => e.scene) };
    const chapters = [...CHAPTERS, ...(more.scenes.length ? [more] : [])];

    function layout(voLens) {
      const L = { V1: [], V3: [], V4: [], A: { vo: [], a1: [], a2: [], a3: [], s1: [], s2: [], s3: [], s4: [] }, custom: [], sources: new Set(), slots: [], placed: [] };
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
        L.placed.push({ rel, start, end: start + len, inMs });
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
      // the song the cold open plays, in ms, at timeline ms `ms` (it runs on into the title)
      const coldSong = (ms) => Math.round(COLD_SONG.at * 1000 + ms);
      let first = true;
      for (const [rel, sec, kind] of COLD_OPEN) {
        if (!fs.existsSync(foot(rel))) continue;
        const inMs = sec == null ? syncIn(sync, rel, COLD_SONG.song, coldSong(at), COLD_SHOT_MS + 300) : Math.round(sec * 1000);
        if (inMs == null) {
          if (!voLens) console.log(`  note: ${rel} doesn't play ${COLD_SONG.song} at ${(coldSong(at) / 1000).toFixed(1)} s; left out of the cold open`);
          continue;
        }
        L.V1.push(video(rel, at, COLD_SHOT_MS, inMs, { in: first ? transition("crossfade", 500) : transition(kind, 250) }));
        first = false;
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

      // the title over the live Visualizer, at the moment of the song the cold open reached
      const titleAt = syncIn(sync, VIZ_LIVE, COLD_SONG.song, coldSong(at), 12000);
      narratedCard({ broll: VIZ_LIVE, at: titleAt == null ? 2 : titleAt / 1000 }, 5600, "Toolbox", "Every tool on your own machine. Nothing leaves it.", "This is Toolbox. Every tool on your own machine, and nothing leaves it.", { titleSize: 16, xfade: 300 });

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
          const queue = "B-roll/Visualizer render queue.mp4";
          const bgq = fs.existsSync(foot(queue)) ? { broll: queue, at: 14 } : { broll: VIZ_LIVE, at: 14 };
          narratedCard(bgq, CARD_MS, "Every preset, rendered", `${showcaseCount} Visualizer designs on ${showcase.length} songs, straight out of the export`, "Every Visualizer preset, rendered straight out of the export.", { titleSize: 9 }, 400);
          // each song's presets share its render window in order, so the song plays on across the cuts
          showcase.forEach((g, gi) => {
            const each = Math.round(Math.min(SHOWCASE_SPAN_MS / g.files.length, SHOWCASE_MAX_MS));
            g.files.forEach((rel, i) => {
              L.V1.push(video(rel, at, each, i * each, { in: transition("crossfade", i > 0 ? 250 : gi === 0 ? CARD_XFADE_MS : 400) }));
              addText(L.V4, at + 250, each - 500, path.basename(rel, ".mp4"), { size: 3.4, weight: 700, position: "lower", outline: 0.06 });
              at += each;
            });
          });
        }
      }

      narratedCard({ broll: VIZ_LIVE, at: 26 }, 6500, "Toolbox", "Local. Private. Yours.", "Toolbox. Local, private, and yours.", { titleSize: 16 }, 700, 3000);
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
    const end = L.end;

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

    // ---- music: wherever the footage plays a song, the bed is that song at that moment; the playlist fills between
    const anchors = syncAnchors(sync, L.placed);
    const bed = musicBed(anchors, end, (key) => songs[key]?.lenMs ?? 0, fill);
    const laneEnd = { a1: -Infinity, a2: -Infinity, a3: -Infinity };
    let stemsEnd = -Infinity;
    for (const s of bed) {
      const song = songs[s.key];
      let tracks;
      if (song.files.length > 1) {
        if (s.start < stemsEnd) console.log(`  note: ${song.name} overlaps itself at ${(s.start / 1000).toFixed(1)} s`);
        tracks = ["s1", "s2", "s3", "s4"];
        stemsEnd = s.end;
      } else {
        const lane = Object.keys(laneEnd).find((k) => laneEnd[k] <= s.start) ?? "a3";
        laneEnd[lane] = s.end;
        tracks = [lane];
      }
      const gain = duckKeys(song.gainDb, voSpans, s.start, s.end) ?? { base: song.gainDb };
      song.files.forEach((p, i) => {
        sources.add(p);
        A[tracks[i]].push({ ...clipBase, id: id("a"), kind: "audio", path: p, startMs: s.start, endMs: s.end, inMs: Math.max(0, s.songAt), gain: JSON.stringify(gain), fadeInMs: Math.round(s.fadeIn), fadeOutMs: Math.round(s.fadeOut) });
      });
      const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
      console.log(`  music ${mmss(s.start).padStart(5)}-${mmss(s.end).padEnd(5)} ${song.name} from ${mmss(s.songAt)}${s.fill ? "" : " (synced)"}`);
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
      track("a3", "audio", "Music C", A.a3),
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
