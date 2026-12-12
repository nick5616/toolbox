import { describe, expect, it } from "vitest";
import { GAP, TIERS, anchorAfterResize, justify, rowHeightFor, rowOf, tierFor, totalHeight, visibleRange, type Row } from "./layout";

function mixed(n: number): number[] {
  const set = [1.5, 0.667, 1.5, 1.0, 1.78, 0.8, 1.5, 0.667, 2.0, 1.33];
  return Array.from({ length: n }, (_, i) => set[(i * 7) % set.length] as number);
}

describe("rowHeightFor", () => {
  it("splits the viewport", () => {
    expect(rowHeightFor(3, 600)).toBeCloseTo((600 - 2 * GAP) / 3);
    expect(rowHeightFor(1, 600)).toBe(600);
  });
});

describe("justify", () => {
  it("is empty for nothing", () => {
    expect(justify([], 1000, 200)).toEqual([]);
    expect(justify([1.5], 0, 200)).toEqual([]);
  });
  it("fills non-last rows exactly and keeps aspect", () => {
    const aspects = mixed(200);
    const width = 1180;
    const rows = justify(aspects, width, 220);
    expect(rows.length).toBeGreaterThan(5);
    let next = 0;
    rows.forEach((r, ri) => {
      const last = r.tiles[r.tiles.length - 1] as Row["tiles"][number];
      const lastRow = ri === rows.length - 1;
      if (!lastRow) expect(last.left + last.width).toBe(width);
      r.tiles.forEach((t, k) => {
        expect(t.index).toBe(next++);
        const want = (aspects[t.index] as number) * r.height;
        expect(Math.abs(t.width - want)).toBeLessThanOrEqual(1.01); // two rounded edges
        if (k > 0) {
          const p = r.tiles[k - 1] as Row["tiles"][number];
          expect(t.left - (p.left + p.width)).toBeGreaterThanOrEqual(GAP - 1);
          expect(t.left - (p.left + p.width)).toBeLessThanOrEqual(GAP + 1);
        }
      });
      if (ri > 0) {
        const p = rows[ri - 1] as Row;
        expect(r.top).toBeCloseTo(p.top + p.height + GAP);
      }
    });
    expect(next).toBe(200);
  });
  it("leaves the last row unscaled and left-aligned", () => {
    const rows = justify([1.5, 1.5, 1.5, 1.5, 1.5], 1000, 200);
    const last = rows[rows.length - 1] as Row;
    expect(last.height).toBe(200);
    expect(last.tiles[0]?.left).toBe(0);
    expect(last.tiles[0]?.width).toBe(300);
    const e = last.tiles[last.tiles.length - 1] as Row["tiles"][number];
    expect(e.left + e.width).toBeLessThan(1000);
  });
  it("gives a lone panorama a row of its own scaled to the width", () => {
    const rows = justify([1.5, 1.5, 8, 1.5, 1.5, 1.5], 900, 200);
    const p = rows.find((r) => r.tiles.some((t) => t.index === 2)) as Row;
    expect(p.tiles).toHaveLength(1);
    expect(p.tiles[0]?.width).toBe(900);
    expect(p.height).toBeCloseTo(900 / 8);
  });
  it("handles one photo, wider or narrower than the wall", () => {
    const wide = justify([4], 500, 200);
    expect(wide).toHaveLength(1);
    expect(wide[0]?.tiles[0]).toEqual({ index: 0, left: 0, width: 500 });
    const small = justify([1], 500, 200);
    expect(small[0]?.height).toBe(200);
    expect(small[0]?.tiles[0]).toEqual({ index: 0, left: 0, width: 200 });
  });
  it("mixes portrait and landscape without cropping", () => {
    const rows = justify([0.667, 1.5, 0.667, 0.667, 1.5, 1.5, 0.75, 1.5], 800, 250);
    for (const r of rows.slice(0, -1)) {
      const sum = r.tiles.reduce((s, t) => s + t.width, 0) + GAP * (r.tiles.length - 1);
      expect(Math.abs(sum - 800)).toBeLessThanOrEqual(1);
    }
  });
  it("closes rows near the target height", () => {
    const rows = justify(mixed(300), 1180, 220);
    for (const r of rows.slice(0, -1)) {
      expect(r.height).toBeGreaterThan(220 * 0.5);
      expect(r.height).toBeLessThan(220 * 1.6);
    }
  });
  it("lays out 1,300 photos fast", () => {
    const a = mixed(1300);
    justify(a, 1180, 220);
    const t0 = performance.now();
    const rows = justify(a, 1180, 220);
    const ms = performance.now() - t0;
    console.log(`justify(1300) ms: ${ms.toFixed(3)}`);
    expect(rows.length).toBeGreaterThan(50);
    expect(ms).toBeLessThan(20);
  });
});

