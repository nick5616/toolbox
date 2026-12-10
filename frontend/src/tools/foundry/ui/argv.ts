/**
 * Commands are argv arrays, never shell strings (SPEC §4.2). The editors show a command line for typing and the
 * exact argv as chips; these two functions convert between them. Quotes group words; a backslash only escapes a
 * quote or another backslash inside quotes (so Windows paths survive unquoted).
 */

export function parseArgv(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote = "";
  let has = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"' && (line.charAt(i + 1) === '"' || line.charAt(i + 1) === "\\")) cur += line.charAt(++i);
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (has || cur) out.push(cur);
      cur = "";
      has = false;
    } else {
      cur += c;
    }
  }
  if (has || cur) out.push(cur);
  return out;
}

export function formatArgv(argv: readonly string[]): string {
  return argv
    .map((a) => (a === "" || /[\s"']/.test(a) ? `"${a.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : a))
    .join(" ");
}
