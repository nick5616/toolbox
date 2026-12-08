// Runs the bundle built by build.mjs in headless Edge (WebGL2 on SwiftShader) and prints JSON: { cases, parity }.
// With --png <dir> it also writes one PNG per case there. TOOLBOX_EDGE = the msedge.exe path if it isn't in the default
// place. Stops only the Edge it started (never anything by name).
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, "../../../../../.dev/glam-glcheck");
const pngDir = process.argv.includes("--png") ? process.argv[process.argv.indexOf("--png") + 1] : "";
const port = 9347;
const edge = process.env.TOOLBOX_EDGE || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const child = spawn(edge, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(out, "edge-profile")}`, "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--no-first-run", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let targets;
  for (let i = 0; i < 40; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      if (targets.length) break;
    } catch {}
    await sleep(500);
  }
  const page = targets.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) pending.get(d.id)(d);
  };
  const send = (method, params) => new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const load = await send("Runtime.evaluate", { expression: fs.readFileSync(path.join(out, "dist/bundle.js"), "utf8"), returnByValue: true });
  if (load.result?.exceptionDetails) throw new Error("bundle failed to load: " + JSON.stringify(load.result.exceptionDetails).slice(0, 1500));
  const call = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: `${expr}.then(r => JSON.stringify(r))`, awaitPromise: true, returnByValue: true, timeout: 280000 });
    if (r.result?.exceptionDetails) throw new Error(expr + " failed: " + JSON.stringify(r.result.exceptionDetails).slice(0, 3000));
    return JSON.parse(r.result.result.value);
  };
  const cases = await call(`window.__run(${pngDir ? "true" : "false"})`);
  const parity = await call("window.__parity()");
  if (pngDir) {
    fs.mkdirSync(pngDir, { recursive: true });
    for (const [k, v] of Object.entries(cases)) if (v.png) fs.writeFileSync(path.join(pngDir, `${k}.png`), Buffer.from(v.png.split(",")[1], "base64"));
  }
  for (const v of Object.values(cases)) delete v.png;
  console.log(JSON.stringify({ cases, parity }));
} finally {
  try { execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: "ignore" }); } catch {}
}
