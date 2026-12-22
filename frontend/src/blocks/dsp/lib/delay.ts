/** A delay line with fractional reads. Write, then read `delay` samples back. */
export class DelayLine {
  readonly size: number;
  private readonly mask: number;
  private readonly buf: Float32Array;
  private w = 0;

  /** Holds at least `maxSamples` of delay. */
  constructor(maxSamples: number) {
    let n = 16;
    while (n < maxSamples + 4) n *= 2;
    this.size = n;
    this.mask = n - 1;
    this.buf = new Float32Array(n);
  }

  write(x: number): void {
    this.buf[this.w] = x < 1e-18 && x > -1e-18 ? 0 : x;
    this.w = (this.w + 1) & this.mask;
  }

  /** `delay` >= 1: 1 is the sample written last. */
  at(delay: number): number {
    return this.buf[(this.w - delay) & this.mask] as number;
  }

  linear(delay: number): number {
    const i = Math.floor(delay);
    const f = delay - i;
    const a = this.at(i);
    return a + (this.at(i + 1) - a) * f;
  }

  /** 4-point Hermite; `delay` >= 2. */
  hermite(delay: number): number {
    const i = Math.floor(delay);
    const f = delay - i;
    const xm = this.at(i - 1);
    const x0 = this.at(i);
    const x1 = this.at(i + 1);
    const x2 = this.at(i + 2);
    const c = 0.5 * (x1 - xm);
    const v = x0 - x1;
    const w = c + v;
    const a = w + v + 0.5 * (x2 - x0);
    return ((a * f - (w + a)) * f + c) * f + x0;
  }

  reset(): void {
    this.buf.fill(0);
    this.w = 0;
  }
}
