/** The music lab: an index of studies, or one of them with its transport. Plain DOM. */
import "./lab.css";
import { demo, fromUrls, loadStems } from "./load";
import { STUDIES } from "./studies";
import { barOfTime, type Song } from "./song";
import type { Player } from "./player";
import type { Study, StudyDef } from "./study";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

export function mountLab(root: HTMLElement, search: string): () => void {
  const q = new URLSearchParams(search);
  const def = STUDIES.find((s) => s.id === q.get("study"));
  const page = el("div", "mlab");
  root.appendChild(page);
  if (!def) {
    index(page, q);
    return () => page.remove();
  }
  page.dataset.room = q.get("room") ?? def.room;
  const run = runStudy(page, def, q);
  return () => {
    run();
    page.remove();
  };
}

function index(page: HTMLElement, q: URLSearchParams) {
  page.dataset.room = "light";
  page.appendChild(el("h1", "", "Music lab"));
  for (const tool of ["horizon", "overprint", "jam", "renderer"] as const) {
    page.appendChild(el("h2", "", tool));
    const list = el("ul");
    for (const s of STUDIES.filter((x) => x.tool === tool)) {
      const li = el("li");
      const a = el("a", "", s.name);
      const next = new URLSearchParams(q);
      next.set("study", s.id);
      a.href = `?${next}`;
      li.append(a, el("span", "", ` ${s.hint}`));
      list.appendChild(li);
    }
    page.appendChild(list);
  }
}

function runStudy(page: HTMLElement, def: StudyDef, q: URLSearchParams): () => void {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches || q.has("still");
  const bar = el("header", "mlab-bar");
  const box = el("main", "mlab-box");
  const play = el("button", "", "Play");
  play.title = "Play or pause (space)";
  const where = el("output", "mlab-where");
  const pick = el("input");
  pick.type = "file";
  pick.multiple = true;
  pick.accept = "audio/*";
  pick.title = "Load the stems of a song: voice, drums, bass and the rest";
  const home = el("a", "", "All studies");
  const keep = new URLSearchParams(q);
  keep.delete("study");
  home.href = `?${keep}`;
  bar.append(home, el("strong", "", def.name), el("span", "mlab-hint", def.hint), where, pick, play);
  page.append(bar, box);
  if (q.has("bare")) bar.style.display = "none";

  let study: Study | null = null;
  let player: Player | null = null;
  let song: Song | null = null;
  let raf = 0;
  let last = 0;
  let dead = false;
  const start = (next: { song: Song; player: Player }) => {
    if (dead) return next.player.dispose();
    study?.dispose();
    player?.dispose();
    box.textContent = "";
    ({ song, player } = next);
    study = def.mount(box, { song, player, reduced });
    study.resize();
    const t = Number(q.get("t"));
    if (t) player.seek(t);
    if (q.has("play")) player.play();
    page.dataset.ready = "1";
  };
  const urls = q.get("stems")?.split(",").filter(Boolean);
  if (urls?.length) {
    box.appendChild(el("p", "mlab-wait", "Grinding pigment…"));
    fromUrls(urls, q.get("name") ?? "Loaded stems").then(start, (e: unknown) => {
      box.textContent = "";
      box.appendChild(el("p", "mlab-wait", `Couldn't load: ${e instanceof Error ? e.message : String(e)}`));
    });
  } else start(demo(q.get("name") ?? undefined, Number(q.get("seed") ?? 7)));

  pick.onchange = () => {
    const files = [...(pick.files ?? [])];
    if (files.length) void loadStems(files.map((f) => ({ name: f.name, data: () => f.arrayBuffer() })), files[0]!.name.replace(/\.\w+$/, "")).then(start);
  };
  const toggle = () => (player?.playing ? player.pause() : player?.play());
  play.onclick = toggle;
  const key = (e: KeyboardEvent) => {
    if (e.code === "Space" && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      toggle();
    }
  };
  window.addEventListener("keydown", key);
  const ro = new ResizeObserver(() => study?.resize());
  ro.observe(box);
  const loop = (ms: number) => {
    const dt = Math.min(0.1, (ms - last) / 1000 || 0.016);
    last = ms;
    if (study && player && song) {
      study.frame(dt, ms / 1000);
      play.textContent = player.playing ? "Pause" : "Play";
      where.textContent = `${song.name} · bar ${Math.max(0, Math.floor(barOfTime(song, player.time())) + 1)} of ${song.bars} · ${Math.round(song.bpm)} BPM`;
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  return () => {
    dead = true;
    cancelAnimationFrame(raf);
    window.removeEventListener("keydown", key);
    ro.disconnect();
    study?.dispose();
    player?.dispose();
  };
}
