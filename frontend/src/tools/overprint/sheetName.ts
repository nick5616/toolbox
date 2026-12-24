/**
 * What a sheet is called until she calls it something: its songs' titles
 * crossed with each other, and when it was started. "Acid Marble" and "Neon
 * Dunes" make "Acid Dunes"; "Velvet" and "Meteor" have letters in common, so
 * they melt into "Velveteor".
 */

const LINKS = new Set(["of", "in", "the", "a", "an", "my", "your", "our", "to", "and", "&", "with", "for", "on", "at", "from", "by", "is", "are", "no", "like", "into"]);
/** Words that make a poor ending. */
const WEAK = new Set([...LINKS, "me", "you", "it", "i", "we", "us", "this", "that", "up", "down", "out", "off", "so", "be", "do", "go"]);

/** A song's title without its artist, its guests and what the file is. */
export function titleOf(name: string): string {
  const t = name
    .replace(/_/g, " ")
    .replace(/[([{][^)\]}]*[)\]}]?/g, " ")
    .split(/\s+[–—-]\s+/)
    .filter((x) => x.trim() && !/^\d+$/.test(x.trim()) && !/\b(remaster(ed)?|official|audio|video|lyrics?|version|edit|mono|stereo|explicit|live)\b/i.test(x))
    .pop();
  return (t ?? name)
    .replace(/\s+(feat|ft|featuring|with)\.?\s.*$/i, "")
    .replace(/\b\d{2,3}(\.\d+)?\s*bpm\b/gi, "")
    .replace(/^\d{1,2}[.\s]+(?=\D)/, "")
    .replace(/\s+/g, " ")
    .trim();
}

const nice = (w: string) => (/[A-Z]/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1));
const words = (t: string) => t.split(" ").filter(Boolean);

/** Two single words as one, joined where they share letters: Velvet + Meteor = Velveteor. */
export function melt(a: string, b: string): string {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  let best = { score: -1, text: "" };
  for (let i = 2; i <= x.length; i++)
    for (let j = 0; j <= y.length - 3; j++) {
      // letters in common at the seam, both words still to be heard in it
      const run = (() => {
        for (let n = Math.min(4, i, y.length - j); n > 0; n--) if (x.slice(i - n, i) === y.slice(j, j + n)) return n;
        return 0;
      })();
      if (!run || i / x.length < 0.4 || (y.length - j) / y.length < 0.6) continue;
      const text = a.slice(0, i) + y.slice(j + run);
      if (text.length < 5 || text.length > 12 || text.toLowerCase() === x || text.toLowerCase() === y) continue;
      const heard = Math.min(1, i / x.length) + Math.min(1, (y.length - j) / y.length);
      const score = run * 1.2 + heard - Math.abs(text.length - (a.length + b.length) * 0.6) * 0.15;
      if (score > best.score) best = { score, text };
    }
  return best.text ? nice(best.text) : "";
}

/** The front of one title on the back of another ("" = they don't cross). */
export function cross(a: string, b: string): string {
  const x = words(a);
  const y = words(b);
  if (!x.length || !y.length) return "";
  if (x.length === 1 && y.length === 1) return melt(a, b) || `${nice(a)} ${nice(b)}`;
  const link = x.findLastIndex((w, i) => i > 0 && i < x.length - 1 && LINKS.has(w.toLowerCase()));
  let head = link > 0 ? x.slice(0, link + 1) : x.length > 1 ? x.slice(0, -1) : x;
  if (head.length > 4) head = head.slice(0, 4);
  while (link < 0 && head.length > 1 && WEAK.has(head[head.length - 1]!.toLowerCase())) head = head.slice(0, -1);
  const end = y.findLastIndex((w) => !WEAK.has(w.toLowerCase()));
  if (end < 0) return "";
  const out = [...head, ...y.slice(end)].map((w, i) => (i > 0 && LINKS.has(w.toLowerCase()) ? w.toLowerCase() : nice(w))).join(" ");
  const low = out.toLowerCase();
  return low === a.toLowerCase() || low === b.toLowerCase() || head[head.length - 1]!.toLowerCase() === y[end]!.toLowerCase() ? "" : out;
}

const COUNT = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const ALONE = ["All Over Again", "After Dark", "in Pieces", "Inside Out", "Second Printing", "Off the Rails"];

const plural = (w: string) => (/s$/i.test(w) ? w : /[^aeiou]y$/i.test(w) ? `${w.slice(0, -1)}ies` : /(x|z|ch|sh)$/i.test(w) ? `${w}es` : `${w}s`);

/** A name from a sheet's songs, one that none of the taken ones has yet if there is any. */
export function clever(names: readonly string[], taken: readonly string[] = []): string {
  const titles = [...new Set(names.map(titleOf).filter(Boolean))];
  if (!titles.length) return "";
  const used = new Set(taken.map((t) => t.toLowerCase().split(" · ")[0]!));
  const options: string[] = [];
  if (titles.length === 1) {
    const t = titles[0]!.length > 32 ? words(titles[0]!).slice(0, 4).join(" ") : titles[0]!;
    // the same song starts at the same place every time, a different one elsewhere
    const at = [...t].reduce((v, c) => v + c.charCodeAt(0), 0);
    for (let i = 0; i < ALONE.length; i++) options.push(`${nice(t)} ${ALONE[(at + i) % ALONE.length]}`);
  } else {
    for (let i = 0; i < titles.length; i++)
      for (let j = 0; j < titles.length; j++) {
        const two = i === j ? "" : cross(titles[i]!, titles[j]!);
        if (!two || two.length > 34) continue;
        const rest = titles.filter((_, k) => k !== i && k !== j);
        if (!rest.length) options.push(two);
        else if (rest.length === 1) {
          const last = words(rest[0]!).findLast((w) => !WEAK.has(w.toLowerCase()) && /^\p{L}{3,}$/u.test(w));
          options.push(last ? `${two} & the ${nice(plural(last))}` : `${two} & ${rest[0]}`);
        } else options.push(`${two} & the Other ${COUNT[rest.length] ?? rest.length}`);
      }
    options.push(titles.slice(0, 2).join(" × "));
  }
  return options.find((o) => !used.has(o.toLowerCase())) ?? options[0]!;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 24, 3:07 PM" */
export function stamp(at: Date): string {
  const h = at.getHours();
  return `${MONTHS[at.getMonth()]} ${at.getDate()}, ${h % 12 || 12}:${String(at.getMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** What sheets used to be called by themselves, so those can have a better one. */
export const oldAuto = (names: readonly string[]) =>
  names
    .map((n) => (n.length > 24 ? `${n.slice(0, 11).trim()}…${n.slice(-11).trim()}` : n))
    .slice(0, 2)
    .join(" + ");
