import { flush, smoothCoef } from "./math";

/** Peak envelope follower with attack and release times. */
export class EnvelopeFollower {
  value = 0;
  private a: number;
  private r: number;
  constructor(sampleRate: number, attack = 0.005, release = 0.12) {
    this.a = smoothCoef(attack, sampleRate);
    this.r = smoothCoef(release, sampleRate);
  }
  tick(x: number): number {
    const v = x < 0 ? -x : x;
    this.value = flush(this.value + (v - this.value) * (v > this.value ? this.a : this.r));
    return this.value;
  }
  reset(): void {
    this.value = 0;
  }
}
