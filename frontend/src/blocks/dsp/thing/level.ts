/**
 * The last stage of the wilder devices (also used by Weather, Laser Box and No
 * Far Side): holds what comes out near the loudness of what went in, then
 * rounds off anything near full scale. It holds its gain through silence, so
 * tails ring at the level they were made.
 */
import { KWeight } from "../lib/loudness";
import { softClip } from "../geode/bands";

export class Leveller {
  private readonly k: [KWeight, KWeight, KWeight, KWeight];
  private dry = 0;
  private wet = 0;
  private seen = 0;
  gain = 1;

  constructor(
    private readonly sampleRate: number,
    private readonly tau = 0.5,
    private readonly lo = 0.15,
    private readonly hi = 4,
  ) {
    this.k = [new KWeight(sampleRate), new KWeight(sampleRate), new KWeight(sampleRate), new KWeight(sampleRate)];
  }

  /** Levels `out` in place against `dry`. */
  run(dryL: Float32Array, dryR: Float32Array, outL: Float32Array, outR: Float32Array, n: number): void {
    const [a, b, c, d] = this.k;
    let i2 = 0;
    let o2 = 0;
    for (let i = 0; i < n; i++) {
      const x = a.tick(dryL[i]!);
      const y = b.tick(dryR[i]!);
      const u = c.tick(outL[i]!);
      const v = d.tick(outR[i]!);
      i2 += x * x + y * y;
      o2 += u * u + v * v;
    }
    i2 /= n;
    o2 /= n;
    const from = this.gain;
    if (i2 > 2e-6 && o2 > 1e-8) {
      // quick at the very start, then unhurried so it never pumps
      this.seen += n;
      const k = Math.max(1 - Math.exp(-n / (this.sampleRate * this.tau)), n / this.seen);
      this.dry += (i2 - this.dry) * k;
      this.wet += (o2 - this.wet) * k;
      const want = Math.min(this.hi, Math.max(this.lo, Math.sqrt(this.dry / (this.wet + 1e-20))));
      this.gain += (want - this.gain) * (1 - Math.exp(-n / (this.sampleRate * (want < this.gain ? 0.08 : 0.3))));
    }
    const step = (this.gain - from) / n;
    for (let i = 0; i < n; i++) {
      const g = from + step * (i + 1);
      outL[i] = softClip(outL[i]! * g);
      outR[i] = softClip(outR[i]! * g);
    }
  }

  reset(): void {
    for (const k of this.k) k.reset();
    this.dry = this.wet = this.seen = 0;
    this.gain = 1;
  }
}
