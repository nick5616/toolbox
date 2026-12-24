/**
 * A file as a person would say it: a song's title and, for a stem, its part.
 * The same rules as core/arrange/names (Go), held to it by its vectors.json.
 */
const PART = "lead[ _\\-]?vocals?|backing[ _\\-]?vocals?|vocals?|acapella|drums|bass|other|instrumental|inst|guitar|piano";
const MODEL = /[ _-]+(htdemucs(_ft|_6s)?|uvr[\w-]*|mel_band_roformer[\w-]*)$/i;
const PAREN = new RegExp(`[ _.\\-]*[\\[(](${PART}|no vocals|no reverb|reverb|karaoke)[\\])]`, "i");
const SUFFIX = new RegExp(`(?:^|[ _\\-.]+)(${PART})$`, "i");
const VIDEO = /\s*[[(][^[\]()]*\b(official|video|audio|visuali[sz]er|lyrics?|remaster(ed)?|hd|4k|mv)\b[^[\]()]*[\])]/gi;
const ID = /\s*\[([A-Za-z0-9_-]{11})\]/g;

export interface SongName {
  title: string;
  /** "" for a whole song. */
  part: string;
}

const SAME: Record<string, string> = { vocal: "vocals", acapella: "vocals", inst: "instrumental", leadvocals: "lead vocals", leadvocal: "lead vocals", "lead vocal": "lead vocals", backingvocals: "backing vocals", backingvocal: "backing vocals", "backing vocal": "backing vocals" };

function label(word: string): string {
  const w = word.toLowerCase().split(/[ _-]+/).filter(Boolean).join(" ");
  const said = SAME[w] ?? w;
  return said ? said[0]!.toUpperCase() + said.slice(1) : "";
}

const capital = (s: string) => /^\p{Lu}/u.test(s.trim());

function title(raw: string): string {
  const s = raw
    .replace(MODEL, "")
    .replace(VIDEO, "")
    // a video's id: eleven characters that aren't a word
    .replace(ID, (m, id: string) => (/\d/.test(id) || /\p{Lu}/u.test(id.slice(1)) ? "" : m))
    .replace(/[ _]+/g, " ")
    .replace(/^[ \-_.]+|[ \-_.]+$/g, "");
  const spaced = s.indexOf(" - ");
  if (spaced >= 0) return `${s.slice(0, spaced)} – ${s.slice(spaced + 3)}`;
  const [a = "", b = "", ...more] = s.split("-");
  if (b && !more.length && capital(a) && capital(b)) return `${a.trim()} – ${b.trim()}`;
  return s;
}

/** Folders known to hold one song's stems, whatever the files are called (core/arrange/gather decides which). */
const known = new Set<string>();
const slashed = (dir: string) => dir.replace(/\\/g, "/").replace(/\/+$/, "");
export const setSongFolders = (dirs: readonly string[]): void => dirs.forEach((d) => known.add(slashed(d)));

/** Folders named for what is in them, not for the song. */
const PLAIN = /^(individual )?(stems?|tracks?|audio|wavs?|flacs?|mp3s?|exports?|bounces?|files)$/i;

/** The song a folder is named for. */
function folderSong(bits: readonly string[]): string {
  const real = bits.filter(Boolean);
  for (let i = real.length - 1; i >= 0 && i >= real.length - 2; i--) {
    const t = title(real[i]!);
    if (t && (i === 0 || !PLAIN.test(t))) return t;
  }
  return "";
}

/** A file of a song's own folder: the folder says the song, the file the part. One called like its folder is the song itself. */
function inFolder(bits: readonly string[], stem: string): SongName {
  const song = folderSong(bits) || "Untitled";
  let t = title(stem);
  if (t.toLowerCase().startsWith(song.toLowerCase())) t = t.slice(song.length).replace(/^[ \-–_.]+/, "");
  t = t.replace(/^\d+[\s._\-–]+/, "") || t;
  if (SUFFIX.exec(t)?.[0] === t) t = label(t);
  return { title: song, part: t ? t[0]!.toUpperCase() + t.slice(1) : "" };
}

export function songName(path: string): SongName {
  const bits = path.split(/[\\/]/);
  let stem = (bits.pop() ?? "").replace(/(?!^)\.[^.]*$/, "");
  if (known.size && known.has(bits.join("/").replace(/\/+$/, ""))) return inFolder(bits, stem);
  stem = stem.replace(MODEL, "");
  let part = "";
  const found = PAREN.exec(stem) ?? SUFFIX.exec(stem);
  if (found) {
    part = found[1]!;
    stem = stem.replace(found[0], "");
  }
  let t = title(stem);
  if (!t || (part && /^[\d\s._-]*$/.test(t))) t = folderSong(bits) || t; // "vocals", "01 vocals"
  return { title: t || "Untitled", part: label(part) };
}