describe("totalHeight", () => {
  it("is the last row's bottom", () => {
    expect(totalHeight([])).toBe(0);
    const rows = justify(mixed(50), 1000, 200);
    const l = rows[rows.length - 1] as Row;
    expect(totalHeight(rows)).toBe(l.top + l.height);
  });
});

describe("visibleRange and rowOf", () => {
  const rows = justify(mixed(400), 1180, 220);
  const H = 600;
  it("covers the viewport and the overscan, and nothing far away", () => {
    const [a, b] = visibleRange(rows, 3000, H, 0);
    expect(a).toBeGreaterThan(0);
    for (let i = a; i < b; i++) {
      const r = rows[i] as Row;
      expect(r.top + r.height).toBeGreaterThan(3000);
      expect(r.top).toBeLessThan(3000 + H);
    }
    expect((rows[a - 1] as Row).top + (rows[a - 1] as Row).height).toBeLessThanOrEqual(3000);
    expect((rows[b] as Row).top).toBeGreaterThanOrEqual(3000 + H);
    const [c, d] = visibleRange(rows, 3000, H, 1.5);
    expect(c).toBeLessThan(a);
    expect(d).toBeGreaterThan(b);
  });
  it("handles the ends and empty", () => {
    expect(visibleRange([], 0, H)).toEqual([0, 0]);
    expect(visibleRange(rows, 0, H, 0)[0]).toBe(0);
    expect(visibleRange(rows, 1e9, H, 0)[1]).toBe(rows.length);
  });
  it("finds the row of every index", () => {
    for (let i = 0; i < 400; i++) {
      const r = rowOf(rows, i);
      expect(rows[r]?.tiles.some((t) => t.index === i)).toBe(true);
    }
    expect(rowOf(rows, 400)).toBe(-1);
    expect(rowOf(rows, -1)).toBe(-1);
    expect(rowOf([], 0)).toBe(-1);
  });
});

describe("tierFor", () => {
  it("picks the smallest tier that covers", () => {
    expect(tierFor(300, 1)).toBe(384);
    expect(tierFor(384, 1)).toBe(384);
    expect(tierFor(300, 2)).toBe(640);
    expect(tierFor(500, 2)).toBe(1280);
    expect(tierFor(2000, 2)).toBe(TIERS[TIERS.length - 1]);
  });
});

describe("anchorAfterResize", () => {
  it("keeps the centre photo on screen near the same spot", () => {
    const aspects = mixed(600);
    const H = 700;
    const oldRows = justify(aspects, 1180, 230);
    const scroll = 4000;
    const y = scroll + H / 2;
    const oldRow = oldRows.find((r) => r.top <= y && y < r.top + r.height + GAP) as Row;
    const centre = oldRow.tiles[Math.floor(oldRow.tiles.length / 2)] as Row["tiles"][number];
    const newRows = justify(aspects, 900, 180);
    const s = anchorAfterResize(oldRows, newRows, scroll, H);
    const nr = newRows[rowOf(newRows, centre.index)] as Row;
    // Some tile of the old centre row is at the centre of the new view (the anchor is the row's middle tile).
    const anchorRowIdx = oldRows.indexOf(oldRow);
    const anchorTile = oldRow.tiles.reduce((b, t) => (Math.abs(t.left + t.width / 2 - 590) < Math.abs(b.left + b.width / 2 - 590) ? t : b));
    const na = newRows[rowOf(newRows, anchorTile.index)] as Row;
    expect(anchorRowIdx).toBeGreaterThan(0);
    const centreY = na.top + na.height / 2 - s;
    const oldCentreY = oldRow.top + oldRow.height / 2 - scroll;
    expect(Math.abs(centreY - oldCentreY)).toBeLessThan(0.5);
    expect(na.top + na.height).toBeGreaterThan(s);
    expect(na.top).toBeLessThan(s + H);
    expect(nr.top).toBeLessThan(s + H + 500);
  });
  it("clamps to the wall and survives empties", () => {
    const rows = justify(mixed(30), 1000, 200);
    const s = anchorAfterResize(rows, rows, 1e6, 500);
    expect(s).toBeLessThanOrEqual(Math.max(0, totalHeight(rows) - 500));
    expect(anchorAfterResize(rows, rows, 0, 500)).toBeGreaterThanOrEqual(0);
    expect(anchorAfterResize([], rows, 10, 500)).toBeGreaterThanOrEqual(0);
    expect(anchorAfterResize(rows, [], 10, 500)).toBe(0);
  });
});
