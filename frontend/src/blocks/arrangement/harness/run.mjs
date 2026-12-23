// Runs the harness in headless Chrome and prints its report. From frontend/:
//   FIX=<sounds> npx vite build -c src/blocks/arrangement/harness/vite.config.mjs
//   FIX=<sounds> npx vite preview -c src/blocks/arrangement/harness/vite.config.mjs &
//   PLAYWRIGHT=<path to playwright> node src/blocks/arrangement/harness/run.mjs http://127.0.0.1:9471/
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const page = await browser.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(process.argv[2]);
await page.waitForFunction(() => window.harness, null, { timeout: 60000 });
console.log(JSON.stringify(await page.evaluate(() => window.harness()), null, 2));
if (errors.length) console.log("errors:", errors);
await browser.close();
