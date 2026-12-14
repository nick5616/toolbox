/** A uniform grid over node positions for picking the node under the pointer. */
export class SpatialGrid {
  private readonly minX: number;
  private readonly minY: number;
  private readonly cell: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly start: Uint32Array;
  private readonly items: Uint32Array;
  private readonly pos: Float32Array;

  constructor(pos: Float32Array, cell: number) {
    const n = pos.length / 2;
    this.pos = pos;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = pos[i * 2]!;
      const y = pos[i * 2 + 1]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (n === 0) {
      minX = minY = maxX = maxY = 0;
    }
    // Keep the grid bounded whatever the cell size asked for.
    const span = Math.max(maxX - minX, maxY - minY, 1);
    this.cell = Math.max(cell, span / 1024, 1e-6);
    this.minX = minX;
    this.minY = minY;
    this.cols = Math.floor((maxX - minX) / this.cell) + 1;
    this.rows = Math.floor((maxY - minY) / this.cell) + 1;
    this.start = new Uint32Array(this.cols * this.rows + 1);
    const cellOf = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const c = this.cellIndex(pos[i * 2]!, pos[i * 2 + 1]!);
      cellOf[i] = c;
      this.start[c + 1]!++;
    }
    for (let c = 0; c < this.cols * this.rows; c++) this.start[c + 1] = this.start[c + 1]! + this.start[c]!;
    const fill = this.start.slice(0, this.cols * this.rows);
    this.items = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.items[fill[cellOf[i]!]!++] = i;
  }

  private cellIndex(x: number, y: number): number {
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor((x - this.minX) / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor((y - this.minY) / this.cell)));
    return cy * this.cols + cx;
  }

  /**
   * The node nearest (x, y) within `radius` world units; ties go to
   * `prefer(i)` (e.g. connected nodes), then the lower index. -1 = none.
   */
  nearest(x: number, y: number, radius: number, prefer?: (i: number) => number): number {
    const c0 = Math.floor((x - radius - this.minX) / this.cell);
    const c1 = Math.floor((x + radius - this.minX) / this.cell);
    const r0 = Math.floor((y - radius - this.minY) / this.cell);
    const r1 = Math.floor((y + radius - this.minY) / this.cell);
    let best = -1;
    let bestScore = Infinity;
    const r2 = radius * radius;
    for (let r = Math.max(0, r0); r <= Math.min(this.rows - 1, r1); r++) {
      for (let c = Math.max(0, c0); c <= Math.min(this.cols - 1, c1); c++) {
        const cell = r * this.cols + c;
        for (let k = this.start[cell]!; k < this.start[cell + 1]!; k++) {
          const i = this.items[k]!;
          const dx = this.pos[i * 2]! - x;
          const dy = this.pos[i * 2 + 1]! - y;
          const d2 = dx * dx + dy * dy;
          if (d2 > r2) continue;
          // Bigger nodes win close calls: subtract their pull from the distance.
          const score = d2 - (prefer ? prefer(i) * r2 * 0.25 : 0);
          if (score < bestScore || (score === bestScore && i < best)) {
            best = i;
            bestScore = score;
          }
        }
      }
    }
    return best;
  }
}
