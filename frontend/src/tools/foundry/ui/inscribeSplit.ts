/**
 * Splits a pasted request into items (SPEC §8.2: "Pasting a markdown list or several paragraphs offers Add N
 * items"). A list wins over paragraphs: every top-level bullet (with its indented lines) is one item. Without a
 * list, blank lines separate paragraphs. A single block is one item.
 */

const BULLET = /^(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/;

function clean(lines: string[]): string {
  return lines
    .map((l) => l.replace(/\s+$/, ""))
    .join("\n")
    .trim();
}

/** The items a pasted text holds (empty text gives none; one block gives one). */
export function splitRequests(text: string): string[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const bullets = lines.filter((l) => BULLET.test(l)).length;
  if (bullets >= 2) {
    const items: string[][] = [];
    const preamble: string[] = [];
    let cur: string[] | null = null;
    for (const l of lines) {
      if (BULLET.test(l)) {
        cur = [l.replace(BULLET, "")];
        items.push(cur);
      } else if (cur && (/^\s+\S/.test(l) || l.trim() === "")) {
        cur.push(l.replace(/^ {1,4}|^\t/, ""));
      } else if (cur) {
        // an unindented line after a bullet: a new block, not a continuation
        cur = [l];
        items.push(cur);
      } else {
        preamble.push(l);
      }
    }
    const out = items.map(clean).filter(Boolean);
    const pre = clean(preamble);
    // A heading or "things to do:" introduces the list; anything else is a request of its own.
    if (pre && !/^#{1,6}\s/.test(pre) && !pre.endsWith(":")) out.unshift(pre);
    return out;
  }
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** The first line, as a short title (the engine refines it). */
export function firstLine(request: string): string {
  const l = request.trim().split("\n")[0] ?? "";
  return l.replace(/^#+\s*/, "").slice(0, 120);
}
