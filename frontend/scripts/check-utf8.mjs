// Source files must be UTF-8: Vite's production build refuses anything else,
// while vitest and tsc accept it (cp1252 "§" broke two production builds).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("../src", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const EXT = /\.(ts|tsx|js|mjs|css|json|html|glsl)$/;
const decoder = new TextDecoder("utf-8", { fatal: true });
const bad = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (EXT.test(name)) {
      try {
        decoder.decode(readFileSync(p));
      } catch {
        bad.push(relative(root, p));
      }
    }
  }
}
walk(root);
if (bad.length) {
  console.error(`Not UTF-8 (the production build will fail):\n  ${bad.join("\n  ")}`);
  process.exit(1);
}
console.log("check:utf8 ok");
