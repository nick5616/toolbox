/**
 * Dev only: every body at every size and state, on both grounds. Served by
 * Vite at /src/blocks/bodies/gallery.html; never part of a build. The fixtures
 * are what arrange.prepare heard in generated sounds.
 */
import { createRoot } from "react-dom/client";
import data from "./fixtures.json";
import { BodyCanvas, describeBody, type BodyData, type BodyTheme } from "./index";

const bodies = data as unknown as Record<string, BodyData>;
const names = Object.keys(bodies);
const grounds: Record<BodyTheme, { bg: string; fg: string }> = { dark: { bg: "#14161b", fg: "#c9ced8" }, light: { bg: "#f2ece0", fg: "#3a342c" } };
const q = new URLSearchParams(location.search);

function Board({ theme }: { theme: BodyTheme }) {
  const g = grounds[theme];
  const cell = { display: "flex", flexDirection: "column", alignItems: "center", gap: 4, width: 130 } as const;
  return (
    <section style={{ background: g.bg, color: g.fg, padding: 20, font: "11px system-ui" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {names.map((n) => (
          <div key={n} style={cell}>
            <BodyCanvas body={bodies[n] as BodyData} size={96} theme={theme} />
            <b>{n}</b>
            <span style={{ textAlign: "center", opacity: 0.7 }}>{describeBody(bodies[n] as BodyData)}</span>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, margin: "20px 0" }}>
        {names.map((n) => (
          <BodyCanvas key={n} body={bodies[n] as BodyData} size={24} theme={theme} />
        ))}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "center" }}>
        <BodyCanvas body={bodies.drums as BodyData} size={120} theme={theme} playing position={0.31} level={0.8} />
        <BodyCanvas body={bodies.voice as BodyData} size={120} theme={theme} muted />
        <BodyCanvas body={bodies.pad as BodyData} size={120} theme={theme} missing />
        <BodyCanvas body={bodies.kick as BodyData} size={120} theme={theme} progress={0.45} />
        <BodyCanvas body={null} size={120} theme={theme} progress={0.2} />
        <BodyCanvas body={null} size={120} theme={theme} />
      </div>
    </section>
  );
}

function Big({ theme, list }: { theme: BodyTheme; list: string[] }) {
  const g = grounds[theme];
  return (
    <section style={{ background: g.bg, color: g.fg, padding: 12, display: "flex", flexWrap: "wrap", gap: 12, font: "12px system-ui" }}>
      {list.map((n) => (
        <figure key={n} style={{ margin: 0, textAlign: "center" }}>
          <BodyCanvas body={bodies[n] as BodyData} size={Number(q.get("size") ?? 600)} theme={theme} />
          <figcaption>{n}</figcaption>
        </figure>
      ))}
    </section>
  );
}

const big = q.get("big");
createRoot(document.getElementById("root") as HTMLElement).render(
  big ? (
    <Big theme={q.get("theme") === "light" ? "light" : "dark"} list={big.split(",")} />
  ) : (
    <>
      <Board theme="dark" />
      <Board theme="light" />
    </>
  ),
);
